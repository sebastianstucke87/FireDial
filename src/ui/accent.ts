// The selected color on the page.

import { markOn, readableOn, textOn } from '../color.ts'

// Fills are the color itself. What's written on them and what's drawn on the page follow from it.
export function applyAccent(accent: string): void {
  const root = document.documentElement
  const page = getComputedStyle(root)
  const onAccent = textOn(accent)
  root.style.setProperty('--on-accent', onAccent)
  root.style.setProperty('--off-accent', textOn(onAccent))
  const backgrounds = ['--surface', '--surface-2', '--bg'].map((name) => page.getPropertyValue(name))
  root.style.setProperty('--accent-mark', markOn(accent, backgrounds, 'var(--text)'))
  root.style.setProperty('--accent-text', readableOn(accent, page.getPropertyValue('--surface-2')))
}
