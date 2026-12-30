// A browser's sync file: the state as text, and back. What comes in is checked field by field.

import { labelKey, SparkUrl, ThumbId, toLabelName } from '../model.ts'
import type { Entity, Stamp, State, Value } from './state.ts'

// ---- a client's one file ----
export const FORMAT = '2026-12-29'
export function pack(state: State, by: string): string {
  const [stamps, index]: [[number, number][], Map<string, number>] = [[], new Map()]
  const clients: string[] = []
  const stampAt = (at: Stamp): number => {
    const key = `${at.time} ${at.by}`
    let found = index.get(key)
    if (found === undefined) {
      if (!clients.includes(at.by)) clients.push(at.by)
      index.set(key, (found = stamps.push([at.time, clients.indexOf(at.by)]) - 1))
    }
    return found
  }
  const fields: Record<string, Record<string, unknown[]>> = {}
  for (const [entity, props] of state) {
    const out: Record<string, unknown[]> = {}
    for (const [prop, { value, at, gone }] of props) out[prop] = gone ? [value, stampAt(at), stampAt(gone)] : [value, stampAt(at)]
    fields[entity] = out
  }
  return JSON.stringify({ format: FORMAT, by, clients, stamps, fields })
}
// Times past this are a mistake, never a clock: one of 2 ** 53 would leave no later one for anybody.
export const LAST_TIME = Date.UTC(2100, 0)
const isTime = (time: unknown): time is number => Number.isSafeInteger(time) && Number(time) >= 0 && Number(time) <= LAST_TIME
const isId = (id: string): boolean => /^(0|[1-9]\d{0,15})$/.test(id) && Number.isSafeInteger(Number(id))
const isPlace = (value: unknown): boolean => value === null || (typeof value === 'string' && /^[0-9a-z]{8,64}$/.test(value))
const isPlain = (value: unknown): value is Value =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (Array.isArray(value) && value.every((each) => typeof each === 'string' || typeof each === 'number'))
// Whether read can do something with it. What it doesn't know, a newer version may: that stays.
function isRight(entity: string, prop: string, value: Value): boolean {
  const kind = entity[0]
  if (prop === '__proto__' || entity === '__proto__') return false
  if (kind === 's' || kind === 'v') {
    if (prop.startsWith('#') || prop.startsWith('is ') || prop === 'all' || prop === 'strict') return typeof value === 'boolean'
    if (prop === 'pos') return value !== null && isPlace(value)
  }
  if (kind === 's') {
    if (prop === 'title') return typeof value === 'string'
    if (prop === 'url') return typeof value === 'string' && value.trim() === value && SparkUrl.safeParse(value).success // as strict as the store: a spark it drops would count as deleted here
    if (prop === 'thumb') return value === null || ThumbId.safeParse(value).success
  }
  if (kind === 'v') {
    if (prop === 'title') return typeof value === 'string' && toLabelName(value) !== null
    if (prop === 'kind' || prop === 'sort') return typeof value === 'string'
    if (prop.startsWith('@')) return isId(prop.slice(1)) && value !== null && isPlace(value)
    if (prop.startsWith('!')) return value === null || (Array.isArray(value) && value.length > 1)
  }
  if (kind === 'l') {
    if (prop === 'name') return typeof value === 'string' && toLabelName(value) !== null && labelKey(value) === entity.slice(1)
    if (prop === 'becomes') return value === null || typeof value === 'string'
    if (prop === 'pos' || prop === 'hand') return isPlace(value)
  }
  return true
}
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : {})
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
// null: from a newer version, to be left alone. Throws if it's no file of ours at all. A field that's broken is left out,
// so the others' value of it stays; it never keeps the rest from being read.
export function unpack(text: string): { by: string; state: State } | null {
  const raw = record(JSON.parse(text))
  if (typeof raw['format'] !== 'string' || typeof raw['by'] !== 'string') throw new Error('not a sync file')
  if (raw['format'] !== FORMAT) return null
  const clients = listOf(raw['clients'])
  const stamps = listOf(raw['stamps']).map((each): Stamp | null => {
    const [time, at] = listOf(each)
    const by = clients[Number(at)]
    return isTime(time) && typeof by === 'string' ? { time, by } : null
  })
  const state: State = new Map()
  for (const [entity, props] of Object.entries(record(raw['fields']))) {
    if ((entity[0] === 's' || entity[0] === 'v') && !isId(entity.slice(1))) continue
    const fields: Entity = new Map()
    for (const [prop, field] of Object.entries(record(props))) {
      const [value, at, gone] = listOf(field)
      const [set, deleted] = [stamps[Number(at)], gone === undefined ? undefined : stamps[Number(gone)]]
      if (!set || deleted === null || !isPlain(value) || !isRight(entity, prop, value)) continue
      fields.set(prop, deleted ? { value, at: set, gone: deleted } : { value, at: set })
    }
    if (fields.size) state.set(entity, fields)
  }
  return { by: raw['by'], state }
}
