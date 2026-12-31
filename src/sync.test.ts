import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as z from 'zod/mini'

import type { Drive, DriveFile } from './drive.ts'
import { OfflineError, SignInError } from './drive.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  arrangeLabels,
  chipOrder,
  deleteLabels,
  emptyDoc,
  joinLabels,
  keepingLabels,
  knownLabels,
  labelsByAge,
  LabelName,
  LIMITS,
  newThumbId,
  normalViews,
  removeLabels,
  renameLabel,
  SparkId,
  SparkUrl,
  ThumbId,
  toLabel,
  ViewId
} from './model.ts'
import type { Doc, Filter, Spark, View } from './model.ts'
import { backupName } from './backup.ts'
import { docItems, parseDoc, Store, thumbKey } from './store.ts'
import type { KeyValue, Lock } from './store.ts'
import { rebase } from './rebase.ts'
import { parseSyncState, Sync, syncCommandSchema } from './sync.ts'
import type { Keep } from './sync.ts'

function memory(): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get(keys) {
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove(keys) {
      for (const key of [keys].flat()) data.delete(key)
      return Promise.resolve()
    },
    onChanged() {}
  }
}

function queue(): Lock {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
}

class FakeDrive implements Drive {
  files = new Map<string, { name: string; content: string; props: Record<string, string> }>()
  creates: string[] = []
  failure: Error | null = null
  private next = 0

  private check(): void {
    if (this.failure) throw this.failure
  }

  list(): Promise<DriveFile[]> {
    this.check()
    return Promise.resolve([...this.files].map(([id, { name, props }]) => ({ id, name, props: { ...props }, changed: 0 })))
  }

  read(id: string): Promise<string> {
    this.check()
    return Promise.resolve(this.files.get(id)?.content ?? '')
  }

  find(): Promise<DriveFile | null> {
    return Promise.reject(new Error('not used'))
  }
  versions(): Promise<never> {
    return Promise.reject(new Error('not used'))
  }
  readVersion(): Promise<never> {
    return Promise.reject(new Error('not used'))
  }

  create(name: string, content: string, props: Record<string, string> = {}): Promise<DriveFile> {
    this.check()
    const id = `f${this.next++}`
    this.files.set(id, { name, content, props })
    this.creates.push(name)
    return Promise.resolve({ id, name, props, changed: 0 })
  }

  update(id: string, content: string, props: Record<string, string> = {}): Promise<void> {
    this.check()
    const file = this.files.get(id)
    if (file) this.files.set(id, { ...file, content, props })
    return Promise.resolve()
  }

  removes = 0 // requests to remove

  remove(ids: readonly string[]): Promise<void> {
    this.check()
    this.removes += 1
    for (const id of ids) this.files.delete(id)
    return Promise.resolve()
  }

  email(): Promise<string> {
    return Promise.resolve('me@example.com')
  }

  backup(): Promise<void> {
    return Promise.resolve() // sync keeps its backups through keep
  }

  names(): string[] {
    return [...this.files.values()].map((file) => file.name).sort()
  }
}

interface Browser {
  kv: ReturnType<typeof memory>
  store: Store
  sync: Sync
}

async function browserWith(drive: Drive, keep?: Keep): Promise<Browser> {
  const kv = memory()
  const store = new Store(kv, queue())
  await store.load()
  const sync = new Sync(store, kv, drive, () => 1000, keep)
  return { kv, store, sync }
}

const titles = (store: Store): string[] => store.doc.sparks.map((spark) => spark.title)

const add = (store: Store, title: string, src = ''): Promise<boolean> => {
  const thumb = src ? newThumbId() : null
  return store.commit(
    (doc) => {
      allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb })
      return undefined
    },
    thumb ? { thumbs: { [thumb]: src } } : {}
  )
}

async function synced(drive: FakeDrive, ...sparks: string[]): Promise<Browser> {
  const browser = await browserWith(drive)
  for (const title of sparks) await add(browser.store, title)
  await browser.sync.start('Firefox on Windows')
  return browser
}

test('first sync with an empty Drive uploads this browser', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', 'data:image/png;base64,AAAA')
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(
    drive.names().map((name) => name.replace(/^thumb-.*/, 'thumb')),
    ['state.json', 'thumb']
  )
  const state = await a.sync.state()
  assert.equal(state.email, 'me@example.com')
  assert.equal(state.status, 'ok')
  assert.equal(state.version, 1)
  assert.deepEqual(state.last, { device: 'Firefox on Windows', at: 1000 })
  assert.equal(state.cloud, 'google-drive', 'unless another is named')
})

test('a preview on Drive that is no image is left out', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', 'data:image/png;base64,AAAA')
  await a.sync.start('Firefox on Windows')
  for (const file of drive.files.values()) if (file.name.startsWith('thumb-')) file.content = 'data:text/html,<p>'
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(titles(b.store), ['a'])
  const thumb = b.store.doc.sparks[0]?.thumb
  assert.ok(thumb)
  assert.equal(b.kv.data.get(thumbKey(thumb)), undefined)
})

test('a browser without sparks takes Drive as it is, images too', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', 'data:image/png;base64,AAAA')
  await a.sync.start('Firefox on Windows')
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(titles(b.store), ['a'])
  const thumb = b.store.doc.sparks[0]?.thumb
  assert.ok(thumb)
  assert.equal(b.kv.data.get(thumbKey(thumb)), 'data:image/png;base64,AAAA')
  assert.equal((await b.sync.state()).status, 'ok')
})

test('a pulled change is one undo step', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await synced(drive)
  await add(a.store, 'x')
  await add(a.store, 'y')
  await a.sync.run(false)
  await b.sync.run(true)
  assert.deepEqual(titles(b.store), ['a', 'x', 'y'])
  await b.store.undo()
  assert.deepEqual(titles(b.store), ['a'])
})

test('without pull, nothing unchanged goes to Drive', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const before = drive.creates.length
  drive.failure = new OfflineError('no')
  await a.sync.run(false)
  drive.failure = null
  assert.equal(drive.creates.length, before)
  assert.equal((await a.sync.state()).status, 'ok')
})

test('a held-up change is made again on top of the newer one', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await synced(drive)
  await add(a.store, 'x')
  await a.sync.run(false)
  await add(b.store, 'y') // b hasn't seen x: both got the same id
  await b.sync.run(false)
  assert.deepEqual(titles(b.store), ['a', 'x', 'y'])
  const ids = b.store.doc.sparks.map((spark) => spark.id)
  assert.equal(new Set(ids).size, ids.length)
  await a.sync.run(true)
  assert.deepEqual(titles(a.store), ['a', 'x', 'y'])
  assert.equal((await a.sync.state()).version, (await b.sync.state()).version)
})

test('a held-up deletion stays deleted', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a', 'b')
  const b = await synced(drive)
  await add(a.store, 'x')
  await a.sync.run(false)
  await b.store.commit((doc) => {
    doc.sparks = doc.sparks.filter((spark) => spark.title !== 'a')
    return undefined
  })
  await b.sync.run(false)
  assert.deepEqual(titles(b.store), ['b', 'x'])
})

test('only missing images move', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', 'data:image/png;base64,AAAA')
  await a.sync.start('Firefox on Windows')
  await add(a.store, 'b', 'data:image/png;base64,BBBB')
  drive.creates = []
  await a.sync.run(false)
  assert.equal(drive.creates.filter((name) => name.startsWith('thumb-')).length, 1)
})

test('images nothing refers to any more leave Drive', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', 'data:image/png;base64,AAAA')
  await a.sync.start('Firefox on Windows')
  await a.store.commit((doc) => {
    doc.sparks = []
    return undefined
  })
  await a.sync.run(false)
  assert.deepEqual(drive.names(), ['state.json'])
})

test('sparks on both sides: the user picks Drive', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const b = await browserWith(drive)
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  const state = await b.sync.state()
  assert.equal(state.status, 'choose')
  assert.deepEqual(state.choice, { device: 'Firefox on Windows', at: 1000, sparks: 1, local: 1 })
  await b.sync.choose('drive')
  assert.deepEqual(titles(b.store), ['a'])
  await b.store.undo()
  assert.deepEqual(titles(b.store), ['mine'])
})

test('sparks on both sides: the user picks this browser', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await browserWith(drive)
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  await b.sync.choose('local')
  assert.deepEqual(titles(b.store), ['mine'])
  await a.sync.run(true)
  assert.deepEqual(titles(a.store), ['mine'])
})

// A Keep that remembers each backup's name and its sparks' titles and previews.
function kept(): { keep: Keep; files: { name: string; sparks: { title: string; thumb: string }[] }[]; types: string[] } {
  const files: { name: string; sparks: { title: string; thumb: string }[] }[] = []
  const types: string[] = []
  const keep: Keep = async (name, content) => {
    types.push(content.type)
    const { sparks } = z.object({ sparks: z.array(z.object({ title: z.string(), thumb: z.string() })) }).parse(JSON.parse(await content.text()))
    files.push({ name, sparks })
  }
  return { keep, files, types }
}

test('the side the choice replaces is kept as a backup first, previews too', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const first = await browserWith(drive)
  await add(first.store, 'theirs', 'data:image/png;base64,AAAA')
  await first.sync.start('Firefox on Windows')
  await first.sync.choose('local')
  const picksDrive = kept()
  const b = await browserWith(drive, picksDrive.keep)
  await add(b.store, 'mine', 'data:image/png;base64,BBBB')
  await b.sync.start('Chrome on Windows')
  await b.sync.choose('drive')
  assert.deepEqual(picksDrive.files, [{ name: backupName(new Date(1000), true), sparks: [{ title: 'mine', thumb: 'data:image/png;base64,BBBB' }] }])
  assert.deepEqual(picksDrive.types, ['application/json'])
  const picksLocal = kept()
  const c = await browserWith(drive, picksLocal.keep)
  await add(c.store, 'other')
  await c.sync.start('Chrome on Windows')
  await c.sync.choose('local')
  assert.deepEqual(picksLocal.files[0]?.sparks, [{ title: 'theirs', thumb: 'data:image/png;base64,AAAA' }])
  assert.deepEqual(titles(c.store), ['other'])
})

test('without a backup, the choice replaces nothing and sync stops', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const b = await browserWith(drive, () => Promise.reject(new Error('quota')))
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  await b.kv.set({ syncBase: {}, syncIcons: {}, syncChecks: {} })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await b.sync.choose('drive')
  assert.deepEqual(warn.mock.calls, [['FireDial sync: no backup, so not started', new Error('quota')]])
  assert.equal(b.kv.data.has('syncIcons'), false)
  assert.equal(b.kv.data.has('syncChecks'), false)
  assert.deepEqual(titles(b.store), ['mine'])
  const state = await b.sync.state()
  assert.equal(state.on, false)
  assert.equal(state.problem, 'Sync not started: the backup failed')
  await b.sync.run(true)
  assert.deepEqual(titles(b.store), ['mine'])
  assert.equal(b.kv.data.has('syncBase'), false)
})

test('no connection or an expired sign-in shows in the status', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  await add(a.store, 'b')
  drive.failure = new OfflineError('no')
  await a.sync.run(false)
  assert.equal((await a.sync.state()).status, 'offline')
  drive.failure = new SignInError('no')
  await a.sync.run(true)
  assert.equal((await a.sync.state()).status, 'signin')
  drive.failure = null
  await a.sync.run(false)
  assert.equal((await a.sync.state()).status, 'ok')
})

test('stop keeps everything; Delete from Drive empties it', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  await a.sync.stop()
  assert.equal((await a.sync.state()).on, false)
  assert.deepEqual(titles(a.store), ['a'])
  assert.deepEqual(drive.names(), ['state.json'])
  await a.sync.start('Firefox on Windows')
  await a.sync.deleteFromDrive()
  assert.deepEqual(drive.names(), [])
  assert.equal((await a.sync.state()).on, false)
})

test('Delete from Drive in one browser: another one with sync on puts all of it back, also with nothing changed there', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a', 'b')
  await add(a.store, 'c', 'data:image/png;base64,AAAA')
  await a.sync.run(false)
  const b = await browserWith(drive)
  await b.sync.start('B')
  const before = drive.names().toSorted()
  await a.sync.deleteFromDrive()
  await b.sync.run(true)
  assert.deepEqual(drive.names().toSorted(), before)
  assert.equal((await b.sync.state()).status, 'ok')
  const c = await browserWith(drive)
  await c.sync.start('C')
  assert.deepEqual(titles(c.store), titles(b.store))
})

test('rebase gives new ids to sparks made on both sides', () => {
  const base: Doc = emptyDoc()
  const local = structuredClone(base)
  const remote = structuredClone(base)
  const url = SparkUrl.parse('https://a.example/')
  allocSpark(local, { title: toLabel('mine'), url, thumb: null })
  allocSpark(remote, { title: toLabel('theirs'), url, thumb: newThumbId() })
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title]),
    [
      [0, 'theirs'],
      [1, 'mine']
    ]
  )
  assert.equal(doc.nextSparkId, 2)
})

test('rebase: what was made here and dragged keeps its age, with new ids after the remote doc made some too', () => {
  const base = emptyDoc()
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  const add = (doc: Doc, name: string): void => {
    allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: null })
    allocView(doc, name)
  }
  for (const name of ['first', 'second', 'third']) add(local, name)
  local.sparks.reverse()
  local.views.reverse()
  add(remote, 'theirs')
  const doc = rebase(base, local, remote)
  const byAge = (items: readonly { id: number; title: string }[]): string[] => items.toSorted((a, b) => a.id - b.id).map((item) => item.title)
  assert.deepEqual(byAge(doc.sparks), ['theirs', 'first', 'second', 'third'])
  assert.deepEqual(byAge(doc.views.filter((view) => view.kind === 'normal')), ['theirs', 'first', 'second', 'third'])
  assert.deepEqual(
    doc.sparks.map((spark) => spark.title).filter((title) => title !== 'theirs'),
    ['third', 'second', 'first'],
    'dragged as here'
  )
})

test('many previews: how far it is, while they move', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  for (let index = 0; index < 12; index++) await add(a.store, `s${index}`, `data:image/png;base64,${index}`)
  const seen: unknown[] = []
  const set = a.kv.set.bind(a.kv)
  a.kv.set = (items) => {
    if ('syncProgress' in items) seen.push(items['syncProgress'])
    return set(items)
  }
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(seen[0], { done: 0, total: 12 })
  assert.deepEqual(seen.at(-1), { done: 12, total: 12 })
  assert.equal(a.kv.data.has('syncProgress'), false)
})

test('undo after a pull with a change of its own takes back what came in', async () => {
  const drive = new FakeDrive()
  const chrome = await synced(drive, 'a')
  const firefox = await synced(drive)
  await add(chrome.store, 'mozilla')
  await chrome.sync.run(false)
  await add(firefox.store, 'github')
  await firefox.sync.run(true)
  assert.deepEqual(titles(firefox.store), ['a', 'mozilla', 'github'])
  await firefox.store.undo()
  assert.deepEqual(titles(firefox.store), ['a', 'github'])
  await firefox.sync.run(false)
  await chrome.sync.run(true)
  assert.deepEqual(titles(chrome.store), ['a', 'github'])
})

test('re-importing the same images moves no previews, an image on several sparks neither', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  for (let index = 0; index < 12; index++) await add(a.store, `s${index}`, `data:image/png;base64,${index % 6}`)
  await a.sync.start('Firefox on Windows')
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  const images = await a.store.thumbs(a.store.doc.sparks.flatMap((spark) => spark.thumb ?? []))
  const sparks = a.store.doc.sparks.map((spark, key) => ({
    key,
    title: spark.title,
    url: spark.url,
    src: spark.thumb ? (images.get(spark.thumb) ?? '') : '',
    labels: []
  }))
  await a.store.replaceAll({ views: [], sparks, labels: [], arranged: [], prefs: a.store.doc.prefs })
  drive.creates = []
  await a.sync.run(false)
  assert.equal(drive.creates.filter((name) => name.startsWith('thumb-')).length, 0, 'nothing uploaded')
  const read = drive.read.bind(drive)
  let reads = 0
  drive.read = (id) => {
    reads++
    return read(id)
  }
  await b.sync.run(true)
  assert.equal(reads, 1, 'only state.json')
})

// Every sync state and progress written, in order.
function written(browser: Browser, key: 'sync' | 'syncProgress'): unknown[] {
  const seen: unknown[] = []
  const set = browser.kv.set.bind(browser.kv)
  browser.kv.set = (items) => {
    if (key in items) seen.push(structuredClone(items[key]))
    return set(items)
  }
  return seen
}
const statuses = (seen: unknown[]): unknown[] => seen.map((state) => parseSyncState(state).status)

test('what a page may ask the background', () => {
  assert.deepEqual(syncCommandSchema().options, ['start', 'pull', 'now', 'drive', 'local', 'stop', 'delete'])
})

test('a sync state from nothing, or from something broken, is off', () => {
  const off = { on: false, cloud: 'google-drive', status: 'off', email: '', device: '', version: 0, last: null, lastPull: 0, problem: '', choice: null }
  assert.deepEqual(parseSyncState(undefined), off)
  assert.deepEqual(
    parseSyncState({ on: 1, cloud: 'dropbox', status: 'x', email: 2, device: 3, version: 'a', last: 4, lastPull: 'b', problem: 5, choice: 6 }),
    off
  )
  assert.equal(parseSyncState({ cloud: 'onedrive' }).cloud, 'onedrive')
  for (const status of ['off', 'syncing', 'ok', 'offline', 'signin', 'choose']) assert.equal(parseSyncState({ status }).status, status)
  assert.deepEqual(parseSyncState({ last: { device: 5 } }).last, { device: '', at: 0 })
})

test('a Drive doc without its device still syncs', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const [id, file] = [...drive.files].find(([, each]) => each.name === 'state.json') ?? assert.fail('no state')
  drive.files.set(id, { ...file, content: file.content.replace(/"device":"[^"]*",/, '') })
  const b = await synced(drive)
  assert.deepEqual(titles(b.store), ['a'])
  assert.deepEqual((await b.sync.state()).last, { device: '', at: 1000 })
})

test('no previews: Drive isn’t asked which there are', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  let lists = 0
  const list = drive.list.bind(drive)
  drive.list = () => {
    lists += 1
    return list()
  }
  await synced(drive)
  assert.equal(lists, 1)
})

test('rebase of nothing changed here: the remote doc, with ids never going back', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  allocSpark(local, { title: toLabel('gone'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  allocView(local, 'Gone')
  local.sparks = []
  local.views = local.views.slice(0, 1)
  const remote = structuredClone(base)
  remote.prefs.columns = 7
  const doc = rebase(base, base, remote)
  assert.deepEqual(doc, remote)
  const kept = rebase(local, local, remote)
  assert.equal(kept.nextSparkId, 1)
  assert.equal(kept.nextViewId, 4)
  assert.equal(kept.prefs.columns, 7)
})

test('rebase keeps the ids made here when the remote doc made none', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  allocSpark(local, { title: toLabel('mine'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  allocView(local, 'Mine')
  const remote = structuredClone(base)
  remote.prefs.columns = 7
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title]),
    [[0, 'mine']]
  )
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.title]),
    [
      [0, 'All'],
      [3, 'Mine']
    ]
  )
  assert.equal(doc.nextSparkId, 1)
  assert.equal(doc.nextViewId, 4)
  assert.equal(doc.prefs.columns, 7)
})

test('rebase: only what’s new here gets a new id, a change to something known keeps its own', () => {
  const url = SparkUrl.parse('https://a.example/')
  const base = emptyDoc()
  allocSpark(base, { title: toLabel('old'), url, thumb: null })
  allocView(base, 'Old')
  const local = structuredClone(base)
  const old = local.sparks[0] ?? assert.fail('no spark')
  old.title = toLabel('edited')
  allocSpark(local, { title: toLabel('mine'), url, thumb: null })
  const mineView = allocView(local, 'Mine')
  mineView.order = [SparkId.parse(1)]
  const oldView = local.views.find((view) => view.title === 'Old') ?? assert.fail('no view')
  oldView.title = LabelName.parse('Older')
  const remote = structuredClone(base)
  allocSpark(remote, { title: toLabel('theirs'), url, thumb: null })
  allocView(remote, 'Theirs')
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title]),
    [
      [0, 'edited'],
      [1, 'theirs'],
      [2, 'mine']
    ]
  )
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.title]),
    [
      [0, 'All'],
      [3, 'Older'],
      [6, 'Theirs'],
      [9, 'Mine']
    ]
  )
  assert.equal(doc.nextSparkId, 3)
  assert.equal(doc.nextViewId, 10)
})

test('rebase: a new order made here wins, otherwise the remote one stays', () => {
  const url = SparkUrl.parse('https://a.example/')
  const base = emptyDoc()
  for (const title of ['a', 'b']) allocSpark(base, { title: toLabel(title), url, thumb: null })
  for (const title of ['X', 'Y']) allocView(base, title)
  const remote = structuredClone(base)
  remote.sparks.reverse()
  remote.views = [...remote.views.slice(0, 1), ...remote.views.slice(1).reverse()]
  const added = structuredClone(base)
  allocSpark(added, { title: toLabel('c'), url, thumb: null })
  allocView(added, 'Z')
  const kept = rebase(base, added, remote)
  assert.deepEqual(
    kept.sparks.map((spark) => spark.title),
    ['b', 'a', 'c']
  )
  assert.deepEqual(
    kept.views.map((view) => view.title),
    ['All', 'Y', 'X', 'Z']
  )
  const moved = structuredClone(base)
  moved.sparks.reverse()
  moved.views = [...moved.views.slice(0, 1), ...moved.views.slice(1).reverse()]
  const remoteChanged = structuredClone(base)
  remoteChanged.prefs.columns = 7
  const mine = rebase(base, moved, remoteChanged)
  assert.deepEqual(
    mine.sparks.map((spark) => spark.title),
    ['b', 'a']
  )
  assert.deepEqual(
    mine.views.map((view) => view.title),
    ['All', 'Y', 'X']
  )
})

test('rebase: labels kept without a spark come and go on both sides; without a change here, the remote ones count', () => {
  const doc = (...labels: string[]): Doc => ({ ...emptyDoc(), labels: labels.map((text) => LabelName.parse(text)) })
  const base = doc('stays', 'gone here', 'gone there')
  assert.deepEqual(rebase(base, doc('stays', 'gone there', 'mine'), doc('stays', 'gone here', 'theirs')).labels, ['stays', 'theirs', 'mine'])
  assert.deepEqual(rebase(base, base, doc('theirs')).labels, ['theirs'])
  assert.deepEqual(rebase(base, doc(), base).labels, [])
  assert.deepEqual(rebase(base, doc('STAYS', 'gone here', 'gone there'), base).labels, ['STAYS', 'gone here', 'gone there'], 'spelled anew')
})

test('rebase: a label made here is the newest, also when no label was listed before', () => {
  const base = emptyDoc()
  wear(base, 'one', 'z', 'a')
  const local = structuredClone(base)
  addLabels(local.sparks, names('new'))
  local.labels = names('z', 'a', 'new') // as every change lists them
  assert.deepEqual(labelsByAge(rebase(base, local, structuredClone(base))), ['z', 'a', 'new'])
})

test('rebase: the same new view on both sides is one; one with another filter, or a second one of its own, is not', () => {
  const base = emptyDoc()
  allocView(base, 'Old')
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  const theirs = ['Work', 'Trip', 'Old'].map((title) => allocView(remote, title))
  const [trip, , , , second] = ['Trip', 'Work', 'work', 'Mine', 'Old'].map((title) => allocView(local, title))
  assert.ok(trip && second)
  trip.rule.words = ['rome']
  second.sort = 'date'
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.views.map((view) => view.title),
    ['All', 'Old', 'Work', 'Trip', 'Old', 'Trip', 'Work', 'Mine']
  )
  assert.deepEqual(
    doc.views.slice(2, 5).map((view) => view.id),
    theirs.map((view) => view.id)
  )
  assert.deepEqual([doc.views[4]?.sort, doc.views[5]?.rule.words], ['date', ['rome']])
  assert.equal(new Set(doc.views.map((view) => view.id)).size, doc.views.length)
  assert.deepEqual(rebase(base, base, doc).views, doc.views)
})

test('rebase: a label whose last sparks went on both sides is still there; one deleted on a side is not', () => {
  const base = emptyDoc()
  for (const title of ['a', 'b'])
    allocSpark(base, {
      title: toLabel(title),
      url: SparkUrl.parse(`https://${title}.example/`),
      thumb: null,
      labels: ['Trip', 'gone'].map((text) => LabelName.parse(text))
    })
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  local.sparks.shift()
  remote.sparks.pop()
  for (const spark of remote.sparks) spark.labels = spark.labels.slice(0, 1)
  const doc = rebase(base, local, remote)
  assert.deepEqual([doc.sparks, doc.labels], [[], ['Trip']])
})

test('taking a doc keeps the higher ids of this browser', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const b = await browserWith(drive)
  await b.store.commit((doc) => {
    allocView(doc, 'Kept')
    return undefined
  })
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(titles(b.store), ['a'])
  assert.equal(b.store.doc.nextViewId, 4)
})

test('trouble while sync is off leaves the status alone', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  drive.failure = new OfflineError('no')
  await a.sync.deleteFromDrive()
  assert.deepEqual(await a.sync.state(), parseSyncState(undefined))
})

test('trouble: offline warns with its cause, anything else is an error', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  await add(a.store, 'b')
  drive.failure = new OfflineError('no', { cause: new TypeError('NetworkError') })
  await a.sync.run(false)
  assert.equal((await a.sync.state()).problem, 'TypeError: NetworkError')
  assert.equal(warn.mock.calls.length, 1)
  assert.equal(warn.mock.calls[0]?.[0], 'FireDial sync:')
  assert.equal(error.mock.calls.length, 0)
  drive.failure = new OfflineError('busy')
  await a.sync.run(false)
  assert.equal((await a.sync.state()).problem, 'Error: busy')
  drive.failure = new Error('broken')
  await a.sync.run(false)
  const state = await a.sync.state()
  assert.equal(state.status, 'offline')
  assert.equal(state.problem, 'Error: broken')
  assert.equal(error.mock.calls.length, 1)
  assert.equal(error.mock.calls[0]?.[0], 'FireDial sync:')
  assert.equal(warn.mock.calls.length, 2)
})

test('start begins afresh: no old base, syncing until done', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const b = await browserWith(drive)
  await add(b.store, 'mine')
  await b.kv.set({ syncBase: { sparks: [] }, syncIcons: {}, syncChecks: {} })
  const seen = written(b, 'sync')
  await b.sync.start('Chrome on Windows')
  for (const key of ['syncBase', 'syncIcons', 'syncChecks']) assert.equal(b.kv.data.has(key), false, key)
  assert.deepEqual(statuses(seen), ['syncing', 'syncing', 'choose'])
})

test('the answer to a question nobody asked does nothing', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const seen = written(a, 'sync')
  await a.sync.choose('local')
  assert.deepEqual(seen, [])
})

test('the answer clears the question, even with Drive emptied meanwhile', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const b = await browserWith(drive)
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  const seen = written(b, 'sync')
  drive.files.clear()
  await b.sync.choose('local')
  assert.deepEqual(statuses(seen).slice(0, 1), ['syncing'])
  assert.equal(parseSyncState(seen[0]).choice, null)
  const state = await b.sync.state()
  assert.equal(state.status, 'ok')
  assert.equal(state.version, 1)
  assert.equal(state.choice, null)
  assert.deepEqual(drive.names(), ['state.json'])
})

test('nothing runs while sync is off or waits for the answer', async () => {
  const drive = new FakeDrive()
  const off = await browserWith(drive)
  await add(off.store, 'a')
  await off.sync.run(true)
  assert.deepEqual(drive.names(), [])
  await synced(drive, 'x')
  const b = await browserWith(drive)
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  const before = [...drive.files.values()].map((file) => file.content)
  await b.sync.run(true)
  assert.deepEqual(
    [...drive.files.values()].map((file) => file.content),
    before
  )
  assert.equal((await b.sync.state()).status, 'choose')
})

test('stop and Delete from Drive forget the base, the icons and the checks seen', async () => {
  for (const end of ['stop', 'delete'] as const) {
    const drive = new FakeDrive()
    const a = await browserWith(drive)
    await add(a.store, 'a')
    await a.kv.set({ 'icon:https://a.example': { src: 'data:image/png;base64,AAAA', at: 1 } })
    await a.kv.set({ 'check:https://a.example/': { at: 1, offline: true } })
    await a.sync.start('Firefox on Windows')
    const seen = (): boolean[] => ['syncBase', 'syncIcons', 'syncChecks'].map((key) => a.kv.data.has(key))
    assert.deepEqual(seen(), [true, true, true])
    await (end === 'stop' ? a.sync.stop() : a.sync.deleteFromDrive())
    assert.deepEqual(seen(), [false, false, false], end)
  }
})

test('Delete from Drive shows how far it is from the start, and stops showing it even when it fails', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a', 'b')
  await add(a.store, 'c', 'data:image/png;base64,AAAA')
  await a.sync.run(false)
  const seen = written(a, 'syncProgress')
  await a.sync.deleteFromDrive()
  assert.deepEqual(seen, [
    { done: 0, total: 0, deleting: true },
    { done: 1, total: 2, deleting: true },
    { done: 2, total: 2, deleting: true }
  ])
  assert.equal(a.kv.data.has('syncProgress'), false)
  assert.equal(a.kv.data.has('syncBase'), false)
  const b = await synced(drive, 'x')
  const remove = drive.remove.bind(drive)
  drive.remove = () => Promise.reject(new OfflineError('no'))
  await b.sync.deleteFromDrive()
  drive.remove = remove
  assert.equal(b.kv.data.has('syncProgress'), false)
  assert.equal(b.kv.data.has('syncBase'), true)
  assert.equal((await b.sync.state()).status, 'offline')
})

test('Delete from Drive goes in about ten steps, so its bar moves however few files there are', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  for (let index = 0; index < 24; index++) await drive.create(`thumb-${index}`, '')
  const total = drive.files.size
  assert.equal(total, 25) // with state.json
  const seen = written(a, 'syncProgress')
  drive.removes = 0 // pushes remove unused previews too
  await a.sync.deleteFromDrive()
  assert.equal(drive.removes, 9) // three at a time
  const done = seen.map((progress) => z.object({ done: z.number(), total: z.number() }).parse(progress))
  assert.deepEqual(
    done.map((each) => each.done),
    [0, 3, 6, 9, 12, 15, 18, 21, 24, 25]
  )
  assert.ok(done.slice(1).every((each) => each.total === total))
  assert.equal(drive.files.size, 0)
})

test('a few previews move without showing how far; ten do', async () => {
  for (const [count, shown] of [
    [9, false],
    [10, true]
  ] as const) {
    const drive = new FakeDrive()
    const a = await browserWith(drive)
    for (let index = 0; index < count; index++) await add(a.store, `s${index}`, `data:image/png;base64,${index}`)
    const seen = written(a, 'syncProgress')
    await a.sync.start('Firefox on Windows')
    assert.equal(seen.length > 0, shown)
  }
})

test('previews moving fast: how far it is shows at most every quarter second', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  for (let index = 0; index < 12; index++) await add(a.store, `s${index}`, `data:image/png;base64,${index}`)
  const seen = written(a, 'syncProgress')
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(seen, [
    { done: 0, total: 12 },
    { done: 12, total: 12 }
  ])
  let now = 0
  const b = await browserWith(drive)
  const slow = new Sync(b.store, b.kv, drive, () => (now += 100))
  const shown = written(b, 'syncProgress')
  await slow.start('Chrome on Windows')
  const done = shown.map((progress) => z.object({ done: z.number() }).parse(progress).done)
  assert.equal(done[0], 0)
  assert.equal(done.at(-1), 12)
  assert.ok(done.length > 2 && done.length < 13, `shown ${done.join()}`)
})

test('a preview gone from Drive: the spark comes without it', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  for (let index = 0; index < 2; index++) await add(a.store, `s${index}`, `data:image/png;base64,${index}`)
  await a.sync.start('Firefox on Windows')
  for (const [id, file] of drive.files) if (file.name.startsWith('thumb-')) drive.files.delete(id)
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(titles(b.store), ['s0', 's1'])
  assert.equal((await b.store.thumbIds()).size, 0)
})

test('after trouble, a run shows syncing again; when all is well it doesn’t', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const quiet = written(a, 'sync')
  await a.sync.run(true)
  assert.deepEqual(statuses(quiet), ['ok'])
  await add(a.store, 'b')
  drive.failure = new OfflineError('no')
  await a.sync.run(false)
  drive.failure = null
  quiet.length = 0
  await a.sync.run(true)
  assert.deepEqual(statuses(quiet).slice(0, 1), ['syncing'])
  assert.equal((await a.sync.state()).status, 'ok')
})

test('a pull without news says when it looked', async () => {
  const drive = new FakeDrive()
  let now = 1000
  const a = await browserWith(drive)
  await add(a.store, 'a')
  const sync = new Sync(a.store, a.kv, drive, () => now)
  await sync.start('Firefox on Windows')
  now = 5000
  await sync.run(true)
  const state = await sync.state()
  assert.equal(state.lastPull, 5000)
  assert.equal(state.status, 'ok')
})

test('previews still in use stay on Drive', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', 'data:image/png;base64,AAAA')
  await a.sync.start('Firefox on Windows')
  await add(a.store, 'b')
  await a.sync.run(false)
  assert.equal(drive.names().filter((name) => name.startsWith('thumb-')).length, 1)
})

test('icons sync: one browser’s icons reach another, and icons found there come back', async () => {
  const drive = new FakeDrive()
  const icon = 'data:image/png;base64,AAAA'
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await add(a.store, 'b')
  await a.kv.set({ 'icon:https://a.example': { src: icon, at: 1 } })
  await a.sync.start('Firefox on Windows')
  assert.ok(drive.names().includes('icons.json'))
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(b.kv.data.get('icon:https://a.example'), { src: icon, at: 1000 })
  await b.kv.set({ 'icon:https://b.example': { src: icon, at: 1 } })
  await b.sync.run(true)
  await a.sync.run(true)
  assert.deepEqual(a.kv.data.get('icon:https://b.example'), { src: icon, at: 1000 })
  assert.deepEqual(a.kv.data.get('icon:https://a.example'), { src: icon, at: 1 }) // its own stays
})

// Drive, counting what is read and written by file name.
class CountingDrive extends FakeDrive {
  reads: string[] = []
  writes: string[] = []
  failures = new Map<string, Error>() // file name: what reading it throws

  override read(id: string): Promise<string> {
    const name = this.files.get(id)?.name ?? id
    this.reads.push(name)
    const failure = this.failures.get(name)
    if (failure) return Promise.reject(failure)
    return super.read(id)
  }

  override update(id: string, content: string, props: Record<string, string> = {}): Promise<void> {
    this.writes.push(this.files.get(id)?.name ?? id)
    return super.update(id, content, props)
  }

  override create(name: string, content: string, props: Record<string, string> = {}): Promise<DriveFile> {
    this.writes.push(name)
    return super.create(name, content, props)
  }

  count(name: string): { reads: number; writes: number } {
    return { reads: this.reads.filter((each) => each === name).length, writes: this.writes.filter((each) => each === name).length }
  }

  reset(): void {
    this.reads = []
    this.writes = []
  }
}

const ICON = 'data:image/png;base64,AAAA'

test('icons.json is read only after another browser changed it, and written only with icons it lacks', async () => {
  const drive = new CountingDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await add(a.store, 'b')
  await a.kv.set({ 'icon:https://a.example': { src: ICON, at: 1 } })
  await a.sync.start('Firefox on Windows')
  drive.reset()
  await a.sync.run(true)
  assert.deepEqual(drive.count('icons.json'), { reads: 0, writes: 0 }, 'nothing new')
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(drive.count('icons.json'), { reads: 1, writes: 0 }, 'b reads what a wrote, and has nothing to add')
  drive.reset()
  await b.sync.run(true)
  assert.deepEqual(drive.count('icons.json'), { reads: 0, writes: 0 }, 'b has seen it')
  await b.kv.set({ 'icon:https://b.example': { src: ICON, at: 1 } })
  await b.sync.run(true)
  assert.deepEqual(drive.count('icons.json'), { reads: 1, writes: 1 }, 'b adds its new icon to what is there')
  drive.reset()
  await b.sync.run(true)
  await a.sync.run(true)
  await a.sync.run(true)
  assert.deepEqual(drive.count('icons.json'), { reads: 1, writes: 0 }, 'a reads it once')
})

test('start forgets which icons it saw before', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await a.kv.set({ 'icon:https://a.example': { src: ICON, at: 1 } })
  await a.sync.start('Firefox on Windows')
  const b = await synced(drive)
  const seen = b.kv.data.get('syncIcons')
  await b.sync.stop()
  b.kv.data.delete('icon:https://a.example')
  await b.kv.set({ syncIcons: seen })
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(b.kv.data.get('icon:https://a.example'), { src: ICON, at: 1000 })
})

test('checks sync: the newer check of each URL wins in every browser', async () => {
  const drive = new CountingDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await add(a.store, 'b')
  await a.kv.set({ 'check:https://a.example/': { at: 5, offline: true }, 'check:https://elsewhere.example/': { at: 5, offline: true } })
  await a.sync.start('Firefox on Windows')
  const [file] = [...drive.files.values()].filter((each) => each.name === 'checks.json')
  assert.deepEqual(JSON.parse(file?.content ?? ''), { 'https://a.example/': { at: 5, offline: true } }, 'only the sparks’ URLs')
  const b = await browserWith(drive)
  await b.kv.set({ 'check:https://a.example/': { at: 3, offline: false }, 'check:https://b.example/': { at: 9, offline: false } })
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(b.kv.data.get('check:https://a.example/'), { at: 5, offline: true }, 'the newer one comes')
  drive.reset()
  await b.sync.run(true)
  assert.deepEqual(drive.count('checks.json'), { reads: 0, writes: 0 }, 'nothing new')
  await a.sync.run(true)
  assert.deepEqual(a.kv.data.get('check:https://b.example/'), { at: 9, offline: false })
  // A newer check found here goes up: a site back online.
  await a.kv.set({ 'check:https://a.example/': { at: 7, offline: false } })
  drive.reset()
  await a.sync.run(true)
  assert.deepEqual(drive.count('checks.json'), { reads: 1, writes: 1 })
  await b.sync.run(true)
  assert.deepEqual(b.kv.data.get('check:https://a.example/'), { at: 7, offline: false })
  // An older one here stays here.
  await b.kv.set({ 'check:https://b.example/': { at: 1, offline: true } })
  drive.reset()
  await b.sync.run(true)
  assert.deepEqual(drive.count('checks.json'), { reads: 0, writes: 0 })
  // A browser with nothing newer reads and writes nothing back.
  const c = await browserWith(drive)
  drive.reset()
  await c.sync.start('Edge on Windows')
  assert.deepEqual(drive.count('checks.json'), { reads: 1, writes: 0 })
  assert.deepEqual(c.kv.data.get('check:https://a.example/'), { at: 7, offline: false })
  // checks.json gone from Drive: written again.
  for (const [id, each] of drive.files) if (each.name === 'checks.json') drive.files.delete(id)
  await c.sync.run(true)
  const [again] = [...drive.files.values()].filter((each) => each.name === 'checks.json')
  assert.deepEqual(JSON.parse(again?.content ?? ''), {
    'https://a.example/': { at: 7, offline: false },
    'https://b.example/': { at: 9, offline: false }
  })
})

test('checks.json that fails to load is trouble', async () => {
  const drive = new CountingDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await a.kv.set({ 'check:https://a.example/': { at: 1, offline: true } })
  await a.sync.start('Firefox on Windows')
  const b = await browserWith(drive)
  drive.failures.set('checks.json', new OfflineError('no'))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await b.sync.start('Chrome on Windows')
  assert.equal((await b.sync.state()).status, 'offline')
})

test('checks.json that is no JSON counts as none, and a Drive backup holds the checks', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await a.kv.set({ 'check:https://a.example/': { at: 1, offline: true } })
  await drive.create('checks.json', 'garbage', { stamp: 'x' })
  await a.sync.start('Firefox on Windows')
  assert.equal((await a.sync.state()).status, 'ok')
  const [file] = [...drive.files.values()].filter((each) => each.name === 'checks.json')
  assert.deepEqual(JSON.parse(file?.content ?? ''), { 'https://a.example/': { at: 1, offline: true } })
})

test('icons.json that is no JSON counts as none; one that fails to load is trouble', async () => {
  const drive = new CountingDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await a.kv.set({ 'icon:https://a.example': { src: ICON, at: 1 } })
  await drive.create('icons.json', 'garbage', { stamp: 'x' })
  await a.sync.start('Firefox on Windows')
  assert.equal((await a.sync.state()).status, 'ok')
  const [file] = [...drive.files.values()].filter((each) => each.name === 'icons.json')
  assert.deepEqual(JSON.parse(file?.content ?? ''), { 'https://a.example': ICON })
  const b = await browserWith(drive)
  drive.failures.set('icons.json', new OfflineError('no'))
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await b.sync.start('Chrome on Windows')
  assert.equal((await b.sync.state()).status, 'offline')
})

test('a pull without news writes nothing to Drive', async () => {
  const drive = new CountingDrive()
  const a = await synced(drive, 'a')
  drive.reset()
  await a.sync.run(true)
  assert.deepEqual(drive.writes, [])
})

test('a Drive that keeps saying there is news is given up on after a few rounds', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const [id, file] = [...drive.files].find(([, each]) => each.name === 'state.json') ?? assert.fail('no state')
  drive.files.set(id, { ...file, props: { ...file.props, version: '99' } })
  await add(a.store, 'b')
  let lists = 0
  const list = drive.list.bind(drive)
  drive.list = () => {
    lists += 1
    return list()
  }
  await a.sync.run(true)
  assert.equal(lists, 5)
})

test('a preview missing here is not sent as an empty file', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', ICON)
  const [thumb] = a.store.doc.sparks.map((spark) => spark.thumb)
  a.kv.data.delete(thumbKey(thumb ?? newThumbId()))
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(drive.names(), ['state.json'])
})

test('a pulled doc over the limits still lands', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a', 'b')
  const sparks = LIMITS.sparks
  Object.assign(LIMITS, { sparks: 1 })
  try {
    const b = await synced(drive)
    assert.deepEqual(titles(b.store), ['a', 'b'])
  } finally {
    Object.assign(LIMITS, { sparks })
  }
})

test('a backup over the size limit is refused, and nothing is replaced', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const bytes = LIMITS.backupBytes
  Object.assign(LIMITS, { backupBytes: 10 })
  try {
    const b = await browserWith(drive)
    await add(b.store, 'mine')
    await b.sync.start('Chrome on Windows')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await b.sync.choose('drive')
    assert.deepEqual(titles(b.store), ['mine'])
    assert.equal((await b.sync.state()).problem, 'Sync not started: the backup failed')
  } finally {
    Object.assign(LIMITS, { backupBytes: bytes })
  }
})

test('a backup of Drive leaves out a preview that is no image', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'theirs', ICON)
  await a.sync.start('Firefox on Windows')
  for (const [id, file] of drive.files) if (file.name.startsWith('thumb-')) drive.files.set(id, { ...file, content: 'text' })
  const backup = kept()
  const b = await browserWith(drive, backup.keep)
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  await b.sync.choose('local')
  assert.deepEqual(backup.files[0]?.sparks, [{ title: 'theirs', thumb: '' }])
})

test('rebase of an edit that keeps the order', () => {
  const base = emptyDoc()
  allocSpark(base, { title: toLabel('a'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  const local = structuredClone(base)
  const [spark] = local.sparks
  if (spark) spark.title = toLabel('edited')
  const remote = structuredClone(base)
  remote.prefs.columns = 7
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((each) => each.title),
    ['edited']
  )
  assert.equal(doc.prefs.columns, 7)
})

for (const merge of [false, true]) {
  test(`the same address added on two devices (${merge ? 'duplicates merged' : 'duplicates kept'})`, async () => {
    const drive = new FakeDrive()
    const a = await synced(drive, 'a')
    await a.store.commit((doc) => {
      doc.prefs.mergeDuplicates = merge
      return undefined
    })
    await a.sync.run(false)
    const b = await synced(drive)
    assert.equal(b.store.doc.prefs.mergeDuplicates, merge, 'the setting syncs')
    await add(a.store, 'x')
    await a.sync.run(false)
    await add(b.store, 'x')
    await b.sync.run(false)
    assert.deepEqual(titles(b.store), merge ? ['a', 'x'] : ['a', 'x', 'x'])
    await a.sync.run(true)
    assert.deepEqual(titles(a.store), titles(b.store))
  })
}

const keepLabels = (store: Store, ...labels: string[]): Promise<boolean> =>
  store.commit((doc) => {
    doc.labels = labels.map((text) => LabelName.parse(text))
    return undefined
  })

test('labels kept without a spark reach the other browser, and the last one gone is gone there too', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await synced(drive)
  await keepLabels(a.store, 'one', 'two')
  await a.sync.run(false)
  await b.sync.run(true)
  assert.deepEqual(b.store.doc.labels, ['one', 'two'])
  await keepLabels(b.store)
  await b.sync.run(false)
  await a.sync.run(true)
  assert.deepEqual(a.store.doc.labels, [])
})

// A doc as an older FireDial writes it: the views gone are there, no list of labels, and no setting for
// Duplicates.
function older(doc: unknown): Record<string, unknown> {
  const { labels: _, arranged: _arranged, views, prefs, ...rest } = z.looseObject({ views: z.array(z.unknown()), prefs: z.looseObject({}) }).parse(doc)
  const gone = ['unlabeled', 'offline'].map((kind, index) => ({ id: 50 + index, kind, title: kind, sort: 'name', order: [], rule: {} }))
  const { showDuplicates: _shown, ...known } = prefs
  return { ...rest, prefs: known, views: [...gone, ...views], nextIds: { view: 60, spark: 60 } }
}

const view = (doc: Doc, title: string): Doc['views'][number] => doc.views.find((each) => each.title === title) ?? assert.fail(title)

const stateOn = (drive: FakeDrive): { content: string; props: Record<string, string> } =>
  [...drive.files.values()].find((file) => file.name === 'state.json') ?? assert.fail('no state')

test("a browser with an older FireDial changes Drive: it's taken once, and nothing goes back by itself", async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await synced(drive)
  await keepLabels(a.store, 'kept')
  await a.sync.run(false)
  await b.sync.run(true)
  const state = stateOn(drive)
  const { version, doc, ...rest } = z
    .looseObject({ version: z.number(), doc: z.looseObject({ sparks: z.array(z.looseObject({})) }) })
    .parse(JSON.parse(state.content))
  const changed = { ...older(doc), sparks: doc.sparks.map((spark) => ({ ...spark, title: 'theirs' })) }
  state.content = JSON.stringify({ ...rest, version: version + 1, doc: changed })
  state.props = { ...state.props, version: String(version + 1) }
  const written = state.content
  for (const { store, sync } of [a, b, a, b]) {
    await sync.run(true)
    await sync.run(false)
    assert.deepEqual(titles(store), ['theirs'])
    assert.deepEqual(
      store.doc.views.map((view) => view.kind),
      ['all']
    )
    assert.deepEqual(store.doc.labels, ['kept'], 'it says nothing about them')
    assert.equal(stateOn(drive).content, written)
  }
  const { revision } = a.store
  await a.sync.run(true)
  assert.equal(a.store.revision, revision)
})

// The settings on Drive replaced, as another browser writes them; a then takes the doc.
async function prefsThere(drive: FakeDrive, a: Browser, prefs: Record<string, unknown>): Promise<Doc['prefs']> {
  const state = stateOn(drive)
  const { version, doc, ...rest } = z.looseObject({ version: z.number(), doc: z.looseObject({}) }).parse(JSON.parse(state.content))
  state.content = JSON.stringify({ ...rest, version: version + 1, doc: { ...doc, prefs } })
  state.props = { ...state.props, version: String(version + 1) }
  await a.sync.run(true)
  return a.store.doc.prefs
}

test('whether Duplicates is shown stays when an older FireDial says nothing about it; a newer one decides', async () => {
  for (const isShown of [true, false]) {
    const drive = new FakeDrive()
    const a = await synced(drive, 'a')
    await commit(a.store, (doc) => void (doc.prefs.showDuplicates = isShown))
    await a.sync.run(false)
    assert.equal((await prefsThere(drive, a, { columns: 4 })).showDuplicates, isShown)
    assert.equal(a.store.doc.prefs.columns, 4, 'the rest comes')
    assert.equal((await prefsThere(drive, a, { showDuplicates: !isShown })).showDuplicates, !isShown)
  }
})

test('the own order of the labels comes along, the last one moved counts, and an older FireDial says nothing about it', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await synced(drive)
  const arrange = (store: Store, ...labels: string[]): Promise<boolean> =>
    commit(store, (doc) => void (doc.arranged = labels.map((text) => LabelName.parse(text))))
  await arrange(a.store, 'two', 'one')
  await a.sync.run(false)
  await commit(b.store, (doc) => void (doc.prefs.columns = 4))
  await b.sync.run(true)
  assert.deepEqual(b.store.doc.arranged, ['two', 'one'])
  await arrange(b.store, 'one', 'two')
  await b.sync.run(false)
  await a.sync.run(true)
  assert.deepEqual(a.store.doc.arranged, ['one', 'two'])
  const state = stateOn(drive)
  const { version, doc, ...rest } = z.looseObject({ version: z.number(), doc: z.looseObject({}) }).parse(JSON.parse(state.content))
  state.content = JSON.stringify({ ...rest, version: version + 1, doc: older(doc) })
  state.props = { ...state.props, version: String(version + 1) }
  await a.sync.run(true)
  assert.deepEqual(a.store.doc.arranged, ['one', 'two'])
})

test('the sort in labels stays when an older FireDial says nothing about it; a newer one decides', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  await commit(a.store, (doc) => void (doc.prefs.labelSort = 'date'))
  await a.sync.run(false)
  assert.equal((await prefsThere(drive, a, { columns: 4 })).labelSort, 'date')
  assert.equal(a.store.doc.prefs.columns, 4, 'the rest comes')
  assert.equal((await prefsThere(drive, a, { labelSort: 'address' })).labelSort, 'address')
})

test('whether Empty, Offline and Unlabeled are shown is taken from Drive as it is', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  for (const isShown of [false, true]) {
    const prefs = await prefsThere(drive, a, { showEmpty: isShown, showOffline: isShown, showUnlabeled: isShown })
    assert.deepEqual([prefs.showEmpty, prefs.showOffline, prefs.showUnlabeled], [isShown, isShown, isShown])
  }
})

test('All renamed by an older FireDial is called All here', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const state = stateOn(drive)
  state.content = state.content.replace('"title":"All"', '"title":"Everything"').replace('"version":1', '"version":2')
  assert.match(state.content, /Everything/)
  state.props = { ...state.props, version: '2' }
  await a.sync.run(true)
  assert.deepEqual(
    a.store.doc.views.map(({ kind, title }) => `${kind} ${title}`),
    ['all All']
  )
})

test('rebase: a view made here gets no id an older FireDial gives its Unlabeled or Offline meanwhile', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  allocView(local, 'Mine')
  // Its own id only where that and the next two are free there.
  for (const [nextViewId, expected] of [
    [1, 3],
    [2, 6],
    [4, 6],
    [5, 7]
  ] as const) {
    const doc = rebase(base, local, { ...structuredClone(base), nextViewId })
    assert.equal(view(doc, 'Mine').id, expected)
    assert.equal(doc.nextViewId, expected + 1)
  }
})

test('a browser that just got this FireDial pushes nothing by itself, and a change of its own once', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const state = stateOn(drive)
  const { doc, ...rest } = z.looseObject({ doc: z.looseObject({}) }).parse(JSON.parse(state.content))
  const old = older(doc)
  state.content = JSON.stringify({ ...rest, doc: old })
  await a.kv.set({ ...old, syncBase: old })
  a.kv.data.delete('labels')
  const written = state.content
  await a.sync.run(true)
  await a.sync.run(false)
  assert.equal(stateOn(drive).content, written)
  assert.equal((await a.sync.state()).status, 'ok')
  await add(a.store, 'b')
  await a.sync.run(false)
  const version = stateOn(drive).props['version']
  assert.equal(version, '2')
  await a.sync.run(true)
  assert.equal(stateOn(drive).props['version'], version)
})

const commit = (store: Store, change: (doc: Doc) => void): Promise<boolean> =>
  store.commit((doc) => {
    change(doc)
    return undefined
  })

// What an older FireDial writes to Drive: no words in the filters nor an order of their chips, no
// setting for Duplicates.
function writeAsOlder(drive: FakeDrive): void {
  const state = stateOn(drive)
  const { version, doc, ...rest } = z.looseObject({ version: z.number(), doc: z.looseObject({ prefs: z.looseObject({}) }) }).parse(JSON.parse(state.content))
  const { showDuplicates: _, ...prefs } = doc.prefs
  const content = JSON.stringify({ ...rest, version: version + 1, doc: { ...doc, prefs } })
  state.content = withoutOrder(content.replaceAll(/,"words":\[[^\]]*\]/g, '').replaceAll(',"strict":true', ''))
  state.props = { ...state.props, version: String(version + 1) }
}

// The order of a filter's chips is its last field; that of a view's sparks isn't.
const withoutOrder = (content: string): string => content.replaceAll(/,"order":\[[^\]]*\]\}/g, '}')

// The next version of the doc on Drive, written by another FireDial.
function rewrite(drive: FakeDrive, change: (content: string) => string): void {
  const state = stateOn(drive)
  const version = Number(state.props['version']) + 1
  state.content = change(state.content).replace(/"version":\d+/, `"version":${version}`)
  state.props = { ...state.props, version: String(version) }
}

// Two browsers with this FireDial, both with the doc as change leaves it.
async function twoWith(change: (doc: Doc) => void): Promise<{ drive: FakeDrive; a: Browser; b: Browser }> {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const b = await synced(drive)
  await commit(a.store, change)
  await a.sync.run(false)
  await b.sync.run(true)
  return { drive, a, b }
}
test('an older FireDial drops the words of a view: they stay here, and the next push brings them back', async () => {
  const { drive, a, b } = await twoWith((doc) => void (allocView(doc, 'Trip').rule.words = ['rome']))
  const wordsIn = ({ store }: Browser): string[] => view(store.doc, 'Trip').rule.words
  assert.deepEqual(wordsIn(b), ['rome'])
  writeAsOlder(drive)
  assert.doesNotMatch(stateOn(drive).content, /words/)
  await a.sync.run(true)
  await b.sync.run(true)
  for (const browser of [a, b]) assert.deepEqual(wordsIn(browser), ['rome'])
  await add(a.store, 'b')
  await a.sync.run(false)
  assert.match(stateOn(drive).content, /"words":\["rome"\]/)
  const { content } = stateOn(drive)
  for (const { sync } of [b, a, b]) await sync.run(true)
  assert.equal(stateOn(drive).content, content, 'then nothing more goes there')
  // One that knows them takes them off for all.
  await commit(b.store, (doc) => void (view(doc, 'Trip').rule.words = []))
  await b.sync.run(false)
  await a.sync.run(true)
  assert.deepEqual(wordsIn(a), [])
})

test('an older FireDial drops the order of the chips: it stays here, and comes back to Drive at once', async () => {
  const order = ['text rome', 'label bus']
  const rule = { all: true, include: [LabelName.parse('bus')], exclude: [], words: ['rome'], order }
  const { drive, a, b } = await twoWith((doc) => void (allocView(doc, 'Trip').rule = rule))
  const rulesHere = (): unknown[] => [a, b].map(({ store }) => view(store.doc, 'Trip').rule)
  assert.deepEqual(rulesHere(), [rule, rule])
  // From one that knows the words, and from one before those.
  for (const write of [(): void => rewrite(drive, withoutOrder), (): void => writeAsOlder(drive)]) {
    write()
    assert.doesNotMatch(stateOn(drive).content, /label bus/)
    await a.sync.run(true)
    assert.match(stateOn(drive).content, /"words":\["rome"\],"order":\["text rome","label bus"\]/)
    const { content } = stateOn(drive)
    for (const { sync } of [b, a, b]) await sync.run(true)
    assert.equal(stateOn(drive).content, content, 'then nothing more goes there')
    assert.deepEqual(rulesHere(), [rule, rule])
  }
  // One that knows it puts the chips as the lists have them.
  await commit(b.store, (doc) => void (view(doc, 'Trip').rule.order = []))
  await b.sync.run(false)
  await a.sync.run(true)
  assert.deepEqual(view(a.store.doc, 'Trip').rule.order, [])
})

test('a strict rule goes to Drive and back, and an older FireDial leaves it so', async () => {
  const { drive, a, b } = await twoWith((doc) => void Object.assign(allocView(doc, 'Trip').rule, { words: ['rome'], strict: true }))
  const strict = (): unknown[] => [a, b].map(({ store }) => view(store.doc, 'Trip').rule.strict)
  assert.deepEqual(strict(), [true, true])
  rewrite(drive, (content) => withoutOrder(content.replace(',"strict":true', '')))
  assert.doesNotMatch(stateOn(drive).content, /strict/)
  await a.sync.run(true)
  await b.sync.run(true)
  assert.deepEqual(strict(), [true, true])
})

test('a rule stays what it is when a FireDial that knows less of it wrote it', async () => {
  const labels = (...names: string[]): LabelName[] => names.map((each) => LabelName.parse(each))
  for (const [all, include, exclude, words = []] of [
    [false, ['x'], []],
    [false, ['x'], ['y', 'Trip']],
    [false, ['x', 'Trip'], ['y']],
    [true, ['x'], []],
    [true, ['x'], ['Trip']],
    [true, ['Trip'], []],
    [true, ['x', 'y'], []],
    [true, [], ['x']],
    [false, ['x'], [], ['rome']],
    [true, ['x'], [], ['rome']],
    [true, [], [], ['rome']],
    [true, [], [], ['rome', 'bus']]
  ] as const) {
    const rule: Filter = { all, include: labels(...include), exclude: labels(...exclude), words: [...words], order: [], strict: true }
    const { drive, a, b } = await twoWith((doc) => void (allocView(doc, 'Trip').rule = structuredClone(rule)))
    // One that knows the words, and one from before those.
    for (const write of [(): void => rewrite(drive, (content) => withoutOrder(content.replace(',"strict":true', ''))), (): void => writeAsOlder(drive)]) {
      write()
      assert.doesNotMatch(stateOn(drive).content, /strict/)
      for (const { sync } of [a, b, a]) await sync.run(true)
      assert.deepEqual(
        [a, b].map(({ store }) => view(store.doc, 'Trip').rule),
        [rule, rule],
        JSON.stringify(rule)
      )
      const { content } = stateOn(drive)
      for (const { sync } of [b, a]) await sync.run(true)
      assert.equal(stateOn(drive).content, content, 'then nothing more goes there')
    }
  }
})

test('an older FireDial changes a rule: the order goes on with the chips that are left', async () => {
  const { drive, a } = await twoWith((doc) => void Object.assign(allocView(doc, 'Trip').rule, { words: ['rome', 'bus'], order: ['text bus', 'text rome'] }))
  rewrite(drive, (content) => withoutOrder(content).replace('["rome","bus"]', '["new","bus"]'))
  await a.sync.run(true)
  const { words, order } = view(a.store.doc, 'Trip').rule
  assert.deepEqual(
    [words, order],
    [
      ['new', 'bus'],
      ['text bus', 'label trip', 'text new']
    ]
  )
})

test('without an order of its own a rule is the same to an older FireDial: nothing goes back', async () => {
  const { drive, a, b } = await twoWith((doc) => void Object.assign(allocView(doc, 'Trip').rule, { words: ['rome'], order: ['label trip', 'text rome'] }))
  assert.deepEqual(view(b.store.doc, 'Trip').rule.order, [])
  rewrite(drive, withoutOrder)
  const { content } = stateOn(drive)
  for (const { sync } of [a, b, a, b]) await sync.run(true)
  assert.equal(stateOn(drive).content, content)
})

test('a status no FireDial knows reads as off', () => {
  assert.equal(parseSyncState({ status: 'bogus' }).status, 'off')
})

test('a backup of exactly the size limit is made; one byte more is refused with the reason', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  let size = 0
  const bytes = LIMITS.backupBytes
  const choose = async (limit: number): Promise<Browser> => {
    Object.assign(LIMITS, { backupBytes: limit })
    const b = await browserWith(drive, (_, content) => {
      size = content.size
      return Promise.resolve()
    })
    await add(b.store, 'mine')
    await b.sync.start('Chrome on Windows')
    await b.sync.choose('drive')
    return b
  }
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    await choose(bytes)
    const exact = size
    assert.deepEqual(titles((await choose(exact)).store), ['a'])
    assert.deepEqual(titles((await choose(exact - 1)).store), ['mine'])
    assert.match(String(warn.mock.calls.at(-1)?.[1]), /larger than 1 GB/)
  } finally {
    Object.assign(LIMITS, { backupBytes: bytes })
  }
})

test('with Drive emptied meanwhile, picking this browser has nothing to keep as a backup', async () => {
  const drive = new FakeDrive()
  await synced(drive, 'a')
  const backup = kept()
  const b = await browserWith(drive, backup.keep)
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  drive.files.clear()
  await b.sync.choose('local')
  assert.deepEqual(backup.types, [])
  assert.equal((await b.sync.state()).status, 'ok')
})

test('a doc from before words that says whether Duplicates shows gets them back at once', async () => {
  const { drive, a } = await twoWith((doc) => void (allocView(doc, 'Trip').rule.words = ['rome']))
  const state = stateOn(drive)
  const version = Number(state.props['version']) + 1
  state.content = state.content.replaceAll(/,"words":\[[^\]]*\]/g, '').replace(/"version":\d+/, `"version":${version}`)
  state.props = { ...state.props, version: String(version) }
  await a.sync.run(true)
  assert.match(stateOn(drive).content, /"words":\["rome"\]/)
})

test('an older FireDial that dropped the words gets them back at once', async () => {
  const { drive, a } = await twoWith((doc) => void (allocView(doc, 'Trip').rule.words = ['rome']))
  writeAsOlder(drive)
  await a.sync.run(true)
  assert.match(stateOn(drive).content, /"words":\["rome"\]/)
})

test('taking a doc while this browser keeps changing is given up after a few rounds', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', ICON)
  await a.sync.start('Firefox on Windows')
  const b = await browserWith(drive)
  const read = drive.read.bind(drive)
  let reads = 0
  drive.read = async (id) => {
    const content = await read(id)
    if (drive.files.get(id)?.name.startsWith('thumb-') && ++reads < 20) await add(b.store, `meanwhile${reads}`)
    return content
  }
  await b.sync.start('Chrome on Windows')
  assert.equal(reads, 5)
})

test('icons.json gone from Drive is written again', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a')
  await a.kv.set({ 'icon:https://a.example': { src: 'data:image/png;base64,AAAA', at: 1 } })
  await a.sync.start('Firefox on Windows')
  for (const [id, file] of drive.files) if (file.name === 'icons.json') drive.files.delete(id)
  await a.sync.run(true)
  assert.ok(drive.names().includes('icons.json'))
})

test('how far previews are shows again once a quarter second has passed exactly', async () => {
  const drive = new FakeDrive()
  const first = await browserWith(drive)
  for (let index = 0; index < 12; index++) await add(first.store, `s${index}`, `data:image/png;base64,${index}`)
  let now = 0
  const sync = new Sync(first.store, first.kv, drive, () => (now += 250))
  const shown = written(first, 'syncProgress')
  await sync.start('Firefox on Windows')
  assert.equal(shown.length, 13)
})

test('a preview that is not on Drive is not asked for', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a.store, 'a', ICON)
  await a.sync.start('Firefox on Windows')
  for (const [id, file] of drive.files) if (file.name.startsWith('thumb-')) drive.files.delete(id)
  const read = drive.read.bind(drive)
  const asked: unknown[] = []
  drive.read = (id) => {
    asked.push(id)
    return read(id)
  }
  await (await browserWith(drive)).sync.start('Chrome on Windows')
  assert.equal(asked.includes(undefined), false)
})

test('a browser that lost its base takes the newer doc on Drive', async () => {
  const { a, b } = await twoWith(() => undefined)
  await add(a.store, 'news')
  await a.sync.run(false)
  await b.kv.remove(['syncBase'])
  await b.sync.run(true)
  assert.deepEqual(titles(b.store), ['a', 'news'])
  assert.equal((await b.sync.state()).status, 'ok')
})

test('a pull with news asks Drive for its files once', async () => {
  const { drive, a, b } = await twoWith(() => undefined)
  await add(a.store, 'news')
  await a.sync.run(false)
  const list = drive.list.bind(drive)
  let lists = 0
  drive.list = () => {
    lists += 1
    return list()
  }
  await b.sync.run(true)
  assert.equal(lists, 1)
})

const names = (...labels: string[]): LabelName[] => labels.map((text) => LabelName.parse(text))
const wear = (doc: Doc, title: string, ...labels: string[]): Doc['sparks'][number] =>
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null, labels: names(...labels) })
const edit = (store: Store, gone: string[], change: (doc: Doc) => void): Promise<boolean> =>
  commit(store, (doc) => {
    keepingLabels(doc, gone, () => {
      change(doc)
    })
  })

test('a label deleted or renamed in one browser stays so when the other one changes something else, listed before or not', async () => {
  const changes: [string, (doc: Doc) => void][] = [
    [
      'x',
      (doc) => {
        deleteLabels(doc, ['x'])
      }
    ],
    ['press', (doc) => void renameLabel(doc, 'x', 'press')]
  ]
  for (const [label, change] of changes) {
    const drive = new FakeDrive()
    const a = await browserWith(drive)
    await commit(a.store, (doc) => {
      wear(doc, 'one', 'x', 'y')
      wear(doc, 'two', 'z')
    })
    await a.sync.start('a')
    const b = await synced(drive)
    await edit(b.store, ['x'], change)
    await b.sync.run(false)
    await edit(a.store, [], (doc) => void doc.sparks.pop())
    await a.sync.run(true)
    await b.sync.run(true)
    for (const { store } of [a, b]) assert.deepEqual(knownLabels(store.doc), label === 'x' ? ['y', 'z'] : ['press', 'y', 'z'])
  }
})

test('a new label stays when another browser deletes its only spark meanwhile', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'one', 'two')
  const b = await synced(drive)
  await edit(a.store, [], (doc) => void addLabels(doc.sparks.slice(1), names('new')))
  await edit(b.store, [], (doc) => void doc.sparks.pop())
  await a.sync.run(false)
  await b.sync.run(true)
  await a.sync.run(true)
  for (const { store } of [a, b]) assert.deepEqual([titles(store), knownLabels(store.doc)], [['one'], ['new']])
})

test('rebase: the labels keep the order another browser gave them while some were renamed or deleted here', () => {
  const base: Doc = { ...emptyDoc(), labels: names('a', 'b', 'c'), arranged: names('a', 'b', 'c') }
  const remote: Doc = { ...structuredClone(base), arranged: names('c', 'b', 'a') }
  const local = structuredClone(base)
  deleteLabels(local, ['b'])
  assert.deepEqual(arrangeLabels(rebase(base, local, remote), 'manual'), ['c', 'a'])
  local.arranged = names('c', 'a')
  remote.arranged = names('b', 'a', 'c')
  assert.deepEqual(arrangeLabels(rebase(base, local, remote), 'manual'), ['c', 'a'], 'moved here as well: the last one counts')
  renameLabel(base, 'b', 'x')
  assert.deepEqual(rebase(remote, { ...base, arranged: names('a', 'x', 'c') }, { ...remote, arranged: remote.arranged }).arranged, ['a', 'x', 'c'], 'only here')
})

test('rebase: a renamed label is as old as it was, also when the other browser changed something else', () => {
  const base: Doc = { ...emptyDoc(), labels: names('a', 'b') }
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  renameLabel(local, 'a', 'x')
  remote.prefs.columns = 4
  assert.deepEqual(rebase(base, local, remote).labels, ['x', 'b'])
})

// Two browsers with the same doc: each changes it, then both have what comes of it.
async function bothChange(start: (doc: Doc) => void, here: (doc: Doc) => void, there: (doc: Doc) => void, gone: string[] = []): Promise<Doc> {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await commit(a.store, start)
  await a.sync.start('a')
  const b = await synced(drive)
  await edit(b.store, gone, there)
  await b.sync.run(false)
  await edit(a.store, gone, here)
  await a.sync.run(true)
  await b.sync.run(true)
  assert.deepEqual(b.store.doc, a.store.doc, 'both have the same')
  return a.store.doc
}
const sparkOf = (doc: Doc, at = 0): Spark => doc.sparks[at] ?? assert.fail('no spark')
const viewOf = (doc: Doc, at = 0): View => normalViews(doc.views)[at] ?? assert.fail('no view')

test('a spark changed in two browsers has both changes: name, URL, preview and labels each on their own', async () => {
  const start = (doc: Doc): void => void wear(doc, 'one', 'x', 'y')
  const url = SparkUrl.parse('https://new.example/')
  const changes: ((doc: Doc) => void)[] = [
    (doc) => void (sparkOf(doc).title = toLabel('renamed')),
    (doc) => void (sparkOf(doc).url = url),
    (doc) => void (sparkOf(doc).thumb = ThumbId.parse('t')),
    (doc) => void addLabels(doc.sparks, names('new')),
    (doc) => void removeLabels(doc.sparks, ['x'])
  ]
  for (const here of changes)
    for (const there of changes) {
      if (here === there) continue
      const wanted = emptyDoc()
      for (const change of [start, here, there]) change(wanted)
      assert.deepEqual((await bothChange(start, here, there)).sparks, wanted.sparks)
    }
})

test('a spark changed the same way in two browsers: the name of the one that syncs last, the labels of both', async () => {
  const doc = await bothChange(
    (each) => void wear(each, 'one', 'x', 'y', 'z'),
    (each) => {
      sparkOf(each).title = toLabel('here')
      sparkOf(each).labels = names('y', 'Z', 'mine', 'Shared')
    },
    (each) => {
      sparkOf(each).title = toLabel('there')
      sparkOf(each).labels = names('x', 'z', 'theirs', 'shared')
    }
  )
  assert.deepEqual([sparkOf(doc).title, sparkOf(doc).labels], ['here', ['Z', 'theirs', 'Shared', 'mine']])
})

test('a spark deleted in one browser and changed in the other is as the one that syncs last has it', async () => {
  const start = (doc: Doc): void => void ['one', 'two'].map((title) => wear(doc, title))
  const rename = (doc: Doc): void => void (sparkOf(doc, 1).title = toLabel('renamed'))
  const remove = (doc: Doc): void => void doc.sparks.pop()
  const left = (doc: Doc): string[] => doc.sparks.map((spark) => spark.title)
  assert.deepEqual(left(await bothChange(start, rename, remove)), ['one', 'renamed'])
  assert.deepEqual(left(await bothChange(start, remove, rename)), ['one'])
})

const ruled = (doc: Doc, title: string, rule: Partial<Filter>): View => {
  const view = allocView(doc, title)
  view.rule = { ...view.rule, ...rule }
  return view
}

test('a view changed in two browsers has both changes: name, sort, match and each chip on their own', async () => {
  const start = (doc: Doc): void => {
    for (const title of ['one', 'two', 'three']) wear(doc, title, 'a', 'b')
    ruled(doc, 'Mix', { all: true, include: names('a', 'b'), exclude: names('c', 'd'), words: ['e', 'o'] })
  }
  const changes: ((view: View) => void)[] = [
    (view) => void (view.title = LabelName.parse('Other')),
    (view) => void (view.sort = 'date'),
    ({ rule }) => void (rule.all = false),
    ({ rule }) => void rule.include.push(...names('new')),
    ({ rule }) => void rule.include.shift(),
    ({ rule }) => void rule.exclude.push(...names('out')),
    ({ rule }) => void rule.exclude.shift(),
    ({ rule }) => void rule.words.push('more'),
    ({ rule }) => void rule.words.shift()
  ]
  for (const here of changes)
    for (const there of changes) {
      if (here === there) continue
      const wanted = emptyDoc()
      start(wanted)
      for (const change of [here, there]) change(viewOf(wanted))
      const [{ title, sort, rule }, want] = [
        viewOf(
          await bothChange(
            start,
            (doc) => {
              here(viewOf(doc))
            },
            (doc) => {
              there(viewOf(doc))
            }
          )
        ),
        viewOf(wanted)
      ]
      assert.deepEqual([title, sort, rule], [want.title, want.sort, want.rule])
    }
}, 20_000) // 1.5 s alone, longer beside other work

test('a view: a label is never included and left out at once, and one that lost all its chips shows nothing', async () => {
  const start = (doc: Doc): void => void ruled(doc, 'Mix', { all: true, include: names('a', 'b') })
  const include = (doc: Doc): void => void viewOf(doc).rule.include.push(...names('x'))
  const exclude = (doc: Doc): void => void viewOf(doc).rule.exclude.push(...names('X'))
  const rule = async (here: (doc: Doc) => void, there: (doc: Doc) => void, from = start): Promise<unknown[]> => {
    const { all, include: isIn, exclude: isOut } = viewOf(await bothChange(from, here, there)).rule
    return [all, isIn, isOut]
  }
  assert.deepEqual(await rule(include, exclude), [true, ['a', 'b', 'x'], []])
  assert.deepEqual(await rule(exclude, include), [true, ['a', 'b'], ['X']])
  const left = (doc: Doc): void => void ruled(doc, 'Mix', { all: true, include: names('a', 'b'), exclude: names('x') })
  const turned = (doc: Doc): void => {
    exclude(doc)
    viewOf(doc).rule = { ...viewOf(doc).rule, include: names('a', 'b', 'x'), exclude: [] }
  }
  const more = (doc: Doc): void => void viewOf(doc).rule.include.push(...names('c'))
  assert.deepEqual(await rule(more, turned, left), [true, ['a', 'b', 'x', 'c'], []], 'left out before, included there')
  const without =
    (name: string) =>
    (doc: Doc): void =>
      void (viewOf(doc).rule.include = viewOf(doc).rule.include.filter((each) => each !== name))
  assert.deepEqual(await rule(without('a'), without('b')), [false, [], []])
  const clear = (doc: Doc): void => void (viewOf(doc).rule.include = [])
  assert.deepEqual(await rule(clear, without('b')), [true, [], []], 'emptied here: every spark')
  assert.deepEqual(await rule(without('b'), clear), [true, [], []], 'emptied there')
})

test('a view sorted by hand in one browser keeps that order when the other one only adds a spark; sorted in both, the last to sync counts', async () => {
  const start = (doc: Doc): void => {
    for (const title of ['one', 'two', 'three']) wear(doc, title, 'Work')
    allocView(doc, 'Work').sort = 'manual'
  }
  const drag =
    (...order: number[]) =>
    (doc: Doc): void =>
      void (viewOf(doc).order = order.map((id) => SparkId.parse(id)))
  const more = (doc: Doc): void => void wear(doc, 'four', 'Work')
  const order = async (here: (doc: Doc) => void, there: (doc: Doc) => void): Promise<number[]> => viewOf(await bothChange(start, here, there)).order
  assert.deepEqual(await order(more, drag(2, 0, 1)), [2, 0, 1, 3])
  assert.deepEqual(await order(drag(2, 0, 1), more), [2, 0, 1, 3])
  assert.deepEqual(await order(drag(2, 0, 1), drag(1, 0, 2)), [2, 0, 1])
  assert.deepEqual(await order((doc) => void (viewOf(doc).sort = 'date'), drag(2, 0, 1)), [2, 0, 1])
  assert.deepEqual(
    await order(
      (doc) => {
        more(doc)
        drag(0, 3, 1, 2)(doc)
      },
      (doc) => void (viewOf(doc).sort = 'date')
    ),
    [0, 3, 1, 2]
  )
  const chips = async (here: string[], there: string[]): Promise<string[]> => {
    const to =
      (words: string[]) =>
      (doc: Doc): void =>
        void (viewOf(doc).rule = {
          ...viewOf(doc).rule,
          words: words.filter((word) => word !== 'Work'),
          order: words.map((word) => (word === 'Work' ? 'label work' : `text ${word}`))
        })
    return chipOrder(
      viewOf(
        await bothChange(
          (doc) => {
            allocView(doc, 'Work')
            to(['Work', 'a'])(doc)
          },
          to(here),
          to(there)
        )
      ).rule
    )
  }
  assert.deepEqual(await chips(['Work', 'a', 'b'], ['a', 'Work']), ['text a', 'label work', 'text b'])
  assert.deepEqual(await chips(['a', 'Work'], ['Work', 'a', 'b']), ['text a', 'label work', 'text b'])
})

test('the same view made in two browsers has the sort either gave it', async () => {
  const make = (doc: Doc): void => void allocView(doc, 'Work')
  const sorted = (doc: Doc): void => void (allocView(doc, 'Work').sort = 'date')
  for (const [here, there] of [
    [make, sorted],
    [sorted, make]
  ] as const)
    assert.deepEqual(
      normalViews((await bothChange(() => undefined, here, there)).views).map((view) => view.sort),
      ['date']
    )
})

test('a label renamed, merged or deleted in one browser is so where the other one gave it to a spark or a view meanwhile', async () => {
  const start = (doc: Doc): void => {
    wear(doc, 'one', 'x', 'y')
    wear(doc, 'two', 'x')
    wear(doc, 'three')
    wear(doc, 'four', 'z')
    ruled(doc, 'Mix', { include: names('y') })
  }
  const use = (doc: Doc): void => {
    addLabels(doc.sparks.slice(2), names('x'))
    viewOf(doc).rule.include.push(...names('x'))
  }
  const labels = (doc: Doc): string[][] => [...doc.sparks.map((spark) => spark.labels), viewOf(doc).rule.include]
  const cases: [(doc: Doc) => void, string[][]][] = [
    [(doc) => void renameLabel(doc, 'x', 'press'), [['press', 'y'], ['press'], ['press'], ['z', 'press'], ['y', 'press']]],
    [
      (doc) => {
        joinLabels(doc, ['x'], LabelName.parse('y'))
      },
      [['y'], ['y'], ['y'], ['z', 'y'], ['y']]
    ],
    [
      (doc) => {
        deleteLabels(doc, ['x'])
      },
      [['y'], [], [], ['z'], ['y']]
    ]
  ]
  for (const [change, wanted] of cases) {
    for (const [here, there] of [
      [change, use],
      [use, change]
    ] as const) {
      const doc = await bothChange(start, here, there, ['x'])
      assert.deepEqual(labels(doc), wanted)
      assert.ok(!knownLabels(doc).includes(LabelName.parse('x')))
    }
  }
})

test('a label only a view asks for, renamed in one browser, is so on the spark the other one gave it to', async () => {
  const doc = await bothChange(
    (each) => {
      wear(each, 'one')
      ruled(each, 'Mix', { include: names('x') })
    },
    (each) => void renameLabel(each, 'x', 'press'),
    (each) => void addLabels(each.sparks, names('x')),
    ['x']
  )
  assert.deepEqual([sparkOf(doc).labels, viewOf(doc).rule.include], [['press'], ['press']])
})

test('a label renamed in both browsers gets the name of the one that syncs last; merged into different ones, sparks have both', async () => {
  const start = (doc: Doc): void => {
    wear(doc, 'one', 'x', 'own')
    wear(doc, 'two', 'y')
    wear(doc, 'three', 'z')
  }
  const to =
    (name: string) =>
    (doc: Doc): void =>
      void renameLabel(doc, 'x', name)
  const labels = async (here: string, there: string): Promise<string[][]> =>
    (await bothChange(start, to(here), to(there), ['x'])).sparks.map((spark) => spark.labels)
  assert.deepEqual(await labels('mine', 'theirs'), [['mine', 'own'], ['y'], ['z']])
  assert.deepEqual(await labels('y', 'theirs'), [['y', 'own'], ['y'], ['z']])
  assert.deepEqual(await labels('y', 'z'), [['z', 'own', 'y'], ['y'], ['z']])
})

test('a label merged into one that is gone in the other browser goes along', async () => {
  const start = (doc: Doc): void => {
    wear(doc, 'one', 'x')
    wear(doc, 'two', 'y')
  }
  const join =
    (from: string, to: string) =>
    (doc: Doc): void => {
      joinLabels(doc, [from], LabelName.parse(to))
    }
  const rename = (doc: Doc): void => void renameLabel(doc, 'y', 'new')
  for (const [here, there] of [
    [join('x', 'y'), rename],
    [rename, join('x', 'y')]
  ] as const)
    assert.deepEqual(
      (await bothChange(start, here, there, ['x', 'y'])).sparks.map((spark) => spark.labels),
      [['new'], ['new']]
    )
  assert.deepEqual(
    (await bothChange(start, join('x', 'y'), join('y', 'x'), ['x', 'y'])).sparks.map((spark) => spark.labels),
    [['y'], ['y']]
  )
})

test('undo and redo go through a sync that brought a change of the same spark', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await commit(a.store, (doc) => void wear(doc, 'one'))
  await a.sync.start('a')
  const b = await synced(drive)
  await edit(b.store, [], (doc) => void addLabels(doc.sparks, names('new')))
  await b.sync.run(false)
  await edit(a.store, [], (doc) => void (sparkOf(doc).title = toLabel('renamed')))
  await a.sync.run(true)
  const is = (): unknown[] => [sparkOf(a.store.doc).title, sparkOf(a.store.doc).labels]
  assert.deepEqual(is(), ['renamed', ['new']])
  await a.store.undo()
  assert.deepEqual(is(), ['renamed', []], 'what came in goes first')
  await a.store.undo()
  assert.deepEqual(is(), ['one', []])
  await a.store.redo()
  await a.store.redo()
  assert.deepEqual(is(), ['renamed', ['new']])
  await a.sync.run(true)
  await b.sync.run(true)
  assert.deepEqual(b.store.doc, a.store.doc)
})

// What Drive has once a FireDial that knows no name with a comma took it and changed something.
function writeWithoutCommas(drive: FakeDrive, change: (doc: Doc) => void): void {
  const state = stateOn(drive)
  const { version, doc: raw, ...rest } = z.looseObject({ version: z.number(), doc: z.looseObject({}) }).parse(JSON.parse(state.content))
  const doc = parseDoc(raw)
  const known = (labels: readonly LabelName[]): LabelName[] => labels.filter((label) => !label.includes(','))
  for (const spark of doc.sparks) spark.labels = known(spark.labels)
  for (const each of doc.views) if (each.title.includes(',')) each.title = LabelName.parse('View')
  doc.views = doc.views.filter((each, at) => doc.views.findIndex(({ title }) => title === each.title) === at)
  change(doc)
  const views = doc.views.map((each) => ({ ...each, rule: { all: each.rule.all, include: known(each.rule.include), exclude: known(each.rule.exclude) } }))
  state.content = JSON.stringify({ ...rest, version: version + 1, doc: older({ ...docItems(doc), views }) })
  state.props = { ...state.props, version: String(version + 1) }
}

test('an older FireDial costs no label and no view name with a comma, and what it does change comes', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await edit(a.store, [], (doc) => {
    addTo([wear(doc, 'one', 'x', 'old', 'red, blue')], allocView(doc, 'cats, dogs'))
    wear(doc, 'two', 'red, blue')
    allocView(doc, 'Plain').rule = { all: true, include: names('red, blue', 'x'), exclude: names('no, never'), words: [], order: [], strict: true }
    allocView(doc, 'salt, pepper')
  })
  await a.sync.start('a')
  const b = await synced(drive)
  const views = structuredClone(a.store.doc.views)
  writeWithoutCommas(drive, (doc) => {
    addLabels(doc.sparks, names('theirs'))
    removeLabels(doc.sparks, ['old'])
  })
  for (const { sync } of [a, b, a, b]) await sync.run(true)
  const written = stateOn(drive).content
  for (const { store, sync } of [a, b]) {
    await sync.run(true)
    assert.deepEqual(
      store.doc.sparks.map((spark) => spark.labels),
      [
        ['x', 'red, blue', 'cats, dogs', 'theirs'],
        ['red, blue', 'theirs']
      ]
    )
    assert.deepEqual(store.doc.views, views)
  }
  assert.equal(stateOn(drive).content, written, 'settled')
  const c = await synced(drive)
  assert.deepEqual(c.store.doc.views, views, 'it is on Drive again')
})

test('of the views with a comma an older FireDial has one: renamed or deleted there it is so here, the others stay', async () => {
  const change = async (there: (doc: Doc) => void): Promise<string[]> => {
    const drive = new FakeDrive()
    const a = await browserWith(drive)
    await edit(a.store, [], (doc) => {
      for (const title of ['one, two', 'Plain', 'three, four']) allocView(doc, title)
      wear(doc, 'last', 'gone, there')
    })
    await a.sync.start('a')
    writeWithoutCommas(drive, there)
    await a.sync.run(true)
    assert.ok(knownLabels(a.store.doc).includes(LabelName.parse('gone, there')))
    return a.store.doc.views.map(({ title }) => title)
  }
  assert.deepEqual(await change((doc) => void (view(doc, 'View').title = LabelName.parse('New'))), ['All', 'New', 'Plain', 'three, four'])
  assert.deepEqual(await change((doc) => void (doc.views = doc.views.filter(({ title }) => title !== 'View'))), ['All', 'Plain', 'three, four'])
  assert.deepEqual(await change((doc) => void (doc.sparks = [])), ['All', 'one, two', 'Plain', 'three, four'])
})

test('a status that is empty reads as off', () => {
  assert.equal(parseSyncState({ status: '' }).status, 'off')
})

test('rebase: an order here that only lacks a label leaves the order the remote doc got meanwhile', () => {
  const base: Doc = { ...emptyDoc(), labels: names('a', 'b', 'c'), arranged: names('a', 'b', 'c') }
  const local: Doc = { ...structuredClone(base), arranged: names('a', 'c') }
  const remote: Doc = { ...structuredClone(base), arranged: names('c', 'b', 'a') }
  assert.deepEqual(rebase(base, local, remote).arranged, ['c', 'b', 'a'])
})

test('rebase: of two views alike, the one deleted here goes and the other stays itself', () => {
  const base = emptyDoc()
  allocView(base, 'Trip')
  const kept = allocView(base, 'Trip').id
  const local = structuredClone(base)
  local.views = local.views.filter((each) => each.kind === 'all' || each.id === kept)
  const doc = rebase(base, local, structuredClone(base))
  assert.deepEqual(
    normalViews(doc.views).map((each) => each.id),
    [kept]
  )
})

test('rebase: All is the same one whatever its id', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  const remote = structuredClone(base)
  for (const all of local.views) all.sort = 'date'
  for (const all of remote.views) all.id = ViewId.parse(7)
  remote.nextViewId = 8
  assert.deepEqual(
    rebase(base, local, remote).views.map(({ id, kind, sort }) => [id, kind, sort]),
    [[7, 'all', 'date']]
  )
})

test('Line stays when an older FireDial takes it for Panel; any other layout on Drive counts', async () => {
  const drive = new FakeDrive()
  const a = await synced(drive, 'a')
  const layoutAfter = async (own: Doc['prefs']['layout'], there: Record<string, unknown>): Promise<string> => {
    await commit(a.store, (doc) => void (doc.prefs.layout = own))
    await a.sync.run(false)
    return (await prefsThere(drive, a, there)).layout
  }
  assert.equal(await layoutAfter('rows', { layout: 'wide' }), 'rows')
  assert.equal(await layoutAfter('rows', { layout: 'wide', viewSort: 'manual' }), 'wide', 'a newer one decides')
  assert.equal(await layoutAfter('rows', { layout: 'list' }), 'list')
  assert.equal(await layoutAfter('list', { layout: 'wide' }), 'wide')
})

test('a label with a comma taken off in another browser is off here too', async () => {
  const doc = await bothChange(
    (start) => void (allocSpark(start, { title: toLabel('s'), url: SparkUrl.parse('https://s.example/'), thumb: null }).labels = names('a,b')),
    () => undefined,
    (there) => void (sparkOf(there).labels = [])
  )
  assert.deepEqual(sparkOf(doc).labels, [])
})
