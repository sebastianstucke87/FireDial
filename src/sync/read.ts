// From sync's state to the doc FireDial works with.

import {
  canonicalize,
  chipKey,
  chipOrder,
  knownLabels,
  labelKey,
  LabelName,
  normalizePrefs,
  SparkId,
  SparkUrl,
  ThumbId,
  toLabel,
  validLabels,
  ViewId,
  withOrder
} from '../model.ts'
import type { Doc, Filter, Spark, View } from '../model.ts'
import { byPlace, compare, followed, isThere, sortedByPlace, textOf } from './state.ts'
import type { Entity, State } from './state.ts'

// Which label a key means by now, and how that one is spelled.
interface Labels {
  follow: (key: string) => string
  nameOf: (key: string) => LabelName
}
interface Chip {
  key: string
  type: ChipType
  place: string
  text: string
}
type ChipType = 'in' | 'out' | 'text'
export function isChip(type: string | undefined): type is ChipType {
  return type === 'in' || type === 'out' || type === 'text'
}

// All is the same one in every client, but a restore gives it a new id: in the state it's always view 0.
export function allId(): ViewId {
  return ViewId.parse(0)
}

export function read(state: State): Doc {
  const follow = followed(state)
  const labels: Labels = { follow, nameOf: (key) => LabelName.parse(textOf(state.get(`l${key}`), 'name') ?? key) }
  const [sparks, views] = [sparksOf(state, labels), viewsOf(state, labels)]
  const doc: Doc = {
    sparks,
    views,
    labels: listOf(state, 'pos', labels),
    arranged: listOf(state, 'hand', labels),
    prefs: prefsOf(state),
    // Past every id there: today's rebase gives new sparks others then. A client's own new ones come from its clock.
    nextSparkId: sparks.reduce((next, { id }) => Math.max(next, id + 1), 0),
    nextViewId: views.reduce((next, { id }) => Math.max(next, id + 1), 1)
  }
  canonicalize(doc)
  return doc
}

// Every entity of a kind, by its id.
function entitiesOf(state: State, kind: 's' | 'v' | 'l' | 'p'): [id: string, fields: Entity][] {
  return [...state].flatMap(([entity, fields]): [string, Entity][] => (entity.startsWith(kind) ? [[entity.slice(1), fields]] : []))
}

function sparksOf(state: State, { follow, nameOf }: Labels): Spark[] {
  const sparks: [number, string | null, Spark][] = []
  for (const [id, fields] of entitiesOf(state, 's')) {
    const url = textOf(fields, 'url')
    if (!url || !isThere(fields)) continue
    const thumb = textOf(fields, 'thumb')
    const keys = [...fields].flatMap(([prop, { value }]) => (prop.startsWith('#') && value === true ? [follow(prop.slice(1))] : []))
    const spark = {
      id: SparkId.parse(Number(id)),
      title: toLabel(textOf(fields, 'title') ?? ''),
      url: SparkUrl.parse(url),
      thumb: thumb === null ? null : ThumbId.parse(thumb),
      labels: validLabels(keys.toSorted().map(nameOf))
    }
    sparks.push([spark.id, textOf(fields, 'pos'), spark])
  }
  return sortedByPlace(sparks)
}

function viewsOf(state: State, labels: Labels): View[] {
  const views: [number, string | null, View][] = []
  for (const [id, fields] of entitiesOf(state, 'v')) {
    if (!isThere(fields)) continue
    const places = [...fields].flatMap(([prop, { value }]): [number, string][] =>
      prop.startsWith('@') && typeof value === 'string' ? [[Number(prop.slice(1)), value]] : []
    )
    const view: View = {
      id: ViewId.parse(Number(id)),
      kind: Number(id) === allId() ? 'all' : 'normal',
      title: LabelName.parse(textOf(fields, 'title') ?? 'View'), // its own field: whoever renames a label renames its views too
      sort: sortOf(textOf(fields, 'sort')),
      order: byPlace(places).map((each) => SparkId.parse(each)),
      rule: filterOf(fields, labels)
    }
    views.push([view.id, textOf(fields, 'pos'), view])
  }
  return sortedByPlace(views)
}
function sortOf(sort: string | null): View['sort'] {
  return sort === 'manual' || sort === 'address' || sort === 'date' ? sort : 'name'
}

function filterOf(fields: Entity, labels: Labels): Filter {
  const shown = chipsOf(fields, labels)
  const textsOf = (type: ChipType): string[] => shown.flatMap((chip) => (chip.type === type ? [chip.text] : []))
  const rule: Filter = {
    all: needsAll(fields, shown.length > 0),
    include: textsOf('in').map((name) => LabelName.parse(name)),
    exclude: textsOf('out').map((name) => LabelName.parse(name)),
    words: textsOf('text'),
    order: shown.map(({ key }) => key)
  }
  if (fields.get('strict')?.value === true) rule.strict = true
  return withOrder(rule)
}

// A view's chips in their order, each once.
function chipsOf(fields: Entity, { follow, nameOf }: Labels): Chip[] {
  const found: Chip[] = []
  for (const [prop, { value }] of fields) {
    if (!prop.startsWith('!') || !Array.isArray(value)) continue
    const [type, place = '', text = ''] = value.map(String)
    if (!isChip(type)) continue // from a newer version: kept, not shown
    const name = type === 'text' ? text : nameOf(follow(prop.slice('!label '.length)))
    found.push({ key: chipKey(type === 'text' ? 'text' : 'label', name), type, place, text: name })
  }
  // Two labels that are one by now, one in and one out: never by which was read first, or two clients would differ.
  const firstLast = sortedByPlace(found.map((chip): [string, string, Chip] => [chip.type, chip.place, chip])).toReversed()
  const once = new Map(firstLast.map((chip) => [chip.key, chip]))
  return sortedByPlace([...once].map(([key, chip]): [string, string, Chip] => [key, chip.place, chip]))
}

// Each of two clients took out what the other left: with Match all it would show everything now. One that took out all there
// was meant that: it noted all in the same change.
function needsAll(fields: Entity, hasChips: boolean): boolean {
  const all = fields.get('all')
  if (all?.value !== true) return false
  if (hasChips) return true
  const since = [...fields].flatMap(([prop, { value, at }]) => (prop.startsWith('!') && !Array.isArray(value) ? [compare(at, all.at)] : []))
  return since.includes(0) || since.every((each) => each < 0)
}

// One of the two lists of labels. A label's own place counts, else the first of those that became it.
function listOf(state: State, list: 'pos' | 'hand', { follow, nameOf }: Labels): LabelName[] {
  const found = entitiesOf(state, 'l').flatMap(([id, fields]): [string, string, [string, string]][] => {
    const place = textOf(fields, list)
    return place === null ? [] : [[id, place, [follow(id), place]]]
  })
  const first = new Map(sortedByPlace(found).toReversed())
  return byPlace([...first].map(([key, place]) => [key, textOf(state.get(`l${key}`), list) ?? place])).map(nameOf)
}

function prefsOf(state: State): Doc['prefs'] {
  const prefs: Record<string, unknown> = {}
  for (const [, fields] of entitiesOf(state, 'p')) for (const [name, { value }] of fields) prefs[name] = value
  return normalizePrefs(prefs)
}

export function withAll(doc: Doc): Doc {
  const all = allId()
  if (doc.views.some(({ id, kind }) => kind !== 'all' && id === all)) throw new Error('a view has the id of All')
  if (doc.views.every(({ id, kind }) => kind !== 'all' || id === all)) return doc
  return { ...doc, views: doc.views.map((view) => (view.kind === 'all' ? { ...view, id: all } : view)) }
}
export function chips(rule: Filter): unknown {
  return [chipOrder(rule), rule.include.map(labelKey).toSorted(), rule.exclude.map(labelKey).toSorted(), rule.words.toSorted()]
}

// What counts as the same doc: labels on a spark show sorted, a label's spelling is one for all.
export function plain(given: Doc): string {
  const doc = withAll(given)
  const prefs = new Map<string, unknown>(Object.entries(doc.prefs))
  const keys = (list: readonly string[]): string[] => list.map(labelKey)
  return JSON.stringify({
    sparks: doc.sparks.map((spark) => [spark.id, spark.title, spark.url, spark.thumb, keys(spark.labels).toSorted()]),
    views: doc.views.map((view) => [view.id, view.kind, view.title, view.sort, view.order, view.rule.all, view.rule.strict ?? false, chips(view.rule)]),
    labels: keys(doc.labels),
    arranged: keys(doc.arranged),
    names: keys(knownLabels(doc)).toSorted(),
    prefs: [...prefs.keys()].toSorted().map((name) => [name, prefs.get(name)])
  })
}
