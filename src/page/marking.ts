// Marking sparks, views and labels in Edit, and the buttons for what is marked.

import { barButtons, going, mainButton, removedLabel } from '../held.ts'
import type { MainButton, Page } from '../held.ts'
import { entryOf, isLabelId } from '../lists.ts'
import { asMarks, nothingElse } from '../marks.ts'
import type { Marks } from '../marks.ts'
import { sameLabel, ViewId } from '../model.ts'
import type { SparkId, View } from '../model.ts'
import { $, $$, html } from '../ui/dom.ts'
import { dropHints } from '../ui/modal.ts'
import { partsOf, plainText, userText } from '../ui/usertext.ts'
import type { Sentence } from '../ui/usertext.ts'
import { bar, barActions } from './bar.ts'
import { renderHistory, setDone } from './done.ts'
import { applyPrefs } from './look.ts'
import { isMarkedRow, renderViews, visibleSparks } from './sidebar.ts'
import { openView } from './sparks.ts'
import { showSiteAccess } from './start.ts'
import {
  activeView,
  isOnEntry,
  listing,
  lists,
  markedLabels,
  markedViews,
  searching,
  selection,
  selectionTrail,
  sparkIdOf,
  state,
  store,
  viewById,
  viewIdOf
} from './state.ts'
import { emptyOnes, renderSparks, tiledViews, viewTiles } from './tiles.ts'

export const tiles = (): HTMLElement[] => $$('#sparks .Spark[data-id]', HTMLElement)
export const viewRows = (): HTMLElement[] => $$('.Rail .Row', HTMLElement)

export function renderSelection(): void {
  for (const tile of tiles()) {
    const id = sparkIdOf(tile)
    tile.classList.toggle('Spark--selected', id !== null && selection.has(id))
    tile.setAttribute('aria-description', id !== null && selection.has(id) ? 'Selected' : '')
  }
  for (const tile of viewTiles()) {
    const view = viewById(viewIdOf(tile))
    const isMarked = view !== undefined && isMarkedRow(view)
    tile.classList.toggle('Spark--selected', isMarked)
    tile.setAttribute('aria-description', isMarked ? 'Selected' : '')
  }
  for (const row of viewRows()) {
    const view = viewById(viewIdOf(row))
    row.classList.toggle('Row--marked', view !== undefined && isMarkedRow(view))
    if (state.editing) row.setAttribute('aria-description', view !== undefined && isMarkedRow(view) ? 'Selected' : '')
  }
  renderBar()
  renderHistory()
}

export const marks = (): Marks => ({ sparks: [...selection], views: [...markedViews], labels: [...markedLabels] })
export const markCount = (): number => selection.size + markedViews.size + markedLabels.size

// What held.ts decides from: what Delete, Merge and the other buttons act on.
export function heldPage(): Page {
  return {
    doc: store.doc,
    similar: lists.of(store.doc).similar,
    marks: marks(),
    dragged: state.drag?.held ?? null,
    editing: state.editing,
    searching: searching(),
    side: state.side,
    open: activeView(),
    entry: searching() ? undefined : entryOf(state.active),
    spent: state.spent
  }
}

// The button beside the search, as it is now.
export function besideButton(page: Page): MainButton {
  const shown = isOnEntry('empty') ? emptyOnes().length : isOnEntry('unlabeled') ? visibleSparks().length : 0
  return mainButton(page, { shown, checking: state.checking !== null })
}

// The row at the bottom. Its buttons have fixed places and widths: marks and drags only change their
// look, Check turns into Cancel while it runs. Which ones there are depends on the page alone.
export function renderBar(): void {
  const page = heldPage()
  const label = removedLabel(page)
  setText(bar['remove-from-view'], label === null ? 'Remove' : ['Remove from ', userText(label)])
  const looks = barButtons(page)
  for (const action of barActions) {
    const button = bar[action]
    const { isHidden, isArmed, takes } = looks[action]
    button.hidden = isHidden
    button.classList.toggle('BarButton--armed', isArmed)
    button.setAttribute('aria-disabled', String(!isArmed)) // not disabled: a click says what to do first
    button.classList.toggle('BarButton--takes', takes)
  }
  const viewButton = $('#viewFilter', HTMLButtonElement)
  const { text, symbol, isOff, isHidden, takes } = besideButton(page)
  viewButton.hidden = isHidden
  viewButton.classList.toggle('BarButton--takes', takes)
  viewButton.disabled = isOff // off, it gets no drag events
  html('span', viewButton).textContent = text
  viewButton.title = text // where it's narrow the icon stands alone
  viewButton.setAttribute('aria-label', text)
  viewButton.querySelector('use')?.setAttribute('href', symbol)
  renderGoing()
}

// The row shows icons only where it's narrow: the words are the tooltip then.
function setText(button: HTMLElement, sentence: Sentence): void {
  const text = plainText(sentence)
  html('span', button).replaceChildren(...partsOf(sentence))
  button.title = text
  button.setAttribute('aria-label', text)
}

// What Delete and Merge would take away: dimmed while one of them is pointed at or dragged over.
export function renderGoing(): void {
  const { deleted, merged } = going(heldPage())
  const sparks = new Set(deleted.sparks)
  for (const row of [...viewRows(), ...viewTiles()]) {
    const view = viewById(viewIdOf(row))
    const isAmong = ({ views, labels }: Marks): boolean =>
      view !== undefined && (isLabelId(view.id) ? labels.some((name) => sameLabel(name, view.title)) : views.includes(view.id))
    row.classList.toggle('Goes', isAmong(merged))
    row.classList.toggle('Doomed', isAmong(deleted))
  }
  for (const tile of tiles()) {
    const id = sparkIdOf(tile)
    tile.classList.toggle('Doomed', id !== null && sparks.has(id))
  }
}

export function setMarks({ sparks, views, labels }: Marks): void {
  selection.clear()
  markedViews.clear()
  markedLabels.clear()
  sparks.forEach((id) => selection.add(id))
  views.forEach((id) => markedViews.add(id))
  labels.forEach((name) => markedLabels.add(name))
  if (markCount()) {
    setDone('')
    dropHints()
  }
  if (!selection.size) state.lastSelected = -1
  renderSelection()
}

export const clearMarks = (): void => {
  setMarks(nothingElse({}))
}

// For good: Undo doesn't mark them again.
export function unmarkAll(): void {
  selectionTrail.clear()
  if (markCount()) clearMarks()
}

// Only what's in sight is marked: Delete never takes away what can't be seen.
export function unmarkUnseen(sparks: readonly SparkId[], tiled: readonly View[]): void {
  if (!markCount() || state.draftFilter) return
  const seen = new Set(sparks)
  const onPage = asMarks(tiled.filter(isMarkedRow))
  const left: Marks = {
    sparks: [...selection].filter((id) => seen.has(id)),
    views: state.side === 'views' ? [...markedViews] : onPage.views,
    labels: state.side === 'labels' ? [...markedLabels] : onPage.labels
  }
  if (left.sparks.length + left.views.length + left.labels.length === markCount()) return
  selectionTrail.clear()
  setMarks(left)
}

// The user's own changes: these can be undone. These are marked then, and nothing else.
export function changeMarks(some: Partial<Marks>): void {
  const { sparks, views, labels } = nothingElse(some)
  const next = { sparks: [...new Set(sparks)], views: [...new Set(views)], labels: [...new Set(labels)] }
  selectionTrail.record(marks(), next)
  setMarks(next)
}

// One kind: what's marked of the others stays, so all can go at once.
export function markAlso(some: Partial<Marks>): void {
  changeMarks({ ...marks(), ...some })
}

// A click on a marked one always takes its mark away; Shift marks a range.
export function toggleTile(tile: HTMLElement, range: boolean): void {
  const all = tiles()
  const index = all.indexOf(tile)
  const id = sparkIdOf(tile)
  if (id === null) return
  const ids = new Set(selection)
  if (!ids.delete(id)) {
    const from = range && state.lastSelected >= 0 ? state.lastSelected : index
    for (const item of all.slice(Math.min(from, index), Math.max(from, index) + 1)) ids.add(sparkIdOf(item) ?? id)
  }
  markAlso({ sparks: [...ids] })
  state.lastSelected = index
}

// A view or label on the page: a click marks as on a spark, Shift marks a range.
let lastViewTile: ViewId | null = null
export function toggleViewTile(view: View, range: boolean): void {
  const all = tiledViews()
  const [from, to] = [lastViewTile, view.id].map((id) => all.findIndex((each) => each.id === id))
  lastViewTile = view.id
  if (!range || from === undefined || to === undefined || from < 0 || isMarkedRow(view)) {
    toggleRow(view)
    return
  }
  const also = asMarks(all.slice(Math.min(from, to), Math.max(from, to) + 1))
  markAlso({ views: [...markedViews, ...also.views], labels: [...markedLabels, ...also.labels] })
}

// In Edit, Ctrl marks a view of the user's own, Shift all from the last one marked. As in a file
// manager, the open one counts as marked first. A click on a marked one takes its mark away; on
// any other it opens the view.
export function clickView(view: View, event: MouseEvent): void {
  if (isLabelId(view.id)) {
    clickLabel(view, event)
    return
  }
  if (markedViews.has(view.id)) {
    markAlso({ views: [...markedViews].filter((id) => id !== view.id) })
    return
  }
  if (!state.editing || !withMarkKey(event) || view.kind !== 'normal') {
    openView(view.id)
    return
  }
  const { own } = listing(store.doc.views)
  const ids = own.map((each) => each.id)
  const before = markCount() ? [...markedViews] : ids.filter((id) => id === state.active)
  const [from, to] = [ids.indexOf(before.at(-1) ?? view.id), ids.indexOf(view.id)]
  markAlso({ views: [...before, ...(event.shiftKey ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [view.id])] })
}

// As a view.
function clickLabel(view: View, event: MouseEvent): void {
  if (isMarkedRow(view)) {
    markAlso({ labels: [...markedLabels].filter((name) => !sameLabel(name, view.title)) })
    return
  }
  if (!state.editing || !withMarkKey(event)) {
    openView(view.id)
    return
  }
  const names = lists.of(store.doc).labels.map((each) => each.title)
  const before = markCount() ? [...markedLabels] : names.filter((name) => isLabelId(state.active) && name === activeView()?.title)
  const [from, to] = [names.indexOf(before.at(-1) ?? view.title), names.indexOf(view.title)]
  markAlso({ labels: [...before, ...(event.shiftKey ? names.slice(Math.min(from, to), Math.max(from, to) + 1) : [view.title])] })
}

// By key: this one's mark alone.
export function toggleRow(view: View): void {
  if (isLabelId(view.id)) {
    const left = [...markedLabels].filter((name) => !sameLabel(name, view.title))
    markAlso({ labels: isMarkedRow(view) ? left : [...left, view.title] })
  } else markAlso({ views: isMarkedRow(view) ? [...markedViews].filter((id) => id !== view.id) : [...markedViews, view.id] })
}

export const withMarkKey = (event: MouseEvent): boolean => event.ctrlKey || event.metaKey || event.shiftKey

export function setEditing(on: boolean): void {
  state.editing = on
  document.body.classList.toggle('editing', on)
  const toggle = html('#editToggle')
  toggle.setAttribute('aria-pressed', String(on))
  html('span', toggle).textContent = on ? 'Done' : 'Edit'
  dropHints()
  if (!on) {
    state.hasChanged = false
    setDone('')
    selectionTrail.clear()
    clearMarks()
  } else void showSiteAccess()
  applyPrefs()
  renderViews()
  void renderSparks()
}
