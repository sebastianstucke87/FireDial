// Sync through the user's Google Drive or OneDrive (Drive here, either one): every browser signed
// in to the same account has the same FireDial. Drive holds state.json (the doc and a version that counts up with each change) and
// one file per image, named by its id: images never change, so only missing ones move. The sites'
// icons go together in icons.json, read again only when another browser changed it; so do the
// offline checks in checks.json. The previews are there a second time for the phone, small and 25 to a
// file (small.ts): written once the sync is done, and never read here.
//
// Each browser keeps the doc as it last synced it (the base). A change here is pushed when the
// version on Drive is still the one the base came from; otherwise the newer doc is pulled first
// and the change made here is made again on top of it. A pull lands as one undo step, so it can
// be undone like any change; the undo history itself stays in each browser.

import * as z from 'zod/mini'

import { backupName, exportParts } from './backup.ts'
import type { CloudId, Drive, DriveFile } from './drive.ts'
import { cloudSchema, OfflineError, SignInError } from './drive.ts'
import { applySide, diff } from './history.ts'
import { addIcons, iconsFrom, readIcons, sitesOf } from './icons.ts'
import { addChecks, checksFrom, readChecks } from './offline.ts'
import type { Check } from './offline.ts'
import { isStoredImage } from './images.ts'
import { isSameList, keptOrder, mergeSpark, mergeView, withSameLabels } from './merge.ts'
import {
  allocViewId,
  isSameFilter,
  keepExtra,
  keepLabels,
  knownLabels,
  knowsExtra,
  LEFT_OUT,
  LimitError,
  LIMITS,
  makeView,
  normalViews,
  FILTER_EXTRAS,
  sameLabel,
  SparkId
} from './model.ts'
import type { Doc, LabelName, Prefs, ThumbId, ViewId, View } from './model.ts'
import { keepSparkCommas, keepViewCommas, labelsLeft } from './older.ts'
import { docItems, parseDoc } from './store.ts'
import type { KeyValue, Store } from './store.ts'
import { SmallPreviews } from './small.ts'
import type { Shrink } from './small.ts'
import { checksFile, iconsFile, remoteSchema, stateFile, StoredDoc, thumbName, thumbPrefix } from './remote.ts'

const ROUNDS = 5 // pull-then-push rounds before giving up until the next change
const SHOWN_FROM = 10 // previews moving at once before the page shows how far it is
// Drive requests at once: each image waits about a second for Google, not for the line. Reads can
// go wide; writes stay fewer, as Drive slows down a user who writes many files a second.
const READS = 20
const WRITES = 8
const PROGRESS_EVERY = 250 // ms between progress updates: each is a storage write
// Delete from Drive goes in this many parts, a few at once, so its bar moves even when the cloud
// deletes them all in one request.
const DELETE_STEPS = 10
const DELETES = 4

// Runs task for each item, limit at a time.
async function inParallel<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item)
  }
  await Promise.all(Array.from({ length: limit }, worker)) // a worker without items is done at once
}

// What a FireDial page asks the background for: { sync: command }.
export function syncCommandSchema() {
  return z.enum(['start', 'pull', 'now', 'drive', 'local', 'stop', 'delete'])
}
export type SyncCommand = z.infer<ReturnType<typeof syncCommandSchema>>

function stampSchema() {
  return z.object({ device: z.catch(z.string(), ''), at: z.catch(z.number(), 0) })
}
type Stamp = z.infer<ReturnType<typeof stampSchema>>

function syncStateSchema() {
  return z.object({
    on: z.catch(z.boolean(), false),
    cloud: z.catch(cloudSchema(), 'google-drive'), // syncs from before OneDrive were all Google Drive
    status: z.catch(z.enum(['off', 'syncing', 'ok', 'offline', 'signin', 'choose']), 'off'),
    email: z.catch(z.string(), ''),
    device: z.catch(z.string(), ''), // this browser, e.g. Firefox on Windows
    version: z.catch(z.number(), 0), // the version on Drive the base came from
    last: z.catch(z.nullable(stampSchema()), null), // the last change on Drive: which browser, when
    lastPull: z.catch(z.number(), 0),
    problem: z.catch(z.string(), ''), // why it's offline, for the console and bug reports; when off, why sync stopped itself
    // First sync with sparks on both sides: which to keep is up to the user.
    choice: z.catch(z.nullable(z.object({ ...stampSchema().shape, sparks: z.catch(z.number(), 0), local: z.catch(z.number(), 0) })), null)
  })
}
export type SyncState = z.infer<ReturnType<typeof syncStateSchema>>

export function parseSyncState(raw: unknown): SyncState {
  return syncStateSchema().parse(raw ?? {})
}

interface Remote {
  file: DriveFile
  version: number
  stamp: Stamp
  doc: Doc
  written: Doc // as it is on Drive, where the words of filters and their order may be missing: the next push puts that right
  files: readonly DriveFile[] // all on Drive, as listed with it
}

function content(doc: Doc): string {
  return JSON.stringify({ views: doc.views, sparks: doc.sparks, labels: doc.labels, arranged: doc.arranged, prefs: doc.prefs })
}
function same(a: Doc, b: Doc): boolean {
  return content(a) === content(b)
}
function thumbsOf(doc: Doc): Set<ThumbId> {
  return new Set(doc.sparks.flatMap((spark) => spark.thumb ?? []))
}

// The change from base to local, made again on the newer remote doc. Sparks and views made here
// may have got ids the remote doc gave to others meanwhile: those get new ones, in the order they
// were made, so Date added stays as it was. All is the same one whatever its id. A spark or view
// changed on both sides has both changes (merge.ts). One deleted on one side and changed on the other
// is as it is here: a deletion made here counts, a change made here brings it back.
export function rebase(...docs: [base: Doc, local: Doc, remote: Doc]): Doc {
  const [base, local, remote] = withSameLabels(...docs)
  const doc = structuredClone(remote)
  doc.nextSparkId = Math.max(remote.nextSparkId, local.nextSparkId)
  doc.nextViewId = Math.max(remote.nextViewId, local.nextViewId)
  const sparkIds = new Map<SparkId, SparkId>()
  const viewIds = builtInIds(local, remote)
  if (remote.nextSparkId > base.nextSparkId) {
    for (const id of newIds(base.sparks, local.sparks)) sparkIds.set(id, SparkId.parse(doc.nextSparkId++))
  }
  const newViews = newIds(normalViews(base.views), normalViews(local.views))
  const same = sameNewViews(base, local, remote)
  for (const [id, other] of same) viewIds.set(id, other)
  if (newViews.some((id) => id < remote.nextViewId + LEFT_OUT)) {
    for (const id of newViews) if (!same.has(id)) viewIds.set(id, allocViewId(doc))
  }
  const from = renumber(base, new Map(), builtInIds(base, remote))
  const to = renumber(local, sparkIds, viewIds)
  const step = diff(from, to, null, null)
  if (!step) return doc
  const side = step.after
  // The same view made on both sides: changed is what's not as a new one has it.
  const made = doc.views.filter(({ id }) => [...same.values()].includes(id)).map(({ id, title }) => makeView(id, 'normal', title))
  side.sparks = mergeChanges(side.sparks, from.sparks, doc.sparks, mergeSpark)
  side.views = mergeChanges(side.views, [...from.views, ...made], doc.views, mergeView)
  // Only additions: they go after the remote doc's own, which keeps its order.
  if (keptOrder(idsOf(from.sparks), idsOf(to.sparks))) side.sparkOrder = null
  if (keptOrder(idsOf(from.views), idsOf(to.views))) side.viewOrder = null
  side.labels = rebaseLabels(base, local, remote)
  // Labels only renamed or deleted here: the order the remote doc got meanwhile counts.
  if (!isSameList(base.arranged, remote.arranged) && keptOrder(base.arranged, local.arranged)) side.arranged = null
  side.prefs = rebasePrefs(base, local, remote)
  applySide(doc, side)
  // One that lost its last spark only by what both sides did together is still there.
  keepLabels(doc, knownLabels(local))
  return doc
}

// The changes made here, each with what the remote doc changed of the same one.
function mergeChanges<Item extends { id: number }>(
  changes: readonly { id: Item['id']; value: Item | null }[],
  base: readonly Item[],
  remote: readonly Item[],
  merge: (base: Item, here: Item, there: Item) => Item
): { id: Item['id']; value: Item | null }[] {
  const byId = (items: readonly Item[]): Map<Item['id'], Item> => new Map(items.map((item) => [item.id, item]))
  const [old, other] = [byId(base), byId(remote)]
  return changes.map(({ id, value }) => {
    const [was, is] = [old.get(id), other.get(id)]
    return { id, value: value && was && is ? merge(was, value, is) : value }
  })
}

// The views made here that the remote doc has as well, made there or brought by the bookmarks: the same
// name and the same filter. Theirs by the id it has here.
function sameNewViews(base: Doc, local: Doc, remote: Doc): Map<ViewId, ViewId> {
  const isOld = new Set(base.views.map((view) => view.id))
  const newIn = ({ views }: Doc): View[] => normalViews(views).filter((view) => !isOld.has(view.id))
  const left = new Set(newIn(remote))
  const same = new Map<ViewId, ViewId>()
  for (const view of newIn(local)) {
    const other = [...left].find((each) => sameLabel(each.title, view.title) && isSameFilter(each.rule, view.rule))
    if (!other) continue
    same.set(view.id, other.id)
    left.delete(other)
  }
  return same
}

// The remote doc's id of All, by the one it has in this one.
function builtInIds(doc: Doc, remote: Doc): Map<ViewId, ViewId> {
  const ids = new Map<ViewId, ViewId>()
  for (const { id, kind } of doc.views) {
    const other = kind === 'normal' ? undefined : remote.views.find((view) => view.kind === kind)
    if (other) ids.set(id, other.id)
  }
  return ids
}

// The labels: those of the remote doc and the ones that came here, which are newer. The ones gone in either
// are gone in both already (withSameLabels). A list that only changed here is as it is here.
function rebaseLabels(base: Doc, local: Doc, remote: Doc): LabelName[] {
  if (base.labels.length && isSameList(base.labels, remote.labels)) return local.labels
  return [...remote.labels, ...local.labels]
}

// Setting by setting: those changed here, the others as they are there.
function rebasePrefs(base: Doc, local: Doc, remote: Doc): Prefs {
  const old = new Map<string, unknown>(Object.entries(base.prefs))
  return Object.assign({ ...remote.prefs }, Object.fromEntries(Object.entries(local.prefs).filter(([key, value]) => old.get(key) !== value)))
}

// What's in after only. Ids are given out in turn: the oldest comes first.
function newIds<Id extends number>(before: readonly { id: Id }[], after: readonly { id: Id }[]): Id[] {
  const known = new Set(before.map((item) => item.id))
  return after
    .map((item) => item.id)
    .filter((id) => !known.has(id))
    .sort((a, b) => a - b)
}

function idsOf(items: readonly { id: number }[]): number[] {
  return items.map((item) => item.id)
}

function renumber(doc: Doc, sparkIds: ReadonlyMap<SparkId, SparkId>, viewIds: ReadonlyMap<ViewId, ViewId>): Doc {
  const spark = (id: SparkId): SparkId => sparkIds.get(id) ?? id
  const view = (id: ViewId): ViewId => viewIds.get(id) ?? id
  return {
    ...doc,
    sparks: doc.sparks.map((each) => ({ ...each, id: spark(each.id) })),
    views: doc.views.map((each) => ({ ...each, id: view(each.id), order: each.order.map(spark) }))
  }
}

// Makes the store's doc this one, as one undo step. Ids never go back: undo may bring back any.
export function becomes(target: Doc) {
  return (doc: Doc): undefined => {
    const copy = structuredClone(target)
    doc.views = copy.views
    doc.sparks = copy.sparks
    doc.labels = copy.labels
    doc.arranged = copy.arranged
    doc.prefs = copy.prefs
    doc.nextViewId = Math.max(doc.nextViewId, copy.nextViewId)
    doc.nextSparkId = Math.max(doc.nextSparkId, copy.nextSparkId)
    return undefined
  }
}

// Saves a backup file where the user finds it: the FireDial folder in their Drive.
export type Keep = (name: string, content: Blob) => Promise<void>

function sitesOfDoc(doc: Doc): Set<string> {
  return sitesOf(doc.sparks.map((spark) => spark.url))
}
function urlsOfDoc(doc: Doc): Set<string> {
  return new Set(doc.sparks.map((spark) => spark.url))
}

const backupBlob = (doc: Doc, images: ReadonlyMap<ThumbId, string>, icons: ReadonlyMap<string, string>, checks: ReadonlyMap<string, Check>): Blob => {
  const blob = new Blob(exportParts(doc, images, icons, checks), { type: 'application/json' })
  if (blob.size > LIMITS.backupBytes) throw new LimitError('The backup would be larger than 1 GB')
  return blob
}

export class Sync {
  private readonly store: Store
  private readonly kv: KeyValue
  private readonly drive: Drive
  private readonly now: () => number
  private readonly keep: Keep | undefined
  private readonly small: SmallPreviews
  private queue: Promise<unknown> = Promise.resolve()
  private waiting = 0 // tasks in the queue behind the one that runs

  constructor(store: Store, kv: KeyValue, drive: Drive, now: () => number = Date.now, keep?: Keep, shrink?: Shrink) {
    this.store = store
    this.kv = kv
    this.drive = drive
    this.now = now
    this.keep = keep
    this.small = new SmallPreviews(store, drive, shrink)
  }

  async state(): Promise<SyncState> {
    return parseSyncState((await this.kv.get('sync'))['sync'])
  }

  private async update(changes: Partial<SyncState>): Promise<void> {
    await this.kv.set({ sync: { ...(await this.state()), ...changes } })
  }

  private async base(): Promise<Doc | null> {
    const base = StoredDoc.safeParse((await this.kv.get('syncBase'))['syncBase'])
    return base.success ? parseDoc(base.data) : null
  }

  // What this browser remembers of the cloud, and what it still had to write there.
  private async forget(): Promise<void> {
    this.small.forget()
    await this.kv.remove(['syncBase', 'syncIcons', 'syncChecks'])
  }

  // One thing at a time; network trouble ends up in the status rather than thrown.
  private serial(task: () => Promise<void>): Promise<void> {
    this.waiting += 1
    const run = this.queue.then(async () => {
      this.waiting -= 1
      try {
        await task()
        await this.small.write(() => this.waiting > 0) // the sync itself is done: ok is what the page shows
      } catch (error) {
        this.small.forget()
        if (!(await this.state()).on) return
        if (error instanceof SignInError) await this.update({ status: 'signin', problem: String(error) })
        else {
          if (error instanceof OfflineError) console.warn('FireDial sync:', error, error.cause)
          else console.error('FireDial sync:', error)
          await this.update({ status: 'offline', problem: String(error instanceof OfflineError ? (error.cause ?? error) : error) })
        }
      }
    })
    this.queue = run
    return run
  }

  // Turns sync on. Drive empty: this browser's sparks go up. Sparks on both sides: the user picks.
  start(device: string, cloud: CloudId = 'google-drive'): Promise<void> {
    return this.serial(async () => {
      await this.forget()
      await this.kv.set({ sync: { ...parseSyncState({}), on: true, status: 'syncing', device, cloud } })
      await this.update({ email: await this.drive.email() })
      const remote = await this.fetchRemote(await this.drive.list())
      if (!remote) return this.cycle(true)
      await this.store.load()
      const local = this.store.doc
      if (local.sparks.length && !same(local, remote.doc)) {
        const choice = { ...remote.stamp, sparks: remote.doc.sparks.length, local: local.sparks.length }
        return this.update({ status: 'choose', choice })
      }
      await this.take(remote)
    })
  }

  // The answer to the first sync's question.
  choose(from: 'drive' | 'local'): Promise<void> {
    return this.serial(async () => {
      const state = await this.state()
      if (state.status !== 'choose') return
      await this.update({ status: 'syncing', choice: null })
      const files = await this.drive.list()
      const remote = await this.fetchRemote(files)
      // The side that gets replaced is kept as a backup first; without one, nothing is replaced.
      try {
        const replaced = from === 'drive' ? await this.localBackup() : remote && (await this.remoteBackup(remote, files))
        if (replaced) await this.keep?.(backupName(new Date(this.now()), true), replaced)
      } catch (error) {
        console.warn('FireDial sync: no backup, so not started', error)
        await this.forget()
        await this.kv.set({ sync: { ...parseSyncState({}), problem: 'Sync not started: the backup failed' } })
        return
      }
      if (from === 'drive' && remote) return this.take(remote)
      // This browser's doc goes over Drive's: no base, and Drive's version as the one known.
      await this.update({ version: remote?.version ?? 0 })
      return this.cycle(true)
    })
  }

  private async localBackup(): Promise<Blob> {
    await this.store.load()
    const doc = this.store.doc
    return backupBlob(doc, await this.store.thumbs([...thumbsOf(doc)]), await readIcons(this.kv, sitesOfDoc(doc)), await readChecks(this.kv, urlsOfDoc(doc)))
  }

  // Drive's doc with its previews, as a backup file.
  private async remoteBackup(remote: Remote, files: readonly DriveFile[]): Promise<Blob> {
    const { doc } = remote
    const byName = new Map(files.map((file) => [file.name, file.id]))
    const images = new Map<ThumbId, string>()
    await inParallel([...thumbsOf(doc)], READS, async (id) => {
      const file = byName.get(thumbName(id))
      const src = file ? await this.drive.read(file) : ''
      if (isStoredImage(src)) images.set(id, src)
    })
    const icons = byName.get(iconsFile())
    const checks = byName.get(checksFile())
    return backupBlob(
      doc,
      images,
      icons ? await this.iconsOnDrive(icons, sitesOfDoc(doc)) : new Map(),
      checks ? await this.checksOnDrive(checks, urlsOfDoc(doc)) : new Map()
    )
  }

  // Sends changes made here; with pull, also checks Drive for newer ones.
  run(pull: boolean): Promise<void> {
    return this.serial(async () => {
      const state = await this.state()
      if (state.on && state.status !== 'choose') await this.cycle(pull)
    })
  }

  stop(): Promise<void> {
    return this.serial(async () => {
      await this.forget()
      await this.kv.set({ sync: parseSyncState({}) })
    })
  }

  // What sync put on Drive goes (backups in the FireDial folder stay), and sync stops.
  deleteFromDrive(): Promise<void> {
    return this.serial(async () => {
      // From the start and however few: the page that asked waits for it to go.
      await this.kv.set({ syncProgress: { done: 0, total: 0, deleting: true } })
      try {
        const ids = (await this.drive.list()).map((file) => file.id)
        const total = ids.length
        const size = Math.max(1, Math.ceil(total / DELETE_STEPS))
        const parts = Array.from({ length: Math.ceil(total / size) }, (_, index) => ids.slice(index * size, (index + 1) * size))
        let done = 0
        await inParallel(parts, DELETES, async (part) => {
          await this.drive.remove(part)
          done += part.length
          await this.kv.set({ syncProgress: { done, total, deleting: true } })
        })
      } finally {
        await this.kv.remove('syncProgress')
      }
      await this.forget()
      await this.kv.set({ sync: parseSyncState({}) })
    })
  }

  private async fetchRemote(files: readonly DriveFile[]): Promise<Remote | null> {
    const file = files.find((each) => each.name === stateFile())
    if (!file) return null
    const data = remoteSchema().parse(JSON.parse(await this.drive.read(file.id)))
    const doc = parseDoc(data.doc)
    // An older FireDial says nothing about the list of labels and their order, nor about the settings it
    // doesn't know: they stay as they are here, but for a label its sparks and views lost there.
    await this.store.load()
    const own = this.store.doc
    if (!('labels' in data.doc)) doc.labels = labelsLeft(own, doc, true)
    if (!('arranged' in data.doc)) doc.arranged = own.arranged
    const prefs = StoredDoc.safeParse(data.doc['prefs']).data ?? {}
    Object.assign(doc.prefs, Object.fromEntries(Object.entries(own.prefs).filter(([key]) => !(key in prefs))))
    // It came with Line, which an older one takes for Panel.
    if (!('viewSort' in prefs) && own.prefs.layout === 'rows' && doc.prefs.layout === 'wide') doc.prefs.layout = 'rows'
    let written = doc
    const dropped = FILTER_EXTRAS.filter((extra) => !knowsExtra(data.doc['views'], extra))
    // Names with a comma are as old as the order of the labels. They come from what was synced last: a spark
    // made here since may have an id that the older one gave to another.
    const base = 'arranged' in data.doc ? null : await this.base()
    if (dropped.length || base) {
      written = structuredClone(doc)
      for (const extra of dropped) keepExtra(doc, own, extra)
      if (base) {
        keepSparkCommas(doc, base)
        keepViewCommas(doc, base)
      }
    }
    return { file, version: data.version, stamp: { device: data.device, at: data.savedAt }, doc, written, files }
  }

  // The Drive doc becomes this browser's, as it is.
  private async take(remote: Remote): Promise<void> {
    for (let round = 0; round < ROUNDS; round++) {
      await this.store.load()
      if (await this.commit(remote.doc, this.store.revision)) return this.synced(remote)
    }
  }

  private async synced(remote: Remote): Promise<void> {
    await this.kv.set({ syncBase: docItems(remote.written) })
    await this.syncIcons(remote.doc, remote.files)
    await this.syncChecks(remote.doc, remote.files)
    await this.update({ status: 'ok', version: remote.version, last: remote.stamp, lastPull: this.now() })
    this.small.plan(remote.doc.sparks, remote.files, true)
  }

  private async iconsOnDrive(file: string, sites: ReadonlySet<string>): Promise<Map<string, string>> {
    try {
      return iconsFrom(JSON.parse(await this.drive.read(file)), sites)
    } catch (error) {
      if (error instanceof SyntaxError) return new Map() // not JSON: as if there were none
      throw error
    }
  }

  // Icons both ways: the ones another browser found come here, the ones found here go to Drive.
  // Two browsers writing at once may drop one's icons: it finds them missing and writes again.
  private async syncIcons(doc: Doc, listed?: readonly DriveFile[]): Promise<void> {
    const sites = sitesOfDoc(doc)
    const file = (listed ?? (await this.drive.list())).find((each) => each.name === iconsFile())
    const stamp = file?.props['stamp'] ?? ''
    const { syncIcons } = await this.kv.get('syncIcons')
    // What icons.json held when this browser last read or wrote it: its stamp, and which sites.
    let seen = z.object({ stamp: z.catch(z.string(), ''), sites: z.catch(z.array(z.string()), []) }).parse(syncIcons ?? {})
    let onDrive: Map<string, string> | null = null
    if (file && stamp !== seen.stamp) {
      onDrive = await this.iconsOnDrive(file.id, sites)
      await addIcons(this.kv, onDrive, this.now())
      seen = { stamp, sites: [...onDrive.keys()] }
      await this.kv.set({ syncIcons: seen })
    }
    const here = await readIcons(this.kv, sites)
    const known = new Set(stamp === seen.stamp ? seen.sites : [])
    if (![...here.keys()].some((site) => !known.has(site))) return
    onDrive ??= file ? await this.iconsOnDrive(file.id, sites) : new Map<string, string>()
    const icons = new Map([...onDrive, ...here])
    const next = { stamp: crypto.randomUUID(), sites: [...icons.keys()] }
    const body = JSON.stringify(Object.fromEntries(icons))
    if (file) await this.drive.update(file.id, body, { stamp: next.stamp })
    else await this.drive.create(iconsFile(), body, { stamp: next.stamp })
    await this.kv.set({ syncIcons: next })
  }

  private async checksOnDrive(file: string, urls: ReadonlySet<string>): Promise<Map<string, Check>> {
    try {
      return checksFrom(JSON.parse(await this.drive.read(file)), urls)
    } catch (error) {
      if (error instanceof SyntaxError) return new Map() // not JSON: as if there were none
      throw error
    }
  }

  // The offline checks both ways, the newer check of each URL winning: read when another browser
  // changed checks.json, written when a check here is newer than what it held.
  private async syncChecks(doc: Doc, listed?: readonly DriveFile[]): Promise<void> {
    const urls = urlsOfDoc(doc)
    const file = (listed ?? (await this.drive.list())).find((each) => each.name === checksFile())
    const stamp = file?.props['stamp'] ?? ''
    const { syncChecks } = await this.kv.get('syncChecks')
    // What checks.json held when this browser last read or wrote it: its stamp, and when each URL was checked.
    let seen = z.object({ stamp: z.catch(z.string(), ''), at: z.catch(z.record(z.string(), z.number()), {}) }).parse(syncChecks ?? {})
    let onDrive: Map<string, Check> | null = null
    const atOf = (checks: ReadonlyMap<string, Check>): Record<string, number> => Object.fromEntries([...checks].map(([url, check]) => [url, check.at]))
    if (file && stamp !== seen.stamp) {
      onDrive = await this.checksOnDrive(file.id, urls)
      await addChecks(this.kv, onDrive)
      seen = { stamp, at: atOf(onDrive) }
      await this.kv.set({ syncChecks: seen })
    }
    const here = await readChecks(this.kv, urls)
    const known = stamp === seen.stamp ? seen.at : {}
    if (![...here].some(([url, check]) => check.at > (known[url] ?? -Infinity))) return
    onDrive ??= file ? await this.checksOnDrive(file.id, urls) : new Map<string, Check>()
    const checks = new Map([...onDrive, ...here]) // here holds what Drive had, or newer
    const next = { stamp: crypto.randomUUID(), at: atOf(checks) }
    const body = JSON.stringify(Object.fromEntries(checks))
    if (file) await this.drive.update(file.id, body, { stamp: next.stamp })
    else await this.drive.create(checksFile(), body, { stamp: next.stamp })
    await this.kv.set({ syncChecks: next })
  }

  // Previews to or from Drive. Many of them take a while (the first sync): FireDial pages show how
  // far it is from syncProgress.
  private async transfer<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
    if (items.length < SHOWN_FROM) return inParallel(items, limit, task)
    let done = 0
    let shownAt = this.now()
    const total = items.length
    await this.kv.set({ syncProgress: { done, total } })
    try {
      await inParallel(items, limit, async (item) => {
        await task(item)
        done += 1
        if (done < total && this.now() - shownAt < PROGRESS_EVERY) return
        shownAt = this.now()
        await this.kv.set({ syncProgress: { done, total } })
      })
    } finally {
      await this.kv.remove('syncProgress')
    }
  }

  // false when the store changed meanwhile.
  private async commit(target: Doc, revision: number): Promise<boolean> {
    const have = await this.store.thumbIds()
    const missing = [...thumbsOf(target)].filter((id) => !have.has(id))
    const files = missing.length ? new Map((await this.drive.list()).map((file) => [file.name, file.id])) : new Map<string, string>()
    const thumbs: Record<ThumbId, string> = {}
    await this.transfer(missing, READS, async (id) => {
      const file = files.get(thumbName(id))
      if (!file) return // gone from Drive: the spark goes without
      const src = await this.drive.read(file)
      if (isStoredImage(src)) thumbs[id] = src // anything but an image: the same
    })
    return this.store.commit(becomes(target), { thumbs, unchecked: true, ifRevision: revision })
  }

  private async cycle(pull: boolean): Promise<void> {
    for (let round = 0; round < ROUNDS; round++) {
      await this.store.load()
      const local = this.store.doc
      const revision = this.store.revision
      const base = await this.base()
      const changed = !base || !same(base, local)
      if (!changed && !pull) return
      const state = await this.state()
      if (state.status !== 'ok') await this.update({ status: 'syncing' })
      const files = await this.drive.list()
      const file = files.find((each) => each.name === stateFile())
      if (file && Number(file.props['version']) !== state.version) {
        const remote = await this.fetchRemote(files)
        if (!remote) continue
        const target = changed && base ? rebase(base, local, remote.doc) : remote.doc
        if (!(await this.commit(target, revision))) continue
        await this.synced(remote)
        pull = false // what's left is pushing what was made again on top
        continue
      }
      if (!changed && file) {
        // no file: deleted from another browser, so all of it goes back
        await this.syncIcons(local, files)
        await this.syncChecks(local, files)
        await this.update({ status: 'ok', lastPull: this.now() })
        return this.small.plan(local.sparks, files)
      }
      return this.push(local, files, state)
    }
  }

  private async push(local: Doc, files: readonly DriveFile[], state: SyncState): Promise<void> {
    const names = new Map(files.map((file) => [file.name, file.id]))
    const wanted = thumbsOf(local)
    const missing = [...wanted].filter((id) => !names.has(thumbName(id)))
    const images = await this.store.thumbs(missing)
    await this.transfer(
      [...images].filter(([, src]) => src),
      WRITES,
      async ([id, src]) => {
        await this.drive.create(thumbName(id), src)
      }
    )
    const version = state.version + 1
    const stamp = { device: state.device, at: this.now() }
    const body = JSON.stringify({ version, device: stamp.device, savedAt: stamp.at, doc: docItems(local) })
    const props = { version: String(version), device: stamp.device, savedAt: String(stamp.at), sparks: String(local.sparks.length) }
    const file = names.get(stateFile())
    if (file) await this.drive.update(file, body, props)
    else await this.drive.create(stateFile(), body, props)
    await this.kv.set({ syncBase: docItems(local) })
    await this.syncIcons(local, files)
    await this.syncChecks(local, files)
    await this.update({ status: 'ok', version, last: stamp, lastPull: this.now() })
    // Images no doc on Drive refers to any more.
    const keep = new Set([...wanted].map(thumbName))
    const unused = files.filter(({ name }) => name.startsWith(thumbPrefix()) && !keep.has(name))
    await this.drive.remove(unused.map((file) => file.id))
    this.small.plan(local.sparks, files)
  }
}
