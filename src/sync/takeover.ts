// What an older FireDial wrote in state.json, put into the state as if it had been changed here: only what it changed in the version
// it started from, with the time of its own version. Done twice, or by two browsers, it does no harm.

import { FILTER_EXTRAS, keepExtra, knowsExtra, normalViews } from '../model.ts'
import type { Doc, View } from '../model.ts'
import { keepSparkCommas, keepViewCommas, labelsLeft } from '../older.ts'
import { rebase } from '../rebase.ts'
import { StoredDoc } from '../remote.ts'
import { parseDoc } from '../store.ts'
import { read } from './read.ts'
import { mergeInto, textOf } from './state.ts'
import type { State } from './state.ts'
import type { OldWrite, Stored, Version } from './versions.ts'
import { write } from './write.ts'

export interface Both {
  state: State
  recent: State // what goes to the other browsers
}

// Who made its changes, in the state.
function oldOne(): string {
  return 'old'
}

// With what an older FireDial can't know put back from here.
export function understood(stored: Stored, own: Doc, synced: Doc | null): Doc {
  const doc = parseDoc(stored)
  // It says nothing about the list of labels and their order, nor about the settings it doesn't know.
  if (!('labels' in stored)) doc.labels = labelsLeft(own, doc, true)
  if (!('arranged' in stored)) doc.arranged = own.arranged
  const prefs = StoredDoc.safeParse(stored['prefs']).data ?? {}
  Object.assign(doc.prefs, Object.fromEntries(Object.entries(own.prefs).filter(([key]) => !(key in prefs))))
  // It came with Line, which an older one takes for Panel.
  if (!('viewSort' in prefs) && own.prefs.layout === 'rows' && doc.prefs.layout === 'wide') doc.prefs.layout = 'rows'
  for (const extra of FILTER_EXTRAS) if (!knowsExtra(stored['views'], extra)) keepExtra(doc, own, extra)
  // Names with a comma are as old as the order of the labels.
  if (!('arranged' in stored) && synced) {
    keepSparkCommas(doc, synced)
    keepViewCommas(doc, synced)
  }
  return doc
}

// How far the versions are taken in, for all browsers: which one was the last, and what time its changes got.
export function takenIn(state: State, file: string): { order: number; time: number } {
  const value = state.get('o')?.get(`taken ${file}`)?.value
  const [order, time] = Array.isArray(value) ? value : []
  return { order: Number(order ?? 0), time: Number(time ?? 0) }
}
export function setTaken({ state, recent }: Both, file: string, order: number, time: number): void {
  for (const target of [state, recent]) mergeInto(target, new Map([['o', new Map([[`taken ${file}`, { value: [order, time], at: { time: order, by: '' } }]])]]))
}

// Changes from another time: what was changed later stays.
export function writeAt({ state, recent }: Both, doc: Doc, time: number): void {
  const copy: State = new Map([...state].map(([entity, fields]) => [entity, new Map(fields)]))
  const patch = write(copy, doc, { at: { time, by: oldOne() } })
  for (const fields of patch.values()) for (const [prop, { gone }] of fields) if (gone && gone.time > time) fields.delete(prop)
  for (const target of [state, recent]) mergeInto(target, patch)
}

// Two older ones may have given the same id to two new sparks or views at the same moment. One of them has another id here: what
// the older one did to it from then on goes there, and never to the other one.
export function sameIds(was: Doc, theirs: Doc, current: Doc): void {
  // One it wrote by that id as well is no other one: it knew both.
  const known = new Set([...was.sparks, ...was.views, ...theirs.sparks, ...theirs.views].map(({ id }) => id))
  const others = new Set<number>()
  for (const spark of was.sparks) {
    const { id, url, title } = spark
    const here = current.sparks.find((each) => each.id === id)
    if (!here || here.url === url) continue
    const twin = current.sparks.find((each) => each.url === url && !known.has(each.id))
    if (twin) for (const each of [...was.sparks, ...theirs.sparks]) if (each.id === id) each.id = twin.id
    if (!twin && here.title !== title) others.add(id)
  }
  for (const doc of [was, theirs]) doc.sparks = doc.sparks.filter(({ id }) => !others.has(id))
  for (const { id, title } of normalViews([...was.views])) {
    const here = current.views.find((each) => each.id === id)
    if (!here || here.title === title) continue
    const twin = normalViews(current.views).find((each) => each.title === title && !known.has(each.id))
    if (twin) for (const each of [...was.views, ...theirs.views]) if (each.id === id) each.id = twin.id
  }
}

// New sparks keep their ids, as others may have them by these already; only one that another spark has is changed, the same
// whoever does it. seed: a time that goes with the change.
export function keepIds(state: State, was: Doc, theirs: Doc, current: Doc, seed: number): void {
  // A view both have by the same id came through the new sync before: it's not a new one here, only maybe changed. But two older
  // ones may have made one each: then the one that's here came from such a write, under another name.
  const known = new Set(was.views.map(({ id }) => id))
  const written = new Map(theirs.views.map(({ id, title }) => [id, title]))
  const madeByOld = new Set([...state].filter(([, fields]) => fields.get('kind')?.at.by === oldOne()).map(([entity]) => entity))
  const isSame = ({ id, title }: View): boolean => written.get(id) === title || !madeByOld.has(`v${id}`)
  was.views.push(...structuredClone(normalViews(current.views).filter((view) => written.has(view.id) && !known.has(view.id) && isSame(view))))
  const had = new Set(was.views.map(({ id }) => id))
  const isViewUsed = normalViews(theirs.views).some(({ id }) => !had.has(id) && state.has(`v${id}`))
  current.nextViewId = isViewUsed ? Math.max(current.nextViewId, Math.floor((seed - Date.UTC(2026, 0)) / 1000)) : 0
  const old = new Set(was.sparks.map(({ id }) => id))
  const isUsed = theirs.sparks.some(({ id, url }) => !old.has(id) && state.has(`s${id}`) && textOf(state.get(`s${id}`), 'url') !== url)
  current.nextSparkId = isUsed ? Math.max(was.nextSparkId, theirs.nextSparkId, seed * 1024) + 1 + ((seed * 7919) % 2 ** 30) : 0
}

// Without the version it started from, what's missing in it may never have been there: nothing counts as deleted. If it's from
// before the last one known here, only its new sparks count.
function withoutBase(theirs: Doc, was: Doc, isLater: boolean): void {
  const hasIn = (items: readonly { id: number }[]): ((item: { id: number }) => boolean) => {
    const ids = new Set(items.map(({ id }) => id))
    return ({ id }) => ids.has(id)
  }
  const [wasThere, isThere] = [hasIn(was.sparks), hasIn(theirs.sparks)]
  theirs.sparks = [
    ...(isLater ? theirs.sparks : theirs.sparks.filter((spark) => !wasThere(spark))),
    ...was.sparks.filter((spark) => !isLater || !isThere(spark))
  ]
  if (isLater) {
    const hasView = hasIn(theirs.views)
    theirs.views.push(...normalViews(was.views).filter((view) => !hasView(view)))
  } else Object.assign(theirs, { views: was.views, labels: was.labels, arranged: was.arranged, prefs: was.prefs })
}

// When what it wrote counts as changed: after all it had seen.
export function timeOf({ base, version }: OldWrite, taken: number, known: number): number {
  const seen = base ? (base.version.mark ?? Math.max(taken, base.version.at)) : known
  return Math.max(seen + 1, version.at)
}
// Two of one second are two, where the cloud's times have no more.
export function seedOf({ at, order }: Version): number {
  return order > at / 2 ? order : at + order
}

export interface Served {
  doc: Stored
  order: number // of its version, as far as it's known
  latest: number // the newest time in it
}

// One of them; served: what state.json held when it was last known to be as here.
export function takeOver(both: Both, old: OldWrite, file: string, served: Served | null): void {
  const { state } = both
  const { version, doc, base } = old
  const time = timeOf(old, takenIn(state, file).time, served?.latest ?? 0)
  const from = base?.doc ?? served?.doc
  if (from) {
    const [was, current] = [parseDoc(from), read(state)]
    const theirs = understood(doc, was, was)
    if (!base && served) withoutBase(theirs, was, version.order > served.order)
    sameIds(was, theirs, current)
    keepIds(state, was, theirs, current, seedOf(version))
    writeAt(both, rebase(was, theirs, current), time)
  }
  setTaken(both, file, version.order, time)
}
