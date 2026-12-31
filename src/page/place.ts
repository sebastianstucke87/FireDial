// Keeps the sparks in sight where they are while the window changes size. The browser does it by
// itself only for sparks laid out, and those out of sight aren't (see newtab.css).

import { $$ } from '../ui/dom.ts'
import { main } from './box.ts'

let held: { tile: HTMLElement; top: number } | null = null // the first in sight, and how far it is below the top
let placed = -1 // where takePlace scrolled to: that's no scrolling of the user's

export function holdPlace(): void {
  if (Math.abs(main.scrollTop - placed) < 1) return
  placed = -1
  const { top } = main.getBoundingClientRect()
  const tile = main.scrollTop > 0 ? $$('#sparks .Spark', HTMLElement).find((each) => each.getBoundingClientRect().bottom > top) : undefined
  held = tile ? { tile, top: tile.getBoundingClientRect().top - top } : null
}

export function takePlace(): void {
  if (!held?.tile.isConnected) return
  main.scrollTop += held.tile.getBoundingClientRect().top - main.getBoundingClientRect().top - held.top
  placed = main.scrollTop
}

export function setUpPlace(): void {
  main.addEventListener('scroll', holdPlace, { passive: true })
}
