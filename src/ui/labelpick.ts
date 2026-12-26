// Picking labels, the same everywhere: a field with the chips, below it all labels with + (and - where
// some can be left out). For a screen reader the field is a combobox with a grid, as its
// rows hold buttons: the row Enter takes is read out, the focus staying in the field.

import type { LabelName } from '../model.ts'
import {
  chipsOf,
  completed,
  hasLabel,
  inOrder,
  labelsFor,
  noSearch,
  offersFor,
  toggleChip,
  withChip,
  withoutChip,
  withoutItem,
  withoutText,
  withText
} from '../search.ts'
import type { Chip, Offer, Offers, Search } from '../search.ts'
import { $$, closest, el, html, icon } from './dom.ts'
import { Reveal } from './reveal.ts'
import { addScrollbar } from './scrollbar.ts'
import { partsOf, plainText, userText } from './usertext.ts'
import type { Sentence } from './usertext.ts'

const CHIP_REVEAL_TIME = 1000 // ms, as long as the animation of .Chip--reveal
const NO_OFFERS: Offers = { offers: [], first: -1, isPicked: false, sign: '' }

interface LabelPickOptions {
  name: string // the ids start with it: #<name>Box, #<name>Text, #<name>List
  title: string // what a screen reader calls the field
  placeholder: string
  plus: readonly [action: string, done: string] // e.g. Add, added
  minus: readonly [action: string, done: string]
  canExclude?: () => boolean // else there's only +
  labels: (picked: Search) => readonly LabelName[]
  count: (label: LabelName) => string
  // a .SearchChip, a button where a click changes it over. isPartial: only some of the sparks have it
  chip: (chip: Chip, picked: Search, isPartial: boolean) => HTMLElement
  // Texts can be picked too, by the filters of the search; else what's typed makes a new label.
  texts?: { count: (text: string) => string; chip: (text: string) => HTMLElement }
  onChange?: (what: 'chips' | 'text') => void
}

// Tab, or the Right arrow at the end of the text, with no other key held.
export function isCompleting({ key, shiftKey, ctrlKey, altKey, metaKey }: KeyboardEvent, { value, selectionStart }: HTMLInputElement): boolean {
  return !shiftKey && !ctrlKey && !altKey && !metaKey && (key === 'Tab' || (key === 'ArrowRight' && selectionStart === value.length))
}

// A chip with a button to remove it.
export function withRemove(chip: HTMLElement, name: string): HTMLElement {
  const remove = el('button', { type: 'button', class: 'Chip__remove', 'data-remove': name, 'aria-label': `Remove ${name}` }, icon('x'))
  const box = el('span', { class: `${chip.className} RuleChip`, style: chip.getAttribute('style') ?? '' }, chip, remove)
  box.classList.remove('SearchChip')
  chip.classList.remove('Chip', 'SearchChip--word')
  chip.removeAttribute('style')
  return box
}

export class LabelPick {
  private readonly options: LabelPickOptions
  private readonly text: HTMLInputElement
  private readonly box: HTMLElement
  private readonly list: HTMLElement
  private readonly reveal = new Reveal(CHIP_REVEAL_TIME, 'Chip--reveal')
  private now: Search = noSearch()
  private keys: string[] = []
  private partial: readonly LabelName[] = []
  private offered: Offers = NO_OFFERS // one for each row
  private lit = -1

  constructor(root: HTMLElement, options: LabelPickOptions) {
    this.options = options
    const { name, title } = options
    this.text = el('input', {
      type: 'text',
      class: 'LabelText',
      id: `${name}Text`,
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': title,
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-haspopup': 'grid',
      'aria-controls': `${name}List`,
      'aria-expanded': 'false'
    })
    this.box = el('div', { class: 'Input ChipField__box', id: `${name}Box` }, this.text)
    this.list = el('div', { class: 'RuleList', id: `${name}List`, role: 'grid', 'aria-label': title })
    root.classList.add('RulePick')
    root.append(this.box, this.list)
    addScrollbar(this.box)
    addScrollbar(this.list)

    this.text.addEventListener('input', () => {
      this.typed()
    })
    this.text.addEventListener('keydown', (event) => {
      this.onKey(event)
    })
    this.box.addEventListener('mousedown', (event) => {
      if (event.target === this.text || closest(event, 'button')) return
      event.preventDefault()
      this.focus()
    })
    this.box.addEventListener('click', (event) => {
      if (closest(event, '.Chip__remove')) this.drop(closest(event, '.RuleChip')?.querySelector<HTMLElement>('.SearchChip'))
      else if (closest(event, 'button.SearchChip')) this.toggle(closest(event, '.SearchChip')?.dataset['label'])
    })
    this.box.addEventListener('keydown', (event) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      const chip = closest(event, '.SearchChip')
      if (!chip) return
      event.preventDefault()
      this.drop(chip)
    })
    this.list.addEventListener('mousedown', (event) => {
      event.preventDefault() // the field keeps the focus: Enter goes on
    })
    this.list.addEventListener('click', (event) => {
      const row = closest(event, '.RuleRow')
      const sign = closest(event, '[data-sign]')?.dataset['sign']
      const offer = row && this.offered.offers[this.rows().indexOf(row)]
      if (offer) this.take(offer, sign)
    })
  }

  get picked(): Search {
    return this.now
  }

  // Of those picked, the ones only some of the sparks have, left as they are.
  get some(): readonly LabelName[] {
    return this.partial
  }

  // The chips' keys, one after the other as they were added.
  get order(): readonly string[] {
    return this.keys
  }

  get hasText(): boolean {
    return this.text.value.trim() !== ''
  }

  focus(): void {
    this.text.focus()
  }

  set(picked: Partial<Search>, order: readonly string[] = [], some: readonly LabelName[] = []): void {
    this.now = { ...noSearch(), ...picked }
    this.keys = [...order]
    this.partial = some
    this.text.value = ''
    this.render()
    this.list.scrollTop = 0
    this.options.onChange?.('chips')
  }

  // What Enter does, and Save with something still typed: the row lit is taken.
  commit(): void {
    if (!this.hasText) return
    const offer = this.offered.offers[this.lit]
    if (offer) this.add(offer)
    else if (this.offered.isPicked) this.clear()
  }

  private typed(): void {
    this.render()
    this.list.scrollTop = 0
    this.options.onChange?.('text')
  }

  private canExclude(): boolean {
    return this.options.canExclude?.() ?? false
  }

  private rows(): HTMLElement[] {
    return $$('.RuleRow', HTMLElement, this.list)
  }

  private chips(): HTMLElement[] {
    return $$('.SearchChip', HTMLElement, this.box)
  }

  // full: a label only some had, which all get now.
  private change(next: Search, full?: LabelName): void {
    // chips taking another line would move the rows from under the pointer
    const top = this.list.getBoundingClientRect().top
    const before = this.now
    this.now = next
    this.partial = this.partial.filter((label) => label !== full && hasLabel(next.include, label))
    this.render()
    this.list.scrollTop += this.list.getBoundingClientRect().top - top
    // What's new or changed over lights up.
    const old = chipsOf(before)
    const labels = new Set<string>(
      chipsOf(next).flatMap(({ label, excluded }) => (old.some((each) => each.label === label && each.excluded === excluded) ? [] : [label]))
    )
    if (full) labels.add(full)
    const words = new Set(next.words.filter((word) => !before.words.includes(word)))
    const isNew = ({ dataset: { label, word } }: HTMLElement): boolean => labels.has(label ?? '') || words.has(word ?? '')
    if (labels.size + words.size)
      this.reveal.show(() => [{ list: this.box, rows: $$('.RuleChip', HTMLElement, this.box).filter((box) => isNew(html('.SearchChip', box))) }])
    this.options.onChange?.('chips')
  }

  private drop(chip: HTMLElement | null | undefined): void {
    const { word, label } = chip?.dataset ?? {}
    if (word !== undefined) this.change(withoutText(this.now, word))
    else if (label !== undefined) this.change(withoutChip(this.now, label))
    else return
    this.focus()
  }

  // The chip clicked keeps the focus, for Del.
  private toggle(label: string | undefined): void {
    const chip = chipsOf(this.now).find((each) => each.label === label)
    if (!chip) return
    if (hasLabel(this.partial, chip.label)) this.change(this.now, chip.label)
    else this.change(toggleChip(this.now, chip.label))
    this.chips()
      .find((each) => each.dataset['label'] === label)
      ?.focus()
  }

  // The row Enter takes, none for -1.
  private light(index: number): void {
    const rows = this.rows()
    this.lit = index < 0 || !rows.length ? index : index % rows.length
    rows.forEach((row, at) => {
      const isLit = at === this.lit
      row.id = `${this.options.name}-${at}`
      row.classList.toggle('RuleRow--lit', isLit)
      row.setAttribute('aria-selected', String(isLit))
      row.querySelector('kbd')?.remove()
      if (!isLit) return
      row.querySelector('small')?.before(el('kbd', { 'aria-hidden': true }, 'Enter'))
      row.scrollIntoView({ block: 'nearest' })
    })
    this.text.setAttribute('aria-expanded', String(rows.length > 0))
    const id = rows[this.lit]?.id
    if (id) this.text.setAttribute('aria-activedescendant', id)
    else this.text.removeAttribute('aria-activedescendant')
  }

  private sign(symbol: 'plus' | 'minus', name: string, isOn?: boolean): HTMLElement {
    return el('button', { type: 'button', 'data-sign': symbol, 'aria-pressed': isOn, 'aria-label': `${this.options[symbol][0]} ${name}` }, icon(symbol))
  }

  private row(
    look: { name: Sentence; count: string; icon: SVGSVGElement; class?: string; data: Record<string, string>; done?: string },
    ...signs: HTMLElement[]
  ): HTMLElement {
    const { name, count, done } = look
    return el(
      'div',
      {
        class: `RuleRow${look.class ?? ''}${done ? ' RuleRow--on' : ''}`,
        role: 'row',
        'aria-label': [plainText(name), count, done].filter(Boolean).join(', '),
        ...look.data
      },
      look.icon,
      el('span', { role: 'gridcell' }, ...partsOf(name)),
      el('small', { role: 'gridcell' }, count),
      el('div', { class: `RuleSigns${this.canExclude() && 'data-new' in look.data ? ' RuleSigns--one' : ''}`, role: 'gridcell' }, ...signs)
    )
  }

  private labelRow(label: LabelName, excluded: boolean): HTMLElement {
    const { plus, minus } = this.options
    const [isIn, isOut] = [hasLabel(this.now.include, label) && !hasLabel(this.partial, label), hasLabel(this.now.exclude, label)]
    return this.row(
      {
        name: label,
        count: this.options.count(label),
        icon: icon('tag'),
        data: { 'data-label': label, ...(excluded ? { 'data-exclude': '' } : {}) },
        done: isIn ? plus[1] : isOut ? minus[1] : ''
      },
      this.sign('plus', label, isIn),
      ...(this.canExclude() ? [this.sign('minus', label, isOut)] : [])
    )
  }

  private offerRow(offer: Offer): HTMLElement {
    if ('label' in offer) return this.labelRow(offer.label, offer.excluded)
    if ('made' in offer) {
      const text = offer.made
      return this.row({ name: ['New label: ', userText(text)], count: '', icon: icon('tag'), data: { 'data-new': text } }, this.sign('plus', text))
    }
    const { word } = offer
    return this.row(
      { name: word, count: this.options.texts?.count(word) ?? '', icon: icon('search'), class: ' RuleRow--word', data: { 'data-word': word } },
      this.sign('plus', `text ${word}`)
    )
  }

  // While nothing is typed, every label.
  private offersOf(text: string): Offers {
    const labels = this.options.labels(this.now)
    if (!text) return { ...NO_OFFERS, offers: labels.map((label) => ({ label, excluded: false })) }
    if (this.options.texts) return offersFor({ ...this.now, text }, labels, Infinity)
    return labelsFor(
      text,
      labels,
      this.now.include.filter((label) => !hasLabel(this.partial, label))
    )
  }

  private render(): void {
    const { options } = this
    for (const node of $$('.RuleChip', HTMLElement, this.box)) node.remove()
    const { items, order } = inOrder(this.now, this.keys)
    this.keys = order
    this.text.before(
      ...items.flatMap((item) => {
        if ('chip' in item) return withRemove(options.chip(item.chip, this.now, hasLabel(this.partial, item.chip.label)), item.chip.label)
        return 'word' in item && options.texts ? withRemove(options.texts.chip(item.word), item.word) : []
      })
    )
    this.text.placeholder = items.length ? '' : options.placeholder

    this.offered = this.offersOf(this.text.value.trim())
    const rows = this.offered.offers.map((offer) => this.offerRow(offer))
    const top = this.list.scrollTop
    const focused = document.activeElement instanceof HTMLElement && this.list.contains(document.activeElement) ? document.activeElement : null
    const label = focused?.closest<HTMLElement>('.RuleRow')?.dataset['label']
    this.list.replaceChildren(...rows)
    this.list.scrollTop = top
    // + or - pressed by key keeps the focus
    if (focused && label !== undefined)
      $$(
        '[data-sign]',
        HTMLElement,
        rows.find((row) => row.dataset['label'] === label)
      )
        .find((button) => button.dataset['sign'] === focused.dataset['sign'])
        ?.focus({ preventScroll: true })
    this.light(this.offered.first)
    this.reveal.redraw()
  }

  // What a row stands for is picked, and the text typed for it goes.
  private add(offer: Offer): void {
    this.text.value = ''
    if ('word' in offer) {
      this.change(withText(this.now, offer.word))
      this.focus()
    } else if ('made' in offer) this.change(withChip(this.now, offer.made, false))
    else if (hasLabel(this.partial, offer.label)) this.change(this.now, offer.label)
    else this.change(withChip(this.now, offer.label, offer.excluded))
  }

  // A click on a row does what Enter would, one on its + or - what that says; for a label picked so
  // already, it takes it out.
  private take(offer: Offer, sign: string | undefined): void {
    if (!('label' in offer)) {
      this.add(offer)
      return
    }
    const { label } = offer
    const isOut = this.hasText ? offer.excluded : hasLabel(this.now.exclude, label)
    const excluded = sign ? sign === 'minus' : isOut
    if (!hasLabel(this.partial, label) && hasLabel(excluded ? this.now.exclude : this.now.include, label)) {
      this.text.value = ''
      this.change(withoutChip(this.now, label))
    } else this.add({ label, excluded })
  }

  private onKey(event: KeyboardEvent): void {
    const { key } = event
    const full = isCompleting(event, this.text) ? completed(this.text.value.trim(), this.offered, this.offered.offers[this.lit]) : null
    if (full !== null) {
      event.preventDefault()
      this.text.value = full
      this.typed()
    } else if (key === 'Enter' && this.text.value) {
      event.preventDefault()
      if (this.hasText) this.commit()
      else this.clear() // only spaces
    } else if ((key === 'ArrowDown' || key === 'ArrowUp') && this.hasText) {
      event.preventDefault()
      if (key === 'ArrowDown') this.light(this.lit + 1)
      else this.light(this.lit > 0 ? this.lit - 1 : this.offered.offers.length - 1)
    } else if (key === 'Backspace' && !this.text.value) this.change(withoutItem(this.now, inOrder(this.now, this.keys).items.at(-1)))
    else if (key === 'Escape' && this.text.value) {
      event.preventDefault()
      event.stopPropagation()
      this.clear()
    }
  }

  private clear(): void {
    this.text.value = ''
    this.render()
    this.options.onChange?.('text')
  }
}
