// The settings as the page shows them: colors, theme, shape, columns, spacing.

import { markOn, readableOn, textOn } from '../color.ts'
import { entryOf, isListedId } from '../lists.ts'
import { accentOf, clamp, defaultPrefs, MAX_COLUMN_WIDTH, MAX_COLUMNS, MIN_COLUMN_WIDTH, MIN_COLUMNS } from '../model.ts'
import type { Prefs } from '../model.ts'
import { FRAME_KEY, THEME_KEY } from '../theme-key.ts'
import { $$, html } from '../ui/dom.ts'
import { Dropdown, part } from '../ui/dropdown.ts'
import type { Choice } from '../ui/dropdown.ts'
import { barStart } from './bar.ts'
import { main } from './box.ts'
import { renderHistory } from './done.ts'
import { renderBar } from './marking.ts'
import { applySetting, changePrefs, columnsInput, columnsOut, customInput, densityInput, densityOut, isBlank } from './options.ts'
import { grid } from './sidebar.ts'
import { darkScheme, DENSITIES, isOnEntry, state, store } from './state.ts'

function settingValue(prefs: Prefs, name: string | undefined): string {
  if (name === 'titles') return prefs.showTitle ? 'on' : 'off'
  if (name === 'previews') return prefs.showIcons ? 'icon' : 'shot'
  if (name === 'counts') return prefs.showCounts ? 'on' : 'off'
  if (name === 'theme') return prefs.theme
  if (name === 'color') return prefs.color
  if (name === 'labels') return prefs.showLabels ? prefs.labelColor : 'hide'
  if (name === 'all') return prefs.showAll ? 'on' : 'off'
  if (name === 'show-duplicates') return prefs.showDuplicates ? 'on' : 'off'
  if (name === 'show-offline') return prefs.showOffline ? 'on' : 'off'
  if (name === 'show-empty') return prefs.showEmpty ? 'on' : 'off'
  if (name === 'show-unlabeled') return prefs.showUnlabeled ? 'on' : 'off'
  if (name === 'duplicates') return prefs.mergeDuplicates ? 'merge' : 'allow'
  return prefs.layout
}

// Fills are the color itself. What's written on them and what's drawn on the page follow from it.
function applyAccent(accent: string): void {
  const root = document.documentElement
  const page = getComputedStyle(root)
  const onAccent = textOn(accent)
  root.style.setProperty('--on-accent', onAccent)
  root.style.setProperty('--off-accent', textOn(onAccent))
  const backgrounds = ['--surface', '--surface-2', '--bg'].map((name) => page.getPropertyValue(name))
  root.style.setProperty('--accent-mark', markOn(accent, backgrounds, 'var(--text)'))
  root.style.setProperty('--accent-text', readableOn(accent, page.getPropertyValue('--surface-2')))
}

// The page's first paint happens before the store is read: theme.ts paints it in the last theme
// shown, so a dark FireDial doesn't flash light. Only the colors, never data.
function rememberTheme(theme: string, prefs: Prefs): void {
  try {
    localStorage.setItem(THEME_KEY, theme)
    localStorage.setItem(FRAME_KEY, JSON.stringify({ rail: prefs.groupWidth, color: prefs.color, custom: prefs.customColor }))
  } catch {
    // no localStorage: the first paint is light
  }
}

const layoutPick = new Dropdown(html('#layoutPick'), 'Shape')
// From small to large, which is A to Z too. The values are what's stored, older than the names.
const LAYOUT_CHOICES: Choice<Prefs['layout']>[] = [
  { value: 'list', label: 'Bar' },
  { value: 'rows', label: 'Line' },
  { value: 'wide', label: 'Panel' },
  { value: 'tiles', label: 'Rectangle' },
  { value: 'square', label: 'Square' }
]
export const isRows = (): boolean => shownLayout() === 'rows' // one spark a line, with its icon and URL
// Duplicates are always rows with icon and title, to compare them line by line. The settings that
// change nothing there are off meanwhile.
// What was just merged or labeled is still shown there, as a search.
export const showsResult = (): boolean => state.search.among !== undefined && isListedId(state.active)
const keepsRows = (): boolean => isOnEntry('duplicates') || (showsResult() && entryOf(state.active) === 'duplicates')
const shownLayout = (): Prefs['layout'] => (keepsRows() ? 'rows' : store.doc.prefs.layout)
export function applyLayout(): void {
  const { prefs } = store.doc
  const { dataset } = document.documentElement
  const before = dataset['layout']
  dataset['layout'] = shownLayout()
  if (dataset['layout'] !== before) applyColumns(prefs.columns) // how many fit depends on the shape
  columnsInput.disabled = isRows()
  layoutPick.disabled = keepsRows()
  document.documentElement.dataset['titles'] = prefs.showTitle || keepsRows() ? 'on' : 'off'
  for (const name of ['titles', 'previews'])
    for (const button of $$(`[data-setting='${name}'] > button`, HTMLButtonElement))
      button.disabled = keepsRows() || isBlank(prefs, name, button.dataset['value'])
}

export function applyPrefs(): void {
  const root = document.documentElement
  const { prefs } = store.doc
  root.dataset['theme'] = prefs.theme === 'system' ? (darkScheme.matches ? 'dark' : 'light') : prefs.theme
  rememberTheme(root.dataset['theme'], prefs)
  root.dataset['color'] = prefs.color
  root.style.setProperty('--custom', prefs.customColor)
  applyAccent(accentOf(prefs))
  root.dataset['counts'] = prefs.showCounts ? 'on' : 'off'
  root.dataset['labels'] = prefs.showLabels ? 'on' : 'off'
  root.dataset['labelColor'] = prefs.labelColor
  applyDensity(prefs.density)
  applyRailWidth(prefs.groupWidth)
  if (document.activeElement !== customInput) customInput.value = prefs.customColor.toUpperCase()
  for (const cell of $$('.Hex', HTMLElement)) cell.setAttribute('aria-pressed', String(prefs.color === 'custom' && cell.dataset['hex'] === prefs.customColor))
  html('#app').classList.toggle('App--options', state.editing)
  html('#options').hidden = !state.editing
  renderHistory()
  barStart.hidden = !state.editing
  renderBar()
  layoutPick.setParts([
    part('Shape', LAYOUT_CHOICES, prefs.layout, (layout) => {
      void changePrefs((next) => {
        applySetting(next, 'layout', layout)
      })
    })
  ])
  for (const button of $$('[data-setting] > button', HTMLButtonElement)) {
    const name = button.parentElement?.dataset['setting']
    button.setAttribute('aria-pressed', String(settingValue(prefs, name) === button.dataset['value']))
    button.disabled = isBlank(prefs, name, button.dataset['value'])
  }
  applyLayout()
  applyColumns(prefs.columns)
}

// The most columns the current layout and spacing fit, without the options next to the grid.
function columnLimit(): number {
  const style = getComputedStyle(grid)
  const gap = Number.parseFloat(style.columnGap) || 0
  const tile = Number.parseFloat(style.getPropertyValue('--tile-min'))
  const margins = Number.parseFloat(getComputedStyle(main).paddingLeft) + Number.parseFloat(style.getPropertyValue('--scrollbar'))
  const width = innerWidth - html('.Rail').offsetWidth - margins
  return clamp(Math.floor((width + gap) / (tile + gap)), MIN_COLUMNS, MAX_COLUMNS)
}

// A slider at this value, its line filled up to there.
function slide(slider: HTMLInputElement, value: number): void {
  slider.value = String(value)
  const [min, max] = [Number(slider.min), Number(slider.max)]
  slider.style.setProperty('--filled', String(max > min ? (value - min) / (max - min) : 0))
}

// The saved count stays as it is: it comes back with a layout or window that fits it.
export function applyColumns(columns: number): void {
  const limit = columnLimit()
  const shown = Math.min(columns, limit)
  const { style } = document.documentElement
  style.setProperty('--columns', String(columns))
  style.setProperty('--columns-shown', String(shown))
  columnsInput.max = String(limit)
  slide(columnsInput, shown)
  // The most the window holds, short of the slider's own end: it says why it stops there.
  columnsOut.value = String(shown)
}

export function applyDensity(density: number): void {
  const [name, gap] = DENSITIES[clamp(density, 1, DENSITIES.length) - 1] ?? ['', 0]
  document.documentElement.style.setProperty('--gap', `${gap}px`)
  slide(densityInput, density)
  densityOut.value = name
}

export const railResize = html('#railResize')

export let railWidth = defaultPrefs().groupWidth // px, as shown: ahead of the prefs while dragging

export function applyRailWidth(width: number): void {
  railWidth = clamp(Math.round(width), MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
  document.documentElement.style.setProperty('--rail', `${railWidth}px`)
  railResize.setAttribute('aria-valuenow', String(railWidth))
}
