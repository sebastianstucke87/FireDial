// The one store behind every tab and the background script. Everything lives in storage.local:
// the doc, the undo history and the images. Each change is a read-modify-write under a lock, so
// tabs can't overwrite each other, and each tab follows the others through storage.onChanged.
//
// An image never changes once stored: a new image gets a new ThumbId and sparks point at it.
// That makes undoing an image change free; images nothing points at any more are collected later.

import * as z from 'zod/mini'

import type { Fill } from './fill.ts'
import { applySide, diff, stepKey, stepSchema, stepThumbs } from './history.ts'
import type { Step } from './history.ts'
import {
  allocSpark,
  allocViewId,
  canonicalize,
  checkLimits,
  duplicateGroups,
  emptyDoc,
  isThumbId,
  labelListSchema,
  LIMITS,
  makeView,
  mergeDuplicates,
  newThumbId,
  prefsReader,
  sparkSchema,
  textSchema,
  ThumbId,
  validItems,
  viewSchema,
  ViewId
} from './model.ts'
import type { Doc, Label, LabelName, Prefs, Filter, Sort, SparkId, SparkUrl, View } from './model.ts'

export interface KeyValue {
  get(keys: string | string[]): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
  onChanged(listener: (keys: ReadonlySet<string>) => void): void
}

export type Lock = <T>(task: () => Promise<T>) => Promise<T>

// Stryker disable all: Firefox's storage and locks, only there in the e2e tests
export const browserKeyValue: KeyValue = {
  async get(keys) {
    const data: Record<string, unknown> = await browser.storage.local.get(keys)
    return data
  },
  set: (items) => browser.storage.local.set(items),
  remove: (keys) => browser.storage.local.remove(keys),
  onChanged(listener) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') listener(new Set(Object.keys(changes)))
    })
  }
}

const LOCK_TIMEOUT = 10_000 // ms: a stuck tab must not block the others for good

export const webLock: Lock = (task) => navigator.locks.request('firedial', { signal: AbortSignal.timeout(LOCK_TIMEOUT) }, task)

// How sharp an image is: its pixels, 0 when it can't be read.
export type Sharpness = (src: string) => Promise<number>

const imagePixels: Sharpness = async (src) => {
  try {
    const bitmap = await createImageBitmap(await (await fetch(src)).blob())
    const pixels = bitmap.width * bitmap.height
    bitmap.close()
    return pixels
  } catch {
    return 0
  }
}
// Stryker restore all

export function thumbKey(id: ThumbId): string {
  return `thumb:${id}`
}

const SCHEMA = 4
function stateKeys(): string[] {
  return ['schema', 'rev', 'views', 'sparks', 'labels', 'arranged', 'prefs', 'nextIds', 'history']
}
const THUMB_CHUNK = 200 // images per storage write on import

interface HistoryMeta {
  first: number // oldest step
  cursor: number // steps before this one are undoable, from here on redoable
  end: number
}

interface State {
  doc: Doc
  rev: number
  history: HistoryMeta
  newViews: boolean // All wasn't stored yet: the next change stores it, so it keeps its id
}

// A view from outside: its order by the sparks' keys. Keys are the old ids,
// Infinity where there's none.
export interface ImportedView {
  key: number
  kind: View['kind']
  title: LabelName
  sort: Sort
  rule: Filter
  order: number[]
}

export interface ImportedSpark {
  key: number
  title: Label
  url: SparkUrl
  src: string
  labels: LabelName[]
}

export interface ImportedData {
  views: ImportedView[]
  sparks: ImportedSpark[]
  labels: LabelName[]
  arranged: LabelName[]
  prefs: Prefs
}

export interface CommitOptions {
  thumbs?: Readonly<Record<ThumbId, string>> // new images the change refers to
  active?: ViewId // the view shown while changing, for undo to return to
  unchecked?: boolean // from outside FireDial: over-limit data is kept rather than refused
  ifRevision?: number // only if the store is still at this revision
  keep?: () => SparkId | undefined // merging duplicates: the spark whose name stays, once the change is made
  joins?: number // one to undo with the step before, if the store is still at this revision
}

// A change: edits the doc it gets, and may return the view to show afterwards.
export type Mutate = (doc: Doc) => ViewId | undefined

const Position = z.pipe(z.coerce.number(), z.int())
function historyMetaSchema() {
  return z.catch(z.object({ first: Position, cursor: Position, end: Position }), { first: 0, cursor: 0, end: 0 })
}
const Revision = z.catch(z.coerce.number(), 0)
function nextIdsSchema() {
  return z.catch(z.object({ view: Revision, spark: Revision }), { view: 0, spark: 0 })
}
function listSchema() {
  return z.catch(z.array(z.unknown()), [])
}
const Fills = z.catch(z.record(z.string(), z.unknown()), {})
const StoredFill = z.object({ wide: z.string(), square: z.string() })

export function parseDoc(data: Record<string, unknown>): Doc {
  return stateReader()(data).doc
}

// Made once for many reads, as a store makes it: making the schemas takes longer than reading.
function stateReader(): (data: Record<string, unknown>) => State {
  const nextIds = nextIdsSchema()
  const list = listSchema()
  const view = viewSchema()
  const spark = sparkSchema()
  const labels = z.catch(labelListSchema(), []) // none stored before they were kept
  const prefsOf = prefsReader()
  const history = historyMetaSchema()
  return (data) => {
    const fallback = emptyDoc()
    const ids = nextIds.parse(data['nextIds'])
    const doc: Doc = {
      views: validItems(view, list.parse(data['views'])),
      sparks: validItems(spark, list.parse(data['sparks'])),
      labels: labels.parse(data['labels']),
      arranged: labels.parse(data['arranged']),
      prefs: prefsOf(data['prefs']),
      nextViewId: ids.view || fallback.nextViewId,
      nextSparkId: ids.spark || fallback.nextSparkId
    }
    const { nextViewId } = doc
    canonicalize(doc)
    return { doc, rev: Revision.parse(data['rev']), history: history.parse(data['history']), newViews: doc.nextViewId > nextViewId }
  }
}

// A doc as stored, in storage.local and on Drive.
export function docItems(doc: Doc): Record<string, unknown> {
  return {
    views: doc.views,
    sparks: doc.sparks,
    labels: doc.labels,
    arranged: doc.arranged,
    prefs: doc.prefs,
    nextIds: { view: doc.nextViewId, spark: doc.nextSparkId }
  }
}

// The parts of the doc a step touched: the others stay out of the write and out of onChanged.
function changedItems(doc: Doc, { after }: Step, newViews: boolean): Record<string, unknown> {
  const { views, sparks, labels, arranged, prefs, nextIds } = docItems(doc)
  return {
    ...(after.views.length || after.viewOrder || newViews ? { views } : {}),
    ...(after.sparks.length || after.sparkOrder ? { sparks } : {}),
    ...(after.labels ? { labels } : {}),
    ...(after.arranged ? { arranged } : {}),
    ...(after.prefs ? { prefs } : {}),
    nextIds
  }
}

// A list in parts of size, for storage reads and writes that stay small.
function inChunks<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
}

function stepKeys(from: number, to: number): string[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, index) => stepKey(from + index))
}
function parseThumbIndex(raw: unknown): ThumbId[] {
  return validItems(ThumbId, listSchema().parse(raw))
}

// Makes each item, the oldest first: new ids then follow the old ones, and Date added stays as it
// was. Those of the same age, or of none (Infinity), follow each other as they come. What's made is
// in the items' own order.
function makeByAge<Item extends { key: number }, Made>(items: readonly Item[], make: (item: Item) => Made): Made[] {
  return items
    .map((item, place) => ({ item, place }))
    .sort((a, b) => a.item.key - b.item.key) // stable; Infinity - Infinity is NaN, which counts as 0
    .map(({ item, place }) => ({ made: make(item), place }))
    .sort((a, b) => a.place - b.place)
    .map(({ made }) => made)
}

export class Store {
  doc: Doc = emptyDoc()
  private rev = 0
  private history: HistoryMeta = { first: 0, cursor: 0, end: 0 }
  private readonly kv: KeyValue
  private readonly lock: Lock
  private readonly sharpness: Sharpness
  // Made once: making them takes longer than reading.
  private readonly parseState = stateReader()
  private readonly steps = stepSchema()

  constructor(kv: KeyValue, lock: Lock, sharpness: Sharpness = imagePixels) {
    this.kv = kv
    this.lock = lock
    this.sharpness = sharpness
  }

  get revision(): number {
    return this.rev
  }

  // How many steps came before: where Undo and Redo are.
  get position(): number {
    return this.history.cursor
  }

  get canUndo(): boolean {
    return this.history.cursor > this.history.first
  }

  get canRedo(): boolean {
    return this.history.cursor < this.history.end
  }

  private adopt(state: Omit<State, 'newViews'>): void {
    this.doc = state.doc
    this.rev = state.rev
    this.history = state.history
  }

  private async read(): Promise<State> {
    return this.parseState(await this.kv.get(stateKeys()))
  }

  async load(): Promise<void> {
    const data = await this.kv.get(stateKeys())
    if (data['schema'] === SCHEMA) {
      this.adopt(this.parseState(data))
      return
    }
    await this.lock(() => this.firstStart())
    this.adopt(await this.read())
  }

  // Calls back when another tab or the background changed something; refresh() then fetches it.
  watch(listener: () => void): void {
    this.kv.onChanged((keys) => {
      if (keys.has('rev')) listener()
    })
  }

  async refresh(): Promise<boolean> {
    const state = await this.read()
    if (state.rev === this.rev) return false
    this.adopt(state)
    return true
  }

  private async firstStart(): Promise<void> {
    const { schema } = await this.kv.get('schema')
    if (schema === SCHEMA) return
    await this.kv.set({ ...docItems(emptyDoc()), schema: SCHEMA, rev: 1, history: { first: 0, cursor: 0, end: 0 }, thumbIndex: [] })
  }

  // false when ifRevision didn't match and nothing was done.
  commit(mutate: Mutate, options: CommitOptions = {}): Promise<boolean> {
    return this.lock(async () => {
      const state = await this.read()
      if (options.ifRevision !== undefined && options.ifRevision !== state.rev) return false
      const after = structuredClone(state.doc)
      const activeAfter = mutate(after) ?? options.active ?? null
      await this.merge(after, options.thumbs ?? {}, options.keep?.())
      canonicalize(after)
      if (!options.unchecked) checkLimits(after)
      const step = diff(state.doc, after, options.active ?? null, activeAfter)
      if (!step) {
        this.adopt(state)
        return true
      }
      const { first, cursor, end } = state.history
      const joined = options.joins === state.rev && cursor === end && cursor > first ? await this.joined(state.doc, after, cursor - 1, activeAfter) : null
      const at = joined ? cursor - 1 : cursor
      const overflow = at + 1 - first > LIMITS.undo
      const history = { first: overflow ? first + 1 : first, cursor: at + 1, end: at + 1 }
      const thumbs = Object.entries(options.thumbs ?? {})
      const items: Record<string, unknown> = { ...changedItems(after, step, state.newViews), rev: state.rev + 1, history, [stepKey(at)]: joined ?? step }
      for (const [id, src] of thumbs) items[`thumb:${id}`] = src
      if (thumbs.length) {
        const { thumbIndex } = await this.kv.get('thumbIndex')
        items['thumbIndex'] = [...parseThumbIndex(thumbIndex), ...thumbs.map(([id]) => id)]
      }
      await this.kv.set(items)
      const dropped = [...stepKeys(at + 1, end), ...(overflow ? [stepKey(first)] : [])]
      await this.kv.remove(dropped)
      this.adopt({ doc: after, rev: state.rev + 1, history })
      return true
    })
  }

  // One step from before the step at index to after. Null when nothing differs then.
  private async joined(doc: Doc, after: Doc, index: number, activeAfter: ViewId | null): Promise<Step | null> {
    const key = stepKey(index)
    const step = this.steps.parse((await this.kv.get(key))[key])
    if (!step) return null
    const from = structuredClone(doc)
    applySide(from, step.before)
    return diff(from, after, step.before.active, activeAfter)
  }

  // Both return the view to show, if the step knows one.
  undo(): Promise<ViewId | null> {
    return this.travel(-1)
  }

  redo(): Promise<ViewId | null> {
    return this.travel(1)
  }

  private travel(direction: -1 | 1): Promise<ViewId | null> {
    return this.lock(async () => {
      const state = await this.read()
      const { first, cursor, end } = state.history
      const index = direction === -1 ? cursor - 1 : cursor
      if (index < first || index >= end) {
        this.adopt(state)
        return null
      }
      const key = stepKey(index)
      const step = this.steps.parse((await this.kv.get(key))[key])
      const history = { first, cursor: cursor + direction, end }
      const side = step?.[direction === -1 ? 'before' : 'after']
      if (side) applySide(state.doc, side)
      await this.kv.set({ ...(step ? changedItems(state.doc, step, state.newViews) : {}), rev: state.rev + 1, history })
      this.adopt({ doc: state.doc, rev: state.rev + 1, history })
      return side?.active ?? null
    })
  }

  // Import: replaces all data and can't be undone. Ids carry on from the old doc, so nothing
  // that still refers to an old id (another tab, the bookmark map) can mix them up.
  replaceAll(data: ImportedData): Promise<ViewId> {
    return this.lock(async () => {
      const state = await this.read()
      const { thumbIndex } = await this.kv.get('thumbIndex')
      const { nextViewId, nextSparkId } = state.doc
      const doc: Doc = { views: [], sparks: [], labels: data.labels, arranged: data.arranged, prefs: data.prefs, nextViewId, nextSparkId }
      const oldThumbs = parseThumbIndex(thumbIndex)
      // An image already here keeps its id, so sync doesn't move it again.
      const known = await this.imagesById(oldThumbs)
      const kept = new Set([...known.values()].flat())
      const thumbs = new Map<ThumbId, string>()
      const sparkIds = new Map<number, SparkId>()
      doc.sparks = makeByAge(data.sparks, (spark) => {
        const thumb = spark.src ? (known.get(spark.src)?.shift() ?? newThumbId()) : null
        if (thumb) thumbs.set(thumb, spark.src)
        const made = allocSpark(doc, { title: spark.title, url: spark.url, thumb, labels: spark.labels })
        sparkIds.set(spark.key, made.id)
        return made
      })
      doc.views = makeByAge(data.views, ({ kind, title, sort, rule, order }) => {
        const view = makeView(allocViewId(doc), kind, title)
        return { ...view, sort, rule, order: order.flatMap((key) => sparkIds.get(key) ?? []) }
      })
      await this.merge(doc, Object.fromEntries(thumbs))
      canonicalize(doc) // All gets its own filter
      const used = new Set(doc.sparks.map((spark) => spark.thumb))
      for (const id of [...thumbs.keys()]) if (!used.has(id)) thumbs.delete(id) // a merged copy's image isn't stored
      checkLimits(doc)
      const entries = [...thumbs].filter(([id]) => !kept.has(id))
      for (const part of inChunks(entries, THUMB_CHUNK)) await this.kv.set(Object.fromEntries(part.map(([id, src]) => [thumbKey(id), src])))
      const history = { first: 0, cursor: 0, end: 0 }
      await this.kv.set({ ...docItems(doc), rev: state.rev + 1, history, thumbIndex: [...thumbs.keys()] })
      await this.kv.remove(['thumbFills', ...stepKeys(state.history.first, state.history.end), ...oldThumbs.filter((id) => !thumbs.has(id)).map(thumbKey)])
      this.adopt({ doc, rev: state.rev + 1, history })
      return doc.views.find((view) => view.kind === 'all')?.id ?? ViewId.parse(0)
    })
  }

  // While the doc merges duplicates, those it has become one. Only their previews are read, for
  // their sharpness: new ones from fresh, the others from storage.
  private async merge(doc: Doc, fresh: Readonly<Record<ThumbId, string>>, keep?: SparkId): Promise<void> {
    if (!doc.prefs.mergeDuplicates) return
    const stored = await this.thumbs(duplicateGroups(doc.sparks).flatMap((group) => group.map((spark) => spark.thumb).filter(isThumbId)))
    const sharpness = new Map<ThumbId, number>()
    for (const [id, src] of stored) sharpness.set(id, await this.sharpness(fresh[id] ?? src))
    mergeDuplicates(doc, sharpness, keep)
  }

  // The images stored here, each with its ids: one image may show on several sparks.
  private async imagesById(ids: readonly ThumbId[]): Promise<Map<string, ThumbId[]>> {
    const known = new Map<string, ThumbId[]>()
    for (const part of inChunks(ids, THUMB_CHUNK)) {
      const found = await this.kv.get(part.map(thumbKey))
      for (const id of part) {
        const src = found[thumbKey(id)]
        if (typeof src === 'string') known.set(src, [...(known.get(src) ?? []), id])
      }
    }
    return known
  }

  // The images stored here, as they are: an import leaves these as they are, so they keep their id.
  async images(): Promise<Set<string>> {
    const { thumbIndex } = await this.kv.get('thumbIndex')
    return new Set((await this.imagesById(parseThumbIndex(thumbIndex))).keys())
  }

  // The ids of the images stored here.
  async thumbIds(): Promise<Set<ThumbId>> {
    const { thumbIndex } = await this.kv.get('thumbIndex')
    return new Set(parseThumbIndex(thumbIndex))
  }

  async thumbs(ids: readonly ThumbId[]): Promise<Map<ThumbId, string>> {
    const stored = await this.kv.get(ids.map(thumbKey))
    const text = textSchema()
    return new Map(ids.map((id) => [id, text.parse(stored[thumbKey(id)])]))
  }

  // What fills the space around the images. Worked out where an image is shown: an image never
  // changes, so neither does its fill, and losing an entry only costs a new look.
  async fills(): Promise<Map<ThumbId, Fill>> {
    const { thumbFills } = await this.kv.get('thumbFills')
    const fills = new Map<ThumbId, Fill>()
    for (const [id, stored] of Object.entries(Fills.parse(thumbFills))) {
      const fill = StoredFill.safeParse(stored)
      if (isThumbId(id) && fill.success) fills.set(id, fill.data)
    }
    return fills
  }

  async saveFills(fills: ReadonlyMap<ThumbId, Fill>): Promise<void> {
    await this.kv.set({ thumbFills: Object.fromEntries(fills) })
    await this.kv.remove('thumbColors') // where versions before 2026-12-29 had one color for each
  }

  // Removes images that neither the doc nor the undo history can reach any more.
  collectGarbage(): Promise<number> {
    return this.lock(async () => {
      const state = await this.read()
      const { thumbIndex } = await this.kv.get('thumbIndex')
      const live = new Set(state.doc.sparks.map((spark) => spark.thumb))
      const keys = stepKeys(state.history.first, state.history.end)
      const stored = keys.length ? await this.kv.get(keys) : {}
      for (const key of keys) {
        const step: Step | null = this.steps.parse(stored[key])
        if (step) stepThumbs(step).forEach((thumb) => live.add(thumb))
      }
      const index = parseThumbIndex(thumbIndex)
      const dead = index.filter((id) => !live.has(id))
      if (dead.length) {
        await this.kv.set({ thumbIndex: index.filter((id) => live.has(id)) })
        await this.kv.remove(dead.map(thumbKey))
        const fills = await this.fills()
        dead.forEach((id) => fills.delete(id))
        await this.saveFills(fills)
      }
      return dead.length
    })
  }
}
