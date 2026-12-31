import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as z from 'zod/mini'

import { OfflineError } from '../drive.ts'
import type { DriveFile } from '../drive.ts'
import { allocSpark, LimitError, LIMITS, SparkUrl, ThumbId, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { Store, thumbKey } from '../store.ts'
import { Extras, inParallel } from './extras.ts'
import { FakeCloud, memory, queueLock } from './fakecloud.ts'

const DAY = 86_400_000
const ICON = 'data:image/png;base64,AAAA'
const OTHER = 'data:image/png;base64,BBBB'

// One clock for the browsers and the cloud of a test.
interface World {
  time: number
  cloud: FakeCloud
}
function world(): World {
  const made: World = { time: 1000, cloud: new FakeCloud({ now: () => made.time }) }
  return made
}

interface Browser {
  kv: ReturnType<typeof memory>
  store: Store
  extras: Extras
  shown: unknown[] // what syncProgress was set to
}

async function browser({ cloud }: World, now: () => number): Promise<Browser> {
  const kv = memory()
  const shown: unknown[] = []
  const set = kv.set.bind(kv)
  kv.set = (items) => {
    if ('syncProgress' in items) shown.push(items['syncProgress'])
    return set(items)
  }
  const store = new Store(kv, queueLock())
  await store.load()
  return { kv, store, shown, extras: new Extras(store, kv, cloud, now) }
}
const join = (made: World): Promise<Browser> => browser(made, () => made.time)

const uuid = (at: number): ThumbId => ThumbId.parse(`00000000-0000-4000-8000-${String(at).padStart(12, '0')}`)
const png = (at: number): string => `data:image/png;base64,${at}`

// Sparks of these names; the preview of the one at a place, if src gives one.
async function add({ store }: Browser, names: readonly string[], src: (at: number) => string | null = () => null): Promise<Doc> {
  const thumbs: Record<string, string> = {}
  await store.commit((doc) => {
    names.forEach((name, at) => {
      const image = src(at)
      if (image !== null) thumbs[uuid(at)] = image
      allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: image === null ? null : uuid(at) })
    })
    return undefined
  })
  if (Object.keys(thumbs).length) await store.addThumbs(new Map(Object.entries(thumbs).map(([id, image]) => [ThumbId.parse(id), image])))
  await store.load()
  return store.doc
}
const previews = (who: Browser, count: number): Promise<Doc> =>
  add(
    who,
    Array.from({ length: count }, (_, at) => `s${at}`),
    png
  )

const named = async (cloud: FakeCloud, name: string): Promise<DriveFile> => (await cloud.list()).find((file) => file.name === name) ?? assert.fail(name)
const namesIn = async (cloud: FakeCloud): Promise<string[]> => (await cloud.list()).map((file) => file.name).toSorted()
const json = async (cloud: FakeCloud, name: string): Promise<unknown> => JSON.parse(await cloud.read((await named(cloud, name)).id))
const done = (shown: readonly unknown[]): number[] => shown.map((each) => z.object({ done: z.number() }).parse(each).done)
const requests = (cloud: FakeCloud, name: string): string[] => cloud.log.filter((each) => each.endsWith(` ${name}`)).map((each) => each.split(' ')[0] ?? '')

// The most requests of a kind at once.
function atOnce(cloud: FakeCloud, kind: string): () => number {
  let running = 0
  let most = 0
  cloud.before = async (request) => {
    if (request !== kind) return
    running += 1
    most = Math.max(most, running)
    await new Promise((resolve) => setTimeout(resolve, 1))
    running -= 1
  }
  return () => most
}

// ---- in parallel

test('tasks run a few at a time, all of them', async () => {
  let running = 0
  let most = 0
  const ran: number[] = []
  await inParallel([1, 2, 3, 4, 5], 2, async (item) => {
    running += 1
    most = Math.max(most, running)
    await Promise.resolve()
    ran.push(item)
    running -= 1
  })
  assert.equal(most, 2)
  assert.deepEqual(
    ran.toSorted((a, b) => a - b),
    [1, 2, 3, 4, 5]
  )
})

// ---- previews

test('previews go up under their ids, only those the cloud lacks', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 2)
  await made.cloud.create(`thumb-${uuid(0)}`, 'there already')
  await a.extras.send(doc, await made.cloud.list())
  assert.deepEqual(await namesIn(made.cloud), [`thumb-${uuid(0)}`, `thumb-${uuid(1)}`])
  assert.equal(await made.cloud.read((await named(made.cloud, `thumb-${uuid(1)}`)).id), png(1))
  assert.deepEqual(requests(made.cloud, `thumb-${uuid(0)}`), ['create'])
})

test('an empty preview, one that is not here and a spark without one send nothing', async () => {
  const made = world()
  const a = await join(made)
  const doc = await add(a, ['empty', 'lost', 'none'], (at) => (at < 2 ? png(at) : null))
  await a.kv.set({ [thumbKey(uuid(0))]: '' })
  await a.kv.remove(thumbKey(uuid(1)))
  await a.extras.send(doc, [])
  assert.deepEqual(made.cloud.log, [])
})

test('eight previews go up at once and twenty come down at once', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 25)
  const writes = atOnce(made.cloud, 'create')
  await a.extras.send(doc, [])
  assert.equal(writes(), 8)
  const reads = atOnce(made.cloud, 'read')
  const b = await join(made)
  assert.equal((await b.extras.missing(doc, await made.cloud.list())).size, 25)
  assert.equal(reads(), 20)
})

test('only the previews missing here come down; one that is no image, gone or not listed yet is left out', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 5)
  await a.extras.send(doc, [])
  await made.cloud.update((await named(made.cloud, `thumb-${uuid(1)}`)).id, 'data:text/html,<p>')
  const files = (await made.cloud.list()).filter((file) => file.name !== `thumb-${uuid(3)}`)
  await made.cloud.remove([(await named(made.cloud, `thumb-${uuid(2)}`)).id])
  const b = await join(made)
  await b.store.addThumbs(new Map([[uuid(4), png(4)]]))
  made.cloud.log.length = 0
  assert.deepEqual([...(await b.extras.missing(doc, files))], [[uuid(0), png(0)]])
  assert.equal(made.cloud.log.length, 3, 'neither the one here nor the one not listed is asked for')
})

test('a preview that fails to load is trouble', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 1)
  await a.extras.send(doc, [])
  const files = await made.cloud.list()
  made.cloud.isOffline = true
  await assert.rejects((await join(made)).extras.missing(doc, files), OfflineError)
})

test('a preview that was not listed yet comes with a later look', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 1)
  const b = await join(made)
  let writes = 0
  const addThumbs = b.store.addThumbs.bind(b.store)
  b.store.addThumbs = (thumbs) => {
    writes += 1
    return addThumbs(thumbs)
  }
  await b.extras.receive(doc, [])
  assert.equal(writes, 0, 'nothing to store')
  await a.extras.send(doc, [])
  await b.extras.receive(doc, await made.cloud.list())
  assert.equal(b.kv.data.get(thumbKey(uuid(0))), png(0))
})

// ---- progress

test('how far it is shows from ten previews on, and goes at the end', async () => {
  for (const [count, shown] of [
    [9, []],
    [
      10,
      [
        { done: 0, total: 10 },
        { done: 10, total: 10 }
      ]
    ]
  ] as const) {
    const made = world()
    const a = await join(made)
    await a.extras.send(await previews(a, count), [])
    assert.deepEqual(a.shown, shown)
    assert.equal(a.kv.data.has('syncProgress'), false)
    const b = await join(made)
    await b.extras.missing(a.store.doc, await made.cloud.list())
    assert.deepEqual(b.shown, shown, 'coming down too')
  }
})

test('how far it is shows at most every quarter second', async () => {
  for (const [step, expected] of [
    [100, [0, 3, 6, 9, 12]],
    [250, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]]
  ] as const) {
    const made = world()
    let time = 0
    const a = await browser(made, () => (time += step))
    await a.extras.send(await previews(a, 12), [])
    assert.deepEqual(done(a.shown), expected)
  }
})

test('how far it is goes also when a preview fails', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 12)
  made.cloud.isOffline = true
  await assert.rejects(a.extras.send(doc, []), OfflineError)
  assert.equal(a.shown.length, 1)
  assert.equal(a.kv.data.has('syncProgress'), false)
})

test('during the first sync the card stays, without a number while no previews move', async () => {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, 10)
  const few = await previews(await join(made), 1)
  const running = { done: 0, total: 0 }
  await a.extras.showing(async () => {
    assert.deepEqual(a.kv.data.get('syncProgress'), running, 'from the start')
    await a.extras.send(few, [])
    assert.deepEqual(a.shown, [running], 'a few previews need no number')
    await a.extras.send(doc, [])
    assert.deepEqual(a.kv.data.get('syncProgress'), running, 'not gone after the previews')
  })
  assert.deepEqual(a.shown, [running, { done: 0, total: 10 }, { done: 10, total: 10 }, running])
  assert.equal(a.kv.data.has('syncProgress'), false)
  await a.extras.send(doc, [])
  assert.equal(a.kv.data.has('syncProgress'), false, 'a later sync shows only its previews')
})

test('the card of the first sync goes also when the sync fails', async () => {
  const a = await join(world())
  await assert.rejects(
    a.extras.showing(() => Promise.reject(new OfflineError('x'))),
    OfflineError
  )
  assert.equal(a.kv.data.has('syncProgress'), false)
})

// ---- unused previews

test('an unused preview goes only when it was uploaded more than 30 days before the newest time in the cloud', async () => {
  const made = world()
  const a = await join(made)
  const doc = await add(a, ['a'], () => ICON)
  const upload = async (name: string, time: number): Promise<void> => {
    made.time = time
    await made.cloud.create(name, ICON)
  }
  await upload('thumb-unknown', 0)
  await upload('thumb-old', 999)
  await upload('thumb-month', 1000)
  await upload(`thumb-${uuid(0)}`, 1)
  await upload('state.json', 1)
  await upload('small-thumb-x', 1)
  await upload('newest', 1000 + 30 * DAY)
  made.time = 1000 + 90 * DAY // this browser's clock does not count
  await a.extras.clean(doc, await made.cloud.list())
  assert.deepEqual(await namesIn(made.cloud), ['newest', 'small-thumb-x', 'state.json', `thumb-${uuid(0)}`, 'thumb-month', 'thumb-unknown'])
})

// ---- icons

const setIcon = ({ kv }: Browser, site: string, src = ICON): Promise<void> => kv.set({ [`icon:https://${site}.example`]: { src, at: 1 } })
const iconOf = ({ kv }: Browser, site: string): unknown => kv.data.get(`icon:https://${site}.example`)
const swap = async (who: Browser, made: World, isDue = false): Promise<void> => who.extras.swap(who.store.doc, await made.cloud.list(), isDue)

// Two browsers with sparks a, b and c.
async function twoBrowsers(): Promise<{ made: World; a: Browser; b: Browser }> {
  const made = world()
  const [a, b] = [await join(made), await join(made)]
  for (const each of [a, b]) await add(each, ['a', 'b', 'c'])
  return { made, a, b }
}

test('icons reach the other browser, those of the sparks’ sites', async () => {
  const { made, a, b } = await twoBrowsers()
  await setIcon(a, 'a')
  await setIcon(a, 'elsewhere')
  await swap(a, made)
  assert.deepEqual(await json(made.cloud, 'icons.json'), { 'https://a.example': ICON })
  made.time = 5000
  await setIcon(b, 'b', OTHER)
  await swap(b, made)
  assert.deepEqual(iconOf(b, 'a'), { src: ICON, at: 5000 })
  assert.deepEqual(await json(made.cloud, 'icons.json'), { 'https://a.example': ICON, 'https://b.example': OTHER })
  await swap(a, made)
  assert.deepEqual(iconOf(a, 'b'), { src: OTHER, at: 5000 })
})

test('icons.json is read once after another browser changed it, and written only with icons it lacks', async () => {
  const { made, a, b } = await twoBrowsers()
  await setIcon(a, 'a')
  await swap(a, made)
  made.cloud.log.length = 0
  await swap(a, made, true)
  assert.deepEqual(requests(made.cloud, 'icons.json'), [], 'nothing new')
  await swap(b, made, true)
  await swap(b, made, true)
  assert.deepEqual(requests(made.cloud, 'icons.json'), ['read'])
  await setIcon(b, 'b')
  await swap(b, made, true)
  assert.deepEqual(requests(made.cloud, 'icons.json'), ['read', 'read', 'update'])
  made.cloud.log.length = 0
  await swap(a, made)
  await swap(a, made)
  assert.deepEqual(requests(made.cloud, 'icons.json'), ['read'], 'also when nothing changed here')
})

test('no icons here: no icons.json', async () => {
  const { made, a } = await twoBrowsers()
  await swap(a, made)
  assert.deepEqual(await namesIn(made.cloud), [])
})

test('with no file in the cloud yet, what is found here still waits for the minute', async () => {
  const { made, a } = await twoBrowsers()
  await swap(a, made)
  await setIcon(a, 'a')
  await check(a, 'a', 5, true)
  await swap(a, made)
  assert.deepEqual(await namesIn(made.cloud), [])
})

test('icons.json gone from the cloud is written again', async () => {
  const { made, a } = await twoBrowsers()
  await setIcon(a, 'a')
  await swap(a, made)
  await made.cloud.remove([(await named(made.cloud, 'icons.json')).id])
  await swap(a, made, true)
  assert.deepEqual(await json(made.cloud, 'icons.json'), { 'https://a.example': ICON })
})

test('icons.json that is no JSON counts as none, and so does what this browser cannot read of what it saw', async () => {
  const { made, a } = await twoBrowsers()
  await setIcon(a, 'a')
  await made.cloud.create('icons.json', 'garbage', { stamp: 'x' })
  await a.kv.set({ syncIcons: { stamp: 1, sites: 'none' } })
  await swap(a, made)
  assert.deepEqual(await json(made.cloud, 'icons.json'), { 'https://a.example': ICON })
  assert.notEqual((await named(made.cloud, 'icons.json')).props['stamp'], 'x')
})

test('icons.json or checks.json that fails to load is trouble', async () => {
  for (const name of ['icons.json', 'checks.json']) {
    const { made, a } = await twoBrowsers()
    await made.cloud.create(name, '{}', { stamp: 'x' })
    made.cloud.fails = (request) => (request === 'read' ? 'before' : null)
    await assert.rejects(swap(a, made), OfflineError)
  }
})

test('icons and checks found here without other changes go up at most once a minute, or at once with a change', async () => {
  const { made, a } = await twoBrowsers()
  const found = async (site: string, after: number, isDue = false): Promise<boolean> => {
    await setIcon(a, site)
    await a.kv.set({ [`check:https://${site}.example/`]: { at: after, offline: true } })
    made.time = after
    made.cloud.log.length = 0
    await swap(a, made, isDue)
    const writes = made.cloud.log.filter((each) => /^(create|update) /.test(each)).length
    assert.ok(writes === 0 || writes === 2, `${writes} writes`)
    return writes === 2
  }
  assert.equal(await found('a', 100_000), true, 'the first time')
  assert.equal(await found('b', 130_000), false)
  assert.equal(await found('b', 159_999), false, 'the looks in between do not count')
  assert.equal(await found('b', 160_000), true)
  assert.equal(await found('c', 160_001, true), true, 'with a change')
  await a.kv.set({ 'check:https://c.example/': { at: 200_000, offline: false } })
  made.time = 160_001 - 60_000 // the clock was put back
  made.cloud.log.length = 0
  await swap(a, made)
  assert.deepEqual(requests(made.cloud, 'checks.json'), ['read', 'update'])
})

test('after forget all is looked at again', async () => {
  const { made, a } = await twoBrowsers()
  await setIcon(a, 'a')
  await a.kv.set({ 'check:https://a.example/': { at: 1, offline: true } })
  await swap(a, made)
  await a.extras.forget()
  assert.equal(a.kv.data.has('syncIcons'), false)
  assert.equal(a.kv.data.has('syncChecks'), false)
  await a.kv.remove(['icon:https://a.example', 'check:https://a.example/'])
  await swap(a, made)
  assert.deepEqual(iconOf(a, 'a'), { src: ICON, at: 1000 })
  assert.deepEqual(a.kv.data.get('check:https://a.example/'), { at: 1, offline: true })
  await setIcon(a, 'b')
  await swap(a, made)
  assert.deepEqual(await json(made.cloud, 'icons.json'), { 'https://a.example': ICON }, 'not before a minute')
  await a.extras.forget()
  await swap(a, made)
  assert.deepEqual(await json(made.cloud, 'icons.json'), { 'https://a.example': ICON, 'https://b.example': ICON })
})

// ---- checks

const check = ({ kv }: Browser, site: string, at: number, offline: boolean): Promise<void> => kv.set({ [`check:https://${site}.example/`]: { at, offline } })
const checkOf = ({ kv }: Browser, site: string): unknown => kv.data.get(`check:https://${site}.example/`)

test('the newer check of each URL wins in every browser', async () => {
  const { made, a, b } = await twoBrowsers()
  await check(a, 'a', 5, true)
  await check(a, 'elsewhere', 5, true)
  await swap(a, made)
  assert.deepEqual(await json(made.cloud, 'checks.json'), { 'https://a.example/': { at: 5, offline: true } })
  await check(b, 'a', 3, false)
  await check(b, 'b', 9, false)
  await swap(b, made)
  assert.deepEqual(checkOf(b, 'a'), { at: 5, offline: true })
  await swap(a, made)
  assert.deepEqual(checkOf(a, 'b'), { at: 9, offline: false })
  await check(a, 'a', 7, false)
  await swap(a, made, true)
  await swap(b, made, true)
  assert.deepEqual(checkOf(b, 'a'), { at: 7, offline: false })
})

test('checks.json is written only with a check newer than it holds, and read once after a change', async () => {
  const { made, a, b } = await twoBrowsers()
  await check(a, 'a', 5, true)
  await swap(a, made)
  made.cloud.log.length = 0
  await swap(b, made, true)
  await swap(b, made, true)
  assert.deepEqual(requests(made.cloud, 'checks.json'), ['read'])
  await check(b, 'a', 5, true)
  await swap(b, made, true)
  assert.deepEqual(requests(made.cloud, 'checks.json'), ['read'], 'as old stays here')
  await check(b, 'b', 2, false)
  await swap(b, made, true)
  assert.deepEqual(requests(made.cloud, 'checks.json'), ['read', 'read', 'update'])
  assert.deepEqual(await json(made.cloud, 'checks.json'), {
    'https://a.example/': { at: 5, offline: true },
    'https://b.example/': { at: 2, offline: false }
  })
  made.cloud.log.length = 0
  await swap(a, made)
  assert.deepEqual(requests(made.cloud, 'checks.json'), ['read'], 'also when nothing changed here')
})

// The clock was put back.
test('an older check here does not replace the newer one in the cloud when another check goes up', async () => {
  const { made, a } = await twoBrowsers()
  await check(a, 'a', 5, true)
  await swap(a, made)
  await check(a, 'a', 1, false)
  await check(a, 'b', 9, false)
  await swap(a, made, true)
  assert.deepEqual(await json(made.cloud, 'checks.json'), {
    'https://a.example/': { at: 5, offline: true },
    'https://b.example/': { at: 9, offline: false }
  })
})

test('checks.json gone from the cloud is written again, and one that is no JSON counts as none', async () => {
  const { made, a } = await twoBrowsers()
  await check(a, 'a', 5, true)
  await made.cloud.create('checks.json', 'garbage', { stamp: 'x' })
  await a.kv.set({ syncChecks: { stamp: 1, at: 'never' } })
  await swap(a, made)
  assert.deepEqual(await json(made.cloud, 'checks.json'), { 'https://a.example/': { at: 5, offline: true } })
  await made.cloud.remove([(await named(made.cloud, 'checks.json')).id])
  await swap(a, made, true)
  assert.deepEqual(await json(made.cloud, 'checks.json'), { 'https://a.example/': { at: 5, offline: true } })
})

// ---- backups

const backupSchema = z.object({
  sparks: z.array(z.object({ thumb: z.string() })),
  icons: z.record(z.string(), z.string()),
  checks: z.record(z.string(), z.object({ at: z.number(), offline: z.boolean() }))
})
const opened = async (blob: Blob): Promise<z.infer<typeof backupSchema>> => backupSchema.parse(JSON.parse(await blob.text()))

// A browser whose previews, icon and check are in the cloud.
async function uploaded(count: number): Promise<{ made: World; a: Browser }> {
  const made = world()
  const a = await join(made)
  const doc = await previews(a, count)
  await setIcon(a, 's0')
  await check(a, 's0', 5, true)
  await a.extras.send(doc, [])
  await swap(a, made)
  return { made, a }
}
const held = { icons: { 'https://s0.example': ICON }, checks: { 'https://s0.example/': { at: 5, offline: true } } }

test('a backup of here holds previews, icons and checks', async () => {
  const { a } = await uploaded(2)
  const blob = await a.extras.backup(a.store.doc)
  assert.equal(blob.type, 'application/json')
  const backup = await opened(blob)
  assert.deepEqual(
    backup.sparks.map((spark) => spark.thumb),
    [png(0), png(1)]
  )
  assert.deepEqual({ icons: backup.icons, checks: backup.checks }, held)
})

test('a backup of the cloud takes them from there, without progress, leaving out what is no image', async () => {
  const { made, a } = await uploaded(12)
  await made.cloud.update((await named(made.cloud, `thumb-${uuid(1)}`)).id, 'text')
  const b = await join(made)
  const backup = await opened(await b.extras.backupOf(a.store.doc, await made.cloud.list()))
  assert.deepEqual(
    backup.sparks.slice(0, 3).map((spark) => spark.thumb),
    [png(0), '', png(2)]
  )
  assert.deepEqual({ icons: backup.icons, checks: backup.checks }, held)
  assert.deepEqual(b.shown, [])
})

test('a backup of exactly 1 GB is made; one byte more is refused', async () => {
  const { made, a } = await uploaded(1)
  const gigabyte = LIMITS.backupBytes
  assert.equal(gigabyte, 1_073_741_824)
  const { size } = await a.extras.backup(a.store.doc)
  const files = await made.cloud.list()
  try {
    Object.assign(LIMITS, { backupBytes: size })
    assert.equal((await a.extras.backup(a.store.doc)).size, size)
    Object.assign(LIMITS, { backupBytes: size - 1 })
    const refused = (error: unknown): boolean => error instanceof LimitError && error.message === 'The backup would be larger than 1 GB'
    await assert.rejects(a.extras.backup(a.store.doc), refused)
    await assert.rejects(a.extras.backupOf(a.store.doc, files), refused)
  } finally {
    Object.assign(LIMITS, { backupBytes: gigabyte })
  }
})
