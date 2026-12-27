// What the page works out from the sparks before it draws anything: which there are by label, those
// alike, URLs as people read them, and how many label chips fit.

import { knownLabels, labelKey, labelOrder, shownName, similarGroups } from './model.ts'
import type { Doc, LabelName, Spark } from './model.ts'

export interface Contents {
  names: LabelName[] // every label, A to Z
  sparks: Spark[] // by the name they show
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
    names: knownLabels(doc),
    sparks,
    byLabel,
    unlabeled: sparks.filter((spark) => !spark.labels.length),
    similar: similarGroups(doc.sparks)
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// Stands in for a spark's preview and icon while it has neither.
export function letterOf(preview: { title: string; url: string }): string {
  const host = preview.url.replace(/^[a-z]+:\/+(www\.)?/i, '')
  return (preview.title.trim() || host).charAt(0)
}

// A URL as people read it. whole: all that may tell two duplicates apart, only https:// left out.
export function shortUrl(url: string, whole = false): string {
  if (whole) return decoded(url.replace(/^https:\/\//, ''))
  const parsed = URL.parse(url)
  if (!parsed) return url
  const { protocol, host, pathname } = parsed
  return decoded(`${['http:', 'https:'].includes(protocol) ? host : protocol}${pathname}`.replace(/^www\./, '').replace(/\/$/, ''))
}

function decoded(text: string): string {
  try {
    return decodeURI(text)
  } catch {
    return text // a % that encodes nothing
  }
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
