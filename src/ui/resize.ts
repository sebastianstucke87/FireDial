// The edge of a column, in Edit: dragged to resize it, moved with the arrow keys, and fitted to its
// names with a double click. Escape while it's held takes the drag back.

import { followPress } from './pointerdrag.ts'

const LEAP = 5 // steps per arrow key with Shift

interface Column {
  size: () => number // px, as it is on the page: a narrow window can make it narrower than what's set
  set: () => number // as shown last
  step: number // per arrow key
  names: () => Iterable<HTMLElement> // every name in the column, out of sight too
  show: (size: number) => void
  save: () => void // what's shown last
}

// How much wider the column has to be for no name to be cut; negative: how much it can give up.
// Measured with a copy of each name, so no row changes.
function excess(names: Iterable<HTMLElement>): number {
  const ruler = document.createElement('span')
  ruler.style.cssText = 'position: absolute; visibility: hidden; white-space: pre'
  document.body.append(ruler)
  let most = -Infinity
  for (const name of names) {
    const box = name.getBoundingClientRect().width
    if (!box) continue // not shown
    const style = getComputedStyle(name)
    ruler.style.font = style.font
    ruler.style.letterSpacing = style.letterSpacing
    ruler.textContent = name instanceof HTMLInputElement ? name.value : name.textContent
    const around = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
    most = Math.max(most, around.reduce((sum, side) => sum + Number.parseFloat(side), ruler.getBoundingClientRect().width) - box)
  }
  ruler.remove()
  return most
}

export function resizable(handle: HTMLElement, { size, set, step, names, show, save }: Column): void {
  // Where the window holds a column narrower than set, a move to the right never sets less than before.
  const change = (from: { size: number; set: number }, by: number): void => {
    const to = from.size + by
    show(by > 0 ? Math.max(to, from.set) : to)
  }
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation() // around it, a press starts a box
    handle.setPointerCapture(event.pointerId) // nothing else lights up on the way
    const from = { size: size(), set: set() }
    let last = event.clientX // without a move, nothing changes
    let hasMoved = false
    handle.classList.add('Resize--held')
    document.body.classList.add('resizing')
    followPress(
      ({ clientX }) => {
        if (clientX === last) return
        last = clientX
        hasMoved = true
        change(from, clientX - event.clientX)
      },
      (isReleased) => {
        if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
        handle.classList.remove('Resize--held')
        document.body.classList.remove('resizing')
        if (!isReleased) {
          if (hasMoved) show(from.set)
          return true
        }
        if (hasMoved) save()
        return hasMoved
      }
    )
  })
  handle.addEventListener('click', (event) => {
    event.stopPropagation() // a click beside the rows clears the marks
  })
  handle.addEventListener('dblclick', () => {
    const by = excess(names())
    if (by === -Infinity) return // no names to fit
    show(Math.ceil(size() + by))
    save()
  })
  handle.addEventListener('keydown', (event) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!direction) return
    event.preventDefault()
    event.stopPropagation() // not the page's arrow keys, which move between sparks
    change({ size: size(), set: set() }, direction * step * (event.shiftKey ? LEAP : 1))
    save()
  })
}
