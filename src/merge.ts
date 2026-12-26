// Two browsers changed the same thing before they synced: both changes stay. Only where both changed
// the same bit of it, this browser's counts. here: this browser, there: the other one, base: what both had.

import { chipOrder, deleteLabels, joinLabels, knownLabels, labelKey, normalViews, onceEach, toLabelNames } from './model.ts'
import type { Doc, LabelName, Filter, Spark, View } from './model.ts'

export function isSameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// Whether what both have is in the same order in both.
export function keptOrder(before: readonly unknown[], after: readonly unknown[]): boolean {
  const [known, kept] = [new Set(before), new Set(after)]
  return isSameList(
    before.filter((item) => kept.has(item)),
    after.filter((item) => known.has(item))
  )
}

function pick<T>(base: T, here: T, there: T): T {
  return here === base ? there : here
}

// What came on either side is in, what went on either side is out.
function mergeNames<Name extends string>(base: readonly Name[], here: readonly Name[], there: readonly Name[]): Name[] {
  if (isSameList(base, there)) return [...here]
  if (isSameList(base, here)) return [...there]
  const [old, own] = [base, here].map((names) => new Map(names.map((name) => [labelKey(name), name])))
  const left = there.flatMap((name) => {
    const [was, is] = [old?.get(labelKey(name)), own?.get(labelKey(name))]
    if (is === undefined) return was === undefined ? [name] : []
    return [is === was ? name : is] // spelled anew here
  })
  return onceEach([...left, ...here.filter((name) => !old?.has(labelKey(name)))])
}

// One that only got or lost something here goes by the other browser's new order. What the order
// misses then goes last.
function mergeOrder<T>(base: readonly T[], here: readonly T[], there: readonly T[]): T[] {
  const isTheirs = isSameList(base, here) || (keptOrder(base, here) && !keptOrder(base, there))
  return [...(isTheirs ? there : here)]
}

export function mergeSpark(base: Spark, here: Spark, there: Spark): Spark {
  return {
    id: here.id,
    title: pick(base.title, here.title, there.title),
    url: pick(base.url, here.url, there.url),
    thumb: pick(base.thumb, here.thumb, there.thumb),
    labels: toLabelNames(mergeNames(base.labels, here.labels, there.labels))
  }
}

function mergeFilter(base: Filter, here: Filter, there: Filter): Filter {
  const [included, excluded] = [mergeNames(base.include, here.include, there.include), mergeNames(base.exclude, here.exclude, there.exclude)]
  const words = mergeNames(base.words, here.words, there.words)
  // Included on one side and excluded on the other: as it is here.
  const [isOut, isOutHere] = [excluded, here.exclude].map((names) => new Set(names.map(labelKey)))
  const include = included.filter((name) => !isOut?.has(labelKey(name)) || !isOutHere?.has(labelKey(name)))
  const isIn = new Set(include.map(labelKey))
  // Each side took out what the other left: with Match all it would show everything now.
  const isEmptied = !include.length && !words.length && [here, there].every((rule) => rule.include.length + rule.words.length > 0)
  const isPlain = [base, here, there].every((rule) => !rule.order.length)
  const strict = pick(base.strict, here.strict, there.strict)
  return {
    all: pick(base.all, here.all, there.all) && !isEmptied,
    include,
    exclude: excluded.filter((name) => !isIn.has(labelKey(name))),
    words,
    order: isPlain ? [] : mergeOrder(chipOrder(base), chipOrder(here), chipOrder(there)),
    ...(strict && { strict })
  }
}

export function mergeView(base: View, here: View, there: View): View {
  return {
    id: here.id,
    kind: here.kind,
    title: pick(base.title, here.title, there.title),
    sort: pick(base.sort, here.sort, there.sort),
    order: mergeOrder(base.order, here.order, there.order),
    rule: mergeFilter(base.rule, here.rule, there.rule)
  }
}

// Labels that are gone, each with the one it was renamed to or merged into; null: deleted.
type Gone = Map<LabelName, LabelName | null>

// Where labels are: on each spark and in each view's filter.
function placesOf(doc: Doc): Map<string, LabelName[]> {
  const places = new Map<string, LabelName[]>()
  for (const { id, labels } of doc.sparks) places.set(`spark ${id}`, labels)
  for (const { id, rule } of normalViews(doc.views)) places.set(`view ${id}`, [...rule.include, ...rule.exclude])
  return places
}
interface Place {
  before: Set<string>
  names: LabelName[] // now
  after: Set<string>
}

// Nothing says what became of a label: it was renamed or merged when another one is everywhere it was,
// and new in one of these places at least.
function goneIn(doc: Doc, base: Doc): Gone {
  const known = new Set(knownLabels(doc).map(labelKey))
  const gone = knownLabels(base).filter((name) => !known.has(labelKey(name)))
  if (!gone.length) return new Map()
  const now = placesOf(doc)
  const places = new Map<string, Place[]>(gone.map((name) => [labelKey(name), []]))
  for (const [place, old] of placesOf(base)) {
    const names = now.get(place)
    if (!names) continue
    const each = { before: new Set(old.map(labelKey)), names, after: new Set(names.map(labelKey)) }
    for (const key of each.before) places.get(key)?.push(each)
  }
  return new Map(
    gone.map((name) => {
      const all = places.get(labelKey(name)) ?? []
      const isIt = (key: string): boolean => all.every(({ after }) => after.has(key)) && all.some(({ before }) => !before.has(key))
      return [name, all[0]?.names.find((other) => isIt(labelKey(other))) ?? null]
    })
  )
}

function apply(doc: Doc, gone: Gone): void {
  const known = new Set(knownLabels(doc).map(labelKey))
  const here = [...gone.keys()].filter((name) => known.has(labelKey(name)))
  const into = Map.groupBy(here, (name) => gone.get(name) ?? null)
  for (const [to, names] of into) {
    if (to === null) deleteLabels(doc, names)
    else joinLabels(doc, names, to)
  }
}

// The three docs with the labels renamed, merged or deleted in either browser so in all of them: one
// the other browser gave to a spark meanwhile doesn't come back under its old name.
export function withSameLabels(base: Doc, local: Doc, remote: Doc): [Doc, Doc, Doc] {
  const [here, there] = [goneIn(local, base), goneIn(remote, base)]
  const known = new Set([base, local].flatMap(knownLabels).map(labelKey))
  for (const [name, theirs] of there) {
    const own = here.get(name)
    if (own === undefined) continue
    // Gone in both: each spark keeps what either made of it, and of two new names this one counts.
    here.delete(name)
    there.delete(name)
    if (own && theirs && !known.has(labelKey(theirs))) here.set(theirs, own)
  }
  const docs: [Doc, Doc, Doc] = [structuredClone(base), structuredClone(local), structuredClone(remote)]
  // Again for what the other browser merged into one that's gone here.
  for (const gone of [here, there, here]) for (const doc of docs) apply(doc, gone)
  return docs
}
