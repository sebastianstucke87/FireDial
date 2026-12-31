// The sidebar: the views or labels, the switch between the two, their counts and order.

import { labelColor, textOn } from '../color.ts'
import { entryOf, iconOfView, isLabelId, isListedId, isToTidy } from '../lists.ts'
import type { Side } from '../lists.ts'
import { accentOf, arrange, knownLabels, LabelName, membersOf, sameLabel, ViewId, viewTitled } from '../model.ts'
import type { LabelSort, Sort, Spark, View, ViewSort } from '../model.ts'
import { finds, meant } from '../search.ts'
import { browserKeyValue } from '../store.ts'
import { $$, el, html, icon, selectAll } from '../ui/dom.ts'
import { Dropdown, part } from '../ui/dropdown.ts'
import type { Choice } from '../ui/dropdown.ts'
import { closedByKey } from '../ui/editable.ts'
import { nameField } from '../ui/namefield.ts'
import * as z from 'zod/mini'
import { rememberView } from './back.ts'
import { dragRow, lent, sideAt } from './dragging.ts'
import { showsIcons, showsResult } from './look.ts'
import { renderGoing, renderSelection, unmarkUnseen, viewRows } from './marking.ts'
import { openView, setLabelListSort, setLabelSort, setSort, setViewSort, viewReveal } from './sparks.ts'
import { activeView, isOwn, listing, lists, markedLabels, markedViews, pageLabel, searching, selection, state, store, viewIdOf } from './state.ts'
import { emptyOnes, tiledViews } from './tiles.ts'
import { renameViewTo } from './views.ts'

// The sparks of a label have no order of their own; one sort for all labels.
const LABEL_SORT_CHOICES: Choice<LabelSort>[] = [
  { value: 'date', label: 'Date added' },
  { value: 'name', label: 'Name' },
  { value: 'address', label: 'URL' }
]
const SORT_CHOICES: Choice<Sort>[] = [{ value: 'manual', label: 'Custom' }, ...LABEL_SORT_CHOICES]
export const sparksOf = (view: View): Spark[] => lists.arranged(store.doc, view, state.offline.urls)

// Of the views in the sidebar, and of the labels.
const LIST_SORT_CHOICES: Choice<ViewSort>[] = [
  { value: 'manual', label: 'Custom' },
  { value: 'date', label: 'Date added' },
  { value: 'name', label: 'Name' }
]

// The doc as shown: with the filter being edited in place of the stored one.
export function shownDoc(): { views: View[]; sparks: Spark[] } {
  const { views, sparks } = store.doc
  const draft = state.draftFilter
  return { views: draft ? views.map((view) => (view.id === draft.view ? { ...view, rule: draft.rule } : view)) : views, sparks }
}

const entriesNav = html('#entries')
// Each list keeps where it was scrolled to, for a new tab too.
export const ListScroll = z.catch(z.object({ views: z.number(), labels: z.number() }), { views: 0, labels: 0 })
let drawnSide: Side | null = null
let scrollSaver = 0

export function renderViews(): void {
  const shelf = shownDoc()
  followSide()
  const { builtIn, own, labels } = listing(shelf.views)
  const row = (view: View): HTMLElement => viewItem(view, sparkCount(view, shelf))
  const listed = state.side === 'labels' ? labels : own
  const focused = sideSwitch.contains(document.activeElement) ? document.activeElement : null
  const focusedRow = focused ? undefined : viewRows().find((each) => each === document.activeElement || each.querySelector('.Name') === document.activeElement)
  const focusedId = focusedRow ? viewIdOf(focusedRow) : null
  for (const button of $$('button', HTMLButtonElement, sideSwitch)) button.setAttribute('aria-pressed', String(button.dataset['side'] === state.side))
  // the row held stays in the page, out of sight: gone from it, the browser would end the drag
  const held = dragRow && !listed.some((view) => dragRow && view.id === viewIdOf(dragRow)) ? [dragRow] : []
  const was = listNav.scrollTop
  if (drawnSide !== null) state.listScroll[drawnSide] = was
  const flipped = drawnSide !== state.side
  drawnSide = state.side
  listNav.replaceChildren(sideSwitch, ...listed.map(row), ...held)
  entriesNav.replaceChildren(...builtIn.map(row))
  entriesNav.hidden = !builtIn.length
  listNav.scrollTop = flipped ? state.listScroll[state.side] : was
  if (dragRow) dragRow.hidden = lent !== null
  if (focused instanceof HTMLElement) focused.focus()
  if (focusedId !== null) {
    const again = viewRows().find((each) => viewIdOf(each) === focusedId)
    ;(again?.tabIndex === 0 ? again : again?.querySelector<HTMLElement>('.Name'))?.focus({ preventScroll: true })
  }
  newButton.title = state.side === 'labels' ? 'Add label' : 'Add view'
  newButton.setAttribute('aria-label', newButton.title)
  listNav.setAttribute('aria-label', state.side === 'labels' ? 'Labels' : 'Views')
  renderPick(builtIn, own, labels)
  const isFound = searching() // by name, whatever is open behind the search
  const sparksPart = isLabelId(state.active)
    ? part('Sparks', LABEL_SORT_CHOICES, isFound ? 'name' : store.doc.prefs.labelSort, setLabelSort)
    : part('Sparks', SORT_CHOICES, isFound || isListedId(state.active) ? 'name' : (activeView()?.sort ?? 'manual'), setSort)
  const { labelListSort, viewSort } = store.doc.prefs
  sortPick.setParts([
    { ...sparksPart, isOff: isFound },
    part('Views', LIST_SORT_CHOICES, viewSort, setViewSort),
    part('Labels', LIST_SORT_CHOICES, labelListSort, setLabelListSort) // both, whichever is listed
  ])
  sortPick.disabled = isListedId(state.active) && !isLabelId(state.active) // always by name
  renderGoing()
  viewReveal.redraw()
}

// The selector of the read-only window. What's there to tidy up is listed only while it's open.
function renderPick(builtIn: readonly View[], own: readonly View[], labels: readonly View[]): void {
  const choices = (views: readonly View[]): Choice<ViewId>[] => views.map((view) => ({ value: view.id, label: view.title }))
  const kept = builtIn.filter((view) => !isToTidy(view) || view.id === state.active)
  viewPick.setParts([
    part('Views', choices([...kept, ...own]), state.active, openView),
    ...(labels.length ? [part('Labels', choices(labels), state.active, openView)] : [])
  ])
  const open = activeView()
  if (open) viewPick.lead = iconOfView(open)
}

export function chipStyle(label: LabelName): string {
  if (store.doc.prefs.labelColor !== 'colorful') return ''
  const color = labelColor(label.toLowerCase(), accentOf(store.doc.prefs))
  return `--chip: ${color}; --on-chip: ${textOn(color)}`
}

export const labelChip = (label: LabelName): HTMLElement => el('span', { class: 'Chip', 'data-label': label, style: chipStyle(label), title: label }, label)

// Not a link, so Firefox's context menu shows no link items for views. The name is the row's button;
// the row itself is no button, as it holds the field to rename the view in Edit.
function viewItem(view: View, count: number | null): HTMLElement {
  if (view.kind !== 'normal') return builtInItem(view, count)
  const isActive = view.id === state.active && !searching()
  const input = nameField(view.title, isLabelId(view.id) ? 'Label name' : 'View name', (name) => {
    if (!name) input.value = view.title
    void (name ? renameViewTo(view.id, name) : Promise.resolve(view.id)).then((id) => {
      if (isByKey()) focusView(id)
    })
  })
  const isByKey = closedByKey(input)
  input.tabIndex = -1
  return el(
    'div',
    {
      class: `Row${isActive ? ' Row--active' : ''}${isMarkedRow(view) ? ' Row--marked' : ''}`,
      'data-id': view.id,
      'data-kind': view.kind,
      // in Edit the row is what the keyboard goes to: Enter opens it, or renames the open one, Space marks it
      ...(state.editing ? { tabindex: 0, role: 'group', 'aria-label': view.title, 'aria-description': isMarkedRow(view) ? 'Selected' : '' } : {})
    },
    el('span', { class: 'Handle', draggable: true }, icon('grip')),
    el('span', { class: 'Row__icon', 'aria-hidden': 'true' }),
    el('button', { type: 'button', class: 'Name', ...(isActive ? { 'aria-current': 'true' } : {}) }, view.title),
    input,
    el('small', {}, String(count))
  )
}

// All, Duplicates, Empty, Offline, Unlabeled: to show or hide in the settings, nothing else to change.
function builtInItem(view: View, count: number | null): HTMLElement {
  const isActive = view.id === state.active && (!searching() || showsResult())
  return el(
    'div',
    { class: `Row Row--fixed${isActive ? ' Row--active' : ''}`, 'data-id': view.id, 'data-kind': view.kind },
    el('span', { class: 'Row__icon', 'aria-hidden': 'true' }, icon(iconOfView(view))),
    el(
      'button',
      { type: 'button', class: 'Name', ...(isActive ? { 'aria-current': 'true' } : {}), ...(showsIcons() ? { title: view.title } : {}) },
      view.title
    ),
    count !== null && el('small', {}, String(count))
  )
}

export const isMarkedRow = (view: View): boolean =>
  isLabelId(view.id) ? [...markedLabels].some((name) => sameLabel(name, view.title)) : markedViews.has(view.id)

// How many a label or a built-in entry lists; duplicates by group, offline only once checked.
const sparkCount = (view: View, shelf: ReturnType<typeof shownDoc>): number | null => (isListedId(view.id) ? listedCount(view) : membersOf(shelf, view).length)
function listedCount(view: View): number | null {
  const entry = entryOf(view.id)
  if (entry === 'offline' && !state.offline.checked) return null
  if (entry === 'empty') return emptyOnes().length
  return entry === 'duplicates' ? lists.of(store.doc).similar.length : lists.sparks(store.doc, view, state.offline.urls).length
}

// Which list is below the built-in entries.
const sideButton = (to: Side, text: string): HTMLElement => el('button', { type: 'button', 'data-side': to }, icon(to === 'views' ? 'sidebar' : 'tag'), text)
export const sideSwitch = el(
  'div',
  { class: 'Segmented Side', role: 'group', 'aria-label': 'List' },
  sideButton('views', 'Views'),
  sideButton('labels', 'Labels')
)

// The other list: what's marked in the one that goes isn't marked any more, unless the page shows it.
export function setSide(next: Side): void {
  if (state.side === next) return
  state.side = next
  unmarkUnseen([...selection], tiledViews())
}

// The list goes to where the view just opened is.
function followSide(): void {
  if (state.active === state.sidedFor) return
  state.sidedFor = state.active
  if (isLabelId(state.active)) setSide('labels')
  else if (isOwn(activeView())) setSide('views')
}

// The page goes along where the other list has the same name; else only the list changes.
function flipTo(next: Side): void {
  if (state.side === next) return
  const label = searching() ? null : pageLabel()
  setSide(next)
  state.sidedFor = state.active
  const same = label === null ? undefined : next === 'labels' ? lists.label(store.doc, label) : viewTitled(store.doc.views, label)
  if (same) {
    openView(same.id, true)
    viewRows()
      .find((row) => viewIdOf(row) === same.id)
      ?.scrollIntoView({ block: 'nearest' })
    return
  }
  rememberView()
  renderViews()
  renderSelection()
}

export function visibleSparks(): Spark[] {
  if (!searching()) {
    const view = activeView()
    if (view && isListedId(view.id)) return sparksOf(view)
    const shelf = shownDoc()
    const shown = view ? shelf.views.find((each) => each.id === view.id) : undefined
    return shown ? arrange(shelf, shown) : store.doc.sparks
  }
  const wanted = meant(state.search, knownLabels(store.doc), state.arrowed)
  return lists.of(store.doc).sparks.filter((spark) => finds(wanted, spark)) // by name, as the view made from it
}

// Views in the rail: rename inline (edit mode), new view

export function focusViewName(id: ViewId): void {
  const input = document.querySelector(`#rows .Row[data-id="${id}"] .NameInput`)
  if (!(input instanceof HTMLInputElement)) return
  selectAll(input)
}

// For the keyboard, which was in the view's field; not when something else has the focus by now.
function focusView(id: ViewId): void {
  const row = viewRows().find((each) => viewIdOf(each) === id)
  if (!row || document.activeElement !== document.body) return
  row.tabIndex = -1
  row.focus({ preventScroll: true, focusVisible: true })
}

export const listNav = html('#rows')
export const grid = html('#sparks')

export const viewPick = new Dropdown(html('#viewPick'), 'View', { lead: 'grid' })
export const sortPick = new Dropdown(html('#viewSort'), 'Sort', { lead: 'sort', named: true })

export const newButton = html('#addRow')

export function setUpSidebar(): void {
  sideSwitch.addEventListener('click', (event) => {
    const to = sideAt(event)
    if (to) flipTo(to)
  })
  // The wheel over it, too: down for Labels, up for Views. It stops at the ends, so one long turn flips once.
  sideSwitch.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || !event.deltaY) return // Ctrl zooms
      event.preventDefault()
      flipTo(event.deltaY > 0 ? 'labels' : 'views')
    },
    { passive: false }
  )
  // The view list, the Edit panel and every dialog show when they scroll on; the view list without
  // the chevron: always in sight, it would keep nudging.
  listNav.addEventListener('scroll', () => {
    if (drawnSide === null || lent) return
    state.listScroll[drawnSide] = listNav.scrollTop
    clearTimeout(scrollSaver)
    scrollSaver = window.setTimeout(() => {
      const next = JSON.stringify(state.listScroll)
      if (next === state.savedScroll) return
      state.savedScroll = next
      void browserKeyValue.set({ listScroll: state.listScroll })
    }, 200)
  })
}
