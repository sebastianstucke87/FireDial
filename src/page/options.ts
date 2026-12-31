// The settings, applied and saved as they are changed.

import { honeycomb } from '../color.ts'
import { clamp, duplicateGroups, isColor, isLabelColor, isLayout, isTheme, MAX_COLUMNS, MIN_COLUMNS, toHexColor } from '../model.ts'
import type { Prefs } from '../model.ts'
import { mergedText } from '../said.ts'
import { $, $$, el, html } from '../ui/dom.ts'
import { resizable } from '../ui/resize.ts'
import { acrossBrowsers } from '../ui/sync.ts'
import { settle } from './back.ts'
import { change } from './changes.ts'
import { tell } from './done.ts'
import { applyColumns, applyDensity, applyRailWidth, applyPrefs, railWidth, railResize } from './look.ts'
import { setEditing } from './marking.ts'
import { sortPick, viewPick } from './sidebar.ts'
import { confirm } from './start.ts'
import { darkScheme, errorText, low, narrow, notify, state, store, WIDTH_STEP } from './state.ts'
import { render } from './tiles.ts'
import { autoBackup } from './transfer.ts'

// Options: applied immediately, saved to prefs, undoable

// Merging duplicates merges those there are, in the same step, after asking and a backup.
export async function startMerging(): Promise<void> {
  const groups = duplicateGroups(store.doc.sparks)
  if (groups.length) {
    const text = `Merge ${groups.flat().length} sparks that share a URL into ${groups.length}, and new ones as they come.`
    if (!(await confirm.ask(acrossBrowsers({ title: 'Merge duplicates', text, button: 'Merge' })))) return
    try {
      await autoBackup('merged')
    } catch (error) {
      notify(errorText(error))
      return
    }
  }
  await changePrefs((prefs) => {
    prefs.mergeDuplicates = true
  })
  const count = groups.flat().length
  if (count) tell(mergedText(count, groups.length))
}

// A list row of only its preview says nothing: in the list, titles and labels can't both be hidden.
export function isBlank(prefs: Prefs, name: string | undefined, value: string | undefined): boolean {
  if (prefs.layout !== 'list' && prefs.layout !== 'rows') return false
  if (name === 'titles' && value === 'off') return !prefs.showLabels
  if (name === 'labels' && value === 'hide') return !prefs.showTitle
  return false
}

// The settings that only show or hide something, by their name in the page.
export const SHOWN: ReadonlyMap<string, 'showTitle' | 'showCounts' | 'showAll' | 'showDuplicates' | 'showOffline' | 'showEmpty' | 'showUnlabeled'> = new Map([
  ['titles', 'showTitle'],
  ['counts', 'showCounts'],
  ['all', 'showAll'],
  ['show-duplicates', 'showDuplicates'],
  ['show-offline', 'showOffline'],
  ['show-empty', 'showEmpty'],
  ['show-unlabeled', 'showUnlabeled']
] as const)

export function applySetting(prefs: Prefs, name: string, value: string): void {
  const shown = SHOWN.get(name)
  if (shown) prefs[shown] = value === 'on'
  else if (name === 'previews') prefs.showIcons = value === 'icon'
  else if (name === 'theme' && isTheme(value)) prefs.theme = value
  else if (name === 'color' && isColor(value)) prefs.color = value
  else if (name === 'layout' && isLayout(value)) prefs.layout = value
  else if (name === 'labels' && value === 'hide') prefs.showLabels = false
  else if (name === 'labels' && isLabelColor(value)) {
    prefs.showLabels = true
    prefs.labelColor = value
  } else if (name === 'accent') prefs.subtleAccent = value === 'subtle'
  else if (name === 'built-in') prefs.builtInIcons = value === 'icons'
  else if (name === 'duplicates') prefs.mergeDuplicates = value === 'merge'
  if ((prefs.layout === 'list' || prefs.layout === 'rows') && !prefs.showTitle && !prefs.showLabels) prefs.showTitle = true // into the list with both hidden
}

export async function changePrefs(edit: (prefs: Prefs) => void): Promise<void> {
  await change((doc) => {
    edit(doc.prefs)
    return undefined
  })
}

export const columnsInput = $('#columns', HTMLInputElement)
export const columnsOut = $('#columnsOut', HTMLOutputElement)
export const densityInput = $('#density', HTMLInputElement)
export const densityOut = $('#densityOut', HTMLOutputElement)

// The custom color: a cell of the honeycomb, or a typed value.

export const honeycombPanel = html('#honeycomb')
export const customInput = $('#customColor', HTMLInputElement)

export function setCustomColor(hex: string): void {
  void changePrefs((prefs) => {
    prefs.color = 'custom'
    prefs.customColor = hex
  })
}

export function applyNarrow(): void {
  viewPick.close()
  sortPick.close()
  settle()
  if (narrow.matches && state.editing) setEditing(false)
  else void render()
}

export function setUpOptions(): void {
  columnsInput.addEventListener('input', () => {
    applyColumns(Number(columnsInput.value))
  })
  columnsInput.addEventListener('change', () => {
    const columns = clamp(Number(columnsInput.value), MIN_COLUMNS, MAX_COLUMNS)
    void changePrefs((prefs) => {
      prefs.columns = columns
    })
  })
  densityInput.addEventListener('input', () => {
    applyDensity(Number(densityInput.value))
    applyColumns(store.doc.prefs.columns)
  })
  densityInput.addEventListener('change', () => {
    const density = Number(densityInput.value)
    void changePrefs((prefs) => {
      prefs.density = density
    })
  })
  // In Edit, the sidebar's right edge is dragged.
  resizable(railResize, {
    size: () => railWidth,
    set: () => railWidth,
    step: WIDTH_STEP,
    names: () => $$('#rows .NameInput, .Rail .Row--fixed .Name', HTMLElement),
    show: (width) => {
      applyRailWidth(width)
      applyColumns(store.doc.prefs.columns)
    },
    save: () => {
      const width = railWidth
      if (width === store.doc.prefs.groupWidth) return
      void changePrefs((prefs) => {
        prefs.groupWidth = width
      })
    }
  })
  darkScheme.addEventListener('change', applyPrefs)
  window.addEventListener('resize', () => {
    applyColumns(store.doc.prefs.columns)
  })
  html('#honeycombCells').append(
    ...honeycomb().map((row) =>
      el(
        'div',
        { class: 'Honeycomb__row' },
        ...row.map((hex) => {
          const cell = el('button', { type: 'button', class: 'Hex', 'data-hex': hex, 'aria-label': hex }, el('i'))
          cell.style.setProperty('--hex', hex)
          return cell
        })
      )
    )
  )
  customInput.addEventListener('change', () => {
    const hex = toHexColor(customInput.value)
    if (hex) setCustomColor(hex)
    else customInput.value = store.doc.prefs.customColor.toUpperCase()
  })
  customInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') customInput.blur()
  })
  narrow.addEventListener('change', applyNarrow)
  low.addEventListener('change', () => {
    settle()
    void render()
  })
}
