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

function inOrder<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0
}
export function compare(a: Stamp, b: Stamp): number {
  return a.time - b.time || inOrder(a.by, b.by)
}
export function newer(a: Stamp | undefined, b: Stamp | undefined): Stamp | undefined {
  return !a ? b : !b ? a : compare(a, b) >= 0 ? a : b
}

// The same stamp with two values, e.g. from a copied profile: any rule will do that all share.
function compareFields(a: Field, b: Field): number {
  return compare(a.at, b.at) || (a.value === b.value ? 0 : inOrder(JSON.stringify(a.value), JSON.stringify(b.value)))
}

// Changes into; whether anything did.
export function mergeInto(into: State, from: State): boolean {
  let isChanged = false
  for (const [key, fields] of from) {
    let own = into.get(key)
    if (!own) into.set(key, (own = new Map()))
    for (const [prop, field] of fields) {
      const had = own.get(prop)
      const last = had && compareFields(had, field) >= 0 ? had : field
      const gone = newer(had?.gone, field.gone)
      if (last === had && gone === had.gone) continue
      own.set(prop, gone ? { value: last.value, at: last.at, gone } : last)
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
export function isContent(prop: string, { value }: Field): boolean {
  return (
    ['title', 'url', 'all', 'strict'].includes(prop) ||
    prop.startsWith('is ') ||
    (prop.startsWith('#') && value === true) ||
    (prop.startsWith('!') && value !== null)
  )
}
export function isLeft(field: Field): boolean {
  return !field.gone || compare(field.at, field.gone) > 0
}
export function isThere(fields: Entity): boolean {
  return fields.has('title') && [...fields].some(([prop, field]) => isContent(prop, field) && isLeft(field))
}

export const textOf = (fields: Entity | undefined, prop: string): string | null => {
  const value = fields?.get(prop)?.value
  return typeof value === 'string' ? value : null
}

// Which label each one is by now: renamed or merged ones lead to another. In a circle the oldest step doesn't count.
export function followed(state: State): (key: string) => string {
  const known = new Map<string, string>()
  const next = (key: string): { to: string; at: Stamp } | null => {
    const field = state.get(`l${key}`)?.get('becomes')
    return typeof field?.value === 'string' ? { to: field.value, at: field.at } : null
  }
  return (start) => {
    const had = known.get(start)
    if (had !== undefined) return had
    const steps = new Map<string, Stamp>()
    let key = start
    for (let step = next(key); step && !steps.has(key); step = next(key)) {
      steps.set(key, step.at)
      key = step.to
    }
    if (steps.has(key)) {
      const path = [...steps]
      const circle = path.slice(path.findIndex(([each]) => each === key))
      const [oldest = key] = circle.toSorted(([a, atA], [b, atB]) => compare(atA, atB) || inOrder(a, b)).map(([each]) => each)
      key = oldest
    }
    known.set(start, key)
    return key
  }
}

// Those without a place go last, those with the same one by their ids: every client shows the same order.
export function sortedByPlace<Item>(items: readonly (readonly [id: string | number, place: string | null, item: Item])[]): Item[] {
  return items
    .toSorted(([a, placeA], [b, placeB]) => Number(placeA === null) - Number(placeB === null) || inOrder(String(placeA), String(placeB)) || inOrder(a, b))
    .map(([, , item]) => item)
}
export function byPlace<Id extends string | number>(items: readonly [Id, string | null][]): Id[] {
  return sortedByPlace(items.map(([id, place]): [Id, string | null, Id] => [id, place, id]))
}

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
