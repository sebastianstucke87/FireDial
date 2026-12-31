// state.json's versions against a made-up cloud: who wrote each one, and what it started from.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { DriveFile } from '../drive.ts'
import { allocSpark, allocView, emptyDoc, SparkUrl, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { docItems } from '../store.ts'
import { FakeCloud, memory } from './fakecloud.ts'
import { bodyOf, Versions } from './versions.ts'

const NOW = 1_798_000_000_000

function docOf(...titles: string[]): Doc {
  const doc = emptyDoc()
  for (const title of titles) allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null })
  return doc
}
const byNewer = (number: number, mark: number, ...titles: string[]): string => bodyOf(number, 'Firefox', NOW, mark, docItems(docOf(...titles)))
const byOlder = (number: number, doc: Doc): string => JSON.stringify({ version: number, device: 'Chrome', savedAt: NOW, doc: docItems(doc) })

// state.json with these contents, one after the other, a second between them.
async function written(contents: readonly string[], options: { wholeSeconds?: boolean; keeps?: number; from?: number } = {}) {
  const { from = NOW, ...rest } = options
  let now = from - 1000
  const cloud = new FakeCloud({ now: () => (now += 1000), ...rest })
  const [first = '', ...others] = contents
  const { id } = await cloud.create('state.json', first)
  for (const content of others) await cloud.update(id, content)
  cloud.log.length = 0
  const kv = memory()
  const file = async (): Promise<DriveFile> => (await cloud.find(id)) ?? assert.fail('no file')
  return { cloud, kv, id, file, open: async () => Versions.of(cloud, kv, await file()) }
}
const count = (cloud: FakeCloud, request: string): number => cloud.log.filter((line) => line === `${request} state.json`).length
const titlesOf = (stored: Record<string, unknown> | undefined): string[] => {
  const sparks = stored?.['sparks']
  assert.ok(Array.isArray(sparks))
  return sparks.map((spark: unknown) => /"title":"(\w+)"/.exec(JSON.stringify(spark))?.[1] ?? '')
}

test('the start of a version tells its number and the mark; one without a mark is by an older FireDial', async () => {
  const { open } = await written([byNewer(12, 345, 'a'), byOlder(13, docOf('a'))])
  const versions = await open()
  assert.deepEqual(versions.withNumber(12), [{ id: 'rev-1', order: NOW, at: NOW, number: 12, mark: 345 }])
  assert.deepEqual(versions.newest, { id: 'rev-2', order: NOW + 1000, at: NOW + 1000, number: 13, mark: null })
  assert.deepEqual(versions.writtenByOld(0), [versions.newest])
  assert.deepEqual(versions.writtenByOld(NOW + 1000), [], 'only those after it')
  assert.equal(versions.oldestOrder, NOW)
})

test('what is no state.json of FireDial has the number 0', async () => {
  const { open } = await written(['{"savedAt":1,"was":{"version":7}}'])
  assert.equal((await open()).newest?.number, 0)
})

test('who wrote a version is read once, and only its start; it is kept in syncVersions', async () => {
  const { cloud, kv, id, open } = await written([byNewer(12, 345, 'a'), byOlder(13, docOf('a'))])
  await open()
  assert.equal(count(cloud, 'readHead'), 2)
  assert.equal(count(cloud, 'readVersion'), 0)
  const kept = {
    file: id,
    versions: [
      [NOW, 12, 345],
      [NOW + 1000, 13, null]
    ]
  }
  assert.deepEqual(kv.data.get('syncVersions'), kept)
  await cloud.update(id, byNewer(20, 400, 'a'))
  const versions = await open()
  assert.equal(count(cloud, 'readHead'), 3, 'only the new one')
  assert.deepEqual(
    [12, 13, 20].map((number) => versions.withNumber(number).length),
    [1, 1, 1]
  )
  // Those the cloud no longer has are forgotten.
  cloud.files.get(id)?.versions.splice(0, 2)
  await open()
  assert.deepEqual(kv.data.get('syncVersions'), { file: id, versions: [[NOW + 2000, 20, 400]] })
})

test('what is kept of another file, or broken, does not count', async () => {
  for (const kept of [{ file: 'another', versions: [[NOW, 99, null]] }, { file: 'file-1', versions: 'broken' }, 'broken']) {
    const { cloud, kv, open } = await written([byNewer(12, 345, 'a')])
    await kv.set({ syncVersions: kept })
    assert.equal((await open()).newest?.number, 12)
    assert.equal(count(cloud, 'readHead'), 1)
  }
})

test('a cloud that gives no times: all versions are looked at, the first one too', async () => {
  const { cloud, open } = await written([byNewer(1, 1, 'a')])
  cloud.versions = () => Promise.resolve([{ id: 'rev-1', order: 0, changed: 0 }])
  assert.equal((await open()).newest?.number, 1)
})

test('many versions are read twenty at once', async () => {
  const { cloud, open } = await written(Array.from({ length: 45 }, (_, at) => byNewer(at + 1, 1, 'a')))
  let [reading, most] = [0, 0]
  cloud.before = async (request) => {
    if (request !== 'readHead') return
    most = Math.max(most, ++reading)
    await new Promise((done) => setTimeout(done, 1))
    reading--
  }
  await open()
  assert.equal(most, 20)
  assert.equal(count(cloud, 'readHead'), 45)
})

test('a cloud that shows no versions: none is the newest, and nobody wrote any', async () => {
  const { cloud, open } = await written([byOlder(1, docOf('a'))])
  cloud.versions = () => Promise.resolve([])
  const versions = await open()
  assert.equal(versions.newest, null)
  assert.equal(versions.oldestOrder, 0)
  assert.deepEqual(await versions.oldWrites(0), [])
})

test('the doc of a version is read once; OneDrive gives the newest one only as the file itself', async () => {
  for (const wholeSeconds of [false, true]) {
    const { cloud, open } = await written([byNewer(12, 345, 'a'), byNewer(20, 400, 'a'), byOlder(21, docOf('b'))], { wholeSeconds })
    const versions = await open()
    const [first] = versions.withNumber(12)
    assert.ok(first && versions.newest)
    assert.deepEqual(titlesOf(await versions.doc(first)), ['a'])
    assert.deepEqual(titlesOf(await versions.doc(versions.newest)), ['b'])
    await versions.doc(first)
    assert.equal(count(cloud, 'readVersion'), 2)
  }
})

test('versions of the same second are told apart by their own number', async () => {
  let now = NOW
  const cloud = new FakeCloud({ now: () => now++, wholeSeconds: true })
  const { id } = await cloud.create('state.json', byNewer(5, 1, 'a'))
  await cloud.update(id, byOlder(6, docOf('a', 'b')))
  const versions = await Versions.of(cloud, memory(), (await cloud.find(id)) ?? assert.fail('no file'))
  assert.deepEqual(versions.newest, { id: '2.0', order: 2, at: NOW, number: 6, mark: null })
  const [old] = await versions.oldWrites(1)
  assert.equal(old?.base?.version.order, 1)
})

test('an older one started from the version with the number before its own, not from the newest', async () => {
  const { open } = await written([byNewer(5, 1, 'a'), byNewer(90, 2, 'a', 'b'), byOlder(6, docOf('a', 'c'))])
  const [old, ...others] = await (await open()).oldWrites(0)
  assert.equal(others.length, 0)
  assert.deepEqual([old?.version.number, titlesOf(old?.doc)], [6, ['a', 'c']])
  assert.deepEqual([old?.base?.version.number, titlesOf(old?.base?.doc)], [5, ['a']])
})

test('what it started from is gone from the cloud, or came later: none', async () => {
  const gone = await written([byNewer(5, 1, 'a'), byNewer(90, 2, 'a'), byOlder(6, docOf('a'))], { keeps: 2 })
  assert.equal((await (await gone.open()).oldWrites(0))[0]?.base, null)
  const later = await written([byOlder(6, docOf('a')), byNewer(5, 1, 'a')])
  assert.equal((await (await later.open()).oldWrites(0))[0]?.base, null)
})

// Which of the versions with the number 5 the one with 6 started from.
async function startOf(candidates: readonly Doc[], doc: Doc): Promise<number | undefined> {
  const { open } = await written([...candidates.map((each) => byOlder(5, each)), byOlder(6, doc)])
  const old = (await (await open()).oldWrites(NOW + (candidates.length - 1) * 1000))[0]
  return old?.base ? (old.base.version.order - NOW) / 1000 : undefined
}

test('two with the same number: it started from the one it is most like', async () => {
  const doc = docOf('a', 'b', 'c', 'd')
  assert.equal(await startOf([docOf('a', 'b', 'c'), docOf('a')], doc), 0)
  assert.equal(await startOf([docOf('a'), docOf('a', 'b', 'c')], doc), 1)
  // What's missing counts as much as what's new.
  assert.equal(await startOf([docOf('a'), docOf('a', 'b', 'c', 'd', 'e')], docOf('a', 'b')), 0)
  assert.equal(await startOf([docOf('a', 'b', 'c', 'd'), docOf()], docOf('a', 'b', 'c')), 0)
  assert.equal(await startOf([docOf('a', 'b', 'c'), docOf('a', 'b', 'c')], doc), 1, 'the later one of two alike')
})

test('two with the same number: views and settings tell them apart as well', async () => {
  const withView = (title: string): Doc => {
    const doc = docOf('a')
    allocView(doc, title)
    return doc
  }
  const withColumns = (columns: number): Doc => {
    const doc = docOf('a')
    doc.prefs.columns = columns
    return doc
  }
  assert.equal(await startOf([withView('Trip'), withView('Work')], withView('Trip')), 0)
  assert.equal(await startOf([withColumns(4), withColumns(6)], withColumns(4)), 0)
})
