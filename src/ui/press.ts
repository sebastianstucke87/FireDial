// A press under way: from the mouse button going down to its click. The browser gives the click to
// nobody when the element pressed was replaced meanwhile. So whatever redraws what can be pressed
// waits for clickDone() first: a press beside a name being edited, which saves and redraws, then
// still does what it was meant to.

const MENU_BUTTON = 2 // its menu may keep the release to itself

let press: PromiseWithResolvers<void> | null = null
let dragging = false // the browser's own drag took over: the element dragged has to stay as well

function end(): void {
  const over = press
  // The click comes right after the button's release, before this.
  setTimeout(() => {
    if (press === over) press = null
    over?.resolve()
  })
}

document.addEventListener(
  'pointerdown',
  (event) => {
    if (event.button === MENU_BUTTON) return
    press ??= Promise.withResolvers()
    dragging = false
  },
  true
)
document.addEventListener('pointerup', end, true)
document.addEventListener(
  'pointercancel',
  () => {
    if (!dragging) end()
  },
  true
)
window.addEventListener('dragstart', (event) => {
  dragging = !event.defaultPrevented
})
document.addEventListener('dragend', end, true)
// Released where the page couldn't see it, outside the window say.
document.addEventListener(
  'pointermove',
  (event) => {
    if (press && !event.buttons) end()
  },
  true
)

export function clickDone(): Promise<void> {
  return press?.promise ?? Promise.resolve()
}
