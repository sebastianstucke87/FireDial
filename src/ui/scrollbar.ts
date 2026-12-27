// Our own scrollbar, as Firefox's CSS sets only a width and a colour. Scrolling stays the list's
// own. The bar lies over the list's right edge, beside it in the page; the list keeps the room for
// it in its CSS (--scrollbar), so its contents are as wide whether it scrolls or not.

import { el } from './dom.ts'

const END = 11 // px at each end: 3 to the edge, the 4 of the triangle, 4 before the thumb
const MIN_THUMB = 32 // px
const LINE = 40 // px a triangle scrolls
const DELAY = 400 // ms a press is held before it repeats, then
const EVERY = 60 // ms, as a native bar

export interface Sizes {
  view: number // the list's height
  content: number // of all in it
  track: number // the room the thumb moves in
}

export function thumbOf({ view, content, track }: Sizes, scroll: number): { size: number; at: number } {
  const size = Math.min(track, Math.max(MIN_THUMB, (track * view) / content))
  const range = content - view
  return { size, at: range > 0 ? (track - size) * Math.min(1, Math.max(0, scroll / range)) : 0 }
}

// How far the list is scrolled with the thumb at this place in the track.
export function scrollAt(sizes: Sizes, at: number): number {
  const room = sizes.track - thumbOf(sizes, 0).size
  return room > 0 ? (sizes.content - sizes.view) * Math.min(1, Math.max(0, at / room)) : 0
}

// Where the pointer is from the thumb: before it, past it, or (0) on it. y is from the track's start.
export function sideOf(sizes: Sizes, scroll: number, y: number): -1 | 0 | 1 {
  const { size, at } = thumbOf(sizes, scroll)
  return y < at ? -1 : y > at + size ? 1 : 0
}

// For a list that stays in the page: the listeners go with it, there is no taking them off.
export function addScrollbar(list: HTMLElement): void {
  const thumb = el('div', { class: 'Scrollbar__thumb' })
  const bar = el(
    'div',
    { class: 'Scrollbar', 'aria-hidden': 'true' },
    el('div', { class: 'Scrollbar__arrow Scrollbar__arrow--up' }),
    thumb,
    el('div', { class: 'Scrollbar__arrow Scrollbar__arrow--down' })
  )
  bar.hidden = true
  list.classList.add('Scrolls')
  list.after(bar)

  // px the bar stays off the list's ends, where those are round
  const px = (name: string): number => Number.parseFloat(getComputedStyle(bar).getPropertyValue(name)) || 0
  const inset = (): number => px('--inset')
  const start = (): number => inset() + px('--head') // below what stays on top of the list
  const sizes = (): Sizes => ({ view: list.clientHeight, content: list.scrollHeight, track: list.clientHeight - start() - inset() - 2 * END })

  let frame = 0
  const place = (): void => {
    frame = 0
    const now = sizes()
    bar.hidden = now.content <= now.view || now.track <= 0 || !/auto|scroll/.test(getComputedStyle(list).overflowY)
    if (bar.hidden) return
    const base = bar.offsetParent // none for a bar fixed to the window
    const box = list.getBoundingClientRect()
    const at = base?.getBoundingClientRect()
    const x = base && at ? at.left + base.clientLeft - base.scrollLeft : 0
    const y = base && at ? at.top + base.clientTop - base.scrollTop : 0
    bar.style.left = `${box.left - x + list.clientLeft + list.clientWidth - bar.offsetWidth}px`
    bar.style.top = `${box.top - y + list.clientTop + start()}px`
    bar.style.height = `${now.view - start() - inset()}px`
    const shown = thumbOf(now, list.scrollTop)
    thumb.style.height = `${shown.size}px`
    thumb.style.transform = `translateY(${END + shown.at}px)`
  }
  const update = (): void => {
    frame ||= requestAnimationFrame(place)
  }

  // Added rows don't resize the list: its children are watched too, and what changes in them.
  const resized = new ResizeObserver(update)
  const watch = (): void => {
    resized.disconnect()
    for (const node of [list, ...list.children]) resized.observe(node)
  }
  new MutationObserver((changes) => {
    if (changes.some((change) => change.type === 'childList' && change.target === list)) watch()
    update()
  }).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'style'] })
  // Settings that change sizes are set on the page's root.
  new MutationObserver(update).observe(document.documentElement, { attributes: true })
  list.addEventListener('scroll', update, { passive: true })
  list.addEventListener('load', update, true)
  addEventListener('resize', update)
  watch()

  let grab: number | null = null // where on the thumb it's held
  let pointer = 0 // its height on the bar
  let repeat = 0
  const yOf = (event: PointerEvent): number => event.clientY - bar.getBoundingClientRect().top
  const hold = (step: () => void): void => {
    step()
    repeat = window.setTimeout(() => {
      step()
      repeat = window.setInterval(step, EVERY)
    }, DELAY)
  }
  bar.addEventListener('pointerdown', (event) => {
    event.preventDefault() // focus and selection stay
    event.stopPropagation() // around it, a press starts a box
    // Dropdowns and menus close on mousedown, which a prevented press doesn't send.
    bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    if (event.button !== 0) return
    bar.setPointerCapture(event.pointerId)
    pointer = yOf(event)
    const now = sizes()
    const side = sideOf(now, list.scrollTop, pointer - END)
    if (pointer < END || pointer > bar.offsetHeight - END) {
      const by = pointer < END ? -LINE : LINE
      hold(() => {
        list.scrollTop += by
      })
    } else if (side) {
      hold(() => {
        const at = sizes()
        if (sideOf(at, list.scrollTop, pointer - END) === side) list.scrollTop += side * at.view
      })
    } else {
      grab = pointer - END - thumbOf(now, list.scrollTop).at
      bar.classList.add('Scrollbar--held')
    }
  })
  bar.addEventListener('pointermove', (event) => {
    pointer = yOf(event)
    if (grab !== null) list.scrollTop = scrollAt(sizes(), pointer - END - grab)
  })
  bar.addEventListener('lostpointercapture', () => {
    clearTimeout(repeat) // the interval's too
    grab = null
    bar.classList.remove('Scrollbar--held')
  })
  bar.addEventListener('click', (event) => {
    event.stopPropagation() // not a click beside the rows
  })
  // Over the bar, the wheel doesn't reach the list by itself. deltaMode is left unread: then
  // Firefox gives pixels too.
  bar.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) list.scrollTop += event.deltaY
    },
    { passive: true }
  )
}
