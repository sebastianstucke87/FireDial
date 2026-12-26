// The right-click menu.

import { isListedId } from '../lists.ts'
import { marksOnSpark, marksOnView, pageMenu, sparkMenu, viewMenu } from '../menus.ts'
import type { MenuAction, MenuEntry, MenuState } from '../menus.ts'
import { arrange, isBlocked, nextViewName, plural } from '../model.ts'
import type { Spark, View } from '../model.ts'
import { $$, el, html, icon, targetOf } from '../ui/dom.ts'
import { partsOf } from '../ui/usertext.ts'
import { refreshPreviews } from './captures.ts'
import { openTab, openUrl } from './changes.ts'
import { openLabelModal } from './labeldialog.ts'
import { changeMarks, marks, setEditing } from './marking.ts'
import { shownDoc, sparksOf } from './sidebar.ts'
import { openSparkModal } from './sparkdialog.ts'
import { clearPreviews, deleteItems, removeFromPage } from './sparks.ts'
import { confirm } from './start.ts'
import { activeView, listing, narrow, notify, pageLabel, searching, sparkById, sparkIdOf, state, store, viewById, viewIdOf } from './state.ts'
import { openRuleModal } from './viewdialog.ts'
import { editLabel, nameNow, nameView, startNewGroup, viewFromLabels, viewFromSearch } from './views.ts'

async function copyUrl(url: string): Promise<void> {
  await navigator.clipboard.writeText(url)
  notify('URL copied')
}

export const MANY_TABS = 15 // from here on, opening (or refreshing) that many pages asks first

export const sparksIn = (view: View): Spark[] => (isListedId(view.id) ? sparksOf(view) : arrange(shownDoc(), view))

export async function openAll(...views: readonly View[]): Promise<void> {
  const urls = [...new Set(views.flatMap(sparksIn))].map((spark) => spark.url)
  if (!urls.length) {
    notify('No sparks to open')
    return
  }
  await openUrls(urls, 'Open all')
}

async function openUrls(urls: readonly string[], title = 'Open'): Promise<void> {
  const able = urls.filter((url) => !isBlocked(url))
  if (able.length >= MANY_TABS && !(await confirm.ask({ title, text: `Open ${able.length} tabs?`, button: 'Open', plain: true }))) return
  able.forEach(openTab)
  if (able.length === urls.length) notify(`Opened ${plural(able.length, 'tab')}`)
  else notify(able.length ? `Opened ${able.length} of ${plural(urls.length, 'tab')}` : 'No tab could be opened')
}

// Context menu on sparks, groups and empty space. Text fields keep Firefox's menu, and
// Shift+right-click always opens Firefox's menu.
export const menu = html('.ContextMenu')

// What the menus are made from: what's marked, open and listed right now.
function menuState(): MenuState {
  const { own, labels } = listing(store.doc.views)
  return {
    marks: marks(),
    editing: state.editing,
    narrow: narrow.matches,
    searching: searching(),
    side: state.side,
    pageLabel: pageLabel(),
    view: activeView(),
    sparks: store.doc.sparks,
    rows: [...own, ...labels],
    sparksIn
  }
}

// A right-click: first what it marks, then the menu.
function menuFor(node: Element): MenuEntry[] | null {
  const tile = node.closest('#sparks .Spark[data-id]')
  if (tile instanceof HTMLElement) {
    const spark = sparkById(sparkIdOf(tile))
    if (!spark) return null
    const marked = marksOnSpark(menuState(), spark.id)
    if (marked) changeMarks(marked)
    return sparkMenu(menuState(), spark)
  }
  const viewEl = node.closest('.Rail .Group, #sparks .ViewTile')
  if (viewEl instanceof HTMLElement) {
    const view = viewById(viewIdOf(viewEl))
    if (!view) return null
    const marked = marksOnView(menuState(), view)
    if (marked) changeMarks(marked)
    return viewMenu(menuState(), view)
  }
  return pageMenu(menuState())
}

// What an entry does.
export function run(action: MenuAction): void {
  switch (action.do) {
    case 'open all':
      void openUrls(action.urls, 'Open all')
      return
    case 'open in new tab':
      openUrl(action.url, true)
      return
    case 'copy URL':
      void copyUrl(action.url)
      return
    case 'delete':
      void deleteItems(action.held)
      return
    case 'add spark':
      void openSparkModal()
      return
    case 'edit spark':
      void openSparkModal(action.spark)
      return
    case 'edit labels':
      void openLabelModal(action.sparks)
      return
    case 'add view of sparks':
      void nameView(nextViewName(store.doc.views), action.sparks, true).then((id) => {
        if (id !== undefined) nameNow(id, true)
      })
      return
    case 'add view of labels':
      void viewFromLabels(action.labels)
      return
    case 'add view of search':
      void viewFromSearch()
      return
    case 'add name':
      startNewGroup(action.sparks)
      return
    case 'refresh previews':
      void refreshPreviews(action.sparks)
      return
    case 'clear previews':
      void clearPreviews(action.sparks)
      return
    case 'remove from page':
      void removeFromPage(action.sparks)
      return
    case 'edit view':
      void openRuleModal(action.view)
      return
    case 'edit label':
      editLabel(action.id)
      return
    case 'set edit':
      setEditing(action.on)
      return
    default:
      action satisfies never
  }
}

function openMenu(event: MouseEvent, entries: readonly MenuEntry[]): void {
  event.preventDefault()
  menu.replaceChildren(
    ...entries.map(({ icon: iconName, label, does, off = false }) => {
      const entry = el(
        'button',
        { type: 'button', class: 'ContextMenu__item', role: 'menuitem', tabindex: -1 },
        icon(iconName),
        el('span', {}, ...partsOf(label))
      )
      entry.disabled = off
      entry.addEventListener('click', () => {
        closeMenu()
        run(does)
      })
      return entry
    })
  )
  if (menu.hidden) menuOpener = document.activeElement
  menu.hidden = false
  const { width, height } = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(0, Math.min(event.clientX, innerWidth - width - 4))}px`
  menu.style.top = `${Math.max(0, Math.min(event.clientY, innerHeight - height - 4))}px`
  // by key the first entry is lit; with the mouse, only once an arrow is pressed
  const target = event.button === 2 ? menu : (menuItems()[0] ?? menu)
  target.focus({ preventScroll: true })
}

let menuOpener: Element | null = null
const menuItems = (): HTMLButtonElement[] => $$('.ContextMenu__item', HTMLButtonElement, menu).filter((entry) => !entry.disabled)

export function closeMenu(): void {
  if (menu.hidden) return
  const hadFocus = menu.contains(document.activeElement)
  menu.hidden = true
  if (hadFocus && menuOpener instanceof HTMLElement) menuOpener.focus({ preventScroll: true })
  menuOpener = null
}

export function setUpContextmenu(): void {
  menu.addEventListener('keydown', (event) => {
    const items = menuItems()
    const at = items.findIndex((entry) => entry === document.activeElement)
    const goes: Readonly<Record<string, number>> = { ArrowDown: at + 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1 }
    const next = goes[event.key]
    event.stopPropagation()
    if (next !== undefined) items[(next + items.length) % items.length]?.focus({ preventScroll: true })
    else if (event.key === 'Escape' || event.key === 'Tab') closeMenu()
    else return
    event.preventDefault()
  })
  document.addEventListener('contextmenu', (event) => {
    const target = targetOf(event)
    // Text fields keep Firefox's own menu (cut, copy, paste), except a view's name not being typed in.
    const naming = target?.closest('.NameInput') && target !== document.activeElement
    if (!target || (!naming && target.closest('input, textarea, select, dialog'))) return
    if (target.closest('.ContextMenu')) {
      event.preventDefault()
      return
    }
    const entries = menuFor(target)
    if (entries) openMenu(event, entries)
  })
  document.addEventListener('mousedown', (event) => {
    const target = targetOf(event)
    if (!target || !menu.contains(target)) closeMenu()
    // a right click would put the cursor into the name first, and Firefox's own menu would come
    if (event.button === 2 && target?.matches('.NameInput') && target !== document.activeElement) event.preventDefault()
  })
  document.addEventListener('scroll', closeMenu, true)
  window.addEventListener('blur', closeMenu)
}
