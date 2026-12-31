// The new sync itself: takes in what changed here, reads what the other browsers wrote, and writes what's new. It knows nothing of
// previews, sign-ins or what's shown. Every step may be the last one, as the browser may close: what's stored is always
// enough to go on from.

import { OfflineError, SignInError } from '../drive.ts'
import type { Drive, DriveFile } from '../drive.ts'
import type { Doc, ThumbId } from '../model.ts'
import type { KeyValue, Store } from '../store.ts'
import { becomes } from '../rebase.ts'
import { decode, encode, syncFileName, syncFileOf } from './cloudfiles.ts'
import type { Part } from './cloudfiles.ts'
import { editsKey, parseEdits } from './edits.ts'
import { ownFormat } from './file.ts'
import { linkItems, memoryItems, newLink, readLink, readMemory } from './memory.ts'
import type { Link, Memory } from './memory.ts'
import { read } from './read.ts'
import { latest, mergeInto } from './state.ts'
import type { State } from './state.ts'
import { heal, write } from './write.ts'

const OLDEST = 1 // a time before every other
const ROUNDS = 8 // how often it starts over when something changes here meanwhile
const MANY = 200 // fields in the file of recent changes: more, and everything is written once
const DAY = 86_400_000 // ms
const GONE_AFTER = 2_592_000_000 // 30 days; a browser that wrote nothing for that long: another one takes over what it knew

export interface EngineOptions {
  store: Store
  kv: KeyValue
  drive: Drive
  now: () => number
  // The previews of a doc that are missing here, as far as the cloud has them.
  previews: (doc: Doc, files: readonly DriveFile[]) => Promise<Record<ThumbId, string>>
  // What the files of this browser say of it.
  device: () => Promise<string>
}

function copyOf(state: State): State {
  return new Map([...state].map(([entity, fields]) => [entity, new Map(fields)]))
}
function versionOf(file: DriveFile): string {
  return file.props['version'] ?? ''
}
// Written by a newer FireDial: read again once this one is updated.
function unreadable(file: DriveFile): string {
  return `${versionOf(file)} is newer than ${ownFormat()}`
}
function isOwn(file: DriveFile, client: string): boolean {
  return syncFileOf(file.name)?.client === client
}

// The doc changed each time again: the next look tries once more.
class BusyError extends OfflineError {}

interface Saved {
  memory: Memory
  revision: number // the store's that it belongs to
}
export interface Found {
  state: State
  doc: Doc
  known: Record<string, string> // the files read, with their versions
  isUnsent?: boolean // some of it is only in state.json so far
}

export class Engine {
  private readonly options: EngineOptions

  constructor(options: EngineOptions) {
    this.options = options
  }

  // Whether something here waits to be sent: told from two small values, without reading everything.
  async hasNews(): Promise<boolean> {
    return (await this.isChanged()) || (await this.link()).isUnsent
  }
  private async isChanged(): Promise<boolean> {
    const { store, kv } = this.options
    await store.load()
    const edits = parseEdits((await kv.get(editsKey()))[editsKey()])
    return !edits || edits.seen !== store.revision
  }
  private async link(): Promise<Link> {
    return (await readLink(this.options.kv)) ?? { ...newLink(), isUnsent: true }
  }

  // What the cloud has, for the question which side to keep. null: nothing.
  async look(files: readonly DriveFile[]): Promise<Found | null> {
    const contents = await this.contentsOf(files.filter((file) => syncFileOf(file.name)))
    const state: State = new Map()
    for (const each of contents) mergeInto(state, each.state ?? new Map())
    if (!state.size) return null
    return {
      state,
      doc: read(state),
      known: Object.fromEntries(contents.map(({ file, state: theirs }) => [file.id, theirs ? versionOf(file) : unreadable(file)]))
    }
  }

  // Sync starts here. With the cloud's doc in place of the one here, or this one in the cloud: what was there goes.
  async take({ state, doc, known, isUnsent = false }: Found, files: readonly DriveFile[]): Promise<void> {
    const memory: Memory = { link: { ...newLink(), known, isUnsent }, state, recent: new Map() }
    await this.commit(() => doc, memory, files)
  }
  async replace(found: Found | null): Promise<void> {
    const { store, now } = this.options
    await store.renumber()
    const memory: Memory = { link: { ...newLink(), known: found?.known ?? {}, isUnsent: true }, state: found?.state ?? new Map(), recent: new Map() }
    const base = copyOf(memory.state)
    await this.commit((doc) => {
      memory.state = copyOf(base)
      write(memory.state, doc, { at: { time: Math.max(now(), latest(base) + 1), by: memory.link.client } })
      return doc
    }, memory)
  }
  // What's known here so far; null: nothing.
  async known(): Promise<State | null> {
    return (await readMemory(this.options.kv))?.state ?? null
  }
  // Coming from the old sync: make tells what is known from then on. noted: what else is stored in the same write.
  async join(make: (doc: Doc, had: Memory | null) => Memory, files: readonly DriveFile[], noted: Readonly<Record<string, unknown>>): Promise<void> {
    const { store, kv } = this.options
    for (let round = 0; round < ROUNDS; round++) {
      await store.load()
      const { doc, revision } = store
      if (await this.adopt(make(doc, await readMemory(kv)), revision, files, noted)) return
    }
    throw new BusyError()
  }
  // Changes from elsewhere than the other browsers' files: they go to those too.
  async apply(change: (memory: Memory) => void, files: readonly DriveFile[]): Promise<void> {
    for (let round = 0; round < ROUNDS; round++) {
      const { memory, revision } = await this.save()
      change(memory)
      memory.link.isUnsent = true
      if (await this.adopt(memory, revision, files)) return
    }
    throw new BusyError()
  }
  // The doc the state gives, stored with it. false: the doc changed meanwhile.
  private async adopt(memory: Memory, revision: number, files: readonly DriveFile[], noted: Readonly<Record<string, unknown>> = {}): Promise<boolean> {
    const doc = read(memory.state)
    const thumbs = await this.options.previews(doc, files)
    return this.options.store.commit(becomes(doc), { unchecked: true, ifRevision: revision, thumbs, fromSync: { ...memoryItems(memory), ...noted } })
  }

  // The state can't be read any more: what's here counts as old as can be, so whatever the cloud says counts more.
  private async restart(): Promise<void> {
    const memory: Memory = { link: { ...newLink(), isUnsent: true }, state: new Map(), recent: new Map() }
    await this.commit((doc) => {
      memory.state = new Map()
      write(memory.state, doc, { at: { time: OLDEST, by: memory.link.client } })
      return doc
    }, memory)
  }
  private async commit(make: (doc: Doc) => Doc, memory: Memory, files: readonly DriveFile[] = []): Promise<void> {
    const { store, previews } = this.options
    for (let round = 0; round < ROUNDS; round++) {
      await store.load()
      const { revision } = store
      const doc = make(store.doc)
      const thumbs = files.length ? await previews(doc, files) : {}
      if (await store.commit(becomes(doc), { unchecked: true, ifRevision: revision, thumbs, fromSync: memoryItems(memory) })) return
    }
    throw new BusyError()
  }

  // Changes made here get their time now, even if the cloud can't be reached until later.
  async note(): Promise<void> {
    if ((await this.known()) && (await this.isChanged())) await this.save()
  }
  // Changes made here go into the state, always before anything else does: the doc is the one the state gave then. Read again
  // after each step, as something may have changed here meanwhile.
  private async save(): Promise<Saved> {
    const { store, kv, now } = this.options
    for (let round = 0; round < ROUNDS; round++) {
      await store.load()
      const { doc, revision } = store
      const edits = parseEdits((await kv.get(editsKey()))[editsKey()])
      const memory = await readMemory(kv)
      if (!memory || !edits) {
        await this.restart()
        continue
      }
      if (edits.seen === revision) return { memory, revision }
      const { link, state, recent } = memory
      const healed = heal(state, doc, new Set(edits.gone))
      const at = { time: Math.max(now(), latest(state) + 1), by: link.client }
      const patch = write(state, healed, { at, renames: edits.renames })
      mergeInto(recent, patch)
      if (patch.size) link.isUnsent = true
      await store.commit(becomes(healed), { unchecked: true, ifRevision: revision, fromSync: memoryItems(memory) })
    }
    throw new BusyError()
  }

  // One look at the cloud and, if something here is new, one file written. files: all there are, as listed just now.
  // between: what else to take in before that. Whether it wrote.
  async pass(files: readonly DriveFile[], between?: () => Promise<void>): Promise<boolean> {
    if (await this.isChanged()) await this.save()
    await this.settle(await this.link(), files)
    await this.takeIn(files)
    await between?.()
    const hasWritten = await this.push()
    await this.tidy(files)
    return hasWritten
  }

  // A write's answer may have got lost: the version tells whether it arrived. Then whether its files are still its own.
  private async settle(link: Link, files: readonly DriveFile[]): Promise<void> {
    const { drive, kv } = this.options
    const before = JSON.stringify(link)
    const own = files.filter((file) => isOwn(file, link.client))
    const { trying } = link
    const sent = trying && own.find((file) => syncFileOf(file.name)?.part === trying.part && versionOf(file) === trying.version)
    if (sent) link[trying.part] = { id: sent.id, version: trying.version }
    link.trying = null
    if (own.some((file) => !this.isAsWritten(link, file)) || (await this.isGone(link, files))) {
      // Another browser writes under the same name (a copied profile), or its files were cleaned up.
      link.client = crypto.randomUUID()
      delete link.all
      delete link.new
      link.isWholeDue = link.isUnsent = true
    }
    for (const id of Object.keys(link.known)) {
      if (files.some((file) => file.id === id) || (await drive.find(id))) continue
      // One that was read before is gone: maybe nobody else has what was in it.
      delete link.known[id]
      link.isWholeDue = link.isUnsent = true
    }
    if (JSON.stringify(link) !== before) await kv.set(linkItems(link))
  }
  private isAsWritten(link: Link, file: DriveFile): boolean {
    const part = syncFileOf(file.name)?.part
    const written = part && link[part]
    return written?.id === file.id && written.version === versionOf(file)
  }
  // Only the cloud's own word counts, never a list it's missing from.
  private async isGone(link: Link, files: readonly DriveFile[]): Promise<boolean> {
    for (const written of [link.all, link.new]) {
      if (written && !files.some((file) => file.id === written.id) && !(await this.options.drive.find(written.id))) return true
    }
    return false
  }

  // What others wrote since the last look.
  private async takeIn(files: readonly DriveFile[]): Promise<void> {
    const { client, known } = await this.link()
    const isKnown = (file: DriveFile): boolean => known[file.id] === versionOf(file) || known[file.id] === unreadable(file)
    const changed = files.filter((file) => syncFileOf(file.name) && !isOwn(file, client) && !isKnown(file))
    if (changed.length) await this.merge(await this.contentsOf(changed), files)
  }
  // The files that can be read. One that's broken or only half there is left for the next look.
  async contentsOf(files: readonly DriveFile[]): Promise<{ file: DriveFile; state: State | null }[]> {
    const read = await Promise.all(
      files.map(async (file) => {
        try {
          return [{ file, state: await decode(await this.options.drive.read(file.id)) }]
        } catch (error) {
          if (error instanceof OfflineError || error instanceof SignInError) throw error
          console.warn(`FireDial sync: ${file.name} can't be read`, error)
          return []
        }
      })
    )
    return read.flat()
  }

  private async merge(contents: readonly { file: DriveFile; state: State | null }[], files: readonly DriveFile[]): Promise<void> {
    const { kv } = this.options
    for (let round = 0; round < ROUNDS; round++) {
      const { memory, revision } = await this.save() // something may have changed here while it was reading
      const { link } = memory
      const state = copyOf(memory.state)
      const isNew = contents.map((each) => each.state !== null && mergeInto(state, each.state)).includes(true)
      for (const { file, state: theirs } of contents) link.known[file.id] = theirs ? versionOf(file) : unreadable(file)
      if (!isNew) return kv.set(linkItems(link))
      if (await this.adopt({ ...memory, state }, revision, files)) return
    }
    throw new BusyError()
  }

  // One write each time: its latest changes, or everything once they are many. The other file stays as it is.
  private async push(): Promise<boolean> {
    if (!(await this.hasNews())) return false
    const { kv, drive, device, now } = this.options
    const { memory } = await this.save() // merging may have made duplicates one
    const { link, state, recent } = memory
    if (!link.isUnsent) return false
    const isAll = link.isWholeDue || !link.all || [...recent.values()].reduce((sum, fields) => sum + fields.size, 0) > MANY
    const part: Part = isAll ? 'all' : 'new'
    const version = crypto.randomUUID()
    link.trying = { part, version }
    await kv.set(linkItems(link))
    const content = await encode(isAll ? state : recent, link.client)
    const props = { version, device: await device(), savedAt: String(now()) }
    const id = link[part]?.id
    if (id === undefined) link[part] = { id: (await drive.create(syncFileName(link.client, part), content, props)).id, version }
    else {
      await drive.update(id, content, props)
      link[part] = { id, version }
    }
    Object.assign(link, { trying: null, isUnsent: false })
    if (isAll) link.isWholeDue = false
    await kv.set(isAll ? memoryItems({ link, state, recent: new Map() }) : linkItems(link))
    return true
  }

  // A browser that wrote nothing for long: this one, which has read all of it, writes everything once and removes its files. If it
  // comes back, it finds them gone and goes on under a new name. Looked at once a day, and only by the cloud's own times.
  private async tidy(files: readonly DriveFile[]): Promise<void> {
    const { kv, now } = this.options
    const link = await this.link()
    if (Math.abs(now() - link.tidiedAt) < DAY) return
    const oldest = files.reduce((newest, { changed }) => Math.max(newest, changed), 0) - GONE_AFTER
    const clients = new Map<string, DriveFile[]>()
    for (const file of files) {
      const client = syncFileOf(file.name)?.client
      if (client !== undefined && client !== link.client) clients.set(client, [...(clients.get(client) ?? []), file])
    }
    for (const theirs of clients.values()) if (theirs.every(({ changed }) => changed > 0 && changed < oldest)) await this.takeOver(theirs, files)
    await kv.set(linkItems({ ...(await this.link()), tidiedAt: now() }))
  }
  private async takeOver(theirs: readonly DriveFile[], files: readonly DriveFile[]): Promise<void> {
    const { kv, drive } = this.options
    const contents = await this.contentsOf(theirs)
    if (contents.filter(({ state }) => state !== null).length < theirs.length) return // not all of it can be read here
    await this.merge(contents, files)
    await kv.set(linkItems({ ...(await this.link()), isWholeDue: true, isUnsent: true }))
    await this.push()
    for (const { id, changed } of theirs) if ((await drive.find(id))?.changed !== changed) return // it's back
    await drive.remove(theirs.map(({ id }) => id))
    const link = await this.link()
    for (const { id } of theirs) delete link.known[id]
    await kv.set(linkItems(link))
  }
}
