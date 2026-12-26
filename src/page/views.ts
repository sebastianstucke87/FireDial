// Views and labels made and named: from a search, from labels, by name.

import { labelsHeld } from '../held.ts'
import { isLabelId } from '../lists.ts'
import {
  addLabels,
  addTo,
  allocView,
  keepLabels,
  knownLabels,
  LabelName,
  nameTyped,
  nextViewName,
  renameLabel,
  renameView,
  filterFor,
  sameLabel,
  ViewId,
  viewTitled
} from '../model.ts'
import type { Filter, SparkId } from '../model.ts'
import { hasLabel, inOrder, meant, nameOf, newLabel, noSearch, toFilter } from '../search.ts'
import { el } from '../ui/dom.ts'
import { editable } from '../ui/editable.ts'
import { change } from './changes.ts'
import { tell } from './done.ts'
import { clearMarks, heldPage, viewRows } from './marking.ts'
import { clearSearch } from './searchbox.ts'
import { newButton, renderViews, setSide, visibleSparks } from './sidebar.ts'
import { openView, revealViews } from './sparks.ts'
import { lists, searching, selection, state, store, viewById, viewIdOf } from './state.ts'

// A new view called this gets the sparks. It lights up, and opens if opens says so. Its id. rule: what it
// shows besides.
export async function nameView(text: string, sparks: readonly SparkId[], opens: boolean, rule?: Filter): Promise<ViewId | undefined> {
  const ids = new Set(sparks)
  let id: ViewId | undefined
  const isSaved = await change((doc) => {
    const view = allocView(doc, text)
    if (rule) view.rule = filterFor(view.title, rule)
    addTo(
      doc.sparks.filter((spark) => ids.has(spark.id)),
      view
    )
    id = view.id
    return opens ? view.id : undefined
  })
  if (!isSaved || id === undefined) return undefined
  if (ids.size) clearMarks()
  revealViews([id])
  return id
}

// A label that gets the name of another becomes one with it: only Undo tells the two apart again.
export function tellLabelsMerged(before: readonly LabelName[], from: LabelName, to: string): void {
  if (sameLabel(from, to) || !hasLabel(before, from) || !hasLabel(before, to)) return
  if (!hasLabel(knownLabels(store.doc), from)) tell('Labels merged')
}

export async function renameViewTo(id: ViewId, text: string): Promise<ViewId> {
  if (isLabelId(id)) return renameLabelTo(id, text)
  const from = viewById(id)?.title
  if (from === undefined) return id
  const joins = naming?.id === id ? naming.revision : undefined
  const before = knownLabels(store.doc)
  const isSaved = await change(
    (doc) => {
      const view = doc.views.find((item) => item.id === id)
      if (view) renameView(doc, view, text)
      return undefined
    },
    { gone: [from], ...(joins === undefined ? {} : { joins }) }
  )
  if (!isSaved) return id
  revealViews([id])
  tellLabelsMerged(before, from, text)
  return id
}

async function renameLabelTo(id: ViewId, text: string): Promise<ViewId> {
  const from = viewById(id)?.title
  if (from === undefined) return id
  const before = knownLabels(store.doc)
  let to: LabelName | undefined
  await change(
    (doc) => {
      const name = renameLabel(doc, from, text)
      to = name
      return id === state.active ? lists.idOf(name) : undefined
    },
    { gone: [from] }
  )
  if (to === undefined) return id
  revealViews([lists.idOf(to)])
  tellLabelsMerged(before, from, to)
  return lists.idOf(to)
}

// A label without a spark, or with those dropped on the +.
async function nameLabel(text: string, sparks: readonly SparkId[]): Promise<void> {
  const ids = new Set(sparks)
  let named: LabelName | undefined
  await change((doc) => {
    const typed = nameTyped(text)
    const name = knownLabels(doc).find((label) => sameLabel(label, typed)) ?? typed
    addLabels(
      doc.sparks.filter((spark) => ids.has(spark.id)),
      [name]
    )
    keepLabels(doc, [name])
    named = name
    return undefined
  })
  if (named === undefined) return
  if (ids.size) clearMarks()
  else openView(lists.idOf(named))
  revealViews([lists.idOf(named)])
}

// A search becomes a view at once: named by itself, opened, lit up, its name ready to type over.
export async function viewFromSearch(): Promise<void> {
  // a label typed counts, there or not: Enter would take it
  const known = knownLabels(store.doc)
  const typed = newLabel(state.search.text, known)
  const from = meant(state.search, typed ? [...known, typed] : known, state.arrowed)
  const wanted = nameOf(from) || nextViewName(store.doc.views)
  // For one label only, it's that label's own view, called as the label is: nothing to type. Any other
  // name isn't a label's, or the view would show the sparks of that one too.
  const [only] = from.include
  const there = !from.among && only !== undefined && sameLabel(only, wanted) ? viewTitled(store.doc.views, wanted) : undefined
  if (there) {
    openView(there.id)
    revealViews([there.id])
    return
  }
  const isLabelOnly = !from.among && only !== undefined && sameLabel(only, wanted) && !viewTitled(store.doc.views, wanted)
  const taken = (name: string): boolean =>
    viewTitled(store.doc.views, name) !== undefined || (!isLabelOnly && knownLabels(store.doc).some((label) => sameLabel(label, name)))
  let name = wanted
  for (let count = 2; taken(name); count++) name = `${wanted} ${count}`
  const { order } = inOrder(from, state.searchOrder)
  // these sparks have nothing in common a filter could ask for: they become the view's own
  const own = from.among ? visibleSparks().map((spark) => spark.id) : []
  state.leaving = { search: state.search, order: state.searchOrder }
  clearSearch(false)
  const id = await nameView(name, own, true, from.among ? undefined : { ...toFilter(from), order })
  if (id !== undefined && !isLabelOnly) nameNow(id, true)
}

// One view with all of these. A single label's is its own view; when there's one already, it opens.
export async function viewFromLabels(labels: readonly LabelName[], sparks: readonly SparkId[] = []): Promise<void> {
  const [only] = labels
  if (only !== undefined && labels.length === 1 && !sparks.length) {
    const there = viewTitled(store.doc.views, only)
    if (there) {
      openView(there.id)
      revealViews([there.id])
    } else await nameView(only, [], true)
    clearMarks()
    return
  }
  const wanted = nameOf({ ...noSearch(), include: [...labels] }) || nextViewName(store.doc.views)
  const taken = (name: string): boolean => viewTitled(store.doc.views, name) !== undefined || knownLabels(store.doc).some((label) => sameLabel(label, name))
  let name = wanted
  for (let count = 2; taken(name); count++) name = `${wanted} ${count}`
  const id = await nameView(name, sparks, true, { all: false, include: [...labels], exclude: [], words: [], order: [] })
  clearMarks()
  if (id !== undefined) nameNow(id, true)
}

export function addView(): void {
  if (searching()) void viewFromSearch()
  else void viewFromLabels(labelsHeld(heldPage()), [...selection])
}

// The view just added, while its name is typed: naming it is one to undo with adding it.
let naming: { id: ViewId; revision: number } | undefined

// Outside Edit too: the row shows its field until it's left.
export function nameNow(id: ViewId, isNew = false): void {
  const row = viewRows().find((each) => viewIdOf(each) === id)
  const input = row?.querySelector('.NameInput')
  if (!row || !(input instanceof HTMLInputElement)) return
  row.classList.add('Group--naming')
  input.addEventListener(
    'blur',
    () => {
      row.classList.remove('Group--naming')
      naming = undefined
    },
    { once: true }
  )
  row.scrollIntoView({ block: 'nearest' })
  input.focus()
  input.setSelectionRange(0, input.value.length, 'backward') // a long name shows its start
  if (isNew) naming = { id, revision: store.revision } // after the focus: leaving another field clears it
}

// All a label has to edit is its name: that's done in its row, also when it's found by a search.
export function editLabel(id: ViewId): void {
  setSide('labels')
  renderViews()
  nameNow(id)
}

// The + asks for a name. The sparks dropped on it get the view or the label; the page stays as it is
// then. Without any, the new one opens.
export function askNewName(sparks: readonly SparkId[] = []): void {
  if (!newButton.isConnected) return
  const to = state.side // as it is now: a drop on the + of the list lent gives it back
  const input = el('input', {
    class: 'NewGroupInput',
    placeholder: to === 'labels' ? 'Add label' : 'Add view', // which list it's for
    'aria-label': to === 'labels' ? 'Label name' : 'View name'
  })
  newButton.replaceWith(input)
  input.focus()
  editable(
    input,
    () => {
      input.replaceWith(newButton)
      if (!input.value.trim()) return
      if (to === 'labels') void nameLabel(input.value, sparks)
      else void nameView(input.value, sparks, !sparks.length)
    },
    () => {
      input.value = ''
    }
  )
}
