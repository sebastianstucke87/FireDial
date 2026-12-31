// Older versions of FireDial go on with state.json. Updated ones write it too, with a mark, and take in what an older one wrote
// there. They also keep what the old sync needs in this browser (syncBase and its number), should a release bring it back.

import * as z from 'zod/mini'

import type { Drive, DriveFile } from '../drive.ts'
import { normalViews } from '../model.ts'
import type { Doc } from '../model.ts'
import { rebase } from '../rebase.ts'
import { stateFile, StoredDoc } from '../remote.ts'
import { docItems, parseDoc } from '../store.ts'
import type { KeyValue, Store } from '../store.ts'
import { editsKey, leapIds, parseEdits } from './edits.ts'
import type { Engine, Found } from './engine.ts'
import { newLink } from './memory.ts'
import type { Memory } from './memory.ts'
import { plain, read } from './read.ts'
import { latest, mergeInto } from './state.ts'
import { keepIds, sameIds, setTaken, takenIn, takeOver, timeOf, understood, writeAt } from './takeover.ts'
import type { Both, Served } from './takeover.ts'
import { bodyOf, Versions } from './versions.ts'
import type { OldWrite, Stored, Version } from './versions.ts'
import { write } from './write.ts'

const LATE = 60_000 // ms: whoever changed something writes state.json; if it doesn't, any other does
const LEAP = 1_000_000 // between two numbers of state.json: no two browsers use the same

function servedSchema() {
  return z.object({
    file: z.string(),
    number: z.number(),
    order: z.number(),
    latest: z.number(),
    since: z.number(), // when it was first seen to differ from what's here, 0: it doesn't
    isOwn: z.boolean() // written here: right before that an older FireDial may have written it too, which only its versions tell
  })
}
// What state.json is known to hold, next to syncBase.
type Link = z.infer<ReturnType<typeof servedSchema>>

export interface BridgeOptions {
  engine: Engine
  store: Store
  kv: KeyValue
  drive: Drive
  now: () => number
  device: () => Promise<string>
}

const same = (a: Stored, b: Stored): boolean => plain(parseDoc(a)) === plain(parseDoc(b))

// What it takes to go over from the old sync, read before anything changes.
interface Before {
  file: DriveFile | null
  found: Found | null // from browsers updated before this one
  newest: Version | null
  newestDoc: Stored | null
  base: Stored | null // what this browser synced last, the old way
  olds: OldWrite[]
  own: OldWrite | null // the version base is, if it's still there
  isGap: boolean // the cloud no longer has all versions since the last one taken in
}

// Nobody synced the new way yet: state.json is all there is. Every browser that begins with this version has the same then.
function begin(both: Both, file: string, { number, order, at }: Version, doc: Doc): void {
  write(both.state, doc, { at: { time: number, by: 'start' } })
  setTaken(both, file, order, at)
}

// What this browser knew and what the others wrote, together.
function gathered(had: Memory | null, found: Found | null): Memory {
  const known = { ...had?.link.known, ...found?.known }
  const link = { ...(had?.link ?? newLink()), known, isUnsent: true, isWholeDue: true }
  const memory: Memory = { link, state: had?.state ?? new Map(), recent: new Map() }
  if (found) mergeInto(memory.state, found.state)
  return memory
}

export class Bridge {
  private readonly options: BridgeOptions

  constructor(options: BridgeOptions) {
    this.options = options
  }

  private async served(): Promise<{ link: Link | null; doc: Stored | null }> {
    const { syncServed, syncBase } = await this.options.kv.get(['syncServed', 'syncBase'])
    return { link: servedSchema().safeParse(syncServed).data ?? null, doc: StoredDoc.safeParse(syncBase).data ?? null }
  }
  private async remember(link: Link, doc: Stored): Promise<void> {
    const { sync } = await this.options.kv.get('sync')
    await this.options.kv.set({ syncServed: link, syncBase: doc, sync: { ...StoredDoc.safeParse(sync).data, version: link.number } })
  }
  // Whether the old sync was at work here last: before the update, or after a release that had brought it back. number: of the
  // version it knows.
  async isDue(number: number): Promise<boolean> {
    const { store, kv } = this.options
    const { link, doc } = await this.served()
    if (!doc) return false
    await store.load()
    const edits = parseEdits((await kv.get(editsKey()))[editsKey()])
    return link?.number !== number || edits?.rev !== store.revision
  }

  // What the cloud has, whichever FireDial wrote it. null: nothing.
  async look(files: readonly DriveFile[], own: Doc): Promise<Found | null> {
    const { engine, drive, kv, now } = this.options
    const found = await engine.look(files)
    const file = files.find(({ name }) => name === stateFile())
    if (!file) return found
    const versions = await Versions.of(drive, kv, file)
    const { newest } = versions
    if (!newest) return found
    const both = { state: found?.state ?? new Map(), recent: new Map() }
    if (found) {
      const olds = await this.unread(versions, takenIn(found.state, file.id).order)
      if (!olds.length) return found
      for (const old of olds) takeOver(both, old, file.id, null, now())
    } else begin(both, file.id, newest, understood(await versions.doc(newest), own, null))
    return { state: both.state, doc: read(both.state), known: found?.known ?? {}, isUnsent: true }
  }

  // The first time after the update, or after a release that had brought the old sync back: state.json as it is, and what was
  // changed here since the last sync on top.
  async begin(files: readonly DriveFile[], number: number, last: number): Promise<void> {
    const { engine } = this.options
    const before = await this.before(files, number)
    await engine.join((own, had) => this.memoryOf(before, own, had, last), files)
    await this.options.kv.remove('syncServed')
  }
  private async before(files: readonly DriveFile[], number: number): Promise<Before> {
    const { engine, drive, kv } = this.options
    const found = await engine.look(files)
    const base = (await this.served()).doc
    const file = files.find(({ name }) => name === stateFile()) ?? null
    const before: Before = { file, found, newest: null, newestDoc: null, base, olds: [], own: null, isGap: false }
    if (!file) return before
    const state = (await engine.known()) ?? found?.state ?? new Map()
    const taken = found ? Math.max(takenIn(state, file.id).order, takenIn(found.state, file.id).order) : takenIn(state, file.id).order
    const versions = await Versions.of(drive, kv, file)
    before.newest = versions.newest
    before.newestDoc = versions.newest && (await versions.doc(versions.newest))
    before.isGap = versions.oldestOrder > taken
    if (state.size || found) before.olds = await versions.oldWrites(taken)
    for (const version of versions.withNumber(number)) {
      const doc = await versions.doc(version)
      if (base && same(doc, base)) before.own = before.olds.find((old) => old.version.order === version.order) ?? { version, doc, base: null }
    }
    return before
  }
  private memoryOf(before: Before, own: Doc, had: Memory | null, last: number): Memory {
    const { file, base: raw, own: at } = before
    const time = latest(had?.state ?? new Map())
    const was = had && read(had.state)
    const memory = gathered(had, before.found)
    const { state } = memory
    const isFirst = !state.size
    const base = raw && parseDoc(raw)
    const id = file?.id ?? ''
    if (isFirst && before.newest && before.newestDoc) {
      begin(memory, id, before.newest, understood(before.newestDoc, own, base))
    }
    const served: Served | null = raw && { doc: raw, order: at?.version.order ?? 0, latest: time }
    const isUntaken = !at || (at.version.mark === null && at.version.order > takenIn(state, id).order)
    if (before.isGap && base && !isFirst && isUntaken) this.bridgeGap(memory, before, { was, base, served, time, last })
    this.takeAll(memory, before, served, Infinity) // before its own unsent changes, which may be of something only an old one has written
    if (base) this.addOwn(memory, base, own, isFirst)
    return memory
  }
  // What was changed here since the last sync.
  private addOwn({ link, state }: Memory, base: Doc, stored: Doc, isFirst: boolean): void {
    const own = structuredClone(stored)
    const now = this.options.now()
    const remote = read(state)
    sameIds(base, own, remote)
    if (isFirst) leapIds(remote, now)
    else keepIds(state, base, own, remote, { seed: Math.floor(Math.max(remote.nextSparkId / 1024, now)), now })
    write(state, rebase(base, own, remote), { at: { time: Math.max(now, latest(state) + 1), by: link.client } })
  }
  private takeAll(memory: Memory, { olds, file }: Before, served: Served | null, upTo: number): void {
    const id = file?.id ?? ''
    for (const old of olds) {
      const { order } = old.version
      if (order <= upTo && order > takenIn(memory.state, id).order) takeOver(memory, old, id, served, this.options.now())
    }
  }
  // What came through state.json while the versions that are gone were written is what this browser had from it. In its place
  // between those that are left. With all of them there, they say it better.
  private bridgeGap(memory: Memory, before: Before, had: { was: Doc | null; base: Doc; served: Served | null; time: number; last: number }): void {
    const { state } = memory
    const { own } = before
    this.takeAll(memory, before, had.served, own?.version.order ?? -1)
    const current = read(state)
    const [was, is] = [had.was ?? structuredClone(current), structuredClone(had.base)]
    // Never had the new sync, but others did before the old one came back: what's missing in state.json may never have been in it.
    if (!had.was) {
      const [sparks, views] = [new Set(is.sparks.map(({ id }) => id)), new Set(is.views.map(({ id }) => id))]
      is.sparks.push(...was.sparks.filter(({ id }) => !sparks.has(id)))
      is.views.push(...normalViews(was.views).filter(({ id }) => !views.has(id)))
    }
    sameIds(was, is, current)
    const at = own ? own.version.at : had.time
    keepIds(state, was, is, current, { seed: at, now: this.options.now() })
    const time = own ? timeOf(own, takenIn(state, before.file?.id ?? '').time, had.time) : had.last
    writeAt(memory, rebase(was, is, current), Math.max(had.time + 1, time))
  }

  // Takes in what older versions wrote since the last look. files: as listed just now.
  async takeIn(files: readonly DriveFile[]): Promise<void> {
    const { engine, drive, kv, now } = this.options
    const file = files.find(({ name }) => name === stateFile())
    const { link, doc } = await this.served()
    if (!file || (link?.file === file.id && !link.isOwn && String(link.number) === file.props['version'])) return
    const versions = await Versions.of(drive, kv, file, link?.file === file.id ? link.order : -1)
    const { newest } = versions
    if (!newest) return
    const state = await engine.known()
    const olds = state ? await this.unread(versions, takenIn(state, file.id).order) : []
    const served: Served | null = doc && { doc, order: link?.order ?? 0, latest: link?.latest ?? 0 }
    if (olds.length) {
      await engine.apply((memory) => {
        for (const old of olds) if (old.version.order > takenIn(memory.state, file.id).order) takeOver(memory, old, file.id, served, now())
      }, files)
    }
    const read = await versions.doc(newest)
    await this.remember({ file: file.id, number: newest.number, order: newest.order, latest: newest.mark ?? newest.at, since: 0, isOwn: false }, read)
  }
  // An older one's version needs the one it started from: who wrote the earlier ones has to be known then.
  private async unread(versions: Versions, after: number): Promise<OldWrite[]> {
    if (!versions.writtenByOld(after).length) return []
    return versions.oldWrites(after)
  }

  // state.json for the older ones, whenever it doesn't say what's known here. hasChanged: this browser just sent something.
  async serve(files: readonly DriveFile[], hasChanged: boolean): Promise<void> {
    const { engine, kv, drive, now, device } = this.options
    const state = await engine.known()
    if (!state) return
    const file = files.find(({ name }) => name === stateFile())
    const { link, doc } = await this.served()
    const items = docItems(read(state))
    if (file && link && doc) {
      const isRight = same(doc, items)
      const since = isRight ? 0 : link.since || now()
      if (since !== link.since) await kv.set({ syncServed: { ...link, since } })
      if (isRight || (!hasChanged && Math.abs(now() - since) < LATE)) return
    }
    const [leap = 0] = crypto.getRandomValues(new Uint32Array(1))
    const number = Math.max(Number(file?.props['version'] ?? 0), link?.number ?? 0) + 2 + (leap % LEAP)
    const mark = latest(state)
    const [name, savedAt] = [await device(), now()]
    const body = bodyOf(number, name, savedAt, mark, items)
    // Google keeps an old prop that a write doesn't name: the mark counts only with its own version.
    const props = { version: String(number), device: name, savedAt: String(savedAt), sparks: String(read(state).sparks.length), mark: String(number) }
    const id = file ? file.id : (await drive.create(stateFile(), body, props)).id
    if (file) await drive.update(id, body, props)
    await this.remember({ file: id, number, order: link?.file === id ? link.order : 0, latest: mark, since: 0, isOwn: true }, items)
  }
}
