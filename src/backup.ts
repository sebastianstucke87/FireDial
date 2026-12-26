// Backup files.

import * as z from 'zod/mini'

import { iconsFrom, sitesOf } from './icons.ts'
import { isStoredImage } from './images.ts'
import { checksFrom } from './offline.ts'
import type { Check } from './offline.ts'
import {
  labelListSchema,
  labelTextSchema,
  LimitError,
  LIMITS,
  listOf,
  normalizePrefs,
  plural,
  textSchema,
  toLabelNames,
  toSparkUrl,
  viewSchema
} from './model.ts'
import type { Doc, ThumbId } from './model.ts'
import type { ImportedData, ImportedSpark, ImportedView } from './store.ts'

interface Parsed extends ImportedData {
  skipped: number // sparks left out because their URL is too long or empty
  icons: Map<string, string> // the sites' icons, { origin: data URL }
  checks: Map<string, Check> // the offline checks, { url: { at, offline } }
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

// firedial_1999-12-31_235959.json, in local time. auto: made before an import, a delete or a sync choice.
export function backupName(now: Date, auto: boolean): string {
  const date = `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(twoDigits).join('')
  return `firedial_${date}_${time}${auto ? '_autobackup' : ''}.json`
}

// merged: duplicates that became one with another spark.
export function importSummary(views: number, sparks: number, skipped: number, merged = 0): string {
  return `Restored ${plural(views, 'view')} with ${plural(sparks, 'spark')}${merged ? `, merged ${plural(merged, 'duplicate')}` : ''}${skipped ? `, skipped ${skipped} (URL empty or too long)` : ''}`
}

// In parts, so the file may get bigger than a single string can. No version number: an import
// reads what a file has (labels, say) and takes defaults for what it hasn't.
export function exportParts(
  doc: Doc,
  images: ReadonlyMap<ThumbId, string>,
  icons: ReadonlyMap<string, string> = new Map(),
  checks: ReadonlyMap<string, Check> = new Map()
): string[] {
  const { format, prefs, views, labels, arranged } = {
    format: 'firedial',
    prefs: doc.prefs,
    views: doc.views,
    labels: doc.labels,
    arranged: doc.arranged
  }
  const sparks = doc.sparks.map((spark, index) => {
    const { thumb, ...fields } = spark
    return `${index ? ',' : ''}${JSON.stringify({ ...fields, thumb: thumb ? (images.get(thumb) ?? '') : '' })}`
  })
  const head = `{"format":${JSON.stringify(format)},"prefs":${JSON.stringify(prefs)},"views":${JSON.stringify(views)},"labels":${JSON.stringify(labels)},"arranged":${JSON.stringify(arranged)},"icons":${JSON.stringify(Object.fromEntries(icons))},"checks":${JSON.stringify(Object.fromEntries(checks))},"sparks":[`
  return [head, ...sparks, ']}']
}

const Key = z.catch(z.number(), Infinity) // without an id: the newest

// Views come as they were saved: order by the sparks' ids in the file. A file without views is
// from a version with groups, which isn't read any more.
function backupFileSchema() {
  return z.object({
    format: z.literal('firedial'),
    views: z.array(z.unknown()),
    sparks: listOf(
      z.object({ id: Key, title: labelTextSchema(), url: textSchema(), thumb: z.catch(z.string(), ''), labels: z.catch(z.array(z.unknown()), []) })
    ),
    labels: z.catch(labelListSchema(), []), // none in a file from before
    arranged: z.catch(labelListSchema(), []),
    prefs: z.catch(z.record(z.string(), z.unknown()), {}), // none: as in a file from before each setting came
    icons: z.optional(z.unknown()),
    checks: z.optional(z.unknown())
  })
}

// A file's text: one that isn't even JSON gets the same answer as any other unknown file.
export function readBackup(text: string, merge?: boolean): Parsed {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('Unknown file format')
  }
  return parseBackup(data, merge)
}

// Over-long titles are cut, sparks with an over-long URL left out. merge: whether duplicates are
// merged here, which a file from before that setting keeps.
export function parseBackup(data: unknown, merge?: boolean): Parsed {
  const file = backupFileSchema().safeParse(data)
  if (!file.success) throw new Error('Unknown file format')
  const raw = file.data
  const sparks: ImportedSpark[] = []
  for (const { id, title, url: text, thumb, labels } of raw.sparks) {
    const url = toSparkUrl(text)
    if (url) sparks.push({ key: id, title, url, src: isStoredImage(thumb) ? thumb : '', labels: toLabelNames(labels) }) // only images are kept
  }
  const views: ImportedView[] = []
  const viewOf = viewSchema()
  for (const item of raw.views) {
    if (typeof item !== 'object' || item === null) continue
    const key = Key.parse('id' in item ? item.id : undefined)
    const view = viewOf.safeParse({ ...item, id: 0 })
    if (!view.success) continue
    const { kind, title, sort, rule, order } = view.data
    views.push({ key, kind, title, sort, rule, order })
  }
  if (views.length > LIMITS.views) throw new LimitError(`The file has ${views.length} views, FireDial holds at most ${LIMITS.views}`)
  if (sparks.length > LIMITS.sparks) throw new LimitError(`The file has ${sparks.length} sparks, FireDial holds at most ${LIMITS.sparks}`)
  if (raw.labels.length > LIMITS.labels) throw new LimitError(`The file has ${raw.labels.length} labels, FireDial holds at most ${LIMITS.labels}`)
  // Views, labels or settings alone are a backup too. With nothing to read, it would only delete what's there.
  const isEmpty = !views.some((view) => view.kind === 'normal') && !raw.labels.length && !Object.keys(raw.prefs).length
  if (!sparks.length && (raw.sparks.length || isEmpty)) throw new Error('The file has no sparks that can be read, so nothing was imported')
  const icons = iconsFrom(raw.icons, sitesOf(sparks.map((spark) => spark.url)))
  const checks = checksFrom(raw.checks, new Set(sparks.map((spark) => spark.url)))
  const prefs = normalizePrefs(raw.prefs)
  if (merge !== undefined && !('mergeDuplicates' in raw.prefs)) prefs.mergeDuplicates = merge
  return { views, sparks, labels: raw.labels, arranged: raw.arranged, prefs, skipped: raw.sparks.length - sparks.length, icons, checks }
}
