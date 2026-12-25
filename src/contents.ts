// What Organize works out before it draws anything (organize.ts): its lists, URLs as people read
// them, the range Shift marks, and the place Back returns to.

import * as z from 'zod/mini'
import { knownLabels, LabelName, labelKey, labelOrder, shownName, similarGroups } from './model.ts'
import type { Doc, Spark, SparkId } from './model.ts'

// Which entry is shown, and how far both lists are scrolled: what Back returns to.
export interface Place {
  picked: Picked
  at: [number, number]
}

export type Picked = { kind: 'all' | 'duplicates' | 'offline' | 'unlabeled' } | { kind: 'label'; name: LabelName }

// What the board lists, worked out once for each doc: every click draws from it.
export interface Contents {
  labels: Map<string, LabelName> // every label by its key, A to Z
  sparks: Spark[] // by the name they show
  byId: Map<SparkId, Spark>
  byLabel: Map<string, Spark[]> // by the label's key; labels without a spark aren't in it
  unlabeled: Spark[]
  similar: Spark[][]
}

export function contentsOf(doc: Doc): Contents {
  const order = labelOrder()
  const named = doc.sparks.map((spark) => ({ spark, name: shownName(spark) }))
  const sparks = named.sort((a, b) => order(a.name, b.name) || a.spark.id - b.spark.id).map(({ spark }) => spark)
  const byLabel = new Map<string, Spark[]>()
  for (const spark of sparks) {
    for (const key of new Set(spark.labels.map(labelKey))) {
      const all = byLabel.get(key)
      if (all) all.push(spark)
      else byLabel.set(key, [spark])
    }
  }
  return {
    labels: new Map(knownLabels(doc).map((name) => [labelKey(name), name])),
    sparks,
    byId: new Map(sparks.map((spark) => [spark.id, spark])),
    byLabel,
    unlabeled: sparks.filter((spark) => !spark.labels.length),
    similar: similarGroups(doc.sparks)
  }
}

// A URL as people read it. whole: all that may tell two duplicates apart, only https:// left out.
export function shortUrl(url: string, whole = false): string {
  if (whole) return decoded(url.replace(/^https:\/\//, ''))
  const parsed = URL.parse(url)
  if (!parsed) return url
  const { protocol, host, pathname } = parsed
  return decoded(`${/^https?:$/.test(protocol) ? host : protocol}${pathname}`.replace(/^www\./, '').replace(/\/$/, ''))
}

function decoded(text: string): string {
  try {
    return decodeURI(text)
  } catch {
    return text // a % that encodes nothing
  }
}

// The name a spark shows: without a title, its URL.
export function nameOf(spark: Spark): string {
  return spark.title || shortUrl(spark.url)
}

// The items from one to the other, whichever comes first; without the first, only the other.
export function rangeOf<T>(items: readonly T[], from: T | null, to: T): T[] {
  const end = items.indexOf(to)
  const start = from === null ? end : items.indexOf(from)
  if (end < 0) return []
  return start < 0 ? [to] : items.slice(Math.min(start, end), Math.max(start, end) + 1)
}

const CHIP_GAP = 4 // px, as in newtab.css
const LEAST_CHIP = 40 // px: narrower, a label cut short says nothing

// How many of these chips fit side by side into the room, with one more behind them for those left
// out. The first is cut short rather than left out, unless too little of it would be left.
export function chipsThatFit(widths: readonly number[], more: number, room: number): number {
  let shown = 0
  let used = 0 // with the gap behind each
  for (const [index, width] of widths.entries()) {
    used += width + CHIP_GAP
    const isLast = index === widths.length - 1
    if (used + (isLast ? -CHIP_GAP : more) <= room) shown = index + 1
  }
  if (shown || !widths.length) return shown
  return widths.length === 1 || room - more - CHIP_GAP >= LEAST_CHIP ? 1 : 0
}

// A place as it comes back from the browser's history; null when it isn't one.
export function toPlace(value: unknown): Place | null {
  const schema = z.object({
    picked: z.union([z.object({ kind: z.enum(['all', 'duplicates', 'offline', 'unlabeled']) }), z.object({ kind: z.literal('label'), name: LabelName })]),
    at: z.tuple([z.number(), z.number()])
  })
  const result = schema.safeParse(value)
  return result.success ? result.data : null
}
