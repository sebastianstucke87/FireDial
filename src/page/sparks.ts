// Changes to sparks, views and labels: deleted, merged, labeled, named, sorted.

import { changedBy, leftOut, newIn, NO_SPARKS, takesSparks } from '../drops.ts'
import { removedLabel, toMerge, viewsToDelete } from '../held.ts'
import { isLabelId, isListedId } from '../lists.ts'
import type { Marks } from '../marks.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  deleteLabels,
  deleteView,
  findByAddress,
  includeLabels,
  joinLabels,
  joinViews,
  keepLabels,
  knownLabels,
  LabelName,
  LIMITS,
  membersOf,
  mergeSparks,
  moveInView,
  moveLabels,
  moveViews,
  nameTyped,
  normalizeUrl,
  plural,
  removeFrom,
  removeLabels,
  renameLabel,
  renameView,
  ruleFor,
  sameLabel,
  toLabel,
  toSparkUrl,
  ViewId
} from '../model.ts'
import type { LabelSort, Rule, Sort, Spark, SparkId, View, ViewSort } from '../model.ts'
import { deletedText, mergedText, mergeQuestion, viewsMergedText } from '../said.ts'
import { hasLabel, noSearch } from '../search.ts'
import { Reveal } from '../ui/reveal.ts'
import { enterView, rememberView } from './back.ts'
import { main } from './box.ts'
import { change, findView, keptView } from './changes.ts'
import { setDone, tell } from './done.ts'
import { clearMarks, heldPage, tiles, unmarkAll, viewRows } from './marking.ts'
import { changePrefs } from './options.ts'
import { askDeleteViews } from './questions.ts'
import { clearSearch, searchFor, searchInput } from './searchbox.ts'
import { groupsNav } from './sidebar.ts'
import { askIconAccess, findIcons } from './siteicons.ts'
import { confirm } from './start.ts'
import {
  activeView,
  firstViewId,
  isOwn,
  listing,
  lists,
  notify,
  REVEAL_TIME,
  sparkById,
  sparkIdOf,
  state,
  store,
  titleFromUrl,
  viewById,
  viewIdOf
} from './state.ts'
import { render, renderSparks } from './tiles.ts'
import { naming } from './views.ts'

// Why a URL can't be saved, in words; null when it can.
export function urlProblem(text: string): string | null {
  if (!text.trim()) return 'Add a URL'
  const url = normalizeUrl(text)
  if (!toSparkUrl(url)) return `URLs can't be over ${LIMITS.url} characters`
  // Chrome takes a space in the host and writes it as %20
  return URL.canParse(url) && !new URL(url).hostname.includes('%') ? null : 'Not a URL'
}

// While the URL was typed, another tab or a sync may have changed the label: the open view gives the
// one it has now, and one that's gone doesn't come back.
export async function addSparkFromUrl(text: string, label: LabelName | null): Promise<void> {
  const url = toSparkUrl(normalizeUrl(text))
  if (!url) {
    notify('Not added: the URL is too long')
    return renderSparks()
  }
  const open = isOwn(activeView()) ? keptView(state.active) : null
  let known: SparkId | undefined // merging duplicates: the spark with this address, which keeps its name
  let added: SparkId | undefined
  let gone: LabelName | undefined
  await change(
    (doc) => {
      known = doc.prefs.mergeDuplicates ? findByAddress(doc.sparks, url)?.id : undefined
      const spark = allocSpark(doc, { title: toLabel(titleFromUrl(url)), url, thumb: null })
      const view = open && findView(open, doc.views)
      const now = knownLabels(doc).find((each) => label !== null && sameLabel(each, label))
      if (view) addTo([spark], view)
      else if (now !== undefined) addLabels([spark], [now])
      gone = spark.labels.length ? undefined : (label ?? undefined)
      added = spark.id
      return undefined
    },
    { keep: () => known }
  )
  const id = known ?? added
  const spark = sparkById(id ?? null)
  const view = open && findView(open, store.doc.views)
  if (gone !== undefined && spark) notify('Added without a label')
  else if (spark && view) {
    const left = leftOut([spark], view)
    if (left) notify(left)
  }
  if (known !== undefined) revealSpark(known)
}

// All deleting ends here: what's marked, or the one item from a menu or the trash. Views ask
// whether their sparks go too; the built-in ones stay. Neither takes the other along.
export async function deleteItems(held: Marks): Promise<void> {
  const doomed = viewsToDelete(store, held)
  let withSparks = false
  if (doomed.length) {
    const answer = await askDeleteViews(doomed, held.labels.length, held.sparks)
    if (!answer) return
    withSparks = answer === 'sparks'
  }
  const sparks = new Set(held.sparks)
  const count = { sparks: 0, views: 0 }
  const isSaved = await change(
    (doc) => {
      const before = { sparks: doc.sparks.length, views: doc.views.length }
      // a sync may have given the views other ids while the dialog was open
      for (const view of doomed.flatMap((each) => findView(each, doc.views) ?? [])) deleteView(doc, view, withSparks)
      doc.sparks = doc.sparks.filter((spark) => !sparks.has(spark.id))
      count.sparks = before.sparks - doc.sparks.length
      count.views = before.views - doc.views.length
      if (held.labels.length) deleteLabels(doc, held.labels)
      return undefined
    },
    { gone: held.labels }
  )
  if (!isSaved) return
  const text = deletedText({ ...count, labels: held.labels.length })
  if (text !== null) tell(text)
}

// Of views and labels the first of what's held stays, of sparks the newest, with what the others have;
// it lights up. Undo brings them back. Views that become one leave the labels alone, labels that become
// one the views.
export async function merge(held: Marks): Promise<void> {
  const what = toMerge(heldPage(), held)
  switch (what?.kind) {
    case 'views':
      await mergeViews(what.views)
      return
    case 'labels':
      await mergeLabels(what.labels)
      return
    case 'sparks':
      await mergeHeldSparks(what.groups, 'Merge')
      return
    default:
      what satisfies null
  }
}

async function mergeViews(views: readonly View[]): Promise<void> {
  const [first] = views
  if (!first) return
  const wasOpen = views.some((view) => view.id === state.active)
  let dropped = 0
  const isSaved = await change((doc) => {
    dropped = joinViews(
      doc,
      views.flatMap(({ id }) => doc.views.find((view) => view.id === id) ?? [])
    )
    return wasOpen ? first.id : undefined
  })
  if (!isSaved) return
  clearMarks()
  revealViews([first.id])
  const text = viewsMergedText(views.length, dropped)
  if (dropped) notify(text)
  else tell(text)
}

async function mergeLabels(labels: readonly LabelName[]): Promise<void> {
  const [first, ...others] = labels
  if (first === undefined) return
  const wasOpen = labels.some((label) => lists.idOf(label) === state.active)
  const isSaved = await change(
    (doc) => {
      joinLabels(doc, others, first)
      return wasOpen ? lists.idOf(first) : undefined
    },
    { gone: others }
  )
  if (!isSaved) return
  clearMarks()
  revealViews([lists.idOf(first)])
  tell(mergedText(labels.length))
}

export async function mergeHeldSparks(held: readonly SparkId[][], title: string): Promise<void> {
  if (!held.length) return
  const text = mergeQuestion(held, store.doc.sparks)
  if (text !== null && !(await confirm.ask({ title, text, button: 'Merge', plain: true }))) return
  // the newest stays, as when duplicates are merged by themselves
  const groups = held.map((group) => group.toSorted((a, b) => b - a))
  const isSaved = await change((doc) => {
    for (const group of groups) mergeSparks(doc, group)
    return undefined
  })
  clearMarks()
  if (!isSaved) return
  const count = groups.flat().length
  const kept = groups.flatMap(([id]) => sparkById(id ?? null) ?? [])
  const ids = kept.map((spark) => spark.id)
  const [first] = kept
  // one that's still like another stays where it is; else it's gone from here: a click leads to it
  if (!first || kept.every((spark) => lists.of(store.doc).similar.some((group) => group.includes(spark)))) {
    revealSparks(ids)
    tell(mergedText(count))
    return
  }
  showResult('Merged', kept, mergedText(count, kept.length))
}

// Sparks that are gone from the page by what was done to them. Several stay right here, as a search
// for just them: Add view keeps them. For a single one, a click on the notification leads to it.
export const LABELED = 'Labeled'
function showResult(name: 'Merged' | typeof LABELED, sparks: readonly Spark[], text: string): void {
  const [first] = sparks
  if (!first) return
  if (sparks.length > 1) {
    searchInput.value = ''
    searchFor({ ...noSearch(), among: { name, ids: new Set(sparks.map((spark) => spark.id)) } })
    setDone(text)
    return
  }
  const viewId = viewWith(first)
  notify(text, {
    reveal: { viewId, sparkId: first.id },
    run: () => {
      openView(viewId)
      revealSparks([first.id])
    }
  })
}

export function showLabeled(ids: ReadonlySet<SparkId>): void {
  const sparks = store.doc.sparks.filter((spark) => ids.has(spark.id) && spark.labels.length)
  showResult(LABELED, sparks, `${sparks.length} labeled`)
}

// Where a spark can be seen: All, else a view of the user's own, a label or a built-in entry.
function viewWith(spark: Spark): ViewId {
  const { labels, entries } = lists.of(store.doc)
  const { builtIn, own } = listing(store.doc.views)
  const isIn = (view: View): boolean => (isListedId(view.id) ? lists.sparks(store.doc, view, state.offline.urls) : membersOf(store.doc, view)).includes(spark)
  return [...builtIn.filter((view) => !isListedId(view.id)), ...own, ...labels, ...entries].find(isIn)?.id ?? firstViewId()
}

// A drop on a view adds the sparks to it: they stay where they are too.
export async function addSparksTo(sparks: readonly SparkId[], viewId: ViewId): Promise<void> {
  const view = viewById(viewId)
  if (!takesSparks(view)) {
    notify(NO_SPARKS)
    return
  }
  const ids = new Set(sparks)
  let count = 0
  const isSaved = await change((doc) => {
    const target = isLabelId(viewId) ? view : doc.views.find((each) => each.id === viewId)
    if (!target) return undefined
    const dropped = doc.sparks.filter((spark) => ids.has(spark.id))
    count = changedBy(dropped, target)
    addTo(dropped, target)
    return undefined
  })
  if (!isSaved) return
  const now = isLabelId(viewId) ? undefined : viewById(viewId)
  // those the view's filter leaves out are told instead
  const left =
    now &&
    leftOut(
      store.doc.sparks.filter((spark) => ids.has(spark.id)),
      now
    )
  if (left) notify(left)
  else if (count) tell(`${count} added`)
  else notify('Already added')
}

// Labels dropped on a view: it shows what has them too.
export async function includeIn(viewId: ViewId, labels: readonly LabelName[]): Promise<void> {
  let added: readonly LabelName[] | undefined
  await change((doc) => {
    const view = doc.views.find((each) => each.id === viewId && each.kind === 'normal')
    if (!view) return undefined
    added = newIn(view, labels)
    includeLabels(view, labels)
    return undefined
  })
  clearMarks()
  if (added) {
    revealViews([viewId])
    tell(`${added.length} added`)
  }
}

// Takes the label the page stands for off the sparks.
export async function removeFromPage(sparks: readonly SparkId[]): Promise<void> {
  const label = removedLabel(heldPage())
  if (label === null) return
  const [ids, viewId] = [new Set(sparks), state.active]
  let [changed, stillShown] = [0, 0]
  const isSaved = await change((doc) => {
    const marked = doc.sparks.filter((spark) => ids.has(spark.id))
    const view = doc.views.find((each) => each.id === viewId)
    if (view?.kind === 'normal') ({ changed, stillShown } = removeFrom(view, marked))
    else changed = removeLabels(marked, [label])
    return undefined
  })
  clearMarks()
  if (isSaved) tell(`${changed} removed`)
  if (stillShown) notify(`${plural(stillShown, 'spark')} still shown by the filter`)
}

// The previews go, as one step to undo: the sparks show their site's icon instead.
export async function clearPreviews(sparks: readonly Spark[]): Promise<void> {
  const access = askIconAccess() // first of all: only the click itself may ask
  const ids = new Set(sparks.map((spark) => spark.id))
  let count = 0
  const isSaved = await change((doc) => {
    const cleared = doc.sparks.filter((spark) => ids.has(spark.id) && spark.thumb)
    for (const spark of cleared) spark.thumb = null
    count = cleared.length
    return undefined
  })
  if (isSaved && count) tell(`${count} cleared`)
  await access
  await findIcons(
    store.doc.sparks.filter((spark) => ids.has(spark.id)),
    'all'
  )
}

// Puts the sparks before or after the target spark in the open view's order; without a target, at its end.
export async function reorderSparks(ids: readonly SparkId[], targetId: SparkId | null, after: boolean): Promise<void> {
  const viewId = state.active
  await change((doc) => {
    const view = doc.views.find((each) => each.id === viewId)
    if (view) moveInView(doc, view, ids, targetId, after)
    return undefined
  })
}

// A new view called this gets the sparks. It lights up, and opens if opens says so. Its id. rule: what it
// shows besides.
export async function nameView(text: string, sparks: readonly SparkId[], opens: boolean, rule?: Rule): Promise<ViewId | undefined> {
  const ids = new Set(sparks)
  let id: ViewId | undefined
  const isSaved = await change((doc) => {
    const view = allocView(doc, text)
    if (rule) view.rule = ruleFor(view.title, rule)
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
export async function nameLabel(text: string, sparks: readonly SparkId[]): Promise<void> {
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

export async function reorderLabels(names: readonly LabelName[], target: LabelName, after: boolean): Promise<void> {
  await change((doc) => {
    moveLabels(doc, names, target, after)
    return undefined
  })
}

export async function reorderViews(ids: readonly ViewId[], targetId: ViewId, after: boolean): Promise<void> {
  await change((doc) => {
    moveViews(doc, ids, targetId, after)
    return undefined
  })
}

export function setSort(sort: Sort): void {
  const viewId = state.active
  void change((doc) => {
    const view = doc.views.find((each) => each.id === viewId)
    if (view) view.sort = sort
    return undefined
  })
}

export function setLabelSort(sort: LabelSort): void {
  void changePrefs((prefs) => {
    prefs.labelSort = sort
  })
}

export function setLabelListSort(sort: ViewSort): void {
  void changePrefs((prefs) => {
    prefs.labelListSort = sort
  })
}

export function setViewSort(sort: ViewSort): void {
  void changePrefs((prefs) => {
    prefs.viewSort = sort
  })
}

// Opens a view as a click on it does: without a search. Another page starts with nothing marked, unless
// it's the same in the other list: there what's still in sight stays marked.
export function openView(id: ViewId, keepsMarks = false): void {
  if (id !== state.active && !keepsMarks) unmarkAll()
  enterView(id)
  rememberView()
  clearSearch(false)
  void render()
}

// What just landed lights up: a spark, or a view in the sidebar.
export const sparkReveal = new Reveal(REVEAL_TIME, 'Spark--reveal')
export const viewReveal = new Reveal(REVEAL_TIME)

function revealSparks(ids: readonly SparkId[]): void {
  sparkReveal.show(() => [{ list: main, rows: tiles().filter((tile) => ids.some((id) => sparkIdOf(tile) === id)) }])
}
export const revealSpark = (id: SparkId): void => {
  revealSparks([id])
}

export function revealViews(ids: readonly ViewId[]): void {
  viewReveal.show(() => [{ list: groupsNav, rows: viewRows().filter((row) => ids.some((id) => id === viewIdOf(row))) }])
}
