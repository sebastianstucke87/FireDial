// From sync's state to the doc FireDial works with.

import {
  canonicalize,
  chipKey,
  chipOrder,
  emptyDoc,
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
import { byPlace, compare, followed, isThere, textOf } from './state.ts'
import type { State } from './state.ts'

export function read(state: State): Doc {
  const follow = followed(state)
  const nameOf = (key: string): LabelName => LabelName.parse(textOf(state.get(`l${key}`), 'name') ?? key)
  const doc: Doc = { ...emptyDoc(), views: [] }
  const sparks = new Map<number, Spark>()
  const views = new Map<number, View>()
  const [sparkPlaces, viewPlaces]: [[number, string | null][], [number, string | null][]] = [[], []]
  const lists: Record<'pos' | 'hand', Map<string, { place: string; isOwn: boolean }>> = { pos: new Map(), hand: new Map() }
  const prefs: Record<string, unknown> = {}
  for (const [entity, fields] of state) {
    const [kind, id] = [entity[0], entity.slice(1)]
    if (kind === 'p') for (const [name, { value }] of fields) prefs[name] = value
    if (kind === 'l') {
      const key = follow(id)
      for (const list of ['pos', 'hand'] as const) {
        const place = textOf(fields, list)
        if (place === null) continue
        const [had, isOwn] = [lists[list].get(key), key === id]
        if (!had || (isOwn && !had.isOwn) || (isOwn === had.isOwn && place < had.place)) lists[list].set(key, { place, isOwn })
      }
    }
    if ((kind !== 's' && kind !== 'v') || !isThere(fields)) continue
    if (kind === 's') {
      const url = textOf(fields, 'url')
      if (!url) continue
      const thumb = textOf(fields, 'thumb')
      const keys = [...fields].flatMap(([prop, { value }]) => (prop.startsWith('#') && value === true ? [follow(prop.slice(1))] : []))
      const labels = validLabels([...new Set(keys)].toSorted().map(nameOf))
      sparks.set(Number(id), {
        id: SparkId.parse(Number(id)),
        title: toLabel(textOf(fields, 'title') ?? ''),
        url: SparkUrl.parse(url),
        thumb: thumb === null ? null : ThumbId.parse(thumb),
        labels
      })
      sparkPlaces.push([Number(id), textOf(fields, 'pos')])
      continue
    }
    const title = textOf(fields, 'title') ?? 'View'
    const chips = new Map<string, { type: string; place: string; text: string }>()
    let [emptied, isAll] = [false, fields.get('all')?.value === true]
    for (const [prop, field] of fields) {
      if (!prop.startsWith('!')) continue
      if (!Array.isArray(field.value)) {
        emptied ||= compare(field.at, fields.get('all')?.at ?? field.at) > 0
        continue
      }
      const [type = '', place = '', text = ''] = field.value.map(String)
      if (!CHIPS.has(type)) continue // from a newer version: kept, not shown
      const name = type === 'text' ? text : nameOf(follow(prop.slice('!label '.length)))
      const key = chipKey(type === 'text' ? 'text' : 'label', name)
      const had = chips.get(key)
      // Two labels that are one by now, one in and one out: never by which was read first, or two clients would differ.
      if (!had || place < had.place || (place === had.place && type < had.type)) chips.set(key, { type, place, text: name })
    }
    const order = byPlace([...chips].map(([key, { place }]) => [key, place]))
    const of = (type: string): string[] => order.flatMap((key) => (chips.get(key)?.type === type ? (chips.get(key)?.text ?? []) : []))
    // Each of two clients took out what the other left: with Match all it would show everything now.
    if (isAll && emptied && !chips.size) isAll = false
    const rule: Filter = {
      all: isAll,
      include: of('in').map((name) => LabelName.parse(name)),
      exclude: of('out').map((name) => LabelName.parse(name)),
      words: of('text'),
      order
    }
    if (fields.get('strict')?.value === true) rule.strict = true
    const places = [...fields].flatMap(([prop, { value }]): [number, string][] =>
      prop.startsWith('@') && typeof value === 'string' ? [[Number(prop.slice(1)), value]] : []
    )
    views.set(Number(id), {
      id: ViewId.parse(Number(id)),
      kind: Number(id) === ALL ? 'all' : 'normal',
      title: LabelName.parse(title), // its own field: whoever renames a label renames its views too
      sort: sortOf(textOf(fields, 'sort')),
      order: byPlace(places).map((each) => SparkId.parse(each)),
      rule: withOrder(rule)
    })
    viewPlaces.push([Number(id), textOf(fields, 'pos')])
  }
  doc.sparks = byPlace(sparkPlaces).flatMap((id) => sparks.get(id) ?? [])
  doc.views = byPlace(viewPlaces).flatMap((id) => views.get(id) ?? [])
  const listed = (list: 'pos' | 'hand'): LabelName[] => byPlace([...lists[list]].map(([key, { place }]) => [key, place])).map(nameOf)
  doc.labels = listed('pos')
  doc.arranged = listed('hand')
  doc.prefs = normalizePrefs(prefs)
  // Past every id there: today's rebase gives new sparks others then. A client's own new ones come from its clock.
  doc.nextSparkId = doc.sparks.reduce((next, { id }) => Math.max(next, id + 1), 0)
  doc.nextViewId = doc.views.reduce((next, { id }) => Math.max(next, id + 1), 1)
  canonicalize(doc)
  return doc
}
export const CHIPS = new Set(['in', 'out', 'text'])
const sortOf = (sort: string | null): View['sort'] => (sort === 'manual' || sort === 'address' || sort === 'date' ? sort : 'name')

// All is the same one in every client, but a restore gives it a new id: in the state it's always view 0.
export const ALL = ViewId.parse(0)
export function withAll(doc: Doc): Doc {
  if (doc.views.every(({ id, kind }) => (kind === 'all') === (id === ALL))) return doc
  if (doc.views.some(({ id, kind }) => kind !== 'all' && id === ALL)) throw new Error('a view has the id of All')
  return { ...doc, views: doc.views.map((view) => (view.kind === 'all' ? { ...view, id: ALL } : view)) }
}
export const chips = (rule: Filter): unknown => [
  chipOrder(rule),
  rule.include.map(labelKey).toSorted(),
  rule.exclude.map(labelKey).toSorted(),
  rule.words.toSorted()
]

// What counts as the same doc: labels on a spark show sorted, a label's spelling is one for all.
export function plain(given: Doc): string {
  const doc = withAll(given)
  const spelled = new Map(knownLabels(doc).map((name) => [labelKey(name), name]))
  const keys = (list: readonly string[]): string[] => list.map(labelKey)
  return JSON.stringify({
    sparks: doc.sparks.map((spark) => [spark.id, spark.title, spark.url, spark.thumb, keys(spark.labels).toSorted()]),
    views: doc.views.map((view) => [view.id, view.kind, view.title, view.sort, view.order, view.rule.all, view.rule.strict ?? false, chips(view.rule)]),
    labels: keys(doc.labels),
    arranged: keys(doc.arranged),
    names: [...spelled.keys()].toSorted(),
    prefs: Object.entries(doc.prefs).toSorted()
  })
}
