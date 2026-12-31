// Reads what FireDial synced from the user's cloud into the phone's copy.

import { OfflineError, SignInError } from '../drive.ts'
import { iconsFrom, sitesOf } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import { isThumbId } from '../model.ts'
import type { Doc, SparkId, ThumbId } from '../model.ts'
import { iconsFile, remoteSchema, smallName, stateFile, thumbName } from '../remote.ts'
import { previewGroups } from '../small.ts'
import { docItems, parseDoc } from '../store.ts'
import { decode, syncFileOf } from '../sync/cloudfiles.ts'
import { read } from '../sync/read.ts'
import { mergeInto } from '../sync/state.ts'
import type { State } from '../sync/state.ts'
import type { DriveFile } from '../drive.ts'
import type { ReadOnlyDrive } from './clouds.ts'
import type { Copy, KeptIcons, KeptState } from './copy.ts'

export interface Synced {
  doc: Doc
  icons: Map<string, string> // site → icon
  at: number // when the cloud was last read
}

function synced(state: KeptState, icons: KeptIcons | null): Synced {
  const doc = parseDoc(state.doc)
  return { doc, icons: iconsFrom(icons?.icons, sitesOf(doc.sparks.map((spark) => spark.url))), at: state.at }
}

export class Reader {
  private readonly drive: ReadOnlyDrive
  private readonly copy: Copy
  private readonly now: () => number
  private files = new Map<string, DriveFile>() // by name, as of the last refresh
  private used: ReadonlySet<ThumbId> = new Set() // the previews sparks have, as of then
  private groups: ReadonlyMap<SparkId, string> = new Map() // the name of the file each one's small preview belongs in
  private isSignedOut = false // seen while reading small previews: they wait for the next refresh
  private readonly smallOnes = new Map<string, Promise<void>>() // files of small previews being read, by name
  private readonly smallRead = new Set<string>() // those read since the page opened

  constructor(drive: ReadOnlyDrive, copy: Copy, now: () => number = Date.now) {
    this.drive = drive
    this.copy = copy
    this.now = now
  }

  // What's on the phone; null: nothing yet.
  async kept(): Promise<Synced | null> {
    const state = await this.copy.state()
    return state && synced(state, await this.copy.icons())
  }

  // What's in the cloud, which is then on the phone too; null: nothing is synced.
  async refresh(): Promise<Synced | null> {
    const files = await this.drive.list()
    // Of two files called the same, the first counts, as in sync.
    this.files = new Map(files.toReversed().map((file) => [file.name, file]))
    this.isSignedOut = false
    const syncFiles = files.filter(({ name }) => syncFileOf(name))
    const state = await this.state(syncFiles)
    if (!state) {
      await this.copy.clear()
      return null
    }
    const result = synced(state, await this.icons())
    await this.copy.saveState(state)
    this.used = new Set(result.doc.sparks.flatMap(({ thumb }) => thumb ?? []))
    this.groups = new Map(previewGroups(result.doc.sparks).flatMap(({ name, sparks }) => sparks.map(({ id }) => [id, name])))
    await this.copy.keepOnly(this.used, new Set(syncFiles.map(({ id }) => id)))
    return result
  }

  // null: nothing is synced.
  private async state(syncFiles: readonly DriveFile[]): Promise<KeptState | null> {
    const file = this.files.get(stateFile())
    const isAlone = !syncFiles.length
    if (file && (isAlone || isAhead(file, syncFiles))) return this.stateOf(file)
    return isAlone ? null : this.merged(syncFiles)
  }

  private async stateOf(file: DriveFile): Promise<KeptState> {
    const at = this.now()
    const stamp = versionOf(file)
    const before = await this.copy.state()
    if (before && isSame(before, file.id, stamp)) return { ...before, at }
    const { doc } = remoteSchema().parse(JSON.parse(await this.drive.read(file.id)))
    return { file: file.id, stamp, doc, at }
  }

  // What all browsers' files say together. While one can't be read, there's no stamp: the next refresh looks again.
  private async merged(files: readonly DriveFile[]): Promise<KeptState> {
    const at = this.now()
    const file = 'sync'
    const stamp = stampOf(files.map((each) => ({ id: each.id, stamp: versionOf(each) })))
    const before = await this.copy.state()
    if (before && isSame(before, file, stamp)) return { ...before, at }
    const parts = await Promise.all(files.map((each) => this.part(each)))
    const states = parts.flatMap(({ state }) => state ?? [])
    if (!states.length) throw new Error('None of the sync files can be read')
    const all: State = new Map()
    for (const state of states) mergeInto(all, state)
    return { file, stamp: stampOf(parts), doc: docItems(read(all)), at }
  }

  // One sync file, from the phone if it's unchanged. Broken or from a newer FireDial: what was in it before, if known.
  private async part(file: DriveFile): Promise<Part> {
    const before = await this.copy.syncFile(file.id)
    const stamp = versionOf(file)
    const kept = before && isSame(before, file.id, stamp) ? await stateIn(before.content) : null
    if (kept) return { id: file.id, stamp, state: kept }
    const reading = this.drive.read(file.id)
    const state = await stateIn(reading)
    if (!state) return { id: file.id, stamp: null, state: before && (await stateIn(before.content)) }
    await this.copy.saveSyncFile({ file: file.id, stamp, content: await reading }).catch(() => undefined) // the phone is full: read again next time
    return { id: file.id, stamp, state }
  }

  // Icons that can't be read are no reason to show no sparks: those before stay.
  private async icons(): Promise<KeptIcons | null> {
    const before = await this.copy.icons()
    const file = this.files.get(iconsFile())
    const stamp = file?.props['stamp'] ?? ''
    if (!file || (before && isSame(before, file.id, stamp))) return before
    const text = await this.drive.read(file.id)
    let icons: unknown = null
    try {
      icons = JSON.parse(text)
    } catch {
      // as if there were none
    }
    if (typeof icons !== 'object' || icons === null) return before
    const next = { file: file.id, stamp, icons: { ...icons } }
    await this.copy.saveIcons(next)
    return next
  }

  // A spark's preview as far as the phone has it, else ''.
  keptPreview(id: ThumbId): Promise<string> {
    return this.copy.preview(id).catch(() => '') // no storage, no copy
  }

  // A spark's preview, from the phone or else the cloud; '' when neither has it.
  async preview(id: ThumbId): Promise<string> {
    const kept = await this.keptPreview(id)
    const file = this.files.get(thumbName(id))
    if (kept || !file) return kept
    const src = await this.drive.read(file.id)
    if (!isStoredImage(src)) return ''
    await this.copy.savePreview(id, src).catch(() => undefined) // the phone is full: shown all the same
    return src
  }

  // The name of the file this spark's small preview is in, perhaps: an older FireDial's where there's no new one.
  smallFile(spark: SparkId): string {
    const older = smallName(spark)
    const name = this.groups.get(spark) ?? older
    return this.files.has(name) ? name : older
  }

  // The cloud has that file, and it wasn't read yet.
  hasSmall(spark: SparkId): boolean {
    const name = this.smallFile(spark)
    return this.files.has(name) && !this.isSignedOut && !this.smallRead.has(name)
  }

  isReadingSmall(spark: SparkId): boolean {
    return this.smallOnes.has(this.smallFile(spark))
  }

  // Brings the file of small previews this spark's is in to the phone, once: what isn't in it then is read by itself.
  readSmall(spark: SparkId, id: ThumbId): Promise<void> {
    const name = this.smallFile(spark)
    const file = this.files.get(name)
    if (!file || !this.hasSmall(spark)) return Promise.resolve()
    const known = this.smallOnes.get(name)
    if (known) return known
    const reading = this.saveSmall(file, id).finally(() => this.smallOnes.delete(name))
    this.smallOnes.set(name, reading)
    return reading
  }

  private async saveSmall(file: DriveFile, wanted: ThumbId): Promise<void> {
    if (await this.keptPreview(wanted)) return
    let images: unknown = null
    try {
      images = JSON.parse(await this.drive.read(file.id))
    } catch (error) {
      if (error instanceof SignInError) this.isSignedOut = true
      if (error instanceof OfflineError || error instanceof SignInError) throw error // else as if it were empty
    }
    this.smallRead.add(file.name)
    await Promise.all(Object.entries(images ?? {}).map(([id, src]) => this.saveNew(id, src)))
  }

  // One the phone has stays: it may be the larger one.
  private async saveNew(id: string, src: unknown): Promise<void> {
    if (!isThumbId(id) || !this.used.has(id) || typeof src !== 'string' || !isStoredImage(src)) return
    if (!(await this.keptPreview(id))) await this.copy.savePreview(id, src).catch(() => undefined)
  }
}

function versionOf(file: DriveFile): string {
  return file.props['version'] ?? ''
}

// An older FireDial wrote state.json last, and no newer one has taken that in yet: theirs have their version as the
// mark too. An older one's write leaves the mark before it there, as Google keeps props it isn't told about.
function isAhead(state: DriveFile, syncFiles: readonly DriveFile[]): boolean {
  const { mark, version } = state.props
  return (mark === undefined || mark !== version) && syncFiles.every(({ changed }) => state.changed > changed)
}

// What a sync file says, as far as it's known. stamp null: that's not what is in the cloud now.
interface Part {
  id: string
  stamp: string | null
  state: State | null
}

// One for all of them, in whatever order they come; none if one has none.
function stampOf(parts: readonly Pick<Part, 'id' | 'stamp'>[]): string {
  if (!parts.every(({ stamp }) => stamp)) return ''
  const stamps = parts.map(({ id, stamp }) => `${id} ${stamp}`)
  return stamps.toSorted().join()
}

// null: broken, gone, or from a newer FireDial.
async function stateIn(content: string | Promise<string>): Promise<State | null> {
  try {
    return await decode(await content)
  } catch (error) {
    if (error instanceof OfflineError || error instanceof SignInError) throw error
    return null
  }
}

// No stamp says nothing: read again.
function isSame(before: { file: string; stamp: string }, file: string, stamp: string): boolean {
  return stamp !== '' && before.stamp === stamp && before.file === file
}
