// A select whose open list is one shape with its button: <select> can't do that. The list is fixed
// to the window, so a dialog doesn't cut it off, and opens upward when only there is room. The list
// may have several parts, each with a head; the button then says what they're for, as no part's
// choice stands for the others'.

import { $$, closest, el, icon, targetOf } from './dom.ts'
import { addScrollbar } from './scrollbar.ts'

const EDGE = 16 // px kept free at the window's edge
const MAX_HEIGHT = 0.6 // of the window

function leadIcon(name: string): SVGSVGElement {
  const svg = icon(name)
  svg.classList.add('Dropdown__lead')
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

export class Dropdown {
  private readonly root: HTMLElement
  private readonly button: HTMLButtonElement
  private readonly list = el('div', { class: 'Dropdown__list', role: 'listbox', hidden: true })
  private readonly text = el('span')
  private readonly label: string
  private readonly named: boolean
  private parts: readonly Part[] = []

  // lead: an icon before the text, saying what the choice is about (the sort's arrows). named: the
  // button always says the label, never the choice.
  constructor(root: HTMLElement, label: string, { lead, named = false }: { lead?: string; named?: boolean } = {}) {
    this.root = root
    this.named = named
    this.label = label
    const chevron = icon('chevron')
    chevron.classList.add('Dropdown__chevron')
    this.button = el(
      'button',
      { type: 'button', class: 'Dropdown__button', 'aria-haspopup': 'listbox', 'aria-expanded': false, 'aria-label': label },
      ...(lead ? [leadIcon(lead)] : []),
      this.text,
      chevron
    )
    root.classList.add('Dropdown')
    root.append(this.button, this.list)
    addScrollbar(this.list)
    this.button.addEventListener('click', () => {
      this.setOpen(!this.isOpen)
    })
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

  setParts(parts: readonly Part[]): void {
    this.parts = parts
    const choiceOf = (each: Part): string => each.options.find((option) => option.selected)?.label ?? ''
    const choice = parts.map(choiceOf).find(Boolean) ?? ''
    this.text.textContent = this.named ? this.label : choice
    // The name says the choices too: "Layout: Tiles", "Sort: Sparks Name, Views Custom".
    const said = this.named ? parts.map((each) => `${each.label} ${choiceOf(each)}`).join(', ') : choice
    this.button.setAttribute('aria-label', said ? `${this.label}: ${said}` : this.label)
    const optionsOf = (each: Part): HTMLElement[] =>
      each.options.map(({ label, selected }) => el('button', { type: 'button', class: 'Dropdown__option', role: 'option', 'aria-selected': selected }, label))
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

  // Off, it stays in its place and still says its choice.
  set disabled(off: boolean) {
    this.button.disabled = off
    if (off) this.close()
  }

  close(): void {
    this.setOpen(false)
  }

  private get isOpen(): boolean {
    return this.root.classList.contains('Dropdown--open')
  }

  private pick(at: number): void {
    const picked = this.parts.flatMap((each) => each.options)[at]
    if (!picked) return
    this.setParts(
      this.parts.map((each) =>
        each.options.includes(picked) ? { ...each, options: each.options.map((option) => ({ ...option, selected: option === picked })) } : each
      )
    )
    this.close()
    this.button.focus()
    picked.pick()
  }

  private setOpen(open: boolean): void {
    this.root.classList.toggle('Dropdown--open', open)
    this.list.hidden = !open
    this.button.setAttribute('aria-expanded', String(open))
    if (!open) return
    this.place()
    const options = this.options()
    ;(options.find((option) => option.getAttribute('aria-selected') === 'true') ?? options[0])?.focus()
  }

  private place(): void {
    const box = this.button.getBoundingClientRect()
    const below = innerHeight - box.bottom - EDGE
    const above = box.top - EDGE
    const up = this.list.scrollHeight > below && above > below
    this.root.classList.toggle('Dropdown--up', up)
    Object.assign(this.list.style, {
      left: `${box.left}px`,
      width: `${box.width}px`,
      top: up ? 'auto' : `${box.bottom - 2}px`,
      bottom: up ? `${innerHeight - box.top - 2}px` : 'auto',
      maxHeight: `${Math.min(innerHeight * MAX_HEIGHT, up ? above : below)}px`
    })
  }

  private options(): HTMLElement[] {
    return $$('.Dropdown__option', HTMLElement, this.list)
  }

  private onKey(event: KeyboardEvent): void {
    const arrow = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!this.isOpen) {
      if (!arrow) return
      this.setOpen(true)
    } else if (event.key === 'Tab') {
      this.close()
      return
    } else if (event.key === 'Escape') {
      this.close()
      this.button.focus()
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
