// Clicks and keys: which button, tile or row they mean.

import { keyAnswer, tileAt } from '../keys.ts'
import type { KeyFocus, KeyState, Way } from '../keys.ts'
import { asMarks } from '../marks.ts'
import { isBlocked, knownLabels, sameLabel, viewTitled } from '../model.ts'
import { $$, closest } from '../ui/dom.ts'
import { acrossBrowsers } from '../ui/sync.ts'
import { isBarAction, press } from './bar.ts'
import { pressBeside } from './box.ts'
import { refreshing } from './captures.ts'
import { copyBlocked, redo, undo } from './changes.ts'
import { closeMenu, menu, openAll } from './contextmenu.ts'
import { changeMarks, clickView, markAlso, markCount, setEditing, toggleRow, toggleTile, toggleViewTile, withMarkKey } from './marking.ts'
import { applySetting, changePrefs, honeycombPanel, setCustomColor, startMerging } from './options.ts'
import { askThen, DELETE_EVERYTHING, deleteEverything, RESET_SETTINGS, resetSettings, START_OVER, startOver } from './questions.ts'
import { clearSearch, pickLabel, searchInput } from './searchbox.ts'
import { focusViewName, visibleSparks } from './sidebar.ts'
import { askIconAccess, findIcons, importBookmarks } from './siteicons.ts'
import { clearDraft, fileField, openSparkModal, refreshDraft } from './sparkdialog.ts'
import { openView } from './sparks.ts'
import { openAbout, showSiteAccess } from './start.ts'
import { isListed, isTyping, markedLabels, markedViews, narrow, searching, selection, sparkById, sparkIdOf, state, store, viewById, viewIdOf } from './state.ts'
import { openAddTile, tiledViews } from './tiles.ts'
import { askImport, exportData } from './transfer.ts'
import { askNewName, viewFromSearch } from './views.ts'
import { loadExamples } from './welcome.ts'

const actions: Readonly<Record<string, (event: Event) => void>> = {
  undo: () => void undo(),
  redo: () => void redo(),
  'toggle-edit': () => {
    setEditing(!state.editing)
  },
  'add-row': () => {
    if (searching()) void viewFromSearch()
    else askNewName([...selection])
  },
  'cancel-refresh': () => {
    refreshing?.abort()
  },
  'import-bookmarks': () => void importBookmarks(),
  export: () => void exportData(),
  import: () => void askImport(),
  upload: () => {
    fileField.click()
  },
  'refresh-thumb': () => void refreshDraft(),
  'clear-thumb': () => {
    clearDraft()
  },
  about: () => {
    openAbout()
  },
  'ask-delete-everything': () => void askThen(acrossBrowsers(DELETE_EVERYTHING), deleteEverything),
  'ask-reset-settings': () => void askThen(acrossBrowsers(RESET_SETTINGS), resetSettings),
  'allow-sites': () => void askIconAccess().then(showSiteAccess),
  'ask-start-over': () => void askThen(acrossBrowsers(START_OVER), startOver),
  'load-examples': () => void loadExamples(),
  'filter-view': () => {
    pressBeside()
  },
  reload: () => {
    location.reload()
  }
}

// A click on the open view's name edits it, unless it marks the view.
const marksView = (event: MouseEvent): boolean => state.editing && withMarkKey(event) && closest(event, '#rows .NameInput') !== document.activeElement

// What has the focus, for the keys. The view and the spark are looked up only when a key asks.
function keyFocus(focused: Element | null, tile: HTMLElement | null): KeyFocus {
  const row = focused?.closest('.Rail .Row')
  if (row instanceof HTMLElement) {
    const id = viewIdOf(row)
    return {
      on: 'row',
      id,
      get view() {
        return viewById(id)
      },
      open: id === state.active
    }
  }
  if (!tile) return { on: 'other' }
  return {
    on: tile.matches('.AddSpark:not(.GetStarted)') ? 'addTile' : tile.matches('.ViewTile') ? 'viewTile' : 'spark',
    itself: tile === focused,
    link: tile.hasAttribute('href'),
    get spark() {
      return sparkById(sparkIdOf(tile))
    }
  }
}

function keyState(focused: Element | null, tile: HTMLElement | null): KeyState {
  return {
    dialog: document.querySelector('dialog[open]') !== null,
    typing: isTyping(),
    menu: !menu.hidden,
    marked: markCount() > 0,
    searching: searching(),
    editing: state.editing,
    narrow: narrow.matches,
    focus: keyFocus(focused, tile)
  }
}

function markAll(): void {
  const { views, labels } = asMarks(tiledViews())
  markAlso({
    sparks: [...selection, ...visibleSparks().map((spark) => spark.id)],
    views: [...markedViews, ...views],
    labels: [...markedLabels, ...labels]
  })
}

function moveFocus(tile: HTMLElement, to: Way): void {
  const all = $$('#sparks .Spark', HTMLElement)
  const at = tileAt(all, all.indexOf(tile), to, (each) => each.getBoundingClientRect())
  ;(at === 'search' ? searchInput : all[at])?.focus()
}

export function setUpInput(): void {
  document.addEventListener('click', (event) => {
    const action = closest(event, '[data-action]')?.dataset['action'] ?? ''
    if (isBarAction(action)) {
      press(action)
      return
    }
    const run = actions[action]
    if (run) {
      run(event)
      return
    }

    const setting = closest(event, '[data-setting] > button')
    const name = setting?.parentElement?.dataset['setting']
    const value = setting?.dataset['value']
    if (name === 'duplicates' && value === 'merge' && !store.doc.prefs.mergeDuplicates) {
      void startMerging()
      return
    }
    if (name && value) {
      if (name === 'color') honeycombPanel.hidden = value !== 'custom' || !honeycombPanel.hidden
      const icons = name === 'previews' && value === 'icon'
      const access = icons ? askIconAccess() : Promise.resolve(false) // only the click itself may ask
      void changePrefs((prefs) => {
        applySetting(prefs, name, value)
      })
        .then(() => access)
        .then(() => (icons ? findIcons(store.doc.sparks, 'all') : undefined))
      return
    }

    const cell = closest(event, '.Hex')?.dataset['hex']
    if (cell) {
      setCustomColor(cell)
      return
    }

    const chip = closest(event, '#sparks .Chip')?.dataset['label']
    const chipLabel = chip === undefined ? undefined : knownLabels(store.doc).find((each) => sameLabel(each, chip))
    if (chipLabel) {
      event.preventDefault()
      const chipView = viewTitled(store.doc.views, chipLabel)
      if (chipView && isListed(chipView.id)) openView(chipView.id)
      else pickLabel(chipLabel)
      return
    }

    const add = closest(event, '#sparks .AddSpark:not(.GetStarted)')
    if (add) {
      openAddTile(add)
      return
    }

    const tile = closest(event, '#sparks .Spark[data-id]')
    if (tile) {
      const spark = sparkById(sparkIdOf(tile))
      if (!spark) return
      if (closest(event, '.EditSpark')) {
        event.preventDefault()
        void openSparkModal(spark)
      } else if (state.editing) {
        event.preventDefault()
        toggleTile(tile, event.shiftKey)
      } else if (isBlocked(spark.url)) {
        event.preventDefault()
        void copyBlocked(spark.url)
      }
      return // the link opens the spark
    }

    const without = closest(event, '#sparks .ViewTile')
    const emptyView = without ? viewById(viewIdOf(without)) : undefined
    if (emptyView) {
      if (state.editing) toggleViewTile(emptyView, event.shiftKey)
      else openView(emptyView.id)
      return
    }

    const viewEl = closest(event, '.Rail .Row')
    const view = viewEl ? viewById(viewIdOf(viewEl)) : undefined
    if (view && (!closest(event, '.NameInput') || marksView(event))) clickView(view, event)
  })
  document.addEventListener('mousedown', (event) => {
    if (closest(event, '#rows .NameInput') && marksView(event)) event.preventDefault()
  })
  // A middle click on a view opens all its sparks, like a middle click on a spark opens that one.
  document.addEventListener('mousedown', (event) => {
    if (event.button === 1 && closest(event, '.Rail .Row')) event.preventDefault() // no autoscroll
  })
  document.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return
    const viewEl = closest(event, '.Rail .Row')
    if (viewEl) {
      event.preventDefault()
      const view = viewById(viewIdOf(viewEl))
      if (view && !closest(event, '.NameInput')) void openAll(view)
      return
    }
    const tile = closest(event, '#sparks .Spark[data-id]')
    if (!tile) return
    const url = sparkById(sparkIdOf(tile))?.url ?? ''
    if (!isBlocked(url)) return // the link opens it, in Edit too
    event.preventDefault()
    void copyBlocked(url)
  })
  document.addEventListener('keydown', (event) => {
    const focused = document.activeElement
    const tile = focused?.closest<HTMLElement>('#sparks .Spark') ?? null
    const { action, prevent } = keyAnswer(event, keyState(focused, tile))
    if (prevent) event.preventDefault()
    switch (action.do) {
      case 'none':
        return
      case 'closeMenu':
        return closeMenu()
      case 'unmark':
        return changeMarks({})
      case 'clearSearch':
        return clearSearch()
      case 'leaveEdit':
        return setEditing(false)
      case 'undo':
        return void undo()
      case 'redo':
        return void redo()
      case 'markAll':
        return markAll()
      case 'delete':
        return press('trash')
      case 'focusSearch':
        return searchInput.focus()
      case 'openAddTile':
        return tile && openAddTile(tile)
      case 'clickTile':
        return tile?.click()
      case 'toggleRow':
        return toggleRow(action.view)
      case 'editRow':
        return focusViewName(action.id)
      case 'openRow':
        return openView(action.id)
      case 'editSpark':
        return void openSparkModal(action.spark)
      case 'move':
        return tile && moveFocus(tile, action.to)
      default:
        return action satisfies never
    }
  })
}
