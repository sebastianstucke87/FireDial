// From the doc back into sync's state: only what changed gets a new stamp.

import { canonicalize, chipKey, chipOrder, knownLabels, labelKey, normalViews } from '../model.ts'
import type { Doc, Filter, Spark, View } from '../model.ts'
import { arrangeTo } from './places.ts'
import { chips, isChip, read, withAll } from './read.ts'
import { followed, isContent, isLeft, isThere, same, textOf } from './state.ts'
import type { Entity, Field, Stamp, State, Value } from './state.ts'

export interface Change {
  at: Stamp
  renames?: readonly (readonly [from: string, to: string])[] // renamed or merged labels: a doc alone doesn't tell
}
// Only what a change here took out counts as deleted (gone: noted with the change itself). A spark or view that's missing for
// another reason, as broken storage, comes back from the state instead of going everywhere.
export function heal(state: State, doc: Doc, gone: ReadonlySet<string>): Doc {
  const known = read(state)
  const missing = <T extends { id: number }>(kind: string, all: readonly T[], here: readonly T[]): T[] =>
    all.filter(({ id }) => !gone.has(`${kind}${id}`) && !here.some((each) => each.id === id))
  const [sparks, views] = [missing('s', known.sparks, doc.sparks), missing('v', normalViews(known.views), doc.views)]
  if (!sparks.length && !views.length) return doc
  const healed = structuredClone(doc)
  healed.sparks.push(...sparks)
  healed.views.push(...views)
  canonicalize(healed)
  return healed
}

// Puts the doc into the state and gives back only what changed.
export function write(state: State, given: Doc, { at, renames = [] }: Change): State {
  const doc = withAll(given)
  const writer = new Writer(state, at)
  writeLabels(writer, doc, renames)
  const now = read(state) // with the labels as they are to be
  writeSparks(writer, now, doc)
  writeLabelLists(writer, now, doc)
  writeSettings(writer, now, doc)
  writeViews(writer, now, doc)
  writeOrders(writer, doc)
  return writer.patch
}

// One change: all it writes goes into the state and into the patch, with its stamp.
class Writer {
  readonly state: State
  readonly patch: State = new Map()
  private readonly at: Stamp
  private readonly salt: string // for new places: another one for each client and change

  constructor(state: State, at: Stamp) {
    this.state = state
    this.at = at
    const hash = Array.from(`${at.time}${at.by}`, (letter) => letter.charCodeAt(0)).reduce((sum, code) => (sum * 31 + code) | 0, 7)
    this.salt = (Math.abs(hash) % 1296).toString(36).padStart(2, '0')
  }

  fields(entity: string): Entity {
    return this.state.get(entity) ?? new Map<string, Field>()
  }
  text(entity: string, prop: string): string | null {
    return textOf(this.state.get(entity), prop)
  }

  private put(entity: string, prop: string, field: Field): void {
    for (const target of [this.state, this.patch]) {
      const fields = target.get(entity) ?? new Map<string, Field>()
      target.set(entity, fields.set(prop, field))
    }
  }
  // Nothing when it has the value already. Never set is the same as null or false.
  set(entity: string, prop: string, value: Value): void {
    const had = this.fields(entity).get(prop)
    if (had ? !same(had.value, value) : value !== null && value !== false) this.stamp(entity, prop, value)
  }
  // The same value too: it counts as said again.
  stamp(entity: string, prop: string, value: Value): void {
    const gone = this.fields(entity).get(prop)?.gone
    this.put(entity, prop, gone ? { value, at: this.at, gone } : { value, at: this.at })
  }

  // Deleted is what was seen here: a change somebody else made meanwhile is still left then.
  remove(entity: string): void {
    for (const [prop, field] of this.fields(entity)) if (isContent(prop, field)) this.put(entity, prop, { ...field, gone: field.at })
  }
  // 'is <client>' says only that it's there: for one that comes back, and one that only another client's change brought
  // back, which stays when that change goes. One for each client: else the newer one, deleted, would hide the other's.
  hold(entity: string, isBack: boolean): void {
    const title = this.fields(entity).get('title')
    if (isBack || (title && !isLeft(title) && this.patch.has(entity))) this.stamp(entity, `is ${this.at.by}`, true)
  }

  // New places, for as few as possible.
  places<Id>(wanted: readonly Id[], placeOf: (id: Id) => string | null): Map<Id, string> {
    return arrangeTo(wanted, placeOf, this.salt)
  }
  arrange<Id>(wanted: readonly Id[], fieldOf: (id: Id) => readonly [entity: string, prop: string]): void {
    for (const [id, place] of this.places(wanted, (each) => this.text(...fieldOf(each)))) this.set(...fieldOf(id), place)
  }
  // Sparks or views. In order already, they still may lack a place.
  arrangeAll(kind: 's' | 'v', is: readonly { id: number }[], wanted: readonly { id: number }[]): void {
    const entityOf = ({ id }: { id: number }): string => `${kind}${id}`
    const entities = wanted.map(entityOf)
    if (same(is.map(entityOf), entities) && entities.every((entity) => this.text(entity, 'pos') !== null)) return
    this.arrange(entities, (entity) => [entity, 'pos'])
  }
}

// Which label leads to which, then how each is spelled.
function writeLabels(writer: Writer, doc: Doc, renames: readonly (readonly [from: string, to: string])[]): void {
  for (const [from, to] of renames) {
    if (labelKey(from) === labelKey(to)) continue
    writer.set(`l${labelKey(from)}`, 'becomes', labelKey(to))
    writer.set(`l${labelKey(to)}`, 'becomes', null)
  }
  const spelled = new Set<string | null>([
    ...doc.labels,
    ...doc.arranged,
    ...doc.sparks.flatMap((spark) => spark.labels),
    ...doc.views.flatMap(({ title, rule }) => [title, ...rule.include, ...rule.exclude])
  ])
  for (const name of [...knownLabels(doc), ...doc.arranged]) {
    const entity = `l${labelKey(name)}`
    if (writer.text(entity, 'becomes') !== null) writer.set(entity, 'becomes', null) // in use: it leads nowhere, in a circle either
    if (!spelled.has(writer.text(entity, 'name'))) writer.set(entity, 'name', name)
  }
}

function writeSparks(writer: Writer, now: Doc, doc: Doc): void {
  const follow = followed(writer.state)
  const before = new Map(now.sparks.map((spark) => [spark.id, spark]))
  const kept = new Set(doc.sparks.map((spark) => spark.id))
  const deleted = now.sparks.filter((spark) => !kept.has(spark.id))
  for (const { id } of deleted) writer.remove(`s${id}`)
  const urls = new Set(deleted.map((spark) => spark.url))
  for (const spark of doc.sparks) {
    const entity = `s${spark.id}`
    const was = before.get(spark.id)
    const isBack = !was && writer.text(entity, 'title') !== null
    writer.set(entity, 'title', spark.title)
    writer.set(entity, 'url', spark.url)
    writer.set(entity, 'thumb', spark.thumb)
    writeSparkLabels(writer, follow, was, spark)
    // Left over from a duplicate that goes: a client that deletes this one meanwhile didn't know that.
    writer.hold(entity, isBack || urls.has(spark.url))
  }
  writer.arrangeAll('s', now.sparks, doc.sparks)
}
function writeSparkLabels(writer: Writer, follow: (key: string) => string, was: Spark | undefined, { id, labels }: Spark): void {
  const wanted = new Set(labels.map(labelKey))
  if (was && same([...wanted].toSorted(), was.labels.map(labelKey).toSorted())) return
  const entity = `s${id}`
  for (const [prop, { value }] of writer.fields(entity)) {
    if (!prop.startsWith('#') || value !== true) continue
    const key = follow(prop.slice(1))
    if (!wanted.delete(key)) writer.set(entity, prop, false)
  }
  for (const key of wanted) writer.set(entity, `#${key}`, true)
}

// All labels in the order they were added, and those put in order by hand.
function writeLabelLists(writer: Writer, now: Doc, doc: Doc): void {
  writeLabelList(writer, 'pos', now.labels, doc.labels)
  writeLabelList(writer, 'hand', now.arranged, doc.arranged)
}
function writeLabelList(writer: Writer, prop: string, is: readonly string[], wanted: readonly string[]): void {
  const follow = followed(writer.state)
  const keys = wanted.map(labelKey)
  const listed = new Set(keys)
  for (const entity of writer.state.keys()) if (entity.startsWith('l') && !listed.has(follow(entity.slice(1)))) writer.set(entity, prop, null)
  if (!same(is.map(labelKey), keys)) writer.arrange(keys, (key) => [`l${key}`, prop])
}

// Against what read makes of it: a value only a newer version knows shows as something else here, and that's no change.
function writeSettings(writer: Writer, now: Doc, doc: Doc): void {
  const stored = writer.fields('p')
  const before = new Map(Object.entries<Value>({ ...now.prefs }))
  for (const [name, value] of Object.entries<Value>({ ...doc.prefs })) if (!stored.has(name) || before.get(name) !== value) writer.stamp('p', name, value)
}

function writeViews(writer: Writer, now: Doc, doc: Doc): void {
  const shown = new Map(now.views.map((view) => [view.id, view]))
  const kept = new Set(doc.views.map((view) => view.id))
  for (const { id } of normalViews(now.views)) if (!kept.has(id)) writer.remove(`v${id}`)
  for (const view of doc.views) {
    const entity = `v${view.id}`
    const was = isThere(writer.fields(entity)) ? shown.get(view.id) : undefined // read makes up an All where there's none
    const isBack = !was && writer.text(entity, 'title') !== null
    writer.set(entity, 'title', view.title)
    if (was?.kind !== view.kind) writer.set(entity, 'kind', view.kind)
    if (was?.sort !== view.sort) writer.set(entity, 'sort', view.sort)
    if (view.kind === 'normal') writeFilter(writer, entity, was, view.rule)
    writer.hold(entity, isBack)
  }
  writer.arrangeAll('v', now.views, doc.views)
}
function writeFilter(writer: Writer, entity: string, view: View | undefined, rule: Filter): void {
  const was = view?.rule
  if (!was || !same(chips(was), chips(rule))) writeChips(writer, entity, rule)
  if (!was || was.strict !== rule.strict) writer.set(entity, 'strict', rule.strict === true)
  // With no chip left, read tells from the times whether that was meant: so all is noted with the last chip out and the first one in.
  const hasChips = chipOrder(rule).length > 0
  if (!was || was.all !== rule.all || (rule.all && hasChips !== chipOrder(was).length > 0)) writer.stamp(entity, 'all', rule.all)
  else if (hasChips) writer.set(entity, 'all', rule.all)
}
function writeChips(writer: Writer, entity: string, rule: Filter): void {
  const wanted = new Map<string, readonly [type: string, text: string]>([
    ...rule.include.map((name) => [chipKey('label', name), ['in', '']] as const),
    ...rule.exclude.map((name) => [chipKey('label', name), ['out', '']] as const),
    ...rule.words.map((text) => [chipKey('text', text), ['text', text]] as const)
  ])
  // A chip under a label's old name goes under its new one.
  for (const [prop, { value }] of writer.fields(entity)) {
    if (Array.isArray(value) && prop.startsWith('!') && isChip(String(value[0])) && !wanted.has(prop.slice(1))) writer.set(entity, prop, null)
  }
  const placeOf = (key: string): string | null => {
    const value = writer.fields(entity).get(`!${key}`)?.value
    return Array.isArray(value) ? String(value[1]) : null
  }
  const moved = writer.places(chipOrder(rule), placeOf)
  for (const [key, [type, text]] of wanted) writer.set(entity, `!${key}`, [type, String(moved.get(key) ?? placeOf(key)), text])
}

// Which sparks a view shows is known only once all else is written. Its order is written once it isn't simply All's.
function writeOrders(writer: Writer, doc: Doc): void {
  const shown = new Map(read(writer.state).views.map((view) => [view.id, view.order]))
  for (const { id, order } of normalViews(doc.views)) {
    if (!same(shown.get(id), order)) writer.arrange(order, (spark) => [`v${id}`, `@${spark}`])
  }
}
