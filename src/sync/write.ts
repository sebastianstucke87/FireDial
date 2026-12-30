// From the doc back into sync's state: only what changed gets a new stamp.

import { canonicalize, chipKey, chipOrder, knownLabels, labelKey, normalViews } from '../model.ts'
import type { Doc } from '../model.ts'
import { arrangeTo } from './places.ts'
import { CHIPS, chips, read, withAll } from './read.ts'
import { followed, isContent, isLeft, isThere, same, textOf } from './state.ts'
import type { Field, Stamp, State, Value } from './state.ts'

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
  const healed = { ...structuredClone(doc), sparks: [...doc.sparks, ...sparks], views: [...doc.views, ...views] }
  canonicalize(healed)
  return healed
}
// Puts the doc into the state and gives back only what changed.
export function write(state: State, given: Doc, { at, renames = [] }: Change): State {
  const doc = withAll(given)
  const patch: State = new Map()
  const put = (entity: string, prop: string, field: Field): void => {
    for (const target of [state, patch]) {
      const fields = target.get(entity) ?? new Map<string, Field>()
      target.set(entity, fields.set(prop, field))
    }
  }
  const set = (entity: string, prop: string, value: Value, isForced = false): void => {
    const had = state.get(entity)?.get(prop)
    if (!isForced && (had ? same(had.value, value) : value === null || value === false)) return
    put(entity, prop, had?.gone ? { value, at, gone: had.gone } : { value, at })
  }
  const salt = (Math.abs([...`${at.time}${at.by}`].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) | 0, 7)) % 1296).toString(36).padStart(2, '0')

  // ---- labels: which leads to which, then how each is spelled ----
  for (const [from, to] of renames) {
    if (labelKey(from) === labelKey(to)) continue
    set(`l${labelKey(from)}`, 'becomes', labelKey(to))
    set(`l${labelKey(to)}`, 'becomes', null)
  }
  const names = knownLabels(doc)
  const spelled = new Set<string>([
    ...doc.labels,
    ...doc.arranged,
    ...doc.sparks.flatMap((spark) => spark.labels),
    ...doc.views.flatMap(({ title, rule }) => [title, ...rule.include, ...rule.exclude])
  ])
  for (const name of [...names, ...doc.arranged]) {
    const key = labelKey(name)
    if (textOf(state.get(`l${key}`), 'becomes') !== null) set(`l${key}`, 'becomes', null) // in use: it leads nowhere, in a circle either
    const had = textOf(state.get(`l${key}`), 'name')
    if (had === null || !spelled.has(had)) set(`l${key}`, 'name', name)
  }
  const follow = followed(state)
  const now = read(state) // with the labels as they are to be

  // 'is <client>' says only that it's there: for one that comes back, and one that only another client's change brought
  // back, which stays when that change goes. One for each client: else the newer one, deleted, would hide the other's.
  const hold = (entity: string, isBack: boolean): void => {
    const title = state.get(entity)?.get('title')
    if (isBack || (title && !isLeft(title) && patch.has(entity))) set(entity, `is ${at.by}`, true, true)
  }

  const place = (entity: string, prop: string): string | null => textOf(state.get(entity), prop)

  // ---- sparks ----
  const before = new Map(now.sparks.map((spark) => [spark.id, spark]))
  const kept = new Set(doc.sparks.map((spark) => spark.id))
  const deleted = now.sparks.filter((spark) => !kept.has(spark.id))
  const remove = (entity: string): void => {
    for (const [prop, field] of state.get(entity) ?? []) if (isContent(prop, field)) put(entity, prop, { ...field, gone: field.at })
  }
  for (const { id } of deleted) remove(`s${id}`)
  const addresses = new Set(deleted.map((spark) => spark.url))
  for (const spark of doc.sparks) {
    const entity = `s${spark.id}`
    const was = before.get(spark.id)
    // Left over from a duplicate that goes: a client that deletes this one meanwhile didn't know that.
    const isBack = !was && place(entity, 'title') !== null
    set(entity, 'title', spark.title)
    set(entity, 'url', spark.url)
    set(entity, 'thumb', spark.thumb)
    const wanted = new Set(spark.labels.map(labelKey))
    if (was && same([...wanted].toSorted(), was.labels.map(labelKey).toSorted())) {
      hold(entity, addresses.has(spark.url))
      continue
    }
    for (const [prop, { value }] of [...(state.get(entity) ?? [])]) {
      if (!prop.startsWith('#') || value !== true) continue
      const key = follow(prop.slice(1))
      if (!wanted.has(key)) set(entity, prop, false)
      else wanted.delete(key)
    }
    for (const key of wanted) set(entity, `#${key}`, true)
    hold(entity, isBack || addresses.has(spark.url))
  }
  const arrange = <Id extends string | number>(is: readonly Id[], wanted: readonly Id[], entity: (id: Id) => string, prop: string): void => {
    if (same(is, wanted) && wanted.every((id) => place(entity(id), prop) !== null)) return
    for (const [id, where] of arrangeTo(wanted, (each) => place(entity(each), prop), salt)) set(entity(id), prop, where)
  }
  arrange(
    now.sparks.map((spark) => spark.id),
    doc.sparks.map((spark) => spark.id),
    (id) => `s${id}`,
    'pos'
  )

  // ---- the two lists of labels ----
  for (const [prop, is, wanted] of [
    ['pos', now.labels, doc.labels],
    ['hand', now.arranged, doc.arranged]
  ] as const) {
    const keys = wanted.map(labelKey)
    const listed = new Set(keys)
    for (const [entity] of [...state]) if (entity.startsWith('l') && !listed.has(follow(entity.slice(1)))) set(entity, prop, null)
    if (!same(is.map(labelKey), keys)) arrange([], keys, (key) => `l${key}`, prop)
  }

  // ---- settings ----
  // Against what read makes of it: a value only a newer version knows shows as something else here, and that's no change.
  const prefs = new Map<string, Value>(Object.entries(now.prefs))
  for (const [name, value] of Object.entries(doc.prefs)) if (!state.get('p')?.has(name) || prefs.get(name) !== value) set('p', name, value, true)

  // ---- views ----
  const shown = new Map(now.views.map((view) => [view.id, view]))
  const left = new Set(doc.views.map((view) => view.id))
  for (const { id, kind } of now.views) if (!left.has(id) && state.has(`v${id}`) && kind === 'normal') remove(`v${id}`)
  for (const view of doc.views) {
    const entity = `v${view.id}`
    const stored = state.get(entity)
    const was = stored && isThere(stored) ? shown.get(view.id) : undefined
    const isNew = !was
    const isBack = isNew && place(entity, 'title') !== null
    set(entity, 'title', view.title)
    if (was?.kind !== view.kind) set(entity, 'kind', view.kind)
    if (was?.sort !== view.sort) set(entity, 'sort', view.sort)
    if (view.kind === 'normal') {
      const { rule } = view
      const type = new Map<string, [string, string]>([
        ...rule.include.map((name): [string, [string, string]] => [chipKey('label', name), ['in', '']]),
        ...rule.exclude.map((name): [string, [string, string]] => [chipKey('label', name), ['out', '']]),
        ...rule.words.map((text): [string, [string, string]] => [chipKey('text', text), ['text', text]])
      ])
      const order = chipOrder(rule)
      if (isNew || !same(chips(was.rule), chips(rule))) {
        // A chip under a label's old name goes under its new one.
        for (const [prop, { value }] of [...(state.get(entity) ?? [])]) {
          if (Array.isArray(value) && prop.startsWith('!') && CHIPS.has(String(value[0])) && !type.has(prop.slice(1))) set(entity, prop, null)
        }
        const placeOf = (key: string): string | null => {
          const value = state.get(entity)?.get(`!${key}`)?.value
          return Array.isArray(value) ? String(value[1]) : null
        }
        const moved = arrangeTo(order, placeOf, salt)
        for (const key of order) {
          const [kind = 'in', text = ''] = type.get(key) ?? []
          set(entity, `!${key}`, [kind, moved.get(key) ?? placeOf(key) ?? '', text])
        }
      }
      if (isNew || was.rule.strict !== rule.strict) set(entity, 'strict', rule.strict === true)
      // With no chip left, read tells from the times whether that was meant; with one, what's stored is what counts.
      const isMeant = rule.all && !order.length && chipOrder(was?.rule ?? rule).length > 0
      if (isNew || was.rule.all !== rule.all || isMeant) set(entity, 'all', rule.all, true)
      else if (order.length) set(entity, 'all', rule.all)
    }
    hold(entity, isBack)
  }
  arrange(
    now.views.map((view) => view.id),
    doc.views.map((view) => view.id),
    (id) => `v${id}`,
    'pos'
  )
  // Which sparks a view shows is known only now. Its order is written once it isn't simply All's.
  const after = new Map(read(state).views.map((view) => [view.id, view]))
  for (const view of doc.views) {
    if (view.kind !== 'normal' || same(after.get(view.id)?.order, view.order)) continue
    const entity = `v${view.id}`
    for (const [id, where] of arrangeTo(view.order, (each) => place(entity, `@${each}`), salt)) set(entity, `@${id}`, where)
  }
  return patch
}
