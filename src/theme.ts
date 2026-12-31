// Runs before the page is painted: the theme FireDial showed last, so the first paint has the
// right colors, and the sidebar's width and the color, so the frame that shows while the data
// loads doesn't move or change color once it's there. Only how the page looks, never data.

import { FRAME_KEY, THEME_KEY } from './theme-key.ts'

try {
  const root = document.documentElement
  const theme = localStorage.getItem(THEME_KEY)
  if (theme === 'dark' || theme === 'light') root.dataset['theme'] = theme
  const frame: unknown = JSON.parse(localStorage.getItem(FRAME_KEY) ?? 'null')
  if (frame && typeof frame === 'object') {
    const rail = 'rail' in frame ? frame.rail : null
    const color = 'color' in frame ? frame.color : null
    const custom = 'custom' in frame ? frame.custom : null
    const accent = 'accent' in frame ? frame.accent : null
    if (typeof rail === 'number' && rail > 0 && rail < 1000) root.style.setProperty('--rail', `${Math.round(rail)}px`)
    if (typeof color === 'string' && /^[a-z]+$/.test(color)) root.dataset['color'] = color
    if (accent === 'subtle') root.dataset['accent'] = accent
    if (typeof custom === 'string' && /^#[0-9a-f]{6}$/i.test(custom)) root.style.setProperty('--custom', custom)
  }
} catch {
  // no localStorage, or nothing readable in it: the first paint is light, with the defaults
}
