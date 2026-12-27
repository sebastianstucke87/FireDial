// A list that scrolls shows where it goes on: a shade along each edge with more past it. A named
// one also nudges with a chevron at the bottom until it's first scrolled, once for good: Nudges
// remembers which were. Drawn over the list, beside it in the page, so nothing in the list moves
// or turns see-through, and clicks go through.

import { el, icon } from './dom.ts'

export interface Nudges {
  scrolled(name: string): Promise<boolean>
  remember(name: string): void
}

let nudges: Nudges | null = null
export function rememberNudges(where: Nudges): void {
  nudges = where
}

export function scrollHints(list: HTMLElement, name = ''): void {
  const top = el('div', { class: 'ScrollEdge ScrollEdge--top', 'aria-hidden': 'true' })
  const more = el('span', { class: 'ScrollEdge__more' }, icon('chevron'))
  const bottom = el('div', { class: 'ScrollEdge ScrollEdge--bottom', 'aria-hidden': 'true' }, more)
  list.after(top, bottom)
  const store = nudges
  let fresh = false
  if (name && store)
    void store.scrolled(name).then((scrolled) => {
      fresh = !scrolled
      bottom.classList.toggle('ScrollEdge--fresh', fresh)
    })
  let frame = 0
  const place = (): void => {
    frame = 0
    const base = top.offsetParent
    if (!base || !list.clientHeight) {
      top.classList.remove('ScrollEdge--on')
      bottom.classList.remove('ScrollEdge--on')
      return
    }
    const box = list.getBoundingClientRect()
    const at = base.getBoundingClientRect()
    const left = `${box.left - at.left - base.clientLeft + base.scrollLeft + list.clientLeft}px`
    const y = box.top - at.top - base.clientTop + base.scrollTop + list.clientTop
    // Not under our scrollbar: its room is what the right padding has more than the left.
    const style = list.classList.contains('Scrolls') ? getComputedStyle(list) : null
    const room = style ? Math.max(0, Number.parseFloat(style.paddingRight) - Number.parseFloat(style.paddingLeft)) : 0
    for (const edge of [top, bottom]) {
      edge.style.left = left
      edge.style.width = `${list.clientWidth - room}px`
    }
    top.style.top = `${y}px`
    bottom.style.top = `${y + list.clientHeight}px`
    top.classList.toggle('ScrollEdge--on', list.scrollTop > 1)
    bottom.classList.toggle('ScrollEdge--on', list.scrollTop + list.clientHeight < list.scrollHeight - 1)
  }
  const update = (): void => {
    frame ||= requestAnimationFrame(place)
  }
  list.addEventListener(
    'scroll',
    () => {
      if (fresh) {
        fresh = false
        bottom.classList.remove('ScrollEdge--fresh')
        store?.remember(name)
      }
      update()
    },
    { passive: true }
  )
  new ResizeObserver(update).observe(list)
  new MutationObserver(update).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open'] })
  addEventListener('resize', update)
  update()
}
