// Sync through the user's Google Drive or OneDrive (Drive here, either one): every browser signed
// in to the same account has the same FireDial. Each browser writes files of its own and reads the others', so no two ever
// write the same one: sync/engine.ts. state.json is there for older versions of FireDial: sync/bridge.ts. Previews, icons and
// checks: sync/extras.ts. The previews are there a second time for the phone, small and some 20 to a
// file (small.ts): written once the sync is done, and never read here.
//
// This is what the rest of FireDial sees of it: starting and stopping, the first sync's question, and the status.

import * as z from 'zod/mini'

import { backupName } from './backup.ts'
import type { CloudId, Drive, DriveFile } from './drive.ts'
import { cloudSchema, MissingError, OfflineError, SignInError } from './drive.ts'
import { LimitError } from './model.ts'
import type { Doc, ThumbId } from './model.ts'
import type { KeyValue, Store } from './store.ts'
import { SmallPreviews } from './small.ts'
import type { Shrink } from './small.ts'
import { stateFile } from './remote.ts'
import { Bridge } from './sync/bridge.ts'
import { syncFileOf } from './sync/cloudfiles.ts'
import { editsKey } from './sync/edits.ts'
import { Engine } from './sync/engine.ts'
import { Extras, inParallel } from './sync/extras.ts'
import { memoryKeys, readLink } from './sync/memory.ts'
import { plain } from './sync/read.ts'

// Delete from Drive goes in this many parts, a few at once, so its bar moves even when the cloud
// deletes them all in one request.
const DELETE_STEPS = 10
const REFUSED_FOR = 600_000 // ms: a backup the cloud refused, being full, isn't made and sent again before that
const DELETES = 4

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

// Saves a backup file where the user finds it: the FireDial folder in their Drive.
export type Keep = (name: string, content: Blob) => Promise<void>

// Which browser made the last change there, and when.
function stampOf(files: readonly DriveFile[]): Stamp {
  const stamps = files
    .filter(({ name }) => name === stateFile() || syncFileOf(name))
    .map(({ props }) => stampSchema().parse({ device: props['device'], at: Number(props['savedAt']) }))
  return stamps.toSorted((one, other) => other.at - one.at)[0] ?? stampSchema().parse({})
}

export class Sync {
  private readonly store: Store
  private readonly kv: KeyValue
  private readonly drive: Drive
  private readonly now: () => number
  private readonly keep: Keep | undefined
  private readonly small: SmallPreviews
  private readonly extras: Extras
  private readonly engine: Engine
  private readonly bridge: Bridge
  private queue: Promise<unknown>
  private refused: { error: unknown; at: number } | null = null // the backup before the first sync the new way
  private waiting = 0 // tasks in the queue behind the one that runs

  constructor(store: Store, kv: KeyValue, drive: Drive, now: () => number = Date.now, keep?: Keep, shrink?: Shrink) {
    this.store = store
    this.kv = kv
    this.drive = drive
    this.now = now
    this.keep = keep
    this.small = new SmallPreviews(store, drive, shrink)
    this.extras = new Extras(store, kv, drive, now)
    const device = async (): Promise<string> => (await this.state()).device
    const previews = async (doc: Doc, files: readonly DriveFile[]): Promise<Record<ThumbId, string>> =>
      Object.fromEntries(await this.extras.missing(doc, files))
    this.engine = new Engine({ store, kv, drive, now, previews, device })
    this.bridge = new Bridge({ engine: this.engine, store, kv, drive, now, device })
    // The card of a sync that was cut off, by closing the browser: it isn't running any more.
    this.queue = kv.remove('syncProgress').catch(() => undefined)
  }

  async state(): Promise<SyncState> {
    return parseSyncState((await this.kv.get('sync'))['sync'])
  }

  private async update(changes: Partial<SyncState>): Promise<void> {
    await this.kv.set({ sync: { ...(await this.state()), ...changes } })
  }

  // What this browser remembers of the cloud, and what it still had to write there.
  private async forget(): Promise<void> {
    this.small.forget()
    await this.extras.forget()
    await this.kv.remove(['syncBase', 'syncServed', 'syncVersions', editsKey(), ...memoryKeys()])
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
          if (error instanceof OfflineError || error instanceof MissingError) console.warn('FireDial sync:', error, error.cause)
          else console.error('FireDial sync:', error)
          await this.update({ status: 'offline', problem: String(error instanceof OfflineError ? (error.cause ?? error) : error) })
        }
      }
    })
    this.queue = run
    return run
  }

  // Turns sync on.
  start(device: string, cloud: CloudId = 'google-drive'): Promise<void> {
    return this.serial(async () => {
      await this.kv.set({ sync: { ...parseSyncState({}), on: true, status: 'syncing', device, cloud } })
      await this.begin()
    })
  }
  // Drive empty: this browser's sparks go up. Sparks on both sides: the user picks.
  // Without sparks here there's nothing to ask, so the page shows from the start that it's at work.
  private async begin(): Promise<void> {
    await this.store.load()
    await (this.store.doc.sparks.length ? this.join() : this.extras.showing(() => this.join()))
  }
  private async join(): Promise<void> {
    await this.forget()
    await this.update({ email: await this.drive.email() })
    const files = await this.drive.list()
    await this.store.load()
    const local = this.store.doc
    const found = await this.bridge.look(files, local)
    if (found && local.sparks.length && plain(local) !== plain(found.doc)) {
      const choice = { ...stampOf(files), sparks: found.doc.sparks.length, local: local.sparks.length }
      return this.update({ status: 'choose', choice })
    }
    return this.extras.showing(async () => {
      if (found) await this.engine.take(found, files)
      else await this.engine.replace(null)
      await this.cycle(files)
    })
  }

  // The answer to the first sync's question.
  choose(from: 'drive' | 'local'): Promise<void> {
    return this.serial(async () => {
      const state = await this.state()
      if (state.status !== 'choose') return
      await this.extras.showing(async () => {
        await this.update({ status: 'syncing', choice: null })
        await this.replaceBy(from)
      })
    })
  }
  private async replaceBy(from: 'drive' | 'local'): Promise<void> {
    const files = await this.drive.list()
    await this.store.load()
    const local = this.store.doc
    const found = await this.bridge.look(files, local)
    // The side that gets replaced is kept as a backup first; without one, nothing is replaced.
    try {
      const replaced = from === 'drive' ? await this.extras.backup(local) : found && (await this.extras.backupOf(found.doc, files))
      if (replaced) await this.keep?.(this.nameOfBackup(), replaced)
    } catch (error) {
      console.warn('FireDial sync: no backup, so not started', error)
      await this.forget()
      await this.kv.set({ sync: { ...parseSyncState({}), problem: 'Sync not started: the backup failed' } })
      return
    }
    if (from === 'drive' && found) await this.engine.take(found, files)
    else await this.engine.replace(found)
    await this.cycle(files)
  }
  private nameOfBackup(): string {
    return backupName(new Date(this.now()), true)
  }
  // Before the first sync with files of its own: everything as it is here, once in each browser. Without it, sync waits.
  private async keepOnce(isAsked: boolean): Promise<void> {
    if (!this.keep || (await this.kv.get('syncKept'))['syncKept'] === true) return
    if (this.refused && !isAsked && Math.abs(this.now() - this.refused.at) < REFUSED_FOR) throw this.refused.error
    await this.store.load()
    try {
      await this.keep(this.nameOfBackup(), await this.extras.backup(this.store.doc))
    } catch (error) {
      if (!(error instanceof LimitError)) {
        this.refused = error instanceof OfflineError || error instanceof SignInError ? null : { error, at: this.now() }
        throw error
      }
      console.warn('FireDial sync: too much for a backup', error)
    }
    await this.kv.set({ syncKept: true })
  }

  // Sends changes made here; with pull, also checks Drive for newer ones. isAsked: the user clicked Sync now.
  run(pull: boolean, isAsked = false): Promise<void> {
    return this.serial(async () => {
      const state = await this.state()
      if (state.on && state.status !== 'choose') await this.look(state, pull, isAsked)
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

  private async look(state: SyncState, isPull: boolean, isAsked: boolean): Promise<void> {
    const isBefore = await this.bridge.isDue(state.version)
    if (!isBefore && !isPull && !(await this.engine.hasNews())) return
    if (!isBefore) await this.engine.note()
    if (state.status !== 'ok') await this.update({ status: 'syncing' })
    // Closed in the middle of the start: nothing here has changed yet, so it starts over.
    if (!isBefore && !(await readLink(this.kv))) return this.begin()
    if (isBefore) await this.keepOnce(isAsked)
    const files = await this.drive.list()
    if (isBefore) await this.bridge.begin(files, state.version, state.last?.at ?? 0)
    return this.cycle(files)
  }

  // files: all on Drive, as listed just now.
  private async cycle(files: readonly DriveFile[]): Promise<void> {
    const { store, engine, bridge, extras } = this
    await store.load()
    await extras.send(store.doc, files) // before the sparks that have them
    const hasWritten = await engine.pass(files, () => bridge.takeIn(files))
    await store.load()
    const { doc } = store
    await extras.receive(doc, files)
    await bridge.serve(files, hasWritten)
    await extras.swap(doc, files, hasWritten)
    if (hasWritten) await extras.clean(doc, files)
    const at = this.now()
    const last = hasWritten ? { last: { device: (await this.state()).device, at } } : {}
    await this.update({ status: 'ok', lastPull: at, ...last })
    this.small.plan(doc.sparks, files)
  }
}
