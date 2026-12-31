// Places in a list two clients can change at once: each item has a text to sort by, a new one fits between any two.
// A place: 8 digits, then more digits where something came in between. Base 36, so plain text comparison sorts it.
const BASE = 36n
const WHOLE = 8
const LONGEST = 40 // longer ones: the whole list gets new places

function digits(): string {
  return '0123456789abcdefghijklmnopqrstuvwxyz'
}
const number = (text: string): bigint => {
  let sum = 0n
  for (let at = 0; at < text.length; at++) sum = sum * BASE + BigInt(digits().indexOf(text.charAt(at)))
  return sum
}
const text = (value: bigint, length: number): string => {
  let out = ''
  for (let left = value; out.length < length; left /= BASE) out = digits().charAt(Number(left % BASE)) + out
  return out
}
function whole(place: string): bigint {
  return number(place.slice(0, WHOLE))
}

// As short as it can be and still between: not the start of after, or what's added to it could go past.
function halfway(before: string, after: string): string {
  const length = Math.max(before.length, after.length) + 1
  const [low, high] = [number(before.padEnd(length, '0')), number(after.padEnd(length, '0'))]
  const exact = text((low + high) / 2n, length)
  const starts = Array.from({ length }, (_, at) => exact.slice(0, at + 1)).slice(WHOLE - 1)
  return starts.find((short) => short > before && !after.startsWith(short)) ?? exact
}

// The places of a new list.
function first(count: number): string[] {
  return Array.from({ length: count }, (_, at) => text(number('i0000000') + BigInt(at), WHOLE))
}

// count places between two others, null: the list's end. What is put in together stays together, whatever another
// client puts there at the same time: salt is different for each client and change.
export function between(before: string | null, after: string | null, count: number, salt: string): string[] {
  const width = Math.max(1, (count - 1).toString(36).length)
  const step = (at: number): string => at.toString(36).padStart(width, '0')
  let middle: string
  if (after === null) {
    if (before === null) return first(count)
    middle = text(whole(before) + 1n, WHOLE)
  } else if (before === null) middle = text(whole(after) - 1n, WHOLE)
  else middle = halfway(before, after)
  return Array.from({ length: count }, (_, at) => `${middle}${salt}${count > 1 ? step(at) : ''}`)
}

// A run of rising places, seen from its last item.
interface Run {
  at: number
  place: string
  before: Run | undefined
}

// The items that can stay where they are: the longest run of rising places.
function staying(places: readonly (string | null)[]): Set<number> {
  const ends = Array.of<Run>() // by length of the run: the one with the best last item
  places.forEach((place, at) => {
    if (place === null) return
    let [low, high] = [0, ends.length]
    while (low < high) {
      const mid = (low + high) >> 1
      for (const end of ends.slice(mid, mid + 1)) {
        if (end.place < place) low = mid + 1
        else high = mid
      }
    }
    ends[low] = { at, place, before: ends[low - 1] }
  })
  const stay = new Set<number>()
  for (let run = ends.at(-1); run !== undefined; run = run.before) stay.add(run.at)
  return stay
}

// Each item with the place at the same position.
function paired<Id>(ids: readonly Id[], places: readonly string[]): [Id, string][] {
  return ids.flatMap((id, at) => places.slice(at, at + 1).map((place): [Id, string] => [id, place]))
}

// null: the list's end.
function below(low: string | null, high: string | null): boolean {
  return low === null || high === null || low < high
}

// The new places it takes for the items to be in this order: as few as possible.
export function arrangeTo<Id>(wanted: readonly Id[], placeOf: (id: Id) => string | null, salt: string): Map<Id, string> {
  const places = wanted.map(placeOf)
  const stay = staying(places)
  const out = new Map<Id, string>()
  let last: string | null = null
  for (let at = 0; at < wanted.length;) {
    if (stay.has(at)) {
      last = places[at++] ?? null
      continue
    }
    let end = at
    while (end < wanted.length && !stay.has(end)) end++
    const next = places[end] ?? null
    const made = between(last, next, end - at, salt)
    // No room is rare but real: nothing fits between 'ab' and 'ab0'.
    const fits = (place: string): boolean => below(last, place) && below(place, next)
    if (made.some((place) => place.length > LONGEST || !fits(place))) return new Map(paired(wanted, first(wanted.length)))
    for (const [id, place] of paired(wanted.slice(at, end), made)) out.set(id, place)
    at = end
  }
  return out
}
