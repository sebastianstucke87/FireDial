// What sync keeps of FireDial's data: a bag of fields, each with the time and the browser of its last change. Merging two
// states takes the newer one of each field, so neither the order nor repeats matter. No events and no log.

export interface Stamp {
  time: number
  by: string
}
export type Value = string | number | boolean | null | (string | number)[]
export interface Field {
  value: Value
  at: Stamp
  gone?: Stamp // deleted along with its spark or view: what was there up to this stamp. A later or unseen change brings it back
}
export type Entity = Map<string, Field>
export type State = Map<string, Entity> // 's<id>', 'v<id>', 'l<label key>', 'p'

export const compare = (a: Stamp, b: Stamp): number => a.time - b.time || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0)
export const newer = (a: Stamp | undefined, b: Stamp | undefined): Stamp | undefined => (!a ? b : !b ? a : compare(a, b) >= 0 ? a : b)

function mergeField(a: Field, b: Field): Field {
  const order = compare(a.at, b.at) || (JSON.stringify(a.value) < JSON.stringify(b.value) ? -1 : 1) // same stamp, e.g. a copied profile: any rule all share
  const { value, at } = order >= 0 ? a : b
  const gone = newer(a.gone, b.gone)
  return gone ? { value, at, gone } : { value, at }
}
// Changes into; whether anything did.
export function mergeInto(into: State, from: State): boolean {
  let isChanged = false
  for (const [key, fields] of from) {
    let own = into.get(key)
    if (!own) into.set(key, (own = new Map()))
    for (const [prop, field] of fields) {
      const had = own.get(prop)
      if (!had) {
        own.set(prop, field)
        isChanged = true
        continue
      }
      if (had === field || (compare(had.at, field.at) === 0 && had.value === field.value && !field.gone)) continue
      const merged = mergeField(had, field)
      if (JSON.stringify(merged) === JSON.stringify(had)) continue
      own.set(prop, merged)
      isChanged = true
    }
  }
  return isChanged
}
export function latest(state: State): number {
  let time = 0
  for (const fields of state.values()) for (const { at } of fields.values()) time = Math.max(time, at.time)
  return time
}

// What makes a spark or view be there: its content. A place in a list or a new preview brings none back.
export const isContent = (prop: string, { value }: Field): boolean =>
  ['title', 'url', 'all', 'strict'].includes(prop) ||
  prop.startsWith('is ') ||
  (prop.startsWith('#') && value === true) ||
  (prop.startsWith('!') && value !== null)
export const isLeft = (field: Field): boolean => !field.gone || compare(field.at, field.gone) > 0
export const isThere = (fields: Entity): boolean => fields.has('title') && [...fields].some(([prop, field]) => isContent(prop, field) && isLeft(field))

export const textOf = (fields: Entity | undefined, prop: string): string | null => {
  const value = fields?.get(prop)?.value
  return typeof value === 'string' ? value : null
}

// Which label each one is by now: renamed or merged ones lead to another. In a circle the oldest step doesn't count.
export function followed(state: State): (key: string) => string {
  const known = new Map<string, string>()
  const next = (key: string): Field | undefined => {
    const field = state.get(`l${key}`)?.get('becomes')
    return typeof field?.value === 'string' ? field : undefined
  }
  return (start) => {
    const had = known.get(start)
    if (had !== undefined) return had
    const path: string[] = []
    let key = start
    for (let step = next(key); step && !path.includes(key); step = next(key)) {
      path.push(key)
      key = String(step.value)
    }
    if (path.includes(key)) {
      const circle = path.slice(path.indexOf(key))
      const since = (each: string): Stamp => next(each)?.at ?? { time: 0, by: '' }
      key = circle.reduce((old, each) => ((compare(since(each), since(old)) || (each < old ? -1 : 1)) < 0 ? each : old))
    }
    known.set(start, key)
    return key
  }
}

export const byPlace = <Id extends string | number>(items: readonly [Id, string | null][]): Id[] =>
  items
    .toSorted(([a, placeA], [b, placeB]) => {
      if (placeA === placeB) return a < b ? -1 : 1
      if (placeA === null || placeB === null) return placeA === null ? 1 : -1
      return placeA < placeB ? -1 : 1
    })
    .map(([id]) => id)

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
