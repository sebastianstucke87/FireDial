// Places in a list two clients can change at once: each item has a text to sort by, a new one fits between any two.
// A place: 8 digits, then more digits where something came in between. Base 36, so plain text comparison sorts it.
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
const BASE = 36n
const WHOLE = 8
const LONGEST = 40 // longer ones: the whole list gets new places

const number = (text: string): bigint => [...text].reduce((sum, digit) => sum * BASE + BigInt(DIGITS.indexOf(digit)), 0n)
const text = (value: bigint, length: number): string => {
  let out = ''
  for (let left = value; out.length < length; left /= BASE) out = DIGITS.charAt(Number(left % BASE)) + out
  return out
}
const whole = (place: string): bigint => number(place.slice(0, WHOLE))

// count places between two others, null: the list's end. What is put in together stays together, whatever another
// client puts there at the same time: salt is different for each client and change.
export function between(before: string | null, after: string | null, count: number, salt: string): string[] {
  const width = Math.max(1, (count - 1).toString(36).length)
  const step = (at: number): string => at.toString(36).padStart(width, '0')
  const all = Array.from({ length: count }, (_, at) => at)
  if (before === null && after === null) return all.map((at) => text(number('i0000000') + BigInt(at), WHOLE))
  let middle: string
  if (after === null) middle = text(whole(before ?? '') + 1n, WHOLE)
  else if (before === null) middle = text(whole(after) - 1n, WHOLE)
  else {
    const length = Math.max(before.length, after.length) + 1
    const [low, high] = [number(before.padEnd(length, '0')), number(after.padEnd(length, '0'))]
    const exact = text((low + high) / 2n, length)
    middle = exact
    // As short as it can be and still between: not the start of after, or what's added to it could go past.
    for (let cut = WHOLE; cut < length; cut++) {
      const short = exact.slice(0, cut)
      if (short > before && short < after && !after.startsWith(short)) {
        middle = short
        break
      }
    }
  }
  return all.map((at) => `${middle}${salt}${count > 1 ? step(at) : ''}`)
}

// The items that can stay where they are: the longest run of rising places.
function staying(places: readonly (string | null)[]): Set<number> {
  const ends: number[] = [] // by length of the run: the index its best last one has
  const before: number[] = []
  places.forEach((place, at) => {
    if (place === null) return
    let [low, high] = [0, ends.length]
    while (low < high) {
      const mid = (low + high) >> 1
      if ((places[ends[mid] ?? 0] ?? '') < place) low = mid + 1
      else high = mid
    }
    before[at] = ends[low - 1] ?? -1
    ends[low] = at
  })
  const stay = new Set<number>()
  for (let at = ends.at(-1) ?? -1; at >= 0; at = before[at] ?? -1) stay.add(at)
  return stay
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
    const fits = (place: string): boolean => (last === null || place > last) && (next === null || place < next)
    if (made.some((place) => place.length > LONGEST || !fits(place)))
      return new Map(between(null, null, wanted.length, '').map((place, i) => [wanted[i] as Id, place]))
    made.forEach((place, i) => out.set(wanted[at + i] as Id, place))
    last = made.at(-1) ?? last
    at = end
  }
  return out
}
