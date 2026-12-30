import assert from 'node:assert/strict'
import { test } from 'vitest'

import { OfflineError, SignInError } from '../drive.ts'
import type { DriveFile } from '../drive.ts'
import { SparkId, ThumbId } from '../model.ts'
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
  put(name: string, content: string, props: Record<string, string> = {}, fileId = name): void {
    this.files = [...this.files.filter((file) => file.id !== fileId), { id: fileId, name, content, props }]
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
    return Promise.resolve(this.files.map(({ id: fileId, name, props }) => ({ id: fileId, name, props })))
  }
  read(fileId: string): Promise<string> {
    this.reads.push(fileId)
    if (this.fails) return Promise.reject(this.fails)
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

// ---- Small previews, 25 sparks to a file ----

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
