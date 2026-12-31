import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as z from 'zod/mini'

import { backupName } from './backup.ts'
import { MissingError, OfflineError, SignInError } from './drive.ts'
import { allocSpark, LIMITS, newThumbId, SparkUrl, toLabel } from './model.ts'
import type { Doc } from './model.ts'
import { previewsPrefix, stateFile, thumbPrefix } from './remote.ts'
import type { Shrink } from './small.ts'
import { Store, thumbKey } from './store.ts'
import { editsKey } from './sync/edits.ts'
import { FakeCloud, memory, queueLock } from './sync/fakecloud.ts'
import { memoryKeys } from './sync/memory.ts'
import { OlderFireDial } from './sync/olderfiredial.ts'
import { parseSyncState, Sync, syncCommandSchema } from './sync.ts'
import type { Keep } from './sync.ts'

const NOW = 1_800_000_000_000
const DAY = 86_400_000
const IMAGE = 'data:image/png;base64,AAAA'
const OTHER_IMAGE = 'data:image/png;base64,BBBB'

interface Browser {
  kv: ReturnType<typeof memory>
  store: Store
  sync: Sync
}
interface Options {
  kv?: ReturnType<typeof memory>
  keep?: Keep
  shrink?: Shrink
}

// One cloud and one clock for all the browsers of a test.
function world() {
  const clock = { now: NOW }
  const now = (): number => clock.now
  const cloud = new FakeCloud({ now })
  const browser = async ({ kv = memory(), keep, shrink }: Options = {}): Promise<Browser> => {
    const store = new Store(kv, queueLock(), () => Promise.resolve(0), now)
    await store.load()
    return { kv, store, sync: new Sync(store, kv, cloud, now, keep, shrink) }
  }
  // A browser with these sparks and sync on.
  const synced = async (device: string, ...sparks: string[]): Promise<Browser> => {
    const made = await browser()
    for (const title of sparks) await add(made.store, title)
    await made.sync.start(device)
    return made
  }
  return { clock, cloud, browser, synced }
}

function add(store: Store, title: string, image = ''): Promise<boolean> {
  const thumb = image ? newThumbId() : null
  return store.commit(
    (doc) => {
      allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb })
      return undefined
    },
    thumb ? { thumbs: { [thumb]: image } } : {}
  )
}
function rename(store: Store, title: string): Promise<boolean> {
  return store.commit((doc) => {
    for (const spark of doc.sparks) spark.title = toLabel(title)
    return undefined
  })
}
const titles = ({ store }: Browser): string[] => store.doc.sparks.map((spark) => spark.title)
const names = (cloud: FakeCloud): string[] => [...cloud.files.values()].map((file) => file.name)
const ownFiles = (cloud: FakeCloud): string[] => names(cloud).filter((name) => name.startsWith('sync-'))
const previewFiles = (cloud: FakeCloud): string[] => names(cloud).filter((name) => name.startsWith(previewsPrefix()))
const contents = (cloud: FakeCloud): string[] => [...cloud.files.values()].map((file) => file.content)
const quiet = (kind: 'warn' | 'error') => vi.spyOn(console, kind).mockImplementation(() => undefined)

// Every value stored under a key, in order.
function written({ kv }: Browser, key: 'sync' | 'syncProgress'): unknown[] {
  const seen: unknown[] = []
  const set = kv.set.bind(kv)
  kv.set = (items) => {
    if (key in items) seen.push(structuredClone(items[key]))
    return set(items)
  }
  return seen
}
const statuses = (seen: unknown[]): string[] => seen.map((state) => parseSyncState(state).status)

// What this browser has after an update from the old sync: its last doc and number, nothing of the new one.
async function asBefore({ kv }: Browser): Promise<void> {
  await kv.remove(['syncServed', ...memoryKeys(), editsKey()])
}

const Backup = z.object({
  sparks: z.array(z.object({ title: z.string(), thumb: z.string() })),
  icons: z.record(z.string(), z.string()),
  checks: z.record(z.string(), z.object({ at: z.number(), offline: z.boolean() }))
})
// A Keep that remembers each backup.
function kept() {
  const backups: { name: string; type: string; content: z.infer<typeof Backup> }[] = []
  const keep: Keep = async (name, content) => {
    backups.push({ name, type: content.type, content: Backup.parse(JSON.parse(await content.text())) })
  }
  return { keep, backups }
}

// A spark with a preview, its site's icon and a check of its URL.
async function furnish({ kv, store }: Browser, title: string, image: string): Promise<void> {
  await add(store, title, image)
  await kv.set({ [`icon:https://${title}.example`]: { src: image, at: 1 }, [`check:https://${title}.example/`]: { at: 1, offline: true } })
}
const furnished = (title: string, image: string): z.infer<typeof Backup> => ({
  sparks: [{ title, thumb: image }],
  icons: { [`https://${title}.example`]: image },
  checks: { [`https://${title}.example/`]: { at: 1, offline: true } }
})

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
  assert.deepEqual(parseSyncState({ choice: { sparks: 'a' } }).choice, { device: '', at: 0, sparks: 0, local: 0 })
})

test('a status no FireDial knows, or an empty one, reads as off', () => {
  assert.equal(parseSyncState({ status: 'bogus' }).status, 'off')
  assert.equal(parseSyncState({ status: '' }).status, 'off')
})

test('starting with an empty cloud puts this browser there', async () => {
  const { cloud, browser } = world()
  const a = await browser()
  await add(a.store, 'a')
  await a.sync.start('Firefox on Windows')
  const state = [...cloud.files.values()].find((file) => file.name === stateFile()) ?? assert.fail('no state.json')
  assert.equal(ownFiles(cloud).length, 1)
  assert.deepEqual(await a.sync.state(), {
    on: true,
    cloud: 'google-drive',
    status: 'ok',
    email: 'someone@example.com',
    device: 'Firefox on Windows',
    version: Number(state.props['version']),
    last: { device: 'Firefox on Windows', at: NOW },
    lastPull: NOW,
    problem: '',
    choice: null
  })
})

test('sync remembers which cloud it was started with', async () => {
  const { browser } = world()
  const a = await browser()
  await a.sync.start('Firefox on Windows', 'onedrive')
  assert.equal((await a.sync.state()).cloud, 'onedrive')
  const b = await browser()
  const seen = written(b, 'sync')
  await b.sync.start('Chrome on Windows')
  assert.equal(z.object({ cloud: z.string() }).parse(seen[0]).cloud, 'google-drive', 'as stored from the start')
})

test('a browser without sparks takes what the cloud has, without a question', async () => {
  const { browser, synced } = world()
  const a = await browser()
  await add(a.store, 'a', IMAGE)
  await a.sync.start('Firefox on Windows')
  const b = await synced('Chrome on Windows')
  assert.deepEqual(titles(b), ['a'])
  assert.equal(b.kv.data.get(thumbKey(b.store.doc.sparks[0]?.thumb ?? assert.fail('no preview'))), IMAGE)
  assert.equal((await b.sync.state()).status, 'ok')
})

test('the previews come in the same write as their sparks', async () => {
  const { browser } = world()
  const a = await browser()
  await add(a.store, 'a', IMAGE)
  await a.sync.start('Firefox on Windows')
  const b = await browser()
  const together: boolean[] = []
  const set = b.kv.set.bind(b.kv)
  b.kv.set = (items) => {
    if ('sparks' in items) together.push(Object.keys(items).some((key) => key.startsWith('thumb:')))
    return set(items)
  }
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(together, [true])
})

test('sparks on both sides: the user is asked, and nothing changes meanwhile', async () => {
  const { clock, cloud, browser, synced } = world()
  await synced('Firefox on Windows', 'a')
  clock.now = NOW + 1000
  const b = await synced('Edge on Windows')
  clock.now = NOW + 2000
  await add(b.store, 'b')
  await b.sync.run(false)
  // Not one of sync's files: what it says counts for nothing.
  await cloud.create('icons.json', '{}', { device: 'Nobody', savedAt: String(NOW + 9000) })
  const before = contents(cloud)
  const c = await browser()
  await add(c.store, 'mine')
  await c.sync.start('Chrome on Windows')
  const state = await c.sync.state()
  assert.equal(state.status, 'choose')
  assert.equal(state.on, true)
  assert.deepEqual(state.choice, { device: 'Edge on Windows', at: NOW + 2000, sparks: 2, local: 1 })
  assert.deepEqual(titles(c), ['mine'])
  assert.deepEqual(contents(cloud), before)
})

test('the question names who wrote last by state.json alone, too', async () => {
  const { cloud, browser, synced } = world()
  await synced('Firefox on Windows', 'a', 'b')
  for (const [id, file] of cloud.files) if (file.name.startsWith('sync-')) cloud.files.delete(id)
  const b = await browser()
  await add(b.store, 'mine')
  await b.sync.start('Chrome on Windows')
  assert.deepEqual((await b.sync.state()).choice, { device: 'Firefox on Windows', at: NOW, sparks: 2, local: 1 })
})

test('the same data on both sides asks nothing', async () => {
  const { synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  await a.sync.stop()
  await a.sync.start('Firefox on Windows')
  const state = await a.sync.state()
  assert.equal(state.status, 'ok')
  assert.equal(state.choice, null)
  assert.deepEqual(titles(a), ['a'])
})

// b has a spark of its own and the question is open.
async function asked(options: Options = {}) {
  const at = world()
  const a = await at.browser()
  await furnish(a, 'theirs', IMAGE)
  await a.sync.start('Firefox on Windows')
  const b = await at.browser(options)
  await furnish(b, 'mine', OTHER_IMAGE)
  await b.sync.start('Chrome on Windows')
  return { ...at, a, b }
}

test('picking the cloud replaces this browser, which is kept as a backup first: previews, icons and checks', async () => {
  const { keep, backups } = kept()
  const { clock, b } = await asked({ keep })
  clock.now = NOW + 5000
  await b.sync.choose('drive')
  assert.deepEqual(titles(b), ['theirs'])
  assert.deepEqual(backups, [{ name: backupName(new Date(NOW + 5000), true), type: 'application/json', content: furnished('mine', OTHER_IMAGE) }])
  const state = await b.sync.state()
  assert.equal(state.status, 'ok')
  assert.equal(state.choice, null)
})

test('picking this browser replaces the cloud, which is kept as a backup first: previews, icons and checks', async () => {
  const { keep, backups } = kept()
  const { a, b } = await asked({ keep })
  await b.sync.choose('local')
  assert.deepEqual(titles(b), ['mine'])
  assert.deepEqual(
    backups.map((each) => each.content),
    [furnished('theirs', IMAGE)]
  )
  await a.sync.run(true)
  assert.deepEqual(titles(a), ['mine'])
  assert.equal((await b.sync.state()).status, 'ok')
})

test('without a place for backups the choice is carried out all the same', async () => {
  const { b } = await asked()
  await b.sync.choose('drive')
  assert.deepEqual(titles(b), ['theirs'])
  assert.equal((await b.sync.state()).status, 'ok')
})

test('the question goes as soon as it is answered', async () => {
  const { b } = await asked()
  const seen = written(b, 'sync')
  await b.sync.choose('local')
  assert.equal(statuses(seen)[0], 'syncing')
  assert.equal(parseSyncState(seen[0]).choice, null)
})

test('the first sync shows its card from the answer to the end, whichever side is picked', async () => {
  for (const from of ['drive', 'local'] as const) {
    const { cloud, b } = await asked()
    assert.equal(b.kv.data.has('syncProgress'), false, 'not behind the question')
    const seen = written(b, 'syncProgress')
    const requests: boolean[] = []
    cloud.before = (request) => {
      if (!request.includes('previews-')) requests.push(b.kv.data.has('syncProgress'))
      return Promise.resolve()
    }
    await b.sync.choose(from)
    assert.ok(requests.length > 2)
    assert.deepEqual([...new Set(requests)], [true], from)
    assert.deepEqual(seen, [{ done: 0, total: 0 }])
    assert.equal(b.kv.data.has('syncProgress'), false)
  }
})

test('a first sync without a question shows its card too, a later one none', async () => {
  const { browser } = world()
  const a = await browser()
  await add(a.store, 'a')
  const seen = written(a, 'syncProgress')
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(seen, [{ done: 0, total: 0 }])
  assert.equal(a.kv.data.has('syncProgress'), false)
  await rename(a.store, 'b')
  await a.sync.run(true)
  assert.equal(seen.length, 1)
})

test('a first sync without sparks here shows its card from the start, one that may ask only after that', async () => {
  const { cloud, browser, synced } = world()
  await synced('Firefox on Windows', 'a')
  for (const own of [[], ['mine']]) {
    const b = await browser()
    for (const title of own) await add(b.store, title)
    const seen = written(b, 'syncProgress')
    const requests: boolean[] = []
    cloud.before = (request) => {
      if (!request.includes('previews-')) requests.push(b.kv.data.has('syncProgress'))
      return Promise.resolve()
    }
    await b.sync.start('Chrome on Windows')
    assert.ok(requests.length > 1)
    assert.deepEqual([...new Set(requests)], [!own.length])
    assert.deepEqual(seen, own.length ? [] : [{ done: 0, total: 0 }])
    assert.equal(b.kv.data.has('syncProgress'), false)
  }
})

test('the card of a sync cut off by closing the browser is gone at the next start', async () => {
  const { browser, cloud, clock } = world()
  const a = await browser()
  await a.kv.set({ syncProgress: { done: 3, total: 9 } })
  const again = new Sync(a.store, a.kv, cloud, () => clock.now)
  await again.run(true)
  assert.equal(a.kv.data.has('syncProgress'), false)
})

test('sync runs also when the card of the last one can not be taken away', async () => {
  const { browser, cloud, clock } = world()
  const a = await browser()
  const remove = a.kv.remove.bind(a.kv)
  a.kv.remove = () => Promise.reject(new Error('full'))
  const again = new Sync(a.store, a.kv, cloud, () => clock.now)
  a.kv.remove = remove
  await again.start('Firefox on Windows')
  assert.equal((await again.state()).status, 'ok')
})

test('a failing backup replaces nothing and turns sync off', async () => {
  for (const from of ['drive', 'local'] as const) {
    const { cloud, b } = await asked({ keep: () => Promise.reject(new Error('quota')) })
    await b.kv.set({ syncIcons: {}, syncChecks: {} })
    const before = contents(cloud)
    const warn = quiet('warn')
    await b.sync.choose(from)
    assert.deepEqual(warn.mock.calls, [['FireDial sync: no backup, so not started', new Error('quota')]])
    warn.mockRestore()
    assert.deepEqual(titles(b), ['mine'])
    assert.deepEqual(contents(cloud), before)
    assert.deepEqual(await b.sync.state(), { ...parseSyncState({}), problem: 'Sync not started: the backup failed' })
    for (const key of ['syncIcons', 'syncChecks']) assert.equal(b.kv.data.has(key), false, key)
  }
})

test('an answer nobody asked for does nothing', async () => {
  const { cloud, browser, synced } = world()
  const off = await browser()
  const on = await synced('Firefox on Windows', 'a')
  for (const each of [off, on]) {
    const seen = written(each, 'sync')
    cloud.log.length = 0
    await each.sync.choose('local')
    assert.deepEqual(seen, [])
    assert.deepEqual(cloud.log, [])
  }
})

test('with the cloud emptied meanwhile, picking this browser keeps no backup and fills the cloud again', async () => {
  const { keep, backups } = kept()
  const { cloud, b } = await asked({ keep })
  cloud.files.clear()
  await b.sync.choose('local')
  assert.deepEqual(backups, [])
  assert.equal((await b.sync.state()).status, 'ok')
  assert.equal(ownFiles(cloud).length, 1)
})

test('with the cloud emptied meanwhile, picking the cloud keeps what is here', async () => {
  const { cloud, b } = await asked()
  cloud.files.clear()
  await b.sync.choose('drive')
  assert.deepEqual(titles(b), ['mine'])
  assert.equal((await b.sync.state()).status, 'ok')
  assert.equal(ownFiles(cloud).length, 1)
})

test('nothing runs while sync is off or waits for the answer', async () => {
  const off = world()
  const a = await off.browser()
  await add(a.store, 'a')
  await a.sync.run(true)
  assert.deepEqual(off.cloud.log, [])
  const { cloud, b } = await asked()
  await add(b.store, 'more')
  cloud.log.length = 0
  await b.sync.run(true)
  await b.sync.run(false)
  assert.deepEqual(cloud.log, [])
  assert.equal((await b.sync.state()).status, 'choose')
})

test('without pull, the cloud is only asked when something changed here', async () => {
  const { cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  cloud.log.length = 0
  await a.sync.run(false)
  assert.equal(cloud.log.length, 0)
  await add(a.store, 'b')
  await a.sync.run(false)
  assert.ok(cloud.log.includes('list'))
  const b = await synced('Chrome on Windows')
  assert.deepEqual(titles(b), ['a', 'b'])
})

test('with pull, what others changed comes', async () => {
  const { synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const b = await synced('Chrome on Windows')
  await add(a.store, 'news')
  await a.sync.run(false)
  await b.sync.run(false)
  assert.deepEqual(titles(b), ['a'])
  await b.sync.run(true)
  assert.deepEqual(titles(b), ['a', 'news'])
})

test('a pulled change is one undo step', async () => {
  const { synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const b = await synced('Chrome on Windows')
  await add(a.store, 'x')
  await add(a.store, 'y')
  await a.sync.run(false)
  await b.sync.run(true)
  assert.deepEqual(titles(b), ['a', 'x', 'y'])
  await b.store.undo()
  assert.deepEqual(titles(b), ['a'])
})

test('the last change is noted when this browser writes, the last pull each time it looks', async () => {
  const { clock, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  clock.now = NOW + 4000
  await a.sync.run(true)
  const looked = await a.sync.state()
  assert.equal(looked.lastPull, NOW + 4000)
  assert.deepEqual(looked.last, { device: 'Firefox on Windows', at: NOW })
  clock.now = NOW + 8000
  await add(a.store, 'b')
  await a.sync.run(false)
  const wrote = await a.sync.state()
  assert.equal(wrote.lastPull, NOW + 8000)
  assert.deepEqual(wrote.last, { device: 'Firefox on Windows', at: NOW + 8000 })
})

test('after trouble, a run shows syncing again; when all is well it doesn’t', async () => {
  const { cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const seen = written(a, 'sync')
  await a.sync.run(true)
  assert.ok(statuses(seen).every((status) => status === 'ok'))
  cloud.isOffline = true
  quiet('warn')
  await a.sync.run(true)
  cloud.isOffline = false
  seen.length = 0
  await a.sync.run(true)
  assert.equal(statuses(seen)[0], 'syncing')
  assert.equal((await a.sync.state()).status, 'ok')
})

test('no connection, an expired sign-in and other trouble show in the status', async () => {
  const { cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const warn = quiet('warn')
  const error = quiet('error')
  const failWith = async (failure: Error): Promise<[string, string]> => {
    cloud.before = () => Promise.reject(failure)
    await a.sync.run(true)
    const { status, problem } = await a.sync.state()
    return [status, problem]
  }
  cloud.isOffline = true
  await a.sync.run(true)
  assert.equal((await a.sync.state()).status, 'offline')
  assert.equal((await a.sync.state()).problem, 'Error: Fake cloud: list failed')
  cloud.isOffline = false
  assert.deepEqual(await failWith(new SignInError('expired')), ['signin', 'Error: expired'])
  assert.equal(warn.mock.calls.length, 1)
  const missing = new MissingError('gone', { cause: 'deleted' })
  assert.deepEqual(await failWith(missing), ['offline', 'Error: gone'])
  assert.deepEqual(warn.mock.calls[1], ['FireDial sync:', missing, 'deleted'])
  assert.deepEqual(error.mock.calls, [])
  const broken = new Error('broken')
  assert.deepEqual(await failWith(broken), ['offline', 'Error: broken'])
  assert.deepEqual(error.mock.calls, [['FireDial sync:', broken]])
  assert.equal(warn.mock.calls.length, 2)
  cloud.before = null
  await a.sync.run(true)
  assert.equal((await a.sync.state()).status, 'ok')
})

test('offline, the problem is what caused it', async () => {
  const { cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  quiet('warn')
  cloud.before = () => Promise.reject(new OfflineError('no', { cause: new TypeError('NetworkError') }))
  await a.sync.run(true)
  assert.equal((await a.sync.state()).problem, 'TypeError: NetworkError')
})

test('trouble while sync is off leaves the status alone', async () => {
  const { cloud, browser } = world()
  const a = await browser()
  cloud.isOffline = true
  await a.sync.deleteFromDrive()
  assert.deepEqual(await a.sync.state(), parseSyncState(undefined))
})

test('one task after another: the next waits until the one before is done', async () => {
  const { cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const gate = Promise.withResolvers<undefined>()
  cloud.log.length = 0
  cloud.before = () => gate.promise
  const first = a.sync.run(true)
  const second = a.sync.run(true)
  const last = a.sync.stop()
  await vi.waitFor(() => {
    assert.deepEqual(cloud.log, ['list'])
  })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(cloud.log, ['list'])
  gate.resolve(undefined)
  await Promise.all([first, second, last])
  assert.equal((await a.sync.state()).on, false)
})

test('a start that was interrupted starts over, wherever it stopped', async () => {
  for (const [request, file] of [
    ['email', ''],
    ['list', ''],
    ['read', thumbPrefix()]
  ] as const) {
    const { cloud, browser } = world()
    const a = await browser()
    await add(a.store, 'a', IMAGE)
    await a.sync.start('Firefox on Windows')
    const b = await browser()
    quiet('warn')
    cloud.fails = (made, name) => (made === request && name.startsWith(file) ? 'before' : null)
    await b.sync.start('Chrome on Windows')
    assert.equal((await b.sync.state()).status, 'offline', request)
    assert.deepEqual(titles(b), [], request)
    cloud.fails = null
    await b.sync.run(false)
    assert.deepEqual(titles(b), ['a'], request)
    const state = await b.sync.state()
    assert.equal(state.status, 'ok', request)
    assert.equal(state.email, 'someone@example.com', request)
  }
})

test('an interrupted start with sparks on both sides asks when it starts over', async () => {
  const { cloud, browser, synced } = world()
  await synced('Firefox on Windows', 'a')
  const b = await browser()
  await add(b.store, 'mine')
  quiet('warn')
  cloud.isOffline = true
  await b.sync.start('Chrome on Windows')
  cloud.isOffline = false
  await b.sync.run(false)
  assert.equal((await b.sync.state()).status, 'choose')
  assert.deepEqual(titles(b), ['mine'])
})

test('start begins afresh: nothing remembered of the cloud, syncing until the question', async () => {
  const { browser, synced } = world()
  await synced('Firefox on Windows', 'a')
  const b = await browser()
  await add(b.store, 'mine')
  const left = ['syncBase', 'syncServed', 'syncVersions', 'syncIcons', 'syncChecks', editsKey(), ...memoryKeys()]
  await b.kv.set(Object.fromEntries(left.map((key) => [key, {}])))
  const seen = written(b, 'sync')
  await b.sync.start('Chrome on Windows')
  for (const key of left) assert.notDeepEqual(b.kv.data.get(key), {}, key)
  assert.deepEqual(statuses(seen), ['syncing', 'syncing', 'choose'])
})

test('the first sync the new way keeps one backup of this browser, once', async () => {
  const { keep, backups } = kept()
  const { clock, browser } = world()
  const a = await browser({ keep })
  await furnish(a, 'mine', IMAGE)
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(backups, [], 'none for a fresh start')
  await a.sync.run(true)
  assert.deepEqual(backups, [], 'nor for a later run')
  assert.equal(a.kv.data.has('syncKept'), false)
  await asBefore(a)
  clock.now = NOW + 5000
  await a.sync.run(false)
  assert.deepEqual(backups, [{ name: backupName(new Date(NOW + 5000), true), type: 'application/json', content: furnished('mine', IMAGE) }])
  assert.equal(a.kv.data.get('syncKept'), true)
  assert.equal((await a.sync.state()).status, 'ok')
  await asBefore(a)
  await a.sync.run(false)
  assert.equal(backups.length, 1)
})

test('a failing backup before the first sync the new way makes sync wait', async () => {
  let isFull = true
  let count = 0
  const { cloud, browser } = world()
  const a = await browser({
    keep: () => {
      if (isFull) return Promise.reject(new Error('quota'))
      count += 1
      return Promise.resolve()
    }
  })
  await add(a.store, 'a')
  await a.sync.start('Firefox on Windows')
  await asBefore(a)
  quiet('error')
  cloud.log.length = 0
  await a.sync.run(true)
  assert.deepEqual(cloud.log, [])
  const state = await a.sync.state()
  assert.deepEqual([state.status, state.problem], ['offline', 'Error: quota'])
  assert.equal(a.kv.data.has('syncKept'), false)
  isFull = false
  await a.sync.run(true, true)
  assert.equal(count, 1)
  assert.equal((await a.sync.state()).status, 'ok')
})

test('a backup the cloud refuses is not made again for ten minutes, unless the user asks', async () => {
  const MINUTES = 60_000
  let error = new Error('quota')
  let count = 0
  const { clock, browser } = world()
  const a = await browser({
    keep: () => {
      count += 1
      return Promise.reject(error)
    }
  })
  await add(a.store, 'a')
  await a.sync.start('Firefox on Windows')
  await asBefore(a)
  quiet('error')
  quiet('warn')
  const after = async (ms: number, isAsked?: boolean): Promise<[number, string]> => {
    clock.now += ms
    await a.sync.run(true, isAsked)
    return [count, (await a.sync.state()).problem]
  }
  assert.deepEqual(await after(0), [1, 'Error: quota'])
  assert.deepEqual(await after(10 * MINUTES - 1), [1, 'Error: quota'])
  assert.deepEqual(await after(1), [2, 'Error: quota'])
  assert.deepEqual(await after(1, true), [3, 'Error: quota'])
  assert.deepEqual(await after(-5 * MINUTES), [3, 'Error: quota'], 'a clock put back')
  assert.deepEqual(await after(-6 * MINUTES), [4, 'Error: quota'])
  // What passes by itself is tried again at once.
  for (const passing of [new OfflineError('offline'), new SignInError('signin')]) {
    error = passing
    const before = count
    await after(1, true)
    await after(1)
    assert.equal(count, before + 2, passing.message)
  }
})

test('an update whose first sync breaks off, wherever: what others change after it counts, and nothing comes back', async () => {
  // Another browser on the old version. a and later change there while this one is closed, and again after its first sync broke off.
  const brokenOff = async (kind: 'request' | 'write', at: number): Promise<boolean> => {
    const { clock, cloud, browser } = world()
    const now = (): number => clock.now
    const title = (site: string, text: string) => (doc: Doc) => {
      const spark = doc.sparks.find(({ url }) => url === `https://${site}.example/`) ?? assert.fail(site)
      spark.title = toLabel(text)
    }
    const adding = (site: string) => (doc: Doc) => void allocSpark(doc, { title: toLabel(site), url: SparkUrl.parse(`https://${site}.example/`), thumb: null })
    const kv = memory()
    const [other, was] = [new OlderFireDial(cloud, { now }), new OlderFireDial(cloud, { now, kv })]
    for (const site of ['a', 'b', 'c']) await other.change(adding(site))
    await other.run()
    await was.run()
    await was.change(title('c', 'mine'))
    await other.change(title('a', 'first'))
    await other.change(adding('later'))
    clock.now += 5000
    await other.run()

    const { version } = z.object({ version: z.number() }).parse(kv.data.get('sync'))
    await kv.set({ sync: { ...parseSyncState({}), on: true, status: 'ok', version } })
    let left = at
    let isBroken = false
    const breaks = (): boolean => {
      isBroken ||= left-- <= 0
      return isBroken
    }
    const [set, remove] = [kv.set.bind(kv), kv.remove.bind(kv)]
    if (kind === 'request') cloud.fails = () => (breaks() ? 'before' : null)
    else {
      // Closed: no write arrives any more, and nothing goes on.
      const until = (write: () => Promise<void>): Promise<void> => (breaks() ? new Promise(() => undefined) : write())
      kv.set = (items) => until(() => set(items))
      kv.remove = (keys) => until(() => remove(keys))
    }
    clock.now += 5000
    const first = (await browser({ kv })).sync.run(true)
    await (kind === 'request' ? first : Promise.race([first, new Promise((done) => setTimeout(done, 40))]))
    Object.assign(kv, { set, remove })
    cloud.fails = null

    clock.now += 5000
    await other.look()
    await other.change(title('a', 'second'))
    await other.change((doc) => void (doc.sparks = doc.sparks.filter(({ url }) => url !== 'https://later.example/')))
    await other.run()
    clock.now += 120_000
    const again = await browser({ kv })
    await again.sync.run(true)
    await other.run()
    assert.deepEqual([titles(again).toSorted(), await other.titles()], Array(2).fill(['b', 'mine', 'second']), `${kind} ${at}`)
    return isBroken
  }
  quiet('warn')
  for (const kind of ['request', 'write'] as const) {
    let at = 0
    while (await brokenOff(kind, at)) at += 1
    assert.ok(at > 5, `${kind}: ${at}`)
  }
})

test('a backup too large to make does not hold up the first sync the new way', async () => {
  const { keep, backups } = kept()
  const { browser } = world()
  const a = await browser({ keep })
  await add(a.store, 'a')
  await a.sync.start('Firefox on Windows')
  await asBefore(a)
  const warn = quiet('warn')
  const bytes = LIMITS.backupBytes
  Object.assign(LIMITS, { backupBytes: 10 })
  try {
    await a.sync.run(false)
  } finally {
    Object.assign(LIMITS, { backupBytes: bytes })
  }
  assert.equal(warn.mock.calls[0]?.[0], 'FireDial sync: too much for a backup')
  assert.deepEqual(backups, [])
  assert.equal(a.kv.data.get('syncKept'), true)
  assert.equal((await a.sync.state()).status, 'ok')
})

test('without a place for backups the first sync the new way just runs', async () => {
  const { synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  await asBefore(a)
  await a.sync.run(false)
  assert.equal((await a.sync.state()).status, 'ok')
  assert.equal(a.kv.data.has('syncKept'), false)
})

test('the first sync the new way keeps what was deleted here since the last sync deleted', async () => {
  const { browser, synced } = world()
  const a = await synced('Firefox on Windows', 'a', 'b')
  await asBefore(a)
  // A browser that had only taken from the cloud so far has no last change noted.
  await a.kv.set({ sync: { ...(await a.sync.state()), last: null } })
  await a.store.commit((doc) => {
    doc.sparks = doc.sparks.filter((spark) => spark.title !== 'b')
    return undefined
  })
  await a.sync.run(false)
  assert.equal((await a.sync.state()).status, 'ok')
  assert.deepEqual(titles(a), ['a'])
  const b = await browser()
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(titles(b), ['a'])
})

test('what an older FireDial writes to state.json comes here', async () => {
  const { cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const [id, file] = [...cloud.files].find(([, each]) => each.name === stateFile()) ?? assert.fail('no state.json')
  const version = Number(file.props['version']) + 1
  // As older versions write it: a number of their own and no mark.
  const body = file.content
    .replace(/"version":\d+/, `"version":${version}`)
    .replace(/"mark":\d+,/, '')
    .replace('"title":"a"', '"title":"older"')
  await cloud.update(id, body, { version: String(version) })
  await a.sync.run(true)
  assert.deepEqual(titles(a), ['older'])
})

test('a change made while offline has its time from then, not from when the cloud is back', async () => {
  const { clock, cloud, synced } = world()
  const a = await synced('Firefox on Windows', 'one')
  const b = await synced('Chrome on Windows')
  quiet('warn')
  clock.now = NOW + 1000
  cloud.isOffline = true
  await rename(a.store, 'earlier')
  await a.sync.run(false)
  cloud.isOffline = false
  clock.now = NOW + 2000
  await rename(b.store, 'later')
  await b.sync.run(false)
  clock.now = NOW + 3000
  await a.sync.run(true)
  await b.sync.run(true)
  assert.deepEqual([titles(a), titles(b)], [['later'], ['later']])
})

test('stop keeps everything here and in the cloud, and forgets what it knew of the cloud', async () => {
  const { cloud, browser } = world()
  const a = await browser()
  await furnish(a, 'a', IMAGE)
  await a.sync.start('Firefox on Windows')
  const keys = ['syncBase', 'syncServed', 'syncIcons', 'syncChecks', editsKey(), ...memoryKeys()]
  for (const key of keys) assert.equal(a.kv.data.has(key), true, key)
  await a.kv.set({ syncVersions: {} })
  keys.push('syncVersions')
  const before = contents(cloud)
  await a.sync.stop()
  for (const key of keys) assert.equal(a.kv.data.has(key), false, key)
  assert.deepEqual(await a.sync.state(), parseSyncState({}))
  assert.deepEqual(titles(a), ['a'])
  assert.deepEqual(contents(cloud), before)
})

test('Delete from Drive empties the cloud, turns sync off and keeps what is here', async () => {
  const { cloud, browser } = world()
  const a = await browser()
  await furnish(a, 'a', IMAGE)
  await a.sync.start('Firefox on Windows')
  await a.sync.deleteFromDrive()
  assert.deepEqual(names(cloud), [])
  assert.deepEqual(await a.sync.state(), parseSyncState({}))
  assert.deepEqual(titles(a), ['a'])
  for (const key of ['syncBase', 'syncIcons', 'syncChecks', ...memoryKeys()]) assert.equal(a.kv.data.has(key), false, key)
})

test('Delete from Drive in one browser: another one with sync on puts it back', async () => {
  const { cloud, browser, synced } = world()
  const a = await synced('Firefox on Windows', 'a')
  const b = await synced('Chrome on Windows')
  await a.sync.deleteFromDrive()
  await b.sync.run(true)
  assert.equal((await b.sync.state()).status, 'ok')
  assert.equal(ownFiles(cloud).length, 1)
  const c = await browser()
  await c.sync.start('Edge on Windows')
  assert.deepEqual(titles(c), ['a'])
})

// A cloud with this many files, sync's two among them.
async function filled(count: number) {
  const at = world()
  const a = await at.synced('Firefox on Windows', 'a')
  for (let index = 2; index < count; index++) await at.cloud.create(`thumb-${index}`, '')
  at.cloud.log.length = 0
  return { ...at, a }
}

test('Delete from Drive goes in about ten steps and shows how far it is', async () => {
  const { cloud, a } = await filled(25)
  const seen = written(a, 'syncProgress')
  await a.sync.deleteFromDrive()
  assert.equal(cloud.log.filter((entry) => entry.startsWith('remove')).length, 9) // three at a time
  assert.deepEqual(seen[0], { done: 0, total: 0, deleting: true })
  assert.deepEqual(
    seen.slice(1),
    [3, 6, 9, 12, 15, 18, 21, 24, 25].map((done) => ({ done, total: 25, deleting: true }))
  )
  assert.equal(a.kv.data.has('syncProgress'), false)
  assert.equal(cloud.files.size, 0)
})

test('Delete from Drive deletes a few parts at once', async () => {
  const { cloud, a } = await filled(100)
  let running = 0
  let most = 0
  cloud.before = async (request) => {
    if (request !== 'remove') return
    most = Math.max(most, ++running)
    await new Promise((resolve) => setTimeout(resolve, 1))
    running -= 1
  }
  await a.sync.deleteFromDrive()
  assert.equal(most, 4)
  assert.equal(cloud.log.filter((entry) => entry.startsWith('remove')).length, 10)
})

test('Delete from Drive that fails stops showing how far it is, and sync stays on', async () => {
  const { cloud, a } = await filled(5)
  quiet('warn')
  cloud.fails = (request) => (request === 'remove' ? 'before' : null)
  await a.sync.deleteFromDrive()
  assert.equal(a.kv.data.has('syncProgress'), false)
  assert.equal(a.kv.data.has('syncLink'), true)
  const state = await a.sync.state()
  assert.deepEqual([state.on, state.status], [true, 'offline'])
})

const shrink: Shrink = () => Promise.resolve('data:image/webp;base64,SMALL')

test('small previews for the phone are written once a sync is done', async () => {
  const { cloud, browser } = world()
  const a = await browser({ shrink })
  await add(a.store, 'a', IMAGE)
  await a.sync.start('Firefox on Windows')
  assert.equal(previewFiles(cloud).length, 1)
  // By a list of files taken after the sync had moved its own.
  const after = cloud.log.slice(cloud.log.findIndex((entry) => entry.startsWith(`create ${thumbPrefix()}`)))
  assert.ok(after.includes('list'))
  await add(a.store, 'b', OTHER_IMAGE)
  await a.sync.run(false)
  assert.equal(previewFiles(cloud).length, 1)
  assert.ok(cloud.log.some((entry) => entry.startsWith(`update ${previewsPrefix()}`)))
})

test('the task waiting goes before the small previews, and stop drops them', async () => {
  const { cloud, browser } = world()
  const a = await browser({ shrink })
  await add(a.store, 'a', IMAGE)
  await Promise.all([a.sync.start('Firefox on Windows'), a.sync.stop()])
  assert.deepEqual(previewFiles(cloud), [])
})

test('small previews left waiting are written after the next task', async () => {
  const { cloud, browser } = world()
  const a = await browser({ shrink })
  await add(a.store, 'a', IMAGE)
  await Promise.all([a.sync.start('Firefox on Windows'), a.sync.run(false)])
  assert.equal(previewFiles(cloud).length, 1)
})

test('after trouble the small previews left are dropped', async () => {
  const { cloud, browser } = world()
  const a = await browser({ shrink })
  await add(a.store, 'a', IMAGE)
  quiet('warn')
  let lists = 0
  cloud.fails = (request) => (request === 'list' && ++lists === 2 ? 'before' : null)
  await Promise.all([a.sync.start('Firefox on Windows'), a.sync.run(true)])
  assert.equal((await a.sync.state()).status, 'offline')
  cloud.fails = null
  await a.sync.stop()
  assert.deepEqual(previewFiles(cloud), [])
})

test('after trouble a run without news writes no small previews from before', async () => {
  const { cloud, browser } = world()
  const a = await browser({ shrink })
  await add(a.store, 'a', IMAGE)
  quiet('warn')
  let lists = 0
  cloud.fails = (request) => (request === 'list' && ++lists === 2 ? 'before' : null)
  await Promise.all([a.sync.start('Firefox on Windows'), a.sync.run(true)])
  cloud.fails = null
  await a.sync.run(false)
  assert.deepEqual(previewFiles(cloud), [])
})

// An old preview no spark has, and a newer file, which tells how old it is.
async function withLeftover() {
  const at = world()
  const a = await at.synced('Firefox on Windows', 'a')
  await at.cloud.create(`${thumbPrefix()}leftover`, IMAGE)
  at.clock.now = NOW + 40 * DAY
  await at.cloud.create('newer', '')
  const has = (): boolean => names(at.cloud).some((name) => name === `${thumbPrefix()}leftover`)
  return { a, has }
}

test('previews nobody uses are cleared only when this browser wrote something', async () => {
  const { a, has } = await withLeftover()
  await a.sync.run(true)
  assert.equal(has(), true)
  await add(a.store, 'b')
  await a.sync.run(false)
  assert.equal(has(), false)
})
