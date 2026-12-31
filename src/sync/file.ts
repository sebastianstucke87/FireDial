// A browser's sync file: the state as text, and back. What comes in is checked field by field.

import { labelKey, SparkUrl, ThumbId, toLabelName } from '../model.ts'
import type { Entity, Stamp, State, Value } from './state.ts'

// ---- a client's one file ----
export function ownFormat(): string {
  return '2026-12-29'
}
export function pack(state: State, by: string): string {
  const stamps: [number, number][] = []
  const [index, clients] = [new Map<string, number>(), new Map<string, number>()]
  const stampAt = (at: Stamp): number => {
    const key = `${at.time} ${at.by}`
    let found = index.get(key)
    if (found === undefined) {
      const client = clients.get(at.by) ?? clients.size
      clients.set(at.by, client)
      index.set(key, (found = stamps.push([at.time, client]) - 1))
    }
    return found
  }
  const fields: Record<string, Record<string, unknown[]>> = {}
  for (const [entity, props] of state) {
    const out: Record<string, unknown[]> = {}
    for (const [prop, { value, at, gone }] of props) out[prop] = gone ? [value, stampAt(at), stampAt(gone)] : [value, stampAt(at)]
    fields[entity] = out
  }
  return JSON.stringify({ format: ownFormat(), by, clients: [...clients.keys()], stamps, fields })
}
// Times past this (the year 2100) are a mistake, never a clock: one of 2 ** 53 would leave no later one for anybody.
export const LAST_TIME = 4102444800000
function isTime(time: unknown): time is number {
  return Number.isSafeInteger(time) && Number(time) >= 0 && Number(time) <= LAST_TIME
}
function isId(id: string): boolean {
  return /^(0|[1-9]\d{0,15})$/.test(id) && Number.isSafeInteger(Number(id))
}
function isPlace(value: unknown): boolean {
  return value === null || (typeof value === 'string' && /^[0-9a-z]{8,64}$/.test(value))
}
function isSetPlace(value: Value): boolean {
  return value !== null && isPlace(value)
}
function isName(value: Value): value is string {
  return typeof value === 'string' && toLabelName(value) !== null
}
function isPlain(value: unknown): value is Value {
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((each) => typeof each === 'string' || Number.isFinite(each))
  return value === null || typeof value === 'string' || typeof value === 'boolean'
}
// Whether read can do something with it. What it doesn't know, a newer version may: that stays.
function isRightOfSpark(prop: string, value: Value): boolean {
  if (prop === 'title') return typeof value === 'string'
  // As strict as the store: a spark it drops would count as deleted here.
  if (prop === 'url') return typeof value === 'string' && value.trim() === value && SparkUrl.safeParse(value).success
  if (prop === 'thumb') return value === null || ThumbId.safeParse(value).success
  return true
}
function isRightOfView(prop: string, value: Value): boolean {
  if (prop === 'title') return isName(value)
  if (prop === 'kind' || prop === 'sort') return typeof value === 'string'
  if (prop.startsWith('@')) return isId(prop.slice(1)) && isSetPlace(value)
  if (prop.startsWith('!')) return value === null || (Array.isArray(value) && value.length > 1)
  return true
}
function isRightOfLabel(key: string, prop: string, value: Value): boolean {
  if (prop === 'name') return isName(value) && labelKey(value) === key
  if (prop === 'becomes') return value === null || typeof value === 'string'
  if (prop === 'pos' || prop === 'hand') return isPlace(value)
  return true
}
function isRight(entity: string, prop: string, value: Value): boolean {
  if (prop === '__proto__' || entity === '__proto__') return false
  const kind = entity[0]
  if (kind === 'l') return isRightOfLabel(entity.slice(1), prop, value)
  if (kind !== 's' && kind !== 'v') return true
  if (prop.startsWith('#') || prop.startsWith('is ') || prop === 'all' || prop === 'strict') return typeof value === 'boolean'
  if (prop === 'pos') return isSetPlace(value)
  return kind === 's' ? isRightOfSpark(prop, value) : isRightOfView(prop, value)
}
// What an object holds by name; nothing of anything else.
function record(value: unknown): Map<string, unknown> {
  return new Map<string, unknown>(Array.isArray(value) ? [] : Object.entries(value ?? {}))
}
function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}
// null: from a newer version, to be left alone. Throws if it's no file of ours at all. A field that's broken is left out,
// so the others' value of it stays; it never keeps the rest from being read.
export function unpack(text: string): { by: string; state: State } | null {
  const parsed: unknown = JSON.parse(text)
  const raw = record(parsed)
  const [format, by] = [raw.get('format'), raw.get('by')]
  if (typeof format !== 'string' || typeof by !== 'string') throw new Error('not a sync file')
  if (format !== ownFormat()) return null
  const clients = listOf(raw.get('clients'))
  const stamps = listOf(raw.get('stamps')).map((each): Stamp | null => {
    const [time, at] = listOf(each)
    const client = clients[Number(at)]
    return isTime(time) && typeof client === 'string' ? { time, by: client } : null
  })
  const stampAt = (at: unknown): Stamp | null => (typeof at === 'number' && stamps[at]) || null
  const state: State = new Map()
  for (const [entity, props] of record(raw.get('fields'))) {
    if ((entity[0] === 's' || entity[0] === 'v') && !isId(entity.slice(1))) continue
    const fields: Entity = new Map()
    for (const [prop, field] of record(props)) {
      const [value, at, gone] = listOf(field)
      const [set, deleted] = [stampAt(at), stampAt(gone)]
      // Deleted, but nobody can say when: left out, or it would come back.
      if (!set || (gone !== undefined && !deleted) || !isPlain(value) || !isRight(entity, prop, value)) continue
      fields.set(prop, deleted ? { value, at: set, gone: deleted } : { value, at: set })
    }
    if (fields.size) state.set(entity, fields)
  }
  return { by, state }
}
