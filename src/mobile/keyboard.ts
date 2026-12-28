// The bar at the bottom sits on the phone's keyboard. Most browsers make the page smaller for the
// keyboard (interactive-widget in index.html); older iPhones lay it over the page: there the bar is
// lifted by what's covered.

const KEYBOARD = 100 // px: less than that is the browser's own bar coming and going

export function followKeyboard(bar: HTMLElement, input: HTMLInputElement): void {
  const root = document.documentElement
  const view = window.visualViewport
  let lift = 0
  let tallest = 0
  let width = 0
  let isOpen = false

  const place = (): void => {
    root.style.setProperty('--bar', `${bar.offsetHeight}px`)
    if (!view || view.scale > 1.01) return // zoomed in, the bar stays where it is
    const bottom = bar.getBoundingClientRect().bottom + lift // where it is without the lift
    lift = Math.max(0, Math.round(bottom - view.offsetTop - view.height))
    const isTurned = innerWidth !== width
    if (isTurned) tallest = 0
    width = innerWidth
    tallest = Math.max(tallest, view.height)
    const wasOpen = isOpen
    isOpen = document.activeElement === input && tallest - view.height > KEYBOARD
    root.classList.toggle('Keyboard', isOpen)
    root.style.setProperty('--lift', `${lift}px`)
    root.style.setProperty('--covered', `${Math.max(0, Math.round(bottom - view.height))}px`)
    // Closed with the phone's Back, the field would keep the cursor, and with it the whole line.
    if (wasOpen && !isOpen && !isTurned) input.blur()
  }
  for (const type of ['resize', 'scroll']) view?.addEventListener(type, place)
  for (const type of ['focusin', 'focusout']) document.addEventListener(type, place)
  new ResizeObserver(place).observe(bar) // Sign in again comes and goes
  place()
}
