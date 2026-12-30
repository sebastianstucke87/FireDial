// The small previews sync writes for the phone, 25 sparks to a file: which previews belong in which
// file, and which files in the cloud are out of date. A file's stamp says which previews it was
// made for, so the list of files alone tells.

import { OfflineError, SignInError } from './drive.ts'
import type { Drive, DriveFile } from './drive.ts'
import { isStoredImage } from './images.ts'
import type { Spark, ThumbId } from './model.ts'
import { smallName, smallPrefix } from './remote.ts'
import type { Store } from './store.ts'

export const SMALL_WIDTH = 480 // px: sharp on a phone, where a tile is about 160 wide and a pixel 3
export const SMALL_QUALITY = 0.75 // WebP's

// A stored image as a small one; '' when it can't be made, e.g. from an SVG.
export type Shrink = (src: string) => Promise<string>

interface SmallFile {
  id: string | undefined // in the cloud; none: not there yet
  name: string
  thumbs: ThumbId[]
  stamp: string
}

// SHA-256 as 64 hex digits: with its key well within the 124 bytes Google takes for a value.
async function stampOf(thumbs: readonly ThumbId[]): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(thumbs)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// What to write, and the ids of the files to remove: those without a preview left, and of two with
// one name (two browsers at once) the second. A preview that can't be shrunk counts for the stamp
// too: it isn't tried again with each sync.
export async function outdated(sparks: readonly Spark[], files: readonly DriveFile[]): Promise<{ write: SmallFile[]; remove: string[] }> {
  const wanted = new Map<string, Set<ThumbId>>()
  for (const { id, thumb } of sparks) {
    if (thumb === null) continue
    const name = smallName(id)
    wanted.set(name, (wanted.get(name) ?? new Set()).add(thumb))
  }
  const known = new Map<string, DriveFile>()
  const remove: string[] = []
  for (const file of files.filter(({ name }) => name.startsWith(smallPrefix()))) {
    if (!wanted.has(file.name) || known.has(file.name)) remove.push(file.id)
    else known.set(file.name, file)
  }
  const write: SmallFile[] = []
  for (const [name, ids] of wanted) {
    const thumbs = [...ids].toSorted()
    const stamp = await stampOf(thumbs)
    const file = known.get(name)
    if (file?.props['stamp'] !== stamp) write.push({ id: file?.id, name, thumbs, stamp })
  }
  return { write, remove }
}

// Brings the files in the cloud up to date, step by step, once a sync is done.
export class SmallPreviews {
  private readonly store: Store
  private readonly drive: Drive
  private readonly shrink: Shrink | undefined // without it there are none
  private steps: (() => Promise<void>)[] = [] // what's left to do

  constructor(store: Store, drive: Drive, shrink?: Shrink) {
    this.store = store
    this.drive = drive
    this.shrink = shrink
  }

  // What write is to do for these sparks, instead of what was left. isOld: the list of files is from
  // before the sync moved previews, so what's wrong in it is looked at again.
  plan(sparks: readonly Spark[], files: readonly DriveFile[], isOld = false): void {
    const { shrink } = this
    if (!shrink) return
    const look = async (): Promise<void> => {
      let { write, remove } = await outdated(sparks, files)
      if (isOld && [...write, ...remove].length) ({ write, remove } = await outdated(sparks, await this.drive.list()))
      this.steps = [() => this.drive.remove(remove), ...write.map((file) => () => this.writeFile(file, shrink))]
    }
    this.steps = [look]
  }

  forget(): void {
    this.steps = []
  }

  // One step after the other, until isWanted: a sync goes first, and what's left then follows it.
  // Trouble shows nowhere, as the sync itself is done: the next one tries again. A file with trouble
  // of its own doesn't hold up the others.
  async write(isWanted: () => boolean): Promise<void> {
    while (!isWanted()) {
      const step = this.steps.shift()
      if (!step) return
      try {
        await step()
      } catch (error) {
        console.warn('FireDial sync: small previews', error)
        if (error instanceof OfflineError || error instanceof SignInError) this.forget()
      }
    }
  }

  // Each file whole, from the previews here. One that isn't here or can't be shrunk is left out.
  private async writeFile({ id, name, thumbs, stamp }: SmallFile, shrink: Shrink): Promise<void> {
    const images: Record<ThumbId, string> = {}
    for (const [thumb, src] of await this.store.thumbs(thumbs)) {
      const small = isStoredImage(src) ? await shrink(src) : ''
      if (small) images[thumb] = small
    }
    const body = JSON.stringify(images)
    if (id === undefined) await this.drive.create(name, body, { stamp })
    else await this.drive.update(id, body, { stamp })
  }
}
