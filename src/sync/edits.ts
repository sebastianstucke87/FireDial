// What sync has to know of the changes made here since it last looked, and can't tell from the doc: which sparks and
// views were deleted (missing alone doesn't say so: storage may be broken) and which labels got another name. The store keeps
// it with each change, in one write, and only while sync is on.

import * as z from 'zod/mini'

import type { Doc } from '../model.ts'

export type Renames = readonly (readonly [from: string, to: string])[]
export interface Edits {
  rev: number // the store's revision with the last change noted here: another one says that an older FireDial changed something since
  seen: number // the revision sync has taken in; another one: something changed here since
  gone: readonly string[] // 's<id>', 'v<id>'
  renames: Renames
}
export function editsKey(): string {
  return 'syncEdits'
}
export function noEdits(rev: number): Edits {
  return { rev, seen: rev, gone: [], renames: [] }
}
// null: sync is off.
export function parseEdits(raw: unknown): Edits | null {
  const schema = z.object({ rev: z.number(), seen: z.number(), gone: z.array(z.string()), renames: z.array(z.tuple([z.string(), z.string()])) })
  return schema.safeParse(raw).data ?? null
}

function entitiesOf(doc: Doc): string[] {
  return [...doc.sparks.map(({ id }) => `s${id}`), ...doc.views.map(({ id }) => `v${id}`)]
}

// With one more change of the store, from one revision to another.
export function withChange(edits: Edits, before: Doc, after: Doc, [from, to]: readonly [from: number, to: number], renames: Renames = []): Edits {
  const here = new Set(entitiesOf(after))
  const gone = new Set([...edits.gone, ...entitiesOf(before)].filter((entity) => !here.has(entity)))
  return { rev: edits.rev === from ? to : edits.rev, seen: edits.seen, gone: [...gone], renames: [...edits.renames, ...renames] }
}

const LEAP = 2 ** 30
const DAY = 86_400 // seconds
// Keeps browsers apart, no secret.
export function dice(sides: number): number {
  return Math.floor(Math.random() * sides)
}

// New sparks and views get ids no other browser gives out: after every id there and after the clock, by a random leap. With a
// wrong clock somewhere, two browsers would otherwise count on from the same highest id.
export function leapIds(doc: Pick<Doc, 'nextSparkId' | 'nextViewId'>, now: number): void {
  doc.nextSparkId = Math.max(doc.nextSparkId, now * 1024) + dice(LEAP)
  // Seconds since 2026, and a leap of up to a day: older versions take ids from 900,000,000 on for their own entries.
  doc.nextViewId = Math.max(doc.nextViewId, Math.floor((now - Date.UTC(2026, 0)) / 1000)) + dice(DAY)
}
