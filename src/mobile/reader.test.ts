import assert from 'node:assert/strict'
import { test } from 'vitest'

import { OfflineError, SignInError } from '../drive.ts'
import type { DriveFile } from '../drive.ts'
import { SparkId, ThumbId } from '../model.ts'
import { encode, syncFileName } from '../sync/cloudfiles.ts'
import type { Part } from '../sync/cloudfiles.ts'
import type { State, Value } from '../sync/state.ts'
import type { ReadOnlyDrive } from './clouds.ts'
import { Copy } from './copy.ts'
import type { Shelf } from './copy.ts'
import { Reader } from './reader.ts'

const IMAGE = 'data:image/png;base64,AAAA'
const ICON = 'data:image/png;base64,BBBB'
const SMALL = 'data:image/webp;base64,CCCC'
const id = (name: string): ThumbId => ThumbId.parse(name)
const spark = (at: number): SparkId => SparkId.parse(at)

class MemoryShelf implements Shelf {
  readonly data = new Map<string, unknown>()
  get(key: string): Promise<unknown> {
    return Promise.resolve(this.data.get(key))
  }
  set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value))
    return Promise.resolve()
  }
  keys(): Promise<string[]> {
    return Promise.resolve([...this.data.keys()])
  }
  remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.data.delete(key)
    return Promise.resolve()
  }
}

class Cloud implements ReadOnlyDrive {
  files: (DriveFile & { content: string })[] = []
  reads: string[] = []
  fails: Error | null = null
  failing = new Map<string, Error>() // by the file's id
  put(name: string, content: string, props: Record<string, string> = {}, fileId = name, changed = 0): void {
    this.files = [...this.files.filter((file) => file.id !== fileId), { id: fileId, name, content, props, changed }]
  }
  synced(titles: string[], version = '1', thumb: string | null = null): void {
    const sparks = titles.map((title, at) => ({ id: at, title, url: `https://${title}.example/x`, labels: [], thumb }))
    this.put('state.json', JSON.stringify({ version: 1, doc: { sparks, views: [], prefs: {} } }), { version })
  }
  // Sparks 0, 1, … with these previews.
  withPreviews(...thumbs: string[]): void {
    const sparks = thumbs.map((thumb, at) => ({ id: at, title: thumb, url: `https://${thumb}.example/x`, labels: [], thumb }))
    this.put('state.json', JSON.stringify({ version: 1, doc: { sparks, views: [], prefs: {} } }), { version: '1' })
    for (const thumb of thumbs) this.put(`thumb-${thumb}`, IMAGE)
  }
  list(): Promise<DriveFile[]> {
    return Promise.resolve(this.files.map(({ id: fileId, name, props, changed }) => ({ id: fileId, name, props, changed })))
  }
  read(fileId: string): Promise<string> {
    this.reads.push(fileId)
    const error = this.fails ?? this.failing.get(fileId)
    if (error) return Promise.reject(error)
    return Promise.resolve(this.files.find((file) => file.id === fileId)?.content ?? assert.fail(`no file ${fileId}`))
  }
  email(): Promise<string> {
    return Promise.resolve('')
  }
}

function setUp(): { cloud: Cloud; shelf: MemoryShelf; reader: Reader; time: { now: number } } {
  const cloud = new Cloud()
  const shelf = new MemoryShelf()
  const time = { now: 5 }
  return { cloud, shelf, time, reader: new Reader(cloud, new Copy(shelf), () => time.now) }
}
const titles = (synced: { doc: { sparks: { title: string }[] } } | null): string[] | undefined => synced?.doc.sparks.map((spark) => spark.title)

test('what the cloud has is shown, and then on the phone', async () => {
  const { cloud, shelf, reader } = setUp()
  assert.equal(await reader.kept(), null)
  cloud.synced(['a', 'b'])
  cloud.put('icons.json', JSON.stringify({ 'https://a.example': ICON, 'https://other.example': ICON, 'https://b.example': 'no image' }), { stamp: 's' })
  const first = await reader.refresh()
  assert.deepEqual(titles(first), ['a', 'b'])
  assert.deepEqual([...(first?.icons ?? [])], [['https://a.example', ICON]])
  assert.equal(first?.at, 5)
  const again = await new Reader(new Cloud(), new Copy(shelf)).kept()
  assert.deepEqual(again, first)
})

test('unchanged files are not read again; changed ones are', async () => {
  const { cloud, reader, time } = setUp()
  cloud.synced(['a'])
  cloud.put('icons.json', '{}', { stamp: 's' })
  await reader.refresh()
  assert.deepEqual(cloud.reads, ['state.json', 'icons.json'])
  time.now = 9
  assert.equal((await reader.refresh())?.at, 9)
  assert.equal((await reader.kept())?.at, 9)
  assert.equal(cloud.reads.length, 2)
  cloud.synced(['b'], '2')
  cloud.put('icons.json', JSON.stringify({ 'https://b.example': ICON }), { stamp: 's2' })
  const next = await reader.refresh()
  assert.deepEqual(titles(next), ['b'])
  assert.equal(next?.icons.size, 1)
  assert.equal(cloud.reads.length, 4)
})

test('another file with the same stamp, or one without a stamp, is read', async () => {
  const { cloud, reader } = setUp()
  cloud.synced(['a'])
  await reader.refresh()
  cloud.files = cloud.files.map((file) => ({ ...file, id: 'new' }))
  await reader.refresh()
  assert.deepEqual(cloud.reads, ['state.json', 'new'])
  cloud.files = cloud.files.map((file) => ({ ...file, props: {} }))
  await reader.refresh()
  await reader.refresh()
  assert.equal(cloud.reads.length, 4)
  cloud.put('icons.json', '{}')
  cloud.reads = []
  await reader.refresh()
  await reader.refresh()
  assert.equal(cloud.reads.filter((name) => name === 'icons.json').length, 2)
})

test('of two files called the same, the first counts', async () => {
  const { cloud, reader } = setUp()
  cloud.synced(['a'])
  cloud.put('state.json', '{', {}, 'second')
  assert.deepEqual(titles(await reader.refresh()), ['a'])
})

test('nothing synced any more: the copy goes too', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.synced(['a'], '1', 't')
  cloud.put('thumb-t', IMAGE)
  await reader.refresh()
  await reader.preview(id('t'))
  assert.ok(shelf.data.size)
  cloud.files = []
  assert.equal(await reader.refresh(), null)
  assert.equal(shelf.data.size, 0)
})

test('a state that cannot be read fails, and the copy stays', async () => {
  const { cloud, reader } = setUp()
  cloud.synced(['a'])
  await reader.refresh()
  for (const broken of ['{', '{"version":1}', '[]']) {
    cloud.put('state.json', broken, { version: '2' })
    await assert.rejects(reader.refresh())
    assert.deepEqual(titles(await reader.kept()), ['a'])
  }
})

test('icons that cannot be read are no reason to show no sparks: those before stay', async () => {
  const { cloud, reader } = setUp()
  cloud.synced(['a'])
  cloud.put('icons.json', JSON.stringify({ 'https://a.example': ICON }), { stamp: 's' })
  await reader.refresh()
  for (const [at, broken] of ['{', '3', 'null'].entries()) {
    cloud.put('icons.json', broken, { stamp: `broken${at}` })
    assert.equal((await reader.refresh())?.icons.size, 1)
  }
  cloud.files = cloud.files.filter((file) => file.name !== 'icons.json')
  assert.equal((await reader.refresh())?.icons.size, 1)
})

test('a preview comes from the cloud once, then from the phone', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.synced(['a'], '1', 't')
  cloud.put('thumb-t', IMAGE)
  cloud.put('thumb-bad', 'data:text/html,x')
  assert.equal(await reader.preview(id('t')), '') // the cloud's files aren't known yet
  await reader.refresh()
  cloud.reads = []
  assert.equal(await reader.preview(id('t')), IMAGE)
  assert.equal(await reader.preview(id('t')), IMAGE)
  assert.deepEqual(cloud.reads, ['thumb-t'])
  assert.equal(await new Reader(new Cloud(), new Copy(shelf)).preview(id('t')), IMAGE)
  assert.equal(await reader.preview(id('bad')), '')
  assert.equal(shelf.data.has('preview:bad'), false)
  assert.equal(await reader.preview(id('gone')), '')
})

test('what the phone has of a preview, without asking the cloud', async () => {
  const { cloud, shelf, reader } = setUp()
  assert.equal(await reader.keptPreview(id('t')), '')
  shelf.data.set('preview:t', IMAGE)
  assert.equal(await reader.keptPreview(id('t')), IMAGE)
  assert.deepEqual(cloud.reads, [])
  shelf.get = () => Promise.reject(new Error('no storage'))
  assert.equal(await reader.keptPreview(id('t')), '')
})

test('a preview the phone has no room for is shown all the same', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.synced(['a'], '1', 't')
  cloud.put('thumb-t', IMAGE)
  await reader.refresh()
  shelf.set = () => Promise.reject(new Error('full'))
  assert.equal(await reader.preview(id('t')), IMAGE)
})

test('previews no spark uses any more leave the phone, and nothing else does', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.synced(['a'], '1', 't')
  cloud.put('icons.json', '{}', { stamp: 's' })
  for (const name of ['preview:t', 'preview:old', 'preview:']) shelf.data.set(name, IMAGE)
  await reader.refresh()
  assert.deepEqual([...shelf.data.keys()].toSorted(), ['icons', 'preview:t', 'state'])
})

test('anything else on the shelf counts as nothing', async () => {
  const { shelf, reader } = setUp()
  shelf.data.set('state', { doc: 3 })
  shelf.data.set('preview:t', 'data:text/html,x')
  shelf.data.set('preview:n', 3)
  assert.equal(await reader.kept(), null)
  assert.equal(await reader.preview(id('t')), '')
  assert.equal(await reader.preview(id('n')), '')
})

// ---- Sync's own files, two for each browser ----

const ONE = '11111111-1111-4111-8111-111111111111'
const TWO = '22222222-2222-4222-8222-222222222222'
const nameOf = (client: string, part: Part): string => syncFileName(client, part)
// Sparks by id, each with these fields, all changed at that time by that browser.
const stateOf = (client: string, time: number, sparks: Readonly<Record<number, Record<string, Value>>>): State =>
  new Map(
    Object.entries(sparks).map(([at, fields]) => [
      `s${at}`,
      new Map(Object.entries(fields).map(([prop, value]) => [prop, { value, at: { time, by: client } }]))
    ])
  )
const named = (title: string): Record<string, Value> => ({ title, url: `https://${title}.example/x` })
// One browser's file in the cloud, and when the cloud got it.
async function putSync(cloud: Cloud, client: string, part: Part, state: State, version: string, changed = 0): Promise<void> {
  cloud.put(nameOf(client, part), await encode(state, client), version ? { version } : {}, nameOf(client, part), changed)
}
// Two browsers: the first with both its files, the second with one.
async function threeSyncFiles(cloud: Cloud): Promise<void> {
  await putSync(cloud, ONE, 'all', stateOf(ONE, 1, { 1: named('a'), 2: named('b') }), 'v1', 10)
  await putSync(cloud, ONE, 'new', stateOf(ONE, 2, { 2: { title: 'b2' } }), 'v1', 20)
  await putSync(cloud, TWO, 'all', stateOf(TWO, 3, { 1: { title: 'a2' }, 3: named('c') }), 'v1', 30)
}
const everySyncFile = [nameOf(ONE, 'all'), nameOf(ONE, 'new'), nameOf(TWO, 'all')]

test('one browser with both files: its changes since count', async () => {
  const { cloud, shelf, reader } = setUp()
  await putSync(cloud, ONE, 'new', stateOf(ONE, 2, { 2: { title: 'b2' } }), 'v1')
  await putSync(cloud, ONE, 'all', stateOf(ONE, 1, { 1: named('a'), 2: named('b') }), 'v1')
  const synced = await reader.refresh()
  assert.deepEqual(titles(synced), ['a', 'b2'])
  assert.equal(synced?.at, 5)
  assert.deepEqual(await new Reader(new Cloud(), new Copy(shelf)).kept(), synced)
})

test('two browsers: what each changed last is shown, whatever state.json says', async () => {
  const { cloud, reader } = setUp()
  cloud.synced(['old'])
  await threeSyncFiles(cloud)
  assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
  assert.deepEqual(cloud.reads.toSorted(), everySyncFile)
})

test('all sync files are read at the same time', async () => {
  const { cloud, reader } = setUp()
  await threeSyncFiles(cloud)
  const read = cloud.read.bind(cloud)
  let waiting = 0
  let go = (): void => undefined
  const all = new Promise<void>((resolve) => (go = resolve))
  cloud.read = async (fileId) => {
    waiting += 1
    if (waiting === 3) go()
    await all
    return read(fileId)
  }
  assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
})

test('of the sync files only a changed one is read again, also after the page was closed', async () => {
  const { cloud, shelf, reader, time } = setUp()
  await threeSyncFiles(cloud)
  await reader.refresh()
  cloud.reads = []
  time.now = 9
  cloud.files = cloud.files.toReversed() // the cloud lists them in any order
  const same = await reader.refresh()
  assert.deepEqual(titles(same), ['a2', 'b2', 'c'])
  assert.equal(same?.at, 9)
  assert.deepEqual(cloud.reads, [])
  await putSync(cloud, ONE, 'new', stateOf(ONE, 4, { 2: { title: 'b3' } }), 'v2', 40)
  const later = new Reader(cloud, new Copy(shelf), () => 11)
  const next = await later.refresh()
  assert.deepEqual(titles(next), ['a2', 'b3', 'c'])
  assert.equal(next?.at, 11)
  assert.deepEqual(cloud.reads, [nameOf(ONE, 'new')])
  await later.refresh()
  assert.equal(cloud.reads.length, 1)
})

test('nothing changed: the kept sync files are not even looked at', async () => {
  const { cloud, shelf, reader } = setUp()
  await threeSyncFiles(cloud)
  const get = shelf.get.bind(shelf)
  let looks = 0
  shelf.get = (key) => {
    if (key.startsWith('sync:')) looks += 1
    return get(key)
  }
  await reader.refresh()
  await reader.refresh()
  assert.equal(looks, 3)
  await putSync(cloud, ONE, 'new', stateOf(ONE, 4, { 2: { title: 'b3' } }), 'v2')
  await reader.refresh()
  await reader.refresh()
  assert.equal(looks, 6)
})

test('a sync file without a version is read each time, the others are not', async () => {
  const { cloud, reader } = setUp()
  await threeSyncFiles(cloud)
  await putSync(cloud, TWO, 'all', stateOf(TWO, 3, { 3: named('c') }), '')
  await reader.refresh()
  cloud.reads = []
  await reader.refresh()
  assert.deepEqual(cloud.reads, [nameOf(TWO, 'all')])
})

test('a sync file that is gone leaves the phone, and so does what only it said', async () => {
  const { cloud, shelf, reader } = setUp()
  await threeSyncFiles(cloud)
  await reader.refresh()
  assert.deepEqual([...shelf.data.keys()].toSorted(), ['state', ...everySyncFile.map((name) => `sync:${name}`)])
  assert.partialDeepStrictEqual(shelf.data.get('state'), { file: 'sync', stamp: everySyncFile.map((name) => `${name} v1`).join() })
  cloud.files = cloud.files.filter(({ name }) => name !== nameOf(TWO, 'all'))
  assert.deepEqual(titles(await reader.refresh()), ['a', 'b2'])
  assert.deepEqual([...shelf.data.keys()].toSorted(), ['state', `sync:${nameOf(ONE, 'all')}`, `sync:${nameOf(ONE, 'new')}`])
})

test('a half, broken, newer or missing sync file: what was in it before counts, and it is read again next time', async () => {
  const newer = btoa('{"format":"2099-01-01","by":"x"}')
  const whole = await encode(stateOf(TWO, 5, { 1: { title: 'a3' } }), TWO)
  for (const broken of [whole.slice(0, whole.length / 2), '', '{', newer, null]) {
    const { cloud, reader } = setUp()
    await threeSyncFiles(cloud)
    await reader.refresh()
    const name = nameOf(TWO, 'all')
    cloud.put(name, broken ?? '', { version: 'v2' })
    if (broken === null) cloud.failing.set(name, new Error('404'))
    cloud.reads = []
    assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
    assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
    assert.deepEqual(cloud.reads, [name, name])
    cloud.failing.clear()
    cloud.put(name, whole, { version: 'v2' })
    assert.deepEqual(titles(await reader.refresh()), ['a3', 'b2'])
    assert.equal(cloud.reads.length, 3)
  }
})

test('a sync file that never could be read is left out, until it can', async () => {
  const { cloud, reader } = setUp()
  await threeSyncFiles(cloud)
  const good = cloud.files
  cloud.put(nameOf(TWO, 'all'), 'half', { version: 'v1' })
  assert.deepEqual(titles(await reader.refresh()), ['a', 'b2'])
  cloud.files = good
  assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
})

test('no sync file can be read: that fails, and the copy stays', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.synced(['a'])
  await reader.refresh()
  cloud.put(nameOf(ONE, 'all'), 'half', { version: 'v1' })
  await assert.rejects(reader.refresh(), /None of the sync files can be read/)
  assert.deepEqual(titles(await new Reader(new Cloud(), new Copy(shelf)).kept()), ['a'])
})

test('no connection or no sign-in while reading a sync file: the refresh says so', async () => {
  for (const error of [new OfflineError('429'), new SignInError('ran out')]) {
    const { cloud, reader } = setUp()
    await threeSyncFiles(cloud)
    cloud.failing.set(nameOf(ONE, 'new'), error)
    await assert.rejects(reader.refresh(), error)
  }
})

test('a kept sync file that is broken is read again', async () => {
  const { cloud, shelf, reader } = setUp()
  await threeSyncFiles(cloud)
  await reader.refresh()
  const name = nameOf(ONE, 'all')
  shelf.data.set(`sync:${name}`, { file: name, stamp: 'v1', content: 'half' })
  shelf.data.set(`sync:${nameOf(TWO, 'all')}`, 'nothing of ours')
  shelf.data.delete('state')
  cloud.reads = []
  assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
  assert.deepEqual(cloud.reads.toSorted(), [name, nameOf(TWO, 'all')])
})

test('sync files the phone has no room for are shown all the same', async () => {
  const { cloud, shelf, reader } = setUp()
  await threeSyncFiles(cloud)
  const set = shelf.set.bind(shelf)
  shelf.set = (key, value) => (key.startsWith('sync:') ? Promise.reject(new Error('full')) : set(key, value))
  assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
})

test('an older FireDial wrote last: its state.json counts, until a newer one has taken it in', async () => {
  const { cloud, reader } = setUp()
  await threeSyncFiles(cloud) // the last one at 30
  const older = JSON.stringify({ version: 1, doc: { sparks: [{ id: 7, title: 'theirs', url: 'https://t.example/', labels: [], thumb: null }] } })
  const shownWith = async (changed: number, props: Record<string, string>): Promise<string[] | undefined> => {
    cloud.put('state.json', older, { version: '2', ...props }, 'state.json', changed)
    return titles(await reader.refresh())
  }
  assert.deepEqual(await shownWith(31, {}), ['theirs'])
  assert.deepEqual(await shownWith(30, {}), ['a2', 'b2', 'c'])
  assert.deepEqual(await shownWith(25, {}), ['a2', 'b2', 'c'])
  assert.deepEqual(await shownWith(31, { mark: '2' }), ['a2', 'b2', 'c'])
})

test('a mark left from before an older FireDial wrote says nothing, nor do a missing mark and version', async () => {
  const { cloud, reader } = setUp()
  await threeSyncFiles(cloud) // the last one at 30
  cloud.synced(['theirs'])
  const content = cloud.files.find(({ name }) => name === 'state.json')?.content ?? ''
  for (const props of [{ version: '3', mark: '2' }, { mark: '2' }, {}]) {
    cloud.put('state.json', content, props, 'state.json', 31)
    assert.deepEqual(titles(await reader.refresh()), ['theirs'])
    cloud.put('state.json', content, props, 'state.json', 29)
    assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
  }
})

test('without any sync file, state.json counts also with a mark', async () => {
  const { cloud, reader } = setUp()
  cloud.synced(['a'])
  cloud.files = cloud.files.map((file) => ({ ...file, props: { version: '1', mark: '1' } }))
  cloud.put('sync-notes', 'no file of sync')
  assert.deepEqual(titles(await reader.refresh()), ['a'])
})

test("a copy from before sync's own files still opens, and goes on from there", async () => {
  const { cloud, shelf, reader } = setUp()
  const sparks = [{ id: 0, title: 'kept', url: 'https://kept.example/x', labels: [], thumb: null }]
  shelf.data.set('state', { file: 'state.json', stamp: '1', doc: { sparks, views: [], prefs: {} }, at: 3 })
  shelf.data.set('icons', { file: 'icons.json', stamp: 's', icons: { 'https://kept.example': ICON } })
  const kept = await reader.kept()
  assert.deepEqual(titles(kept), ['kept'])
  assert.deepEqual([kept?.at, kept?.icons.size], [3, 1])
  cloud.synced(['new'])
  assert.deepEqual(titles(await reader.refresh()), ['kept'], 'the same version: not read')
  await threeSyncFiles(cloud)
  assert.deepEqual(titles(await reader.refresh()), ['a2', 'b2', 'c'])
})

// ---- Small previews, those of some 20 sparks to a file ----

const previewsOn = (shelf: MemoryShelf): [string, unknown][] =>
  [...shelf.data].filter(([key]) => key.startsWith('preview:')).toSorted(([a], [b]) => a.localeCompare(b))

test('one file brings the small previews of all its sparks to the phone, and is read once', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.withPreviews('a', 'b', 'c', 'd', 'e')
  cloud.put('small-0.json', JSON.stringify({ a: SMALL, b: SMALL, c: 'data:text/html,x', d: 3, gone: SMALL, '': SMALL }))
  await reader.refresh()
  cloud.reads = []
  assert.equal(reader.isReadingSmall(spark(0)), false)
  assert.deepEqual(
    [0, 24, 25].map((at) => reader.hasSmall(spark(at))),
    [true, true, false]
  )
  const both = [reader.readSmall(spark(0), id('a')), reader.readSmall(spark(24), id('b'))]
  assert.deepEqual(
    [0, 24, 25].map((at) => reader.isReadingSmall(spark(at))),
    [true, true, false]
  )
  await Promise.all(both)
  assert.equal(reader.isReadingSmall(spark(0)), false)
  assert.deepEqual(previewsOn(shelf), [
    ['preview:a', SMALL],
    ['preview:b', SMALL]
  ])
  assert.equal(reader.hasSmall(spark(0)), false)
  assert.equal(await reader.preview(id('a')), SMALL)
  await reader.readSmall(spark(2), id('c')) // it wasn't in there
  assert.deepEqual(cloud.reads, ['small-0.json'])
  assert.equal(await reader.preview(id('c')), IMAGE)
})

test('a preview the phone has stays, and no file is read for it', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.withPreviews('a', 'b')
  cloud.put('small-0.json', JSON.stringify({ a: SMALL, b: SMALL }))
  await reader.refresh()
  await reader.preview(id('a'))
  cloud.reads = []
  await reader.readSmall(spark(0), id('a'))
  assert.deepEqual(cloud.reads, [])
  await reader.readSmall(spark(1), id('b'))
  assert.deepEqual(cloud.reads, ['small-0.json'])
  assert.deepEqual(previewsOn(shelf), [
    ['preview:a', IMAGE],
    ['preview:b', SMALL]
  ])
})

test('no file of small previews, or one that cannot be read: nothing comes, and it is not asked again', async () => {
  for (const broken of [null, '{', 'null', '3', '[]', '"text"']) {
    const { cloud, shelf, reader } = setUp()
    cloud.withPreviews('a')
    if (broken !== null) cloud.put('small-0.json', broken)
    await reader.refresh()
    cloud.reads = []
    await reader.readSmall(spark(0), id('a'))
    await reader.readSmall(spark(0), id('a'))
    assert.deepEqual(cloud.reads, broken === null ? [] : ['small-0.json'])
    assert.deepEqual(previewsOn(shelf), [])
  }
})

test('without a connection, the file is asked again; without a sign-in, after the next refresh; after any other failure not', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.withPreviews('a')
  cloud.put('small-0.json', JSON.stringify({ a: SMALL }))
  await reader.refresh()
  cloud.reads = []
  for (const error of [new OfflineError('429'), new SignInError('ran out')]) {
    assert.equal(reader.hasSmall(spark(0)), true)
    cloud.fails = error
    await assert.rejects(reader.readSmall(spark(0), id('a')), error)
    assert.equal(reader.isReadingSmall(spark(0)), false)
  }
  assert.equal(reader.hasSmall(spark(0)), false)
  cloud.fails = null
  await reader.refresh()
  cloud.fails = new Error('404')
  await reader.readSmall(spark(0), id('a'))
  cloud.fails = null
  await reader.readSmall(spark(0), id('a'))
  assert.equal(cloud.reads.length, 3)
  assert.deepEqual(previewsOn(shelf), [])
})

test('small previews the phone has no room for are no failure', async () => {
  const { cloud, shelf, reader } = setUp()
  cloud.withPreviews('a')
  cloud.put('small-0.json', JSON.stringify({ a: SMALL }))
  await reader.refresh()
  shelf.set = () => Promise.reject(new Error('full'))
  await reader.readSmall(spark(0), id('a'))
  assert.equal(await reader.preview(id('a')), IMAGE)
})

test("the new files of small previews go before an older FireDial's, and each is found by its group", async () => {
  const { cloud, reader } = setUp()
  cloud.withPreviews(...Array.from({ length: 30 }, (_, at) => `t${at}`)) // groups: 0 to 13, 14 to 22, 23 to 29
  cloud.put('small-0.json', JSON.stringify({ t0: SMALL, t23: SMALL }))
  cloud.put('previews-0.json', JSON.stringify({ t0: SMALL }))
  cloud.put('previews-14.json', JSON.stringify({ t22: SMALL }))
  assert.equal(reader.smallFile(spark(0)), 'small-0.json')
  await reader.refresh()
  assert.deepEqual(
    [0, 13, 14, 22, 23, 24, 25].map((at) => reader.smallFile(spark(at))),
    ['previews-0.json', 'previews-0.json', 'previews-14.json', 'previews-14.json', 'small-0.json', 'small-0.json', 'small-1.json']
  )
  cloud.reads = []
  await reader.readSmall(spark(22), id('t22'))
  await reader.readSmall(spark(23), id('t23'))
  assert.deepEqual(cloud.reads, ['previews-14.json', 'small-0.json'])
  assert.deepEqual([await reader.keptPreview(id('t22')), await reader.keptPreview(id('t23'))], [SMALL, SMALL])
  assert.equal(reader.hasSmall(spark(14)), false)
  assert.equal(reader.hasSmall(spark(0)), true)
  assert.equal(reader.hasSmall(spark(25)), false)
  assert.equal(await reader.preview(id('t14')), IMAGE, 'in neither: the full one')
})
