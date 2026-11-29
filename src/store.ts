// The one store behind every tab and the background script. Everything lives in storage.local:
// the doc, the undo history and the images. Each change is a read-modify-write under a lock, so
// tabs can't overwrite each other, and each tab follows the others through storage.onChanged.
//
// An image never changes once stored: a new image gets a new ThumbId and sparks point at it.
// That makes undoing an image change free; images nothing points at any more are collected later.

import * as z from 'zod/mini'

import { applySide, diff, stepKey, stepSchema, stepThumbs } from './history.ts'
import type { Step } from './history.ts'
import {
  allocSpark,
  canonicalize,
  checkLimits,
  emptyDoc,
  isThumbId,
  LIMITS,
  makeView,
  newThumbId,
  prefsReader,
  sparkSchema,
  textSchema,
  ThumbId,
  validItems,
  viewSchema,
  ViewId
} from './model.ts'
import type { Doc, Label, LabelName, Prefs, Rule, Sort, SparkId, SparkUrl, View } from './model.ts'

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
// Stryker restore all

export function thumbKey(id: ThumbId): string {
  return `thumb:${id}`
}

const SCHEMA = 4
function stateKeys(): string[] {
  return ['schema', 'rev', 'views', 'sparks', 'prefs', 'nextIds', 'history']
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
}

// A view from outside: its order by the sparks' keys.
export interface ImportedView {
  kind: View['kind']
  title: LabelName
  sort: Sort
  rule: Rule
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
  prefs: Prefs
}

export interface CommitOptions {
  thumbs?: Readonly<Record<ThumbId, string>> // new images the change refers to
  active?: ViewId // the view shown while changing, for undo to return to
  unchecked?: boolean // from outside FireDial: over-limit data is kept rather than refused
  ifRevision?: number // only if the store is still at this revision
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
const Colors = z.catch(z.record(z.string(), z.unknown()), {})

export function parseDoc(data: Record<string, unknown>): Doc {
  return stateReader()(data).doc
}

// Made once for many reads, as a store makes it: making the schemas takes longer than reading.
function stateReader(): (data: Record<string, unknown>) => State {
  const nextIds = nextIdsSchema()
  const list = listSchema()
  const view = viewSchema()
  const spark = sparkSchema()
  const prefsOf = prefsReader()
  const history = historyMetaSchema()
  return (data) => {
    const fallback = emptyDoc()
    const ids = nextIds.parse(data['nextIds'])
    const doc: Doc = {
      views: validItems(view, list.parse(data['views'])),
      sparks: validItems(spark, list.parse(data['sparks'])),
      prefs: prefsOf(data['prefs']),
      nextViewId: ids.view || fallback.nextViewId,
      nextSparkId: ids.spark || fallback.nextSparkId
    }
    canonicalize(doc)
    return { doc, rev: Revision.parse(data['rev']), history: history.parse(data['history']) }
  }
}

// A doc as stored, in storage.local and on Drive.
export function docItems(doc: Doc): Record<string, unknown> {
  return {
    views: doc.views,
    sparks: doc.sparks,
    prefs: doc.prefs,
    nextIds: { view: doc.nextViewId, spark: doc.nextSparkId }
  }
}

// The parts of the doc a step touched: the others stay out of the write and out of onChanged.
function changedItems(doc: Doc, { after }: Step): Record<string, unknown> {
  const { views, sparks, prefs, nextIds } = docItems(doc)
  return {
    ...(after.views.length || after.viewOrder ? { views } : {}),
    ...(after.sparks.length || after.sparkOrder ? { sparks } : {}),
    ...(after.prefs ? { prefs } : {}),
    nextIds
  }
}

function stepKeys(from: number, to: number): string[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, index) => stepKey(from + index))
}
function parseThumbIndex(raw: unknown): ThumbId[] {
  return validItems(ThumbId, listSchema().parse(raw))
}

export class Store {
  doc: Doc = emptyDoc()
  private rev = 0
  private history: HistoryMeta = { first: 0, cursor: 0, end: 0 }
  private readonly kv: KeyValue
  private readonly lock: Lock
  // Made once: making them takes longer than reading.
  private readonly parseState = stateReader()
  private readonly steps = stepSchema()

  constructor(kv: KeyValue, lock: Lock) {
    this.kv = kv
    this.lock = lock
  }

  get revision(): number {
    return this.rev
  }

  get canUndo(): boolean {
    return this.history.cursor > this.history.first
  }

  get canRedo(): boolean {
    return this.history.cursor < this.history.end
  }

  private adopt(state: State): void {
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
      canonicalize(after)
      if (!options.unchecked) checkLimits(after)
      const step = diff(state.doc, after, options.active ?? null, activeAfter)
      if (!step) {
        this.adopt(state)
        return true
      }
      const { first, cursor } = state.history
      const overflow = cursor + 1 - first > LIMITS.undo
      const history = { first: overflow ? first + 1 : first, cursor: cursor + 1, end: cursor + 1 }
      const thumbs = Object.entries(options.thumbs ?? {})
      const items: Record<string, unknown> = { ...changedItems(after, step), rev: state.rev + 1, history, [stepKey(cursor)]: step }
      for (const [id, src] of thumbs) items[`thumb:${id}`] = src
      if (thumbs.length) {
        const { thumbIndex } = await this.kv.get('thumbIndex')
        items['thumbIndex'] = [...parseThumbIndex(thumbIndex), ...thumbs.map(([id]) => id)]
      }
      await this.kv.set(items)
      const dropped = [...stepKeys(cursor + 1, state.history.end), ...(overflow ? [stepKey(first)] : [])]
      if (dropped.length) await this.kv.remove(dropped)
      this.adopt({ doc: after, rev: state.rev + 1, history })
      return true
    })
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
      const index = direction < 0 ? cursor - 1 : cursor
      if (index < first || index >= end) {
        this.adopt(state)
        return null
      }
      const key = stepKey(index)
      const step = this.steps.parse((await this.kv.get(key))[key])
      const history = { first, cursor: cursor + direction, end }
      const side = step?.[direction < 0 ? 'before' : 'after']
      if (side) applySide(state.doc, side)
      await this.kv.set({ ...(step ? changedItems(state.doc, step) : {}), rev: state.rev + 1, history })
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
      const doc: Doc = { views: [], sparks: [], prefs: data.prefs, nextViewId: state.doc.nextViewId, nextSparkId: state.doc.nextSparkId }
      const oldThumbs = parseThumbIndex(thumbIndex)
      // An image already here keeps its id, so sync doesn't move it again.
      const known = await this.imagesById(oldThumbs)
      const kept = new Set([...known.values()].flat())
      const thumbs = new Map<ThumbId, string>()
      const sparkIds = new Map<number, SparkId>()
      for (const spark of data.sparks) {
        const thumb = spark.src ? (known.get(spark.src)?.shift() ?? newThumbId()) : null
        if (thumb) thumbs.set(thumb, spark.src)
        sparkIds.set(spark.key, allocSpark(doc, { title: spark.title, url: spark.url, thumb, labels: spark.labels }).id)
      }
      for (const { kind, title, sort, rule, order } of data.views) {
        const view = makeView(ViewId.parse(doc.nextViewId), kind, title)
        doc.nextViewId += 1
        doc.views.push({ ...view, sort, rule, order: order.flatMap((key) => sparkIds.get(key) ?? []) })
      }
      canonicalize(doc) // a title twice: the first one stays; All and Unlabeled get their own rules
      checkLimits(doc)
      const entries = [...thumbs].filter(([id]) => !kept.has(id))
      for (let start = 0; start < entries.length; start += THUMB_CHUNK) {
        await this.kv.set(Object.fromEntries(entries.slice(start, start + THUMB_CHUNK).map(([id, src]) => [thumbKey(id), src])))
      }
      const history = { first: 0, cursor: 0, end: 0 }
      await this.kv.set({ ...docItems(doc), rev: state.rev + 1, history, thumbIndex: [...thumbs.keys()] })
      await this.kv.remove(['thumbColors', ...stepKeys(state.history.first, state.history.end), ...oldThumbs.filter((id) => !thumbs.has(id)).map(thumbKey)])
      this.adopt({ doc, rev: state.rev + 1, history })
      return doc.views.find((view) => view.kind === 'all')?.id ?? ViewId.parse(0)
    })
  }

  // The images stored here, each with its ids: one image may show on several sparks.
  private async imagesById(ids: readonly ThumbId[]): Promise<Map<string, ThumbId[]>> {
    const known = new Map<string, ThumbId[]>()
    for (let start = 0; start < ids.length; start += THUMB_CHUNK) {
      const part = ids.slice(start, start + THUMB_CHUNK)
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
    if (!ids.length) return new Map()
    const stored = await this.kv.get(ids.map(thumbKey))
    const text = textSchema()
    return new Map(ids.map((id) => [id, text.parse(stored[thumbKey(id)])]))
  }

  // Main colors of the images, '' for an image without one. Worked out where an image is shown:
  // an image never changes, so neither does its color, and losing an entry only costs a new look.
  async colors(): Promise<Map<ThumbId, string>> {
    const { thumbColors } = await this.kv.get('thumbColors')
    const colors = new Map<ThumbId, string>()
    const text = textSchema()
    for (const [id, color] of Object.entries(Colors.parse(thumbColors))) {
      if (isThumbId(id)) colors.set(id, text.parse(color))
    }
    return colors
  }

  saveColors(colors: ReadonlyMap<ThumbId, string>): Promise<void> {
    return this.kv.set({ thumbColors: Object.fromEntries(colors) })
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
        const colors = await this.colors()
        dead.forEach((id) => colors.delete(id))
        await this.saveColors(colors)
      }
      return dead.length
    })
  }
}
