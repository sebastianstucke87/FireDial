// Reads what FireDial synced from the user's cloud into the phone's copy.

import { iconsFrom, sitesOf } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import type { Doc, ThumbId } from '../model.ts'
import { iconsFile, remoteSchema, stateFile, thumbName } from '../remote.ts'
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
  private files: ReadonlyMap<string, DriveFile> = new Map() // by name, as of the last refresh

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
    await this.copy.keepPreviews(new Set(result.doc.sparks.flatMap(({ thumb }) => thumb ?? [])))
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
}

// No stamp says nothing: read again.
function isSame(before: { file: string; stamp: string }, file: DriveFile, stamp: string): boolean {
  return stamp !== '' && before.stamp === stamp && before.file === file.id
}
