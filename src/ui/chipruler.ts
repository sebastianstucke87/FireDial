// Labels on one line: how many chips fit, before one that says how many more there are. Chips are
// measured out of sight, all new ones at once and each label only once: measuring them in place
// would lay the page out for each.

import { chipsThatFit } from '../contents.ts'
import type { LabelName } from '../model.ts'
import { el } from './dom.ts'

export class ChipRuler {
  readonly widest = el('span', { class: 'Chip Chip--more' }, '+88') // a spark has at most 50 labels
  readonly node = el('div', { class: 'ChipRuler', 'aria-hidden': 'true' }, this.widest)
  private readonly chip: (label: LabelName) => HTMLElement
  private readonly widths = new Map<LabelName, number>()
  private more = 0 // px, of the widest

  constructor(chip: (label: LabelName) => HTMLElement) {
    this.chip = chip
  }

  // For each row of labels, how many fit into the room.
  fit(rows: readonly (readonly LabelName[])[], room: number): number[] {
    const more = this.widest.getBoundingClientRect().width
    if (more !== this.more) this.widths.clear() // other letters: the font has loaded, or the browser's text size changed
    this.more = more
    const isNew = (label: LabelName): boolean => !this.widths.has(label)
    const chips = [...new Set(rows.flatMap((labels) => labels.filter(isNew)))].map((label) => ({ label, node: this.chip(label) }))
    this.node.append(...chips.map(({ node }) => node))
    for (const { label, node } of chips) this.widths.set(label, node.getBoundingClientRect().width)
    this.node.replaceChildren(this.widest)
    return rows.map((labels) => {
      const widths = labels.map((label) => this.widths.get(label) ?? 0)
      return chipsThatFit(widths, more, room)
    })
  }
}
