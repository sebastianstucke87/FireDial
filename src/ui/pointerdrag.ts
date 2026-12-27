// The box drawn with the mouse that marks what it touches.

import { el } from './dom.ts'

const BOX_START = 4 // px
// The click the browser sends when the mouse is released is none after a box.
function swallowClick(): void {
  const swallow = (event: Event): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('click', swallow, true)
  setTimeout(() => {
    window.removeEventListener('click', swallow, true)
  }, 0)
}

// Given up with the button still down: its release, whenever that is, makes no click either.
function swallowRelease(): void {
  const waiting = new AbortController()
  const options = { signal: waiting.signal, capture: true }
  const release = (): void => {
    waiting.abort()
    swallowClick()
  }
  document.addEventListener('pointerup', release, options)
  document.addEventListener(
    'pointerdown',
    () => {
      waiting.abort() // released where the page didn't hear of it
    },
    options
  )
}

// Follows a press until the button is released, or it's given up: with Escape, when the window
// loses the focus, or the browser takes the pointer. end says whether there was something to end:
// then Escape and the click that follows were meant for it alone. The signal: it's over.
export function followPress(move: (event: PointerEvent) => void, end: (isReleased: boolean) => boolean): AbortSignal {
  const listening = new AbortController()
  const { signal } = listening
  const giveUp = (): boolean => {
    listening.abort()
    const hadBegun = end(false)
    if (hadBegun) swallowRelease()
    return hadBegun
  }
  document.addEventListener(
    'pointermove',
    (event) => {
      if (event.buttons) move(event)
      else giveUp() // released where the page didn't hear of it
    },
    { signal }
  )
  document.addEventListener(
    'pointerup',
    () => {
      listening.abort()
      if (end(true)) swallowClick()
    },
    { signal }
  )
  document.addEventListener('pointercancel', giveUp, { signal })
  window.addEventListener('blur', giveUp, { signal })
  // Before the page: there, Escape would clear the marks or leave Edit.
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !giveUp()) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { signal, capture: true }
  )
  return signal
}

// A box from a press until the button is released. paint gets a test for what the box touches,
// each time that may have changed. done comes once, if there was a box: kept, or given up, and then
// what was marked before is again.
export function drawBox(press: PointerEvent, paint: (touches: (node: Element) => boolean) => void, done: (isKept: boolean) => void): void {
  let box: HTMLElement | null = null
  let [x, y] = [press.clientX, press.clientY]

  const draw = (): void => {
    const [left, right] = [Math.min(press.clientX, x), Math.max(press.clientX, x)]
    const [top, bottom] = [Math.min(press.clientY, y), Math.max(press.clientY, y)]
    if (!box && right - left < BOX_START && bottom - top < BOX_START) return
    box ??= document.body.appendChild(el('div', { class: 'Band' }))
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` })
    paint((node) => {
      const rect = node.getBoundingClientRect()
      return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top
    })
  }

  const signal = followPress(
    (event) => {
      ;[x, y] = [event.clientX, event.clientY]
      draw()
    },
    (isKept) => {
      if (!box) return false
      box.remove()
      done(isKept)
      return true
    }
  )
  // The wheel moves the list under the box.
  document.addEventListener(
    'scroll',
    () => {
      if (box) draw()
    },
    { signal, capture: true }
  )
}
