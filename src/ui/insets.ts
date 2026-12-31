// Where a list lies in its base, the box that what's drawn over the list is placed in: how far
// inside each of the base's edges. Placed by these, it stays inside when the window changes, before
// it's placed anew. Placed by the list's size, which the browser gives in whole px, it stuck out by
// part of a px: the page got scrollbars, which took room, so it was placed anew and they went, over
// and over.

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

// base: null for what's fixed to the window.
export function insetsOf(list: HTMLElement, base: Element | null): Insets {
  const px = (value: string): number => Number.parseFloat(value) || 0
  const inner = getComputedStyle(list)
  const box = list.getBoundingClientRect()
  const outer = getComputedStyle(base ?? document.documentElement)
  const around = (base ?? document.documentElement).getBoundingClientRect()
  // The window's own box starts at 0, however far the page is scrolled.
  const [x, y] = base ? [around.left - base.scrollLeft, around.top - base.scrollTop] : [0, 0]
  return {
    top: box.top + px(inner.borderTopWidth) - y - px(outer.borderTopWidth),
    right: x + around.width - px(outer.borderRightWidth) - box.right + px(inner.borderRightWidth),
    bottom: y + around.height - px(outer.borderBottomWidth) - box.bottom + px(inner.borderBottomWidth),
    left: box.left + px(inner.borderLeftWidth) - x - px(outer.borderLeftWidth)
  }
}
