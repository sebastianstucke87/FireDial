// What goes with the sparks: previews, the sites' icons and the offline checks. Previews have one file each, named by their id:
// images never change, so only missing ones move. The icons go together in icons.json, read again only when another browser
// changed it; so do the checks in checks.json.

import * as z from 'zod/mini'

import { exportParts } from '../backup.ts'
import { MissingError } from '../drive.ts'
import type { Drive, DriveFile } from '../drive.ts'
import { addIcons, iconsFrom, readIcons, sitesOf } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import { LimitError, LIMITS } from '../model.ts'
import type { Doc, ThumbId } from '../model.ts'
import { addChecks, checksFrom, readChecks } from '../offline.ts'
import type { Check } from '../offline.ts'
import { checksFile, iconsFile, thumbName, thumbPrefix } from '../remote.ts'
import type { KeyValue, Store } from '../store.ts'

const SHOWN_FROM = 10 // previews moving at once before the page shows how far it is
// Requests at once: each image waits about a second for Google, not for the line. Reads can
// go wide; writes stay fewer, as Drive slows down a user who writes many files a second.
const READS = 20
const WRITES = 8
const PROGRESS_EVERY = 250 // ms between progress updates: each is a storage write
const LOOK_EVERY = 60_000 // ms: icons and checks found here meanwhile; reading them all takes a while
const UNUSED_FOR = 2_592_000_000 // ms, 30 days

// Runs task for each item, limit at a time.
export async function inParallel<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item)
  }
  await Promise.all(Array.from({ length: limit }, worker)) // a worker without items is done at once
}

function thumbsOf(doc: Doc): Set<ThumbId> {
  return new Set(doc.sparks.flatMap((spark) => spark.thumb ?? []))
}
function sitesOfDoc(doc: Doc): Set<string> {
  return sitesOf(doc.sparks.map((spark) => spark.url))
}
function urlsOfDoc(doc: Doc): Set<string> {
  return new Set(doc.sparks.map((spark) => spark.url))
}
function idsByName(files: readonly DriveFile[]): Map<string, string> {
  return new Map(files.map(({ name, id }) => [name, id]))
}

// The entries of a file as of; none of it can be read: as if there were none.
async function entriesOf<T>(drive: Drive, file: DriveFile | undefined, of: (raw: unknown) => Map<string, T>): Promise<Map<string, T>> {
  if (!file) return new Map()
  try {
    return of(JSON.parse(await drive.read(file.id)))
  } catch (error) {
    if (error instanceof SyntaxError) return new Map()
    throw error
  }
}

export class Extras {
  private readonly store: Store
  private readonly kv: KeyValue
  private readonly drive: Drive
  private readonly now: () => number
  private lookedAt = -Infinity
  private isShown = false // the card is there for the whole sync, not only for the previews

  constructor(store: Store, kv: KeyValue, drive: Drive, now: () => number) {
    this.store = store
    this.kv = kv
    this.drive = drive
    this.now = now
  }

  async forget(): Promise<void> {
    this.lookedAt = -Infinity
    await this.kv.remove(['syncIcons', 'syncChecks'])
  }

  // The first sync: the card is there from the start to the end of it, without a number while no previews move.
  async showing(task: () => Promise<void>): Promise<void> {
    if (this.isShown) return task()
    this.isShown = true
    await this.kv.set({ syncProgress: { done: 0, total: 0 } })
    try {
      await task()
    } finally {
      this.isShown = false
      await this.kv.remove('syncProgress')
    }
  }

  // Many previews take a while: FireDial pages show how far it is from syncProgress.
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
      if (this.isShown) await this.kv.set({ syncProgress: { done: 0, total: 0 } })
      else await this.kv.remove('syncProgress')
    }
  }

  // The previews of a doc that the cloud lacks: they go before the sparks do.
  async send(doc: Doc, files: readonly DriveFile[]): Promise<void> {
    const names = idsByName(files)
    const images = await this.store.thumbs([...thumbsOf(doc)].filter((id) => !names.has(thumbName(id))))
    await this.transfer(
      [...images].filter(([, src]) => src),
      WRITES,
      async ([id, src]) => {
        await this.drive.create(thumbName(id), src)
      }
    )
  }

  // Those missing here. One that isn't in the cloud either, or is anything but an image: the spark goes without.
  async missing(doc: Doc, files: readonly DriveFile[]): Promise<Map<ThumbId, string>> {
    const have = await this.store.thumbIds()
    return this.read(
      [...thumbsOf(doc)].filter((id) => !have.has(id)),
      files,
      true
    )
  }
  private async read(ids: readonly ThumbId[], files: readonly DriveFile[], isShown: boolean): Promise<Map<ThumbId, string>> {
    const names = idsByName(files)
    const images = new Map<ThumbId, string>()
    const task = async ([id, file]: readonly [ThumbId, string]): Promise<void> => {
      try {
        const src = await this.drive.read(file)
        if (isStoredImage(src)) images.set(id, src)
      } catch (error) {
        if (!(error instanceof MissingError)) throw error
      }
    }
    const listed = ids.flatMap((id) => {
      const file = names.get(thumbName(id))
      return file === undefined ? [] : [[id, file] as const]
    })
    await (isShown ? this.transfer(listed, READS, task) : inParallel(listed, READS, task))
    return images
  }
  // A spark may have come before its preview was in the list.
  async receive(doc: Doc, files: readonly DriveFile[]): Promise<void> {
    const images = await this.missing(doc, files)
    if (images.size) await this.store.addThumbs(images)
  }

  // Previews no spark has any more. Not at once, as another browser may be about to send the spark that has it.
  async clean(doc: Doc, files: readonly DriveFile[]): Promise<void> {
    const keep = new Set([...thumbsOf(doc)].map(thumbName))
    const oldest = files.reduce((newest, { changed }) => Math.max(newest, changed), 0) - UNUSED_FOR
    const unused = files.filter(({ name, changed }) => name.startsWith(thumbPrefix()) && !keep.has(name) && changed > 0 && changed < oldest)
    await this.drive.remove(unused.map(({ id }) => id))
  }

  // Icons and checks both ways. isDue: something changed here.
  async swap(doc: Doc, files: readonly DriveFile[], isDue: boolean): Promise<void> {
    const isAll = isDue || Math.abs(this.now() - this.lookedAt) >= LOOK_EVERY
    await this.swapIcons(doc, files, isAll)
    await this.swapChecks(doc, files, isAll)
    if (isAll) this.lookedAt = this.now()
  }

  // The icons another browser found come here, the ones found here go to the cloud.
  // Two browsers writing at once may drop one's icons: it finds them missing and writes again.
  private async swapIcons(doc: Doc, files: readonly DriveFile[], isAll: boolean): Promise<void> {
    const file = files.find(({ name }) => name === iconsFile())
    const stamp = file?.props['stamp'] ?? ''
    const { syncIcons } = await this.kv.get('syncIcons')
    // What icons.json held when this browser last read or wrote it: its stamp, and which sites.
    let seen = z.object({ stamp: z.catch(z.string(), ''), sites: z.catch(z.array(z.string()), []) }).parse(syncIcons ?? {})
    if (!isAll && stamp === seen.stamp) return
    const sites = sitesOfDoc(doc)
    let there: Map<string, string> | null = null
    if (file && stamp !== seen.stamp) {
      there = await this.iconsIn(file, sites)
      await addIcons(this.kv, there, this.now())
      seen = { stamp, sites: [...there.keys()] }
      await this.kv.set({ syncIcons: seen })
    }
    const here = await readIcons(this.kv, sites)
    const known = new Set(stamp === seen.stamp ? seen.sites : [])
    if (![...here.keys()].some((site) => !known.has(site))) return
    there ??= await this.iconsIn(file, sites)
    const icons = new Map([...there, ...here])
    const next = { stamp: crypto.randomUUID(), sites: [...icons.keys()] }
    await this.write(file, iconsFile(), icons, next.stamp)
    await this.kv.set({ syncIcons: next })
  }
  private iconsIn(file: DriveFile | undefined, sites: ReadonlySet<string>): Promise<Map<string, string>> {
    return entriesOf(this.drive, file, (raw) => iconsFrom(raw, sites))
  }

  // The newer check of each URL wins: read when another browser changed checks.json, written when a check here is newer than
  // what it held.
  private async swapChecks(doc: Doc, files: readonly DriveFile[], isAll: boolean): Promise<void> {
    const file = files.find(({ name }) => name === checksFile())
    const stamp = file?.props['stamp'] ?? ''
    const { syncChecks } = await this.kv.get('syncChecks')
    // What checks.json held when this browser last read or wrote it: its stamp, and when each URL was checked.
    let seen = z.object({ stamp: z.catch(z.string(), ''), at: z.catch(z.record(z.string(), z.number()), {}) }).parse(syncChecks ?? {})
    if (!isAll && stamp === seen.stamp) return
    const urls = urlsOfDoc(doc)
    let there: Map<string, Check> | null = null
    const atOf = (checks: ReadonlyMap<string, Check>): Record<string, number> => Object.fromEntries([...checks].map(([url, check]) => [url, check.at]))
    if (file && stamp !== seen.stamp) {
      there = await this.checksIn(file, urls)
      await addChecks(this.kv, there)
      seen = { stamp, at: atOf(there) }
      await this.kv.set({ syncChecks: seen })
    }
    const here = await readChecks(this.kv, urls)
    const known = stamp === seen.stamp ? seen.at : {}
    if (![...here].some(([url, check]) => check.at > (known[url] ?? -Infinity))) return
    there ??= await this.checksIn(file, urls)
    // One here may be older all the same: made while the clock was behind.
    const checks = new Map(there)
    for (const [url, check] of here) if (check.at > (there.get(url)?.at ?? -Infinity)) checks.set(url, check)
    const next = { stamp: crypto.randomUUID(), at: atOf(checks) }
    await this.write(file, checksFile(), checks, next.stamp)
    await this.kv.set({ syncChecks: next })
  }
  private checksIn(file: DriveFile | undefined, urls: ReadonlySet<string>): Promise<Map<string, Check>> {
    return entriesOf(this.drive, file, (raw) => checksFrom(raw, urls))
  }
  private async write(file: DriveFile | undefined, name: string, entries: ReadonlyMap<string, unknown>, stamp: string): Promise<void> {
    const body = JSON.stringify(Object.fromEntries(entries))
    if (file) await this.drive.update(file.id, body, { stamp })
    else await this.drive.create(name, body, { stamp })
  }

  // A backup of what's here, or of a doc from the cloud.
  async backup(doc: Doc): Promise<Blob> {
    return blobOf(doc, await this.store.thumbs([...thumbsOf(doc)]), await readIcons(this.kv, sitesOfDoc(doc)), await readChecks(this.kv, urlsOfDoc(doc)))
  }
  async backupOf(doc: Doc, files: readonly DriveFile[]): Promise<Blob> {
    const find = (name: string): DriveFile | undefined => files.find((file) => file.name === name)
    const images = await this.read([...thumbsOf(doc)], files, false)
    return blobOf(doc, images, await this.iconsIn(find(iconsFile()), sitesOfDoc(doc)), await this.checksIn(find(checksFile()), urlsOfDoc(doc)))
  }
}

function blobOf(doc: Doc, images: ReadonlyMap<ThumbId, string>, icons: ReadonlyMap<string, string>, checks: ReadonlyMap<string, Check>): Blob {
  const blob = new Blob(exportParts(doc, images, icons, checks), { type: 'application/json' })
  if (blob.size > LIMITS.backupBytes) throw new LimitError('The backup would be larger than 1 GB')
  return blob
}
