// A button whose open list is one shape with it: a select (<select> can't do that), or a menu of
// what the button does. The list is fixed to the window, so a dialog doesn't cut it off, and opens
// upward when only there is room.

import { $$, closest, el, icon, targetOf } from './dom.ts'
import { addScrollbar } from './scrollbar.ts'

const EDGE = 16 // px kept free at the window's edge
const MAX_HEIGHT = 0.6 // of the window
const LOW = 360 // px: in a low window the list may take this much, as far as there is room

function iconAs(part: string, name: string): SVGSVGElement {
  const svg = icon(name)
  svg.classList.add(`Dropdown__${part}`)
  return svg
}

export interface Choice<T> {
  value: T
  label: string
}

interface Option {
  label: string
  selected: boolean
  pick: () => void
}

export interface Part {
  label: string // its head, when there are several
  options: Option[]
  isOff?: boolean // it still says its choice
}

export function part<T>(label: string, choices: readonly Choice<T>[], value: T, onPick: (value: T) => void): Part {
  return {
    label,
    options: choices.map((choice) => ({
      label: choice.label,
      selected: choice.value === value,
      pick: () => {
        onPick(choice.value)
      }
    }))
  }
}

abstract class Flyout {
  protected readonly root: HTMLElement
  protected readonly button: HTMLButtonElement
  protected readonly list: HTMLElement

  constructor(root: HTMLElement, button: HTMLButtonElement, role: 'listbox' | 'menu') {
    this.root = root
    this.button = button
    this.list = el('div', { class: 'Dropdown__list', role, hidden: true })
    button.setAttribute('aria-haspopup', role)
    button.setAttribute('aria-expanded', 'false')
    root.classList.add('Dropdown')
    root.append(button, this.list)
    this.list.setAttribute('aria-label', button.getAttribute('aria-label') ?? '') // the list is named as its button
    addScrollbar(this.list)
    this.list.addEventListener('click', (event) => {
      const at = this.options().findIndex((option) => option === closest(event, '.Dropdown__option'))
      if (at >= 0) this.pick(at)
    })
    root.addEventListener('keydown', (event) => {
      this.onKey(event)
    })
    document.addEventListener('mousedown', (event) => {
      const target = targetOf(event)
      if (!target || !root.contains(target)) this.close()
    })
    document.addEventListener(
      'scroll',
      (event) => {
        if (event.target !== this.list) this.close()
      },
      true
    )
    window.addEventListener('resize', () => {
      this.close()
    })
  }

  toggle(): void {
    this.setOpen(!this.isOpen)
  }

  close(): void {
    this.setOpen(false)
  }

  protected abstract pick(at: number): void

  // Closed, the button has the focus again.
  protected leave(): void {
    this.close()
    this.button.focus()
  }

  protected setOpen(open: boolean): void {
    this.root.classList.toggle('Dropdown--open', open)
    this.list.hidden = !open
    this.button.setAttribute('aria-expanded', String(open))
    if (!open) return
    this.place()
    const options = this.options()
    ;(options.find((option) => option.getAttribute('aria-selected') === 'true') ?? options[0])?.focus()
  }

  protected options(): HTMLButtonElement[] {
    return $$('.Dropdown__option', HTMLButtonElement, this.list).filter((option) => !option.disabled)
  }

  private get isOpen(): boolean {
    return this.root.classList.contains('Dropdown--open')
  }

  private place(): void {
    const box = this.button.getBoundingClientRect()
    const line = this.button.clientTop // the button's border, which the list covers
    const below = innerHeight - box.bottom - EDGE
    const above = box.top - EDGE
    const up = this.list.scrollHeight > below && above > below
    this.root.classList.toggle('Dropdown--up', up)
    Object.assign(this.list.style, {
      left: `${box.left}px`,
      width: `${box.width}px`,
      top: up ? 'auto' : `${box.bottom - line}px`,
      bottom: up ? `${innerHeight - box.top - line}px` : 'auto',
      maxHeight: `${Math.min(Math.max(innerHeight * MAX_HEIGHT, LOW), up ? above : below)}px`
    })
  }

  private onKey(event: KeyboardEvent): void {
    const arrow = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!this.isOpen) {
      if (!arrow || this.button.ariaDisabled === 'true') return
      this.setOpen(true)
    } else if (event.key === 'Tab') {
      this.close()
      return
    } else if (event.key === 'Escape') {
      this.leave()
    } else if (arrow) {
      const options = this.options()
      const index = options.findIndex((option) => option === document.activeElement)
      options[(index + arrow + options.length) % options.length]?.focus()
    } else {
      return
    }
    event.stopPropagation()
    event.preventDefault()
  }
}

// The list may have several parts, each with a head; the button then says what they're for, as no
// part's choice stands for the others'.
export class Dropdown extends Flyout {
  private readonly text: HTMLElement
  private readonly label: string
  private readonly named: boolean
  private parts: readonly Part[] = []

  // lead: an icon before the text, saying what the choice is about (the sort's arrows). named: the
  // button always says the label, never the choice.
  constructor(root: HTMLElement, label: string, { lead, named = false }: { lead?: string; named?: boolean } = {}) {
    const text = el('span')
    const button = el(
      'button',
      { type: 'button', class: 'Dropdown__button', 'aria-label': label },
      ...(lead ? [iconAs('lead', lead)] : []),
      text,
      iconAs('chevron', 'chevron')
    )
    super(root, button, 'listbox')
    this.text = text
    this.named = named
    this.label = label
    button.addEventListener('click', () => {
      this.toggle()
    })
  }

  setParts(parts: readonly Part[]): void {
    this.parts = parts
    const choiceOf = (each: Part): string => each.options.find((option) => option.selected)?.label ?? ''
    const choice = parts.map(choiceOf).find(Boolean) ?? ''
    this.text.textContent = this.named ? this.label : choice
    // The name says the choices too: "Shape: Rectangle", "Sort: Sparks Name, Views Custom, Labels Name".
    const said = this.named ? parts.map((each) => `${each.label} ${choiceOf(each)}`).join(', ') : choice
    this.button.setAttribute('aria-label', said ? `${this.label}: ${said}` : this.label)
    const optionsOf = (each: Part): HTMLElement[] =>
      each.options.map(({ label, selected }) =>
        el('button', { type: 'button', class: 'Dropdown__option', role: 'option', 'aria-selected': selected, disabled: each.isOff || undefined }, label)
      )
    this.list.replaceChildren(
      ...(parts.length > 1 || this.named
        ? parts.map((each) =>
            el(
              'div',
              { class: 'Dropdown__part', role: 'group', 'aria-label': each.label },
              el('div', { class: 'Dropdown__head', 'aria-hidden': 'true' }, each.label),
              ...optionsOf(each)
            )
          )
        : parts.flatMap(optionsOf))
    )
  }

  // Another icon before the text.
  set lead(name: string) {
    this.button.querySelector('.Dropdown__lead use')?.setAttribute('href', `#i-${name}`)
  }

  // Off, it stays in its place and still says its choice.
  set disabled(off: boolean) {
    this.button.disabled = off
    if (off) this.close()
  }

  protected pick(at: number): void {
    const picked = this.parts.flatMap((each) => (each.isOff ? [] : each.options))[at] // counted as options() does
    if (!picked) return
    this.setParts(
      this.parts.map((each) =>
        each.options.includes(picked) ? { ...each, options: each.options.map((option) => ({ ...option, selected: option === picked })) } : each
      )
    )
    this.leave()
    picked.pick()
  }
}

export interface MenuItem {
  icon: string
  label: string // short: the button says what of
  name: string // in full
  isOff: boolean
  run: () => void
}

// What a button does, one below the other. It's opened by whoever has the button's click.
export class ButtonMenu extends Flyout {
  private readonly items: () => MenuItem[]
  private shown: MenuItem[] = []

  constructor(root: HTMLElement, button: HTMLButtonElement, items: () => MenuItem[]) {
    super(root, button, 'menu')
    this.items = items
    button.append(iconAs('chevron', 'chevron'))
  }

  protected override setOpen(open: boolean): void {
    if (open) {
      const items = this.items()
      this.shown = items.filter((item) => !item.isOff)
      this.list.replaceChildren(
        ...items.map(({ icon: iconName, label, name, isOff }) => {
          const option = el(
            'button',
            { type: 'button', class: 'Dropdown__option', role: 'menuitem', title: name, 'aria-label': name },
            icon(iconName),
            el('span', {}, label)
          )
          option.disabled = isOff
          return option
        })
      )
    }
    super.setOpen(open)
  }

  protected pick(at: number): void {
    this.leave()
    this.shown[at]?.run()
  }
}
