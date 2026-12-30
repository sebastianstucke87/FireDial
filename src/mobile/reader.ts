// Reads what FireDial synced from the user's cloud into the phone's copy.

import { OfflineError, SignInError } from '../drive.ts'
import { iconsFrom, sitesOf } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import { isThumbId } from '../model.ts'
import type { Doc, SparkId, ThumbId } from '../model.ts'
import { iconsFile, remoteSchema, smallName, stateFile, thumbName } from '../remote.ts'
import { parseDoc } from '../store.ts'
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
    const file = this.files.get(stateFile())
    if (!file) {
      await this.copy.clear()
      return null
    }
    const state = await this.state(file)
    const result = synced(state, await this.icons())
    await this.copy.saveState(state)
    this.used = new Set(result.doc.sparks.flatMap(({ thumb }) => thumb ?? []))
    await this.copy.keepPreviews(this.used)
    return result
  }

  private async state(file: DriveFile): Promise<KeptState> {
    const at = this.now()
    const stamp = file.props['version'] ?? ''
    const before = await this.copy.state()
    if (before && isSame(before, file, stamp)) return { ...before, at }
    const { doc } = remoteSchema().parse(JSON.parse(await this.drive.read(file.id)))
    return { file: file.id, stamp, doc, at }
  }

  // Icons that can't be read are no reason to show no sparks: those before stay.
  private async icons(): Promise<KeptIcons | null> {
    const before = await this.copy.icons()
    const file = this.files.get(iconsFile())
    const stamp = file?.props['stamp'] ?? ''
    if (!file || (before && isSame(before, file, stamp))) return before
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

  // There is a file of small previews with this spark's, perhaps, and it wasn't read yet.
  hasSmall(spark: SparkId): boolean {
    const name = smallName(spark)
    return this.files.has(name) && !this.smallRead.has(name)
  }

  isReadingSmall(spark: SparkId): boolean {
    return this.smallOnes.has(smallName(spark))
  }

  // Brings the file of small previews this spark's is in to the phone, once: what isn't in it then is read by itself.
  readSmall(spark: SparkId, id: ThumbId): Promise<void> {
    const name = smallName(spark)
    const file = this.files.get(name)
    if (!file || this.smallRead.has(name)) return Promise.resolve()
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
      if (error instanceof SignInError) this.files.delete(file.name) // until the next refresh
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

// No stamp says nothing: read again.
function isSame(before: { file: string; stamp: string }, file: DriveFile, stamp: string): boolean {
  return stamp !== '' && before.stamp === stamp && before.file === file.id
}
