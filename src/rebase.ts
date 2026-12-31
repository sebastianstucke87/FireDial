// Changes made to a doc, made again on another one: for the sync older versions use, and for the bookmarks.

import { applySide, diff } from './history.ts'
import { isSameList, keptOrder, mergeSpark, mergeView, withSameLabels } from './merge.ts'
import { allocViewId, isSameFilter, keepLabels, knownLabels, LEFT_OUT, makeView, normalViews, sameLabel, SparkId } from './model.ts'
import type { Doc, LabelName, Prefs, View, ViewId } from './model.ts'

// The change from base to local, made again on the newer remote doc. Sparks and views made here
// may have got ids the remote doc gave to others meanwhile: those get new ones, in the order they
// were made, so Date added stays as it was. All is the same one whatever its id. A spark or view
// changed on both sides has both changes (merge.ts). One deleted on one side and changed on the other
// is as it is here: a deletion made here counts, a change made here brings it back.
export function rebase(...docs: [base: Doc, local: Doc, remote: Doc]): Doc {
  const [base, local, remote] = withSameLabels(...docs)
  const doc = structuredClone(remote)
  doc.nextSparkId = Math.max(remote.nextSparkId, local.nextSparkId)
  doc.nextViewId = Math.max(remote.nextViewId, local.nextViewId)
  const sparkIds = new Map<SparkId, SparkId>()
  const viewIds = builtInIds(local, remote)
  if (remote.nextSparkId > base.nextSparkId) {
    for (const id of newIds(base.sparks, local.sparks)) sparkIds.set(id, SparkId.parse(doc.nextSparkId++))
  }
  const newViews = newIds(normalViews(base.views), normalViews(local.views))
  const same = sameNewViews(base, local, remote)
  for (const [id, other] of same) viewIds.set(id, other)
  if (newViews.some((id) => id < remote.nextViewId + LEFT_OUT)) {
    for (const id of newViews) if (!same.has(id)) viewIds.set(id, allocViewId(doc))
  }
  const from = renumber(base, new Map(), builtInIds(base, remote))
  const to = renumber(local, sparkIds, viewIds)
  const step = diff(from, to, null, null)
  if (!step) return doc
  const side = step.after
  // The same view made on both sides: changed is what's not as a new one has it.
  const made = doc.views.filter(({ id }) => [...same.values()].includes(id)).map(({ id, title }) => makeView(id, 'normal', title))
  side.sparks = mergeChanges(side.sparks, from.sparks, doc.sparks, mergeSpark)
  side.views = mergeChanges(side.views, [...from.views, ...made], doc.views, mergeView)
  // Only additions: they go after the remote doc's own, which keeps its order.
  if (keptOrder(idsOf(from.sparks), idsOf(to.sparks))) side.sparkOrder = null
  if (keptOrder(idsOf(from.views), idsOf(to.views))) side.viewOrder = null
  side.labels = rebaseLabels(base, local, remote)
  // Labels only renamed or deleted here: the order the remote doc got meanwhile counts.
  if (!isSameList(base.arranged, remote.arranged) && keptOrder(base.arranged, local.arranged)) side.arranged = null
  side.prefs = rebasePrefs(base, local, remote)
  applySide(doc, side)
  // One that lost its last spark only by what both sides did together is still there.
  keepLabels(doc, knownLabels(local))
  return doc
}

// The changes made here, each with what the remote doc changed of the same one.
function mergeChanges<Item extends { id: number }>(
  changes: readonly { id: Item['id']; value: Item | null }[],
  base: readonly Item[],
  remote: readonly Item[],
  merge: (base: Item, here: Item, there: Item) => Item
): { id: Item['id']; value: Item | null }[] {
  const byId = (items: readonly Item[]): Map<Item['id'], Item> => new Map(items.map((item) => [item.id, item]))
  const [old, other] = [byId(base), byId(remote)]
  return changes.map(({ id, value }) => {
    const [was, is] = [old.get(id), other.get(id)]
    return { id, value: value && was && is ? merge(was, value, is) : value }
  })
}

// The views made here that the remote doc has as well, made there or brought by the bookmarks: the same
// name and the same filter. Theirs by the id it has here.
function sameNewViews(base: Doc, local: Doc, remote: Doc): Map<ViewId, ViewId> {
  const isOld = new Set(base.views.map((view) => view.id))
  const newIn = ({ views }: Doc): View[] => normalViews(views).filter((view) => !isOld.has(view.id))
  const left = new Set(newIn(remote))
  const same = new Map<ViewId, ViewId>()
  for (const view of newIn(local)) {
    const other = [...left].find((each) => sameLabel(each.title, view.title) && isSameFilter(each.rule, view.rule))
    if (!other) continue
    same.set(view.id, other.id)
    left.delete(other)
  }
  return same
}

// The remote doc's id of All, by the one it has in this one.
function builtInIds(doc: Doc, remote: Doc): Map<ViewId, ViewId> {
  const ids = new Map<ViewId, ViewId>()
  for (const { id, kind } of doc.views) {
    const other = kind === 'normal' ? undefined : remote.views.find((view) => view.kind === kind)
    if (other) ids.set(id, other.id)
  }
  return ids
}

// The labels: those of the remote doc and the ones that came here, which are newer. The ones gone in either
// are gone in both already (withSameLabels). A list that only changed here is as it is here.
function rebaseLabels(base: Doc, local: Doc, remote: Doc): LabelName[] {
  if (base.labels.length && isSameList(base.labels, remote.labels)) return local.labels
  return [...remote.labels, ...local.labels]
}

// Setting by setting: those changed here, the others as they are there.
function rebasePrefs(base: Doc, local: Doc, remote: Doc): Prefs {
  const old = new Map<string, unknown>(Object.entries(base.prefs))
  return Object.assign({ ...remote.prefs }, Object.fromEntries(Object.entries(local.prefs).filter(([key, value]) => old.get(key) !== value)))
}

// What's in after only. Ids are given out in turn: the oldest comes first.
function newIds<Id extends number>(before: readonly { id: Id }[], after: readonly { id: Id }[]): Id[] {
  const known = new Set(before.map((item) => item.id))
  return after
    .map((item) => item.id)
    .filter((id) => !known.has(id))
    .sort((a, b) => a - b)
}

function idsOf(items: readonly { id: number }[]): number[] {
  return items.map((item) => item.id)
}

function renumber(doc: Doc, sparkIds: ReadonlyMap<SparkId, SparkId>, viewIds: ReadonlyMap<ViewId, ViewId>): Doc {
  const spark = (id: SparkId): SparkId => sparkIds.get(id) ?? id
  const view = (id: ViewId): ViewId => viewIds.get(id) ?? id
  return {
    ...doc,
    sparks: doc.sparks.map((each) => ({ ...each, id: spark(each.id) })),
    views: doc.views.map((each) => ({ ...each, id: view(each.id), order: each.order.map(spark) }))
  }
}

// Makes the store's doc this one, as one undo step. Ids never go back: undo may bring back any.
export function becomes(target: Doc) {
  return (doc: Doc): undefined => {
    const copy = structuredClone(target)
    doc.views = copy.views
    doc.sparks = copy.sparks
    doc.labels = copy.labels
    doc.arranged = copy.arranged
    doc.prefs = copy.prefs
    doc.nextViewId = Math.max(doc.nextViewId, copy.nextViewId)
    doc.nextSparkId = Math.max(doc.nextSparkId, copy.nextSparkId)
    return undefined
  }
}
