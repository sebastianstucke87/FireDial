// What shows the way in the tour: the pointer that does each step like a hand would, and the
// spotlight on where it happens. It takes nothing from the other files of the page.

import { el, icon } from '../ui/dom.ts'

export const calm = matchMedia('(prefers-reduced-motion: reduce)')

// Waits within a step. by: how much the time may vary. Rejects once the step is over.
export type Wait = (ms: number, by?: number) => Promise<void>

const TICK = 100 // ms between looks at whether the step is over
const FADE = 350 // ms, as long as .Spot fades
const MARGIN = 8 // px around what's lit
const FOLLOW = 60 // ms: lists scroll and boxes open while lit

// Nobody does anything twice at the same speed.
const vary = (ms: number, by = 0.22): number => ms * (1 - by + Math.random() * 2 * by)

const sleep = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms)
  })

// While the tab is hidden the time stands still.
export function waiter(signal: AbortSignal): Wait {
  return async (ms, by) => {
    let left = by === 0 ? ms : vary(ms, by)
    signal.throwIfAborted()
    while (left > 0 || document.hidden) {
      await sleep(left > 0 ? Math.min(left, TICK) : TICK)
      signal.throwIfAborted()
      if (!document.hidden) left -= TICK
    }
  }
}

// ---- the spotlight

interface Area {
  left: number
  top: number
  right: number
  bottom: number
}

const spot = el('div', { class: 'Spot', 'aria-hidden': 'true' })
let lit: readonly (Element | undefined)[] = []
let shown: Area | null = null
let following = 0
let fading = 0

function areaOf(nodes: readonly (Element | undefined)[]): Area | null {
  const boxes = nodes.flatMap((node) => (node?.checkVisibility() ? [node.getBoundingClientRect()] : []))
  if (!boxes.length) return null
  return {
    left: Math.min(...boxes.map((box) => box.left)) - MARGIN,
    top: Math.min(...boxes.map((box) => box.top)) - MARGIN,
    right: Math.max(...boxes.map((box) => box.right)) + MARGIN,
    bottom: Math.max(...boxes.map((box) => box.bottom)) + MARGIN
  }
}

const overlap = (a: Area, b: Area): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

function place(area: Area): void {
  shown = area
  const { left, top, right, bottom } = area
  Object.assign(spot.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` })
}

// Fades in where it belongs.
function appear(area: Area): void {
  spot.style.transitionProperty = 'opacity'
  place(area)
  spot.getBoundingClientRect() // lays it out there first
  spot.classList.add('on')
}

function look(): void {
  const area = fading ? null : areaOf(lit)
  if (!area) return
  if (!shown) {
    appear(area)
    return
  }
  spot.style.transitionProperty = ''
  place(area)
}

export function light(...nodes: (Element | undefined)[]): void {
  lit = nodes
  following ||= window.setInterval(look, FOLLOW)
  const area = areaOf(nodes)
  // it glides to a place that overlaps; across the page an empty box would mean nothing
  if (!fading && area && shown && !overlap(shown, area)) {
    spot.classList.remove('on')
    fading = window.setTimeout(() => {
      fading = 0
      shown = null
      look()
    }, FADE)
    return
  }
  look()
}

export function unlight(): void {
  window.clearInterval(following)
  window.clearTimeout(fading)
  following = 0
  fading = 0
  shown = null
  spot.classList.remove('on')
}

// ---- the pointer

const pointer = el('div', { class: 'Pointer', 'aria-hidden': 'true' })
let at: { x: number; y: number } | null = null

function arrow(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '60', height: '60' })) svg.setAttribute(name, value)
  path.setAttribute('d', 'M5 2.5v17l4.4-4.1 2.8 6.3 3.2-1.4-2.8-6.2 6-.4z')
  svg.append(path)
  return svg
}

export function mountPointer(): void {
  pointer.append(arrow(), el('span', { class: 'Pointer__name' }, icon('flame'), 'FireDial'))
  document.body.append(spot, pointer)
}

// A copy of a tile, as it's carried along.
export function lift(tile: HTMLElement, list: string): HTMLElement {
  const box = tile.getBoundingClientRect()
  const copy = tile.cloneNode(true)
  const ghost = el('div', { class: `${list} TourGhost`, 'aria-hidden': 'true' }, copy)
  Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
  document.body.append(ghost)
  return ghost
}

export function hidePointer(): void {
  pointer.classList.remove('on', 'pressing')
  for (const animation of pointer.getAnimations()) animation.cancel()
  document.querySelector('.TourGhost')?.remove()
}

// How a hand speeds up and slows down.
const smooth = (t: number): number => t ** 3 * (t * (t * 6 - 15) + 10)

// Where the pointer comes from at first: above the card.
function startAt(): { x: number; y: number } {
  const card = document.querySelector('.Tour')?.getBoundingClientRect()
  return card ? { x: card.left + 40, y: card.top - 60 } : { x: innerWidth / 2, y: innerHeight / 2 }
}

// There on a light curve, farther takes longer; what it carries comes along. x, y: where on the node.
export async function go(wait: Wait, node: Element, x = 0.5, y = 0.5, carried?: HTMLElement): Promise<void> {
  if (calm.matches) {
    await wait(380)
    return
  }
  const box = node.getBoundingClientRect()
  const to = { x: box.left + box.width * x, y: box.top + box.height * y }
  if (!at || !pointer.classList.contains('on')) {
    at ??= startAt()
    pointer.style.translate = `${at.x}px ${at.y}px`
    pointer.classList.add('on')
    await wait(500)
  }
  const from = at
  const [dx, dy] = [to.x - from.x, to.y - from.y]
  const bend = (Math.random() < 0.5 ? -1 : 1) * vary(0.09, 0.6)
  const points = Array.from({ length: 31 }, (_, step) => {
    const t = smooth(step / 30)
    const out = Math.sin(Math.PI * t) * bend
    return { x: from.x + dx * t - dy * out, y: from.y + dy * t + dx * out }
  })
  const duration = Math.min(2300, vary(750 + Math.hypot(dx, dy) * 1.35, 0.15)) * (carried ? 1.25 : 1)
  pointer.classList.toggle('low', to.y > innerHeight - 110)
  pointer.style.translate = `${to.x}px ${to.y}px`
  pointer.animate(
    points.map((each) => ({ translate: `${each.x}px ${each.y}px` })),
    { duration }
  )
  if (carried) {
    carried.style.translate = `${dx}px ${dy}px`
    carried.animate(
      points.map((each) => ({ translate: `${each.x - from.x}px ${each.y - from.y}px` })),
      { duration }
    )
  }
  at = to
  await wait(duration, 0)
  await wait(carried ? 500 : 380) // aims before it clicks
}

export async function press(wait: Wait): Promise<void> {
  pointer.classList.remove('pressing')
  pointer.getBoundingClientRect() // so the ring starts anew
  pointer.classList.add('pressing')
  await wait(200)
}
