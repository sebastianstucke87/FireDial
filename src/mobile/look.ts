// The synced color and theme on the phone page, kept for the next first paint (paint.ts).

import { applyAccent } from '../ui/accent.ts'

export interface Look {
  theme: string // light, dark or system
  color: string
  custom: string
  accent: string // the color itself
  style: string // bold or subtle
}

const KEY = 'look'
const dark = matchMedia('(prefers-color-scheme: dark)')

export function showLook({ theme, color, custom, accent, style }: Look): void {
  const root = document.documentElement
  root.dataset['theme'] = theme === 'dark' || (theme !== 'light' && dark.matches) ? 'dark' : 'light'
  root.dataset['color'] = color
  root.style.setProperty('--custom', custom)
  root.dataset['accent'] = style
  applyAccent(accent)
  // The browser's own bars around the page
  const background = getComputedStyle(root).getPropertyValue('--bg')
  for (const meta of document.querySelectorAll('meta[name=theme-color]')) meta.setAttribute('content', background)
}

export function keepLook(look: Look): void {
  localStorage.setItem(KEY, JSON.stringify(look))
  showLook(look)
}

// Until something is synced: FireDial's own color, as the stylesheet has it
function defaultLook(): Look {
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--firedial').trim()
  return { theme: 'system', color: 'firedial', custom: accent, accent, style: 'bold' }
}

export function keptLook(): Look {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (typeof kept !== 'object' || kept === null) return defaultLook()
    const { theme, color, custom, accent, style } = { ...defaultLook(), ...kept }
    const isColor = [custom, accent].every((each) => /^#[0-9a-f]{6}$/i.test(each))
    return isColor && /^[a-z]+$/.test(color) ? { theme, color, custom, accent, style: style === 'subtle' ? style : 'bold' } : defaultLook()
  } catch {
    return defaultLook()
  }
}

export function followSystemTheme(): void {
  dark.addEventListener('change', () => {
    showLook(keptLook())
  })
}
