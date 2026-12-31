// The engine with the real store against a made-up cloud. In the cloud's log and files the browsers are called A, B, C by the
// order in which they first wrote; one that takes a new name gets the next letter.

import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'

import { OfflineError, SignInError } from '../drive.ts'
import type { DriveFile } from '../drive.ts'
import { allocSpark, allocView, emptyDoc, joinLabels, LabelName, LIMITS, normalViews, SparkUrl, ThumbId, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { Store } from '../store.ts'
import type { KeyValue, Lock } from '../store.ts'
import { decode, encode } from './cloudfiles.ts'
import { Engine } from './engine.ts'
import { FakeCloud, memory, queueLock } from './fakecloud.ts'
import { readLink } from './memory.ts'
import type { Link } from './memory.ts'
import { plain } from './read.ts'
import type { State } from './state.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

class ClosedError extends Error {}

class World {
  now = 1_798_000_000_000
  readonly cloud = new FakeCloud({ now: () => this.now })

  private named(text: string): string {
    return text.replaceAll(/sync-([\da-f-]{36})-/g, (_, client: string) => {
      const wrote = this.cloud.log.flatMap((line) => /^create sync-([\da-f-]{36})/.exec(line)?.[1] ?? [])
      return `${String.fromCharCode(65 + [...new Set(wrote)].indexOf(client))}-`
    })
  }
  get fileNames(): string[] {
    return [...this.cloud.files.values()].map(({ name }) => this.named(name))
  }
  file(name: string) {
    return [...this.cloud.files.values()].find((file) => this.named(file.name) === name) ?? assert.fail(`no file ${name}`)
  }
  // What was asked of the cloud meanwhile, without the lists.
  async log(task: () => Promise<unknown>): Promise<string[]> {
    const from = this.cloud.log.length
    await task()
    return this.cloud.log.slice(from).flatMap((line) => (line === 'list' ? [] : [this.named(line)]))
  }
  // The titles in one file of the cloud.
  async titlesIn(name: string): Promise<string[]> {
    return titlesOf((await decode(this.file(name).content)) ?? assert.fail('from a newer version'))
  }
}

function titlesOf(state: State): string[] {
  return [...state].flatMap(([entity, fields]) => (entity.startsWith('s') ? [String(fields.get('title')?.value)] : [])).toSorted()
}

// One profile: its storage, a tab where the user changes things, and the engine with a store of its own.
class Browser {
  readonly world: World
  readonly data: ReturnType<typeof memory>
  clock = 0 // how wrong it is
  writesLeft = Infinity // closes after so many
  writes = 0
  readonly asked: string[] = [] // the keys read and written here
  loaded: (() => Promise<void>) | null = null // after the engine's store has read the doc
  remembered: (() => Promise<void>) | null = null // while it reads what it knows
  shared: Store // the engine's own, which the background changes too
  shown: ((doc: Doc, files: readonly DriveFile[]) => Promise<void>) | null = null // when it asks for previews
  thumbs: Record<ThumbId, string> = {}
  tab: Store
  engine: Engine

  constructor(world: World, data = memory()) {
    this.world = world
    this.data = data
    ;[this.tab, this.engine, this.shared] = this.open()
  }
  private open(): [Store, Engine, Store] {
    this.writesLeft = Infinity
    const queue = queueLock()
    let isLocked = false
    const lock: Lock = (task) =>
      queue(async () => {
        isLocked = true
        return task().finally(() => (isLocked = false))
      })
    const kv: KeyValue = {
      ...this.data,
      get: async (keys) => {
        const found = await this.data.get(keys)
        this.asked.push(...[keys].flat().map((key) => `get ${key}`))
        if (keys.includes('schema') && !isLocked) await this.loaded?.()
        if (keys.includes('syncAll')) await this.remembered?.()
        return found
      },
      set: async (items) => {
        if (this.writesLeft-- <= 0) throw new ClosedError()
        this.writes++
        this.asked.push(...Object.keys(items).map((key) => `set ${key}`))
        await this.data.set(items)
      }
    }
    const now = (): number => this.world.now + this.clock
    const sharpness = (): Promise<number> => Promise.resolve(1)
    const previews = async (doc: Doc, files: readonly DriveFile[]): Promise<Record<ThumbId, string>> => {
      await this.shown?.(doc, files)
      return this.thumbs
    }
    const store = new Store(kv, lock, sharpness, now)
    const device = (): Promise<string> => Promise.resolve('Firefox on Windows')
    return [new Store(this.data, lock, sharpness, now), new Engine({ store, kv, drive: this.world.cloud, now, previews, device }), store]
  }
  reopen(): void {
    ;[this.tab, this.engine, this.shared] = this.open()
  }
  copy(): Browser {
    const data = memory()
    for (const [key, value] of this.data.data) data.data.set(key, structuredClone(value))
    return new Browser(this.world, data)
  }

  // ---- the user ----
  async change(change: (doc: Doc) => void): Promise<void> {
    await this.tab.load()
    await this.tab.commit(
      (doc) => {
        change(doc)
        return undefined
      },
      { unchecked: true }
    )
  }
  add(...titles: string[]): Promise<void> {
    return this.change((doc) => titles.forEach((title) => addTo(doc, title)))
  }
  rename(from: string, to: string): Promise<void> {
    return this.change((doc) => {
      sparkIn(doc, from).title = toLabel(to)
    })
  }
  label(title: string, label: string): Promise<void> {
    return this.change((doc) => {
      sparkIn(doc, title).labels.push(LabelName.parse(label))
    })
  }
  remove(title: string): Promise<void> {
    return this.change((doc) => {
      doc.sparks = doc.sparks.filter((spark) => spark !== sparkIn(doc, title))
    })
  }

  // ---- sync ----
  // As the app starts it: whoever has nothing takes what's there.
  async start(): Promise<void> {
    const files = await this.world.cloud.list()
    const found = await this.engine.look(files)
    await this.tab.load()
    if (found && !this.tab.doc.sparks.length) await this.engine.take(found, files)
    else await this.engine.replace(found)
  }
  async pass(): Promise<void> {
    this.world.now += 1000
    await this.engine.pass(await this.world.cloud.list())
  }

  // ---- what's there ----
  async doc(): Promise<Doc> {
    await this.tab.load()
    return this.tab.doc
  }
  async titles(): Promise<string[]> {
    return (await this.doc()).sparks.map(({ title }) => String(title)).toSorted()
  }
  async link(): Promise<Link> {
    return (await readLink(this.data)) ?? assert.fail('sync has not started')
  }
}

function addTo(doc: Doc, title: string): void {
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null, labels: [] })
}
function sparkIn(doc: Doc, title: string): Doc['sparks'][number] {
  return doc.sparks.find((spark) => String(spark.title) === title) ?? assert.fail(`no spark ${title}`)
}

// A alone, with 'one' and 'two', all of it in the cloud.
async function one(): Promise<{ world: World; a: Browser }> {
  const world = new World()
  const a = new Browser(world)
  await a.add('one', 'two')
  await a.start()
  await a.pass()
  return { world, a }
}
// A and B with the same content; B hasn't written yet.
async function two(): Promise<{ world: World; a: Browser; b: Browser }> {
  const { world, a } = await one()
  const b = new Browser(world)
  await b.start()
  await b.pass()
  return { world, a, b }
}
// Both have written: B added 'three', and A knows.
async function both(): Promise<{ world: World; a: Browser; b: Browser }> {
  const all = await two()
  await all.b.add('three')
  await all.b.pass()
  await all.a.pass()
  return all
}
// All look and send until nobody writes any more. Fails when that never happens.
async function settle(...browsers: Browser[]): Promise<void> {
  const [first] = browsers
  assert.ok(first)
  for (let round = 0; round < 8; round++) {
    const log = await first.world.log(async () => {
      for (const browser of browsers) await browser.pass()
    })
    if (!log.some((line) => /^(create|update|remove)/.test(line))) return
  }
  assert.fail('they never stop writing')
}
async function allHave(browsers: readonly Browser[], titles: readonly string[]): Promise<void> {
  const [first] = browsers
  assert.ok(first)
  const right = plain(await first.doc())
  for (const browser of browsers) {
    assert.deepEqual(await browser.titles(), titles)
    assert.equal(plain(await browser.doc()), right)
  }
}
const failOnce = (cloud: FakeCloud, request: string, how: 'before' | 'after'): void => {
  cloud.fails = (each) => {
    if (each !== request) return null
    cloud.fails = null
    return how
  }
}
const NEWER = JSON.stringify({ format: '2999-01-01', by: 'x', fields: {} })
async function zipped(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return Buffer.from(await new Response(stream).arrayBuffer()).toString('base64')
}

// ---- 1: as little as possible is written and read ----
test('a change writes exactly one file, and the look after it asks nothing', async () => {
  const { world, a } = await one()
  assert.deepEqual(world.fileNames, ['A-all'])
  await a.add('three')
  assert.deepEqual(await world.log(() => a.pass()), ['create A-new'])
  assert.deepEqual(await world.log(() => a.pass()), [])
  await a.add('four')
  assert.deepEqual(await world.log(() => a.pass()), ['update A-new'])
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('a look that finds nothing new stores nothing here either', async () => {
  const { a } = await both()
  await a.pass()
  a.writes = 0
  a.asked.length = 0
  await a.pass()
  assert.equal(a.writes, 0)
  assert.ok(!a.asked.includes('get syncAll')) // nor does it read everything here
})

test("what another browser changed is read once and doesn't get answered", async () => {
  const { world, a, b } = await both()
  await b.add('four')
  assert.deepEqual(await world.log(() => b.pass()), ['create B-new'])
  assert.deepEqual(await world.log(() => a.pass()), ['read B-new'])
  assert.deepEqual(await world.log(() => a.pass()), [])
  assert.deepEqual(await world.log(() => b.pass()), [])
  await allHave([a, b], ['four', 'one', 'three', 'two'])
})

test('something new in the cloud that was known here already only gets noted', async () => {
  const { world, a, b } = await both()
  await b.pass()
  b.data.data.set('syncLink', { ...(await b.link()), isWholeDue: true, isUnsent: true })
  await b.pass()
  await a.tab.load()
  const { revision } = a.tab
  a.asked.length = 0
  a.shown = () => assert.fail('asked for previews')
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all'])
  assert.deepEqual(
    a.asked.filter((line) => line.startsWith('set ')),
    ['set syncLink']
  )
  assert.deepEqual(await world.log(() => a.pass()), [])
  await a.tab.load()
  assert.equal(a.tab.revision, revision)
})

test('news here is told from a change and from what was not sent yet', async () => {
  const world = new World()
  const a = new Browser(world)
  assert.equal(await a.engine.hasNews(), true)
  await a.add('one')
  await a.start()
  assert.equal(await a.engine.hasNews(), true)
  await a.pass()
  assert.equal(await a.engine.hasNews(), false)
  await a.add('two')
  assert.equal(await a.engine.hasNews(), true)
  world.cloud.isOffline = true
  await assert.rejects(a.engine.pass([]), OfflineError)
  assert.equal(await a.engine.hasNews(), true)
  world.cloud.isOffline = false
  await a.pass()
  assert.equal(await a.engine.hasNews(), false)
})

test('undone before it was looked at, a change sends nothing', async () => {
  const { world, a } = await one()
  await a.change((doc) => (doc.prefs.columns = 7))
  await a.change((doc) => (doc.prefs.columns = emptyDoc().prefs.columns))
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('a change undone while the cloud is read sends nothing', async () => {
  const { world, a, b } = await both()
  await b.rename('one', 'uno')
  await b.pass()
  a.shown = async () => {
    a.shown = null
    await a.change((doc) => (doc.prefs.columns = 7))
    await a.change((doc) => (doc.prefs.columns = emptyDoc().prefs.columns))
  }
  assert.deepEqual(await world.log(() => a.pass()), ['read B-new'])
  // After all was taken in, right before it sends.
  const hasWritten = await a.engine.pass(await world.cloud.list(), async () => {
    await a.change((doc) => (doc.prefs.columns = 7))
    await a.change((doc) => (doc.prefs.columns = emptyDoc().prefs.columns))
  })
  assert.equal(hasWritten, false)
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('other files in the cloud are neither read nor removed', async () => {
  const { world, a } = await one()
  await world.cloud.create('firedial.json', 'something else', { version: 'x' })
  assert.deepEqual(await world.log(() => a.pass()), [])
  world.now += 40 * DAY
  await a.add('three')
  await a.pass()
  world.now += 2 * DAY
  assert.deepEqual(await world.log(() => a.pass()), [])
  const { known } = (await a.engine.look(await world.cloud.list())) ?? assert.fail()
  assert.deepEqual(Object.keys(known), ['file-1', 'file-3'])
})

test('a file says which browser wrote it, and when', async () => {
  const { world, a } = await one()
  const { props } = world.file('A-all')
  assert.deepEqual(props, { version: (await a.link()).all?.version, device: 'Firefox on Windows', savedAt: String(world.now) })
})

test('a file without a version is read all the same', async () => {
  const { world, a, b } = await both()
  await b.add('four')
  await b.pass()
  world.file('B-new').props = {}
  assert.deepEqual(await world.log(() => a.pass()), ['read B-new'])
  assert.equal((await a.link()).known['file-3'], '')
  assert.deepEqual(await a.titles(), ['four', 'one', 'three', 'two'])
})

// ---- 2: everything first, then only the changes ----
test('the first file has everything, later ones the changes since', async () => {
  const { world, a } = await one()
  assert.deepEqual(await world.titlesIn('A-all'), ['one', 'two'])
  await a.add('three')
  await a.pass()
  await a.add('four')
  await a.pass()
  assert.deepEqual(await world.titlesIn('A-all'), ['one', 'two'])
  assert.deepEqual(await world.titlesIn('A-new'), ['four', 'three'])
})

test('one that took what was there writes everything with its first change', async () => {
  const { world, b } = await two()
  await b.add('three')
  assert.deepEqual(await world.log(() => b.pass()), ['create B-all'])
  assert.deepEqual(await world.titlesIn('B-all'), ['one', 'three', 'two'])
})

test('with more than 200 changed fields everything is written, and the recent ones start anew', async () => {
  const world = new World()
  const a = new Browser(world)
  const titles = Array.from({ length: 201 }, (_, at) => `s${at}`)
  await a.add(...titles)
  await a.start()
  await a.pass()
  await a.change((doc) => titles.slice(0, 200).forEach((title) => (sparkIn(doc, title).title = toLabel(`${title}b`))))
  assert.deepEqual(await world.log(() => a.pass()), ['create A-new'])
  await a.rename('s200', 's200b')
  assert.deepEqual(await world.log(() => a.pass()), ['update A-all'])
  await a.rename('s200b', 's200c')
  assert.deepEqual(await world.log(() => a.pass()), ['update A-new'])
  const recent = (await decode(world.file('A-new').content)) ?? assert.fail()
  assert.deepEqual(
    [...recent.values()].map((fields) => [...fields].map(([prop, { value }]) => [prop, value])),
    [[['title', 's200c']]]
  )
})

// ---- 3: answers that got lost ----
test('everything arrived but the answer got lost: no second file, and nothing is missing', async () => {
  const world = new World()
  const a = new Browser(world)
  await a.add('one')
  await a.start()
  const { client } = await a.link()
  failOnce(world.cloud, 'create', 'after')
  await assert.rejects(a.pass(), OfflineError)
  await a.add('two')
  assert.deepEqual(await world.log(() => a.pass()), ['update A-all'])
  assert.deepEqual(world.fileNames, ['A-all'])
  assert.equal((await a.link()).client, client)
  assert.deepEqual(await world.titlesIn('A-all'), ['one', 'two'])
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('the first changes arrived but the answer got lost: no second file, no new name', async () => {
  const { world, a } = await one()
  const { client } = await a.link()
  await a.add('three')
  failOnce(world.cloud, 'create', 'after')
  await assert.rejects(a.pass(), OfflineError)
  await a.add('four')
  assert.deepEqual(await world.log(() => a.pass()), ['update A-new'])
  assert.deepEqual(world.fileNames, ['A-all', 'A-new'])
  assert.deepEqual(await world.titlesIn('A-new'), ['four', 'three'])
  const link = await a.link()
  assert.equal(link.client, client)
  assert.equal(link.trying, null)
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('an update whose answer got lost, or that never arrived, is no copied profile', async () => {
  for (const how of ['before', 'after'] as const) {
    const { world, a } = await one()
    await a.add('three')
    await a.pass()
    const { client } = await a.link()
    await a.add('four')
    failOnce(world.cloud, 'update', how)
    await assert.rejects(a.pass(), OfflineError)
    assert.deepEqual(await world.log(() => a.pass()), ['update A-new'], how)
    assert.equal((await a.link()).client, client)
    assert.deepEqual(world.fileNames, ['A-all', 'A-new'])
    assert.deepEqual(await world.titlesIn('A-new'), ['four', 'three'])
    assert.deepEqual(await world.log(() => a.pass()), [])
  }
})

test('a lost answer, and then the file is gone: everything is written once', async () => {
  const { world, a } = await one()
  await a.add('three')
  failOnce(world.cloud, 'create', 'after')
  await assert.rejects(a.pass(), OfflineError)
  world.cloud.files.clear()
  assert.deepEqual(await world.log(() => a.pass()), ['find file-1', 'create B-all'])
  assert.deepEqual(await world.titlesIn('B-all'), ['one', 'three', 'two'])
})

// ---- 4: copied profiles ----
test('of a copied profile one takes a new name and writes everything, and both have all', async () => {
  const { world, a } = await one()
  await a.add('three')
  await a.pass()
  const copy = a.copy()
  await a.add('from a')
  await copy.add('from the copy')
  await a.pass()
  assert.deepEqual(await world.log(() => copy.pass()), ['read A-all', 'read A-new', 'create B-all'])
  assert.notEqual((await a.link()).client, (await copy.link()).client)
  await settle(a, copy)
  assert.deepEqual(world.fileNames, ['A-all', 'A-new', 'B-all'])
  await allHave([a, copy], ['from a', 'from the copy', 'one', 'three', 'two'])
})

test('two copies that write at the same moment lose nothing of either', async () => {
  for (const hasNew of [false, true]) {
    const { world, a } = await one()
    if (hasNew) await a.add('three')
    await a.pass()
    const copy = a.copy()
    await a.add('from a')
    await copy.add('from the copy')
    const files = await world.cloud.list()
    await a.engine.pass(files)
    await copy.engine.pass(files)
    await settle(a, copy)
    assert.notEqual((await a.link()).client, (await copy.link()).client)
    await allHave([a, copy], ['from a', 'from the copy', 'one', ...(hasNew ? ['three'] : []), 'two'])
  }
})

// ---- 5 and 6: files that are gone ----
test('own files that are gone are written once more, all in one, under a new name', async () => {
  const { world, a } = await one()
  await a.add('three')
  await a.pass()
  const { client } = await a.link()
  world.cloud.files.clear()
  assert.deepEqual(await world.log(() => a.pass()), ['find file-1', 'create B-all'])
  assert.notEqual((await a.link()).client, client)
  assert.equal((await a.link()).new, undefined)
  assert.deepEqual(await world.titlesIn('B-all'), ['one', 'three', 'two'])
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('one of the two own files gone is enough', async () => {
  for (const gone of ['A-all', 'A-new']) {
    const { world, a } = await one()
    await a.add('three')
    await a.pass()
    const { name } = world.file(gone)
    for (const [id, file] of world.cloud.files) if (file.name === name) world.cloud.files.delete(id)
    await a.pass()
    assert.deepEqual(await world.titlesIn('B-all'), ['one', 'three', 'two'], gone)
    assert.deepEqual(await world.log(() => a.pass()), [])
  }
})

test('a list that lacks files the cloud still has changes nothing', async () => {
  const { world, a, b } = await both()
  await a.add('four')
  await a.pass()
  await b.pass()
  const link = await a.link()
  assert.deepEqual(await world.log(() => a.engine.pass([])), ['find A-all', 'find A-new', 'find B-all'])
  assert.deepEqual(await a.link(), link)
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test("a list can't be had: nothing counts as gone", async () => {
  const { world, a } = await both()
  const link = await a.link()
  world.cloud.isOffline = true
  await assert.rejects(a.engine.pass([]), OfflineError)
  world.cloud.isOffline = false
  assert.deepEqual(await a.link(), link)
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test("another browser's file is gone: everything is written once, under the same name", async () => {
  const { world, a } = await both()
  const { client } = await a.link()
  world.cloud.files.delete('file-2')
  assert.deepEqual(world.fileNames, ['A-all'])
  assert.deepEqual(await world.log(() => a.pass()), ['find file-2', 'update A-all'])
  assert.deepEqual(await world.titlesIn('A-all'), ['one', 'three', 'two'])
  assert.equal((await a.link()).client, client)
  assert.deepEqual((await a.link()).known, {})
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('a browser that never wrote puts the content back when all files are gone', async () => {
  const { world, b } = await two()
  world.cloud.files.clear()
  await b.pass()
  assert.deepEqual(await world.titlesIn('B-all'), ['one', 'two'])
})

// ---- 7: files that can't be read ----
test("a broken file is skipped, the others are read, and it's looked at again next time", async () => {
  const { world, a, b } = await both()
  const c = new Browser(world)
  await c.start()
  await c.add('from c')
  await c.pass()
  await b.add('from b')
  await b.pass()
  const file = world.file('B-new')
  const whole = file.content
  for (const broken of [whole.slice(0, 80), '', '%%%', await zipped('{}'), await zipped('no json')]) {
    file.content = broken
    assert.deepEqual(
      (await world.log(() => a.pass())).filter((line) => line.endsWith('B-new')),
      ['read B-new']
    )
  }
  assert.deepEqual(await a.titles(), ['from c', 'one', 'three', 'two'])
  assert.match(String(vi.mocked(console.warn).mock.calls[0]?.[0]), /^FireDial sync: sync-[\da-f-]{36}-new can't be read$/)
  file.content = whole
  assert.deepEqual(await world.log(() => a.pass()), ['read B-new'])
  assert.deepEqual(await a.titles(), ['from b', 'from c', 'one', 'three', 'two'])
})

test('offline or signed out while reading: the pass says so, and the file is no broken one', async () => {
  for (const failure of [OfflineError, SignInError]) {
    const { world, a, b } = await both()
    await b.add('from b')
    await b.pass()
    const read = vi.spyOn(world.cloud, 'read').mockRejectedValue(new failure('no'))
    await assert.rejects(a.pass(), failure)
    assert.equal(vi.mocked(console.warn).mock.calls.length, 0)
    read.mockRestore()
    await a.pass()
    assert.deepEqual(await a.titles(), ['from b', 'one', 'three', 'two'])
  }
})

test('a file in a newer format is left alone: not overwritten, not cleaned up', async () => {
  const { world, a } = await both()
  const file = world.file('B-all')
  file.content = await zipped(NEWER)
  file.props = { version: 'newer' }
  await a.add('four')
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all', 'create A-new'])
  assert.deepEqual(await a.titles(), ['four', 'one', 'three', 'two'])
  world.now += 40 * DAY
  await a.add('five')
  await a.pass()
  world.now += 2 * DAY
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all'])
  assert.deepEqual(world.fileNames, ['A-all', 'B-all', 'A-new'])
  assert.equal(file.content, await zipped(NEWER))
})

// ---- 8: browsers that are gone ----
// B wrote both its files and then nothing for 31 days; A wrote just now, and may look for such browsers again.
async function away(): Promise<{ world: World; a: Browser; b: Browser }> {
  const all = await both()
  const { world, a, b } = all
  await b.add('four')
  await b.pass()
  await a.pass()
  world.now += 31 * DAY
  await a.add('five')
  await a.pass()
  world.now += DAY
  return all
}

test('a browser gone for 30 days: all is written once, then its files go', async () => {
  const { world, a } = await away()
  assert.deepEqual(world.fileNames, ['A-all', 'B-all', 'B-new', 'A-new'])
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all', 'read B-new', 'update A-all', 'find B-all', 'find B-new', 'remove B-all B-new'])
  assert.deepEqual(await world.titlesIn('A-all'), ['five', 'four', 'one', 'three', 'two'])
  assert.deepEqual(world.fileNames, ['A-all', 'A-new'])
  assert.deepEqual((await a.link()).known, {})
  assert.deepEqual(await world.log(() => a.pass()), [])
  world.now += 2 * DAY
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('its files stay when what they hold could not be written', async () => {
  const { world, a } = await away()
  failOnce(world.cloud, 'update', 'before')
  await assert.rejects(a.pass(), OfflineError)
  assert.equal(world.fileNames.length, 4)
  await a.pass() // tries again at once, not a day later
  assert.deepEqual(world.fileNames, ['A-all', 'A-new'])
})

test('one of its two files is younger, or 30 days old to the millisecond: both stay', async () => {
  for (const age of [0, 30 * DAY]) {
    const { world, a } = await away()
    world.file('B-new').changed = world.file('A-new').changed - age
    assert.deepEqual(await world.log(() => a.pass()), [])
  }
  const { world, a } = await away()
  for (const name of ['B-all', 'B-new']) world.file(name).changed = world.file('A-new').changed - 30 * DAY - 1
  await a.pass()
  assert.deepEqual(world.fileNames, ['A-all', 'A-new'])
})

test('where the cloud gave no time, nobody counts as gone', async () => {
  const { world, a } = await away()
  world.file('B-new').changed = 0
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('it comes back between the look and the removal: its files stay', async () => {
  const { world, a, b } = await away()
  await b.add('six')
  world.cloud.before = async (request) => {
    if (request !== 'update') return
    world.cloud.before = null
    await b.pass()
  }
  await a.pass()
  assert.deepEqual(world.fileNames, ['A-all', 'B-all', 'B-new', 'A-new'])
  await settle(a, b)
  await allHave([a, b], ['five', 'four', 'one', 'six', 'three', 'two'])
})

test('another browser removed one of its files meanwhile: the rest is left to that one', async () => {
  const { world, a } = await away()
  world.cloud.before = (request) => {
    if (request === 'update') world.cloud.files.delete('file-2')
    return Promise.resolve()
  }
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all', 'read B-new', 'update A-all', 'find file-2'])
  assert.deepEqual(world.fileNames, ['A-all', 'B-new', 'A-new'])
})

test("a file of it that can't be read keeps both", async () => {
  const { world, a } = await away()
  const file = world.file('B-new')
  file.content = file.content.slice(0, 60)
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all', 'read B-new'])
  assert.equal(world.fileNames.length, 4)
})

test('own files stay, however old they are', async () => {
  const { world, a, b } = await both()
  await b.pass()
  world.now += 31 * DAY
  await b.add('four')
  await b.pass()
  assert.deepEqual(await world.log(() => a.pass()), ['read B-new'])
  world.now += DAY
  assert.deepEqual(await world.log(() => a.pass()), [])
  assert.deepEqual(world.fileNames, ['A-all', 'B-all', 'B-new'])
})

test("only the cloud's times count, not a clock that is a year ahead", async () => {
  const { world, a } = await both()
  a.clock = 365 * DAY
  assert.deepEqual(await world.log(() => a.pass()), [])
  world.now += 2 * DAY
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('it looks for them once a day, also after the clock was set back', async () => {
  const { world, a } = await away()
  const now = world.now + 1000 // as the next pass has it
  for (const [tidiedAt, isLooking] of [
    [now - DAY + 1, false],
    [now, false],
    [now + DAY - 1, false],
    [now + DAY, true],
    [now - DAY, true]
  ] as const) {
    const each = a.copy()
    each.data.data.set('syncLink', { ...(await a.link()), tidiedAt })
    world.now = now - 1000
    world.cloud.isFull = true // it gets no further than reading
    const log = await world.log(() => each.pass().catch(() => undefined))
    assert.equal(log.includes('read B-all'), isLooking, String(tidiedAt - now))
    world.cloud.isFull = false
  }
})

test('two that are gone go both', async () => {
  const { world, a, b } = await both()
  const c = new Browser(world)
  await c.start()
  await c.add('from c')
  await c.pass()
  await settle(a, b)
  world.now += 31 * DAY
  await a.add('five')
  await a.pass()
  world.now += DAY
  await a.pass()
  assert.deepEqual(world.fileNames, ['A-all', 'A-new'])
  assert.deepEqual(await world.titlesIn('A-all'), ['five', 'from c', 'one', 'three', 'two'])
})

test('one that comes back after its files went loses nothing, and what it changed while away arrives', async () => {
  const { world, a, b } = await away()
  await a.remove('two')
  await a.pass()
  await b.add('six')
  await b.rename('one', 'uno')
  await b.pass()
  assert.deepEqual(world.fileNames, ['A-all', 'A-new', 'C-all'])
  await settle(a, b)
  await allHave([a, b], ['five', 'four', 'six', 'three', 'uno'])
})

// ---- 9: changes at the same moment ----
test('a change made here while the cloud is read stays, and the same spark has both changes', async () => {
  const { world, a, b } = await both()
  await b.rename('one', 'uno')
  await b.pass()
  world.cloud.before = async (request) => {
    if (request !== 'read') return
    world.cloud.before = null
    await a.label('one', 'Work')
    await a.add('meanwhile')
  }
  await a.pass()
  await settle(a, b)
  for (const browser of [a, b]) assert.deepEqual(sparkIn(await browser.doc(), 'uno').labels, ['Work'])
  await allHave([a, b], ['meanwhile', 'three', 'two', 'uno'])
})

test('a change made here while its own file is sent goes out next time', async () => {
  const { world, a, b } = await both()
  await a.add('four')
  world.cloud.before = async (request) => {
    if (request !== 'create') return
    world.cloud.before = null
    await a.add('five')
  }
  await a.pass()
  assert.deepEqual(await world.titlesIn('A-new'), ['four'])
  assert.deepEqual(await world.log(() => a.pass()), ['update A-new'])
  await b.pass()
  await allHave([a, b], ['five', 'four', 'one', 'three', 'two'])
})

test('changes that keep coming while previews are fetched: it starts over up to 8 times, and nothing is lost', async () => {
  for (const [times, isDone] of [
    [7, true],
    [8, false]
  ] as const) {
    const { world, a, b } = await both()
    await b.rename('one', 'uno')
    await b.pass()
    let left = times
    a.shown = async () => {
      if (left-- > 0) await a.add(`n${left}`)
    }
    if (isDone) await a.pass()
    else await assert.rejects(a.pass(), Error)
    a.shown = null
    assert.equal((await a.titles()).includes('uno'), isDone)
    await settle(a, b)
    const added = Array.from({ length: times }, (_, at) => `n${at}`)
    await allHave([a, b], [...added, 'three', 'two', 'uno'])
    assert.ok(world.fileNames.length > 1)
  }
})

test('changes that keep coming while it takes in the ones before: it starts over up to 8 times', async () => {
  for (const [last, isDone] of [
    [7, true],
    [8, false]
  ] as const) {
    const { a, b } = await both()
    await a.add('four')
    let loads = 0 // the first one only tells whether something changed
    a.loaded = async () => {
      loads++
      if (loads > 1 && loads <= last) await a.add(`n${loads}`)
    }
    if (isDone) await a.pass()
    else await assert.rejects(a.pass(), Error)
    a.loaded = null
    await settle(a, b)
    const added = Array.from({ length: last - 1 }, (_, at) => `n${at + 2}`)
    await allHave([a, b], ['four', ...added, 'one', 'three', 'two'])
  }
})

test('changes that keep coming while sync starts: it starts over up to 8 times', async () => {
  for (const [times, isDone] of [
    [7, true],
    [8, false]
  ] as const) {
    const { world } = await one()
    const b = new Browser(world)
    const files = await world.cloud.list()
    const found = (await b.engine.look(files)) ?? assert.fail()
    let left = times
    b.shown = async () => {
      if (left-- > 0) await b.add(`n${left}`)
    }
    if (isDone) await b.engine.take(found, files)
    else await assert.rejects(b.engine.take(found, files), Error)
    assert.equal((await readLink(b.data)) !== null, isDone)
    assert.equal((await b.titles()).includes('one'), isDone)
  }
})

test('of two changes of the same title the later one counts, whoever made it', async () => {
  const { a, b } = await both()
  for (const [first, second] of [
    [a, b],
    [b, a]
  ] as const) {
    const files = await first.world.cloud.list()
    await first.rename('one', 'earlier')
    await assert.rejects(failing(first, files), OfflineError)
    first.world.now += HOUR
    await second.rename('one', 'later')
    await second.pass()
    first.world.now += HOUR
    await settle(a, b)
    await allHave([a, b], ['later', 'three', 'two'])
    await a.rename('later', 'one')
    await settle(a, b)
  }
})
// The change is noted here, but nothing can be sent.
async function failing(browser: Browser, files: readonly DriveFile[]): Promise<void> {
  const { cloud } = browser.world
  cloud.isOffline = true
  try {
    await browser.engine.pass(files)
  } finally {
    cloud.isOffline = false
  }
}

test('a change counts from when it was looked at, also when the first request already failed', async () => {
  const { world, a, b } = await both()
  await a.rename('one', 'earlier')
  await assert.rejects(failing(a, []), OfflineError)
  world.now += HOUR
  await b.rename('one', 'later')
  await b.pass()
  world.now += HOUR
  await settle(a, b)
  await allHave([a, b], ['later', 'three', 'two'])
})

test("a clock that is behind: what changes another browser's change still counts more than that one", async () => {
  const { a, b } = await both()
  b.clock = DAY
  await b.rename('one', 'uno')
  await settle(a, b)
  await a.rename('uno', 'eins')
  await settle(a, b)
  await allHave([a, b], ['eins', 'three', 'two'])
})

test('more than FireDial holds is still synced', async () => {
  const { views } = LIMITS
  try {
    Object.assign(LIMITS, { views: 2 })
    const world = new World()
    const [a, b] = [new Browser(world), new Browser(world)]
    await a.add('one')
    await a.change((doc) => ['Work', 'Home', 'News'].forEach((name) => allocView(doc, name)))
    await a.start()
    await a.pass()
    await b.start()
    await a.add('two')
    await a.pass()
    await b.pass()
    await allHave([a, b], ['one', 'two'])
    assert.equal((await b.doc()).views.length, 4)
  } finally {
    Object.assign(LIMITS, { views })
  }
})

// ---- 10: the browser closes ----
// Does it again and again, each time closing one write later, until it gets through.
async function closing<T>(start: () => Promise<T>, of: (all: T) => Browser, act: (all: T) => Promise<void>, check: (all: T) => Promise<void>): Promise<number> {
  for (let writes = 0; ; writes++) {
    const all = await start()
    const browser = of(all)
    browser.writesLeft = writes
    let isClosed = false
    try {
      await act(all)
    } catch (error) {
      if (!(error instanceof ClosedError)) throw error
      isClosed = true
    }
    browser.reopen()
    if (isClosed) await act(all)
    await check(all)
    if (!isClosed) return writes
  }
}

test('closed at any write while it sends and takes in: nothing is lost or doubled', async () => {
  const writes = await closing(
    async () => {
      const all = await both()
      await all.a.add('from a')
      await all.a.remove('two')
      await all.b.add('from b')
      await all.b.rename('one', 'uno')
      await all.b.pass()
      return all
    },
    ({ a }) => a,
    ({ a }) => a.pass(),
    async ({ world, a, b }) => {
      await settle(a, b)
      await allHave([a, b], ['from a', 'from b', 'three', 'uno'])
      assert.deepEqual(world.fileNames, ['A-all', 'B-all', 'B-new', 'A-new'])
    }
  )
  assert.equal(writes, 4) // its own changes, what came, before sending, after it
})

test('closed at any write while sync starts: nothing is lost or doubled', async () => {
  const start = async (browser: Browser): Promise<void> => {
    if (!(await readLink(browser.data))) await browser.start()
    await browser.pass()
  }
  const writes = await closing(
    async () => {
      const a = new Browser(new World())
      await a.add('one', 'two')
      return a
    },
    (a) => a,
    start,
    async (a) => {
      const b = new Browser(a.world)
      await start(b)
      await settle(a, b)
      await allHave([a, b], ['one', 'two'])
      assert.deepEqual(a.world.fileNames, ['A-all'])
    }
  )
  assert.equal(writes, 5) // new ids, the state, before sending, after it, looked for others
  const taking = await closing(
    async () => {
      const { world } = await one()
      return new Browser(world)
    },
    (b) => b,
    start,
    async (b) => {
      assert.deepEqual(await b.titles(), ['one', 'two'])
      assert.deepEqual(b.world.fileNames, ['A-all'])
    }
  )
  assert.equal(taking, 2)
})

test('closed at any write while it cleans up after another browser: nothing is lost', async () => {
  const writes = await closing(
    away,
    ({ a }) => a,
    ({ a }) => a.pass(),
    async ({ world, a, b }) => {
      await settle(a)
      const fresh = new Browser(world)
      await fresh.start()
      assert.deepEqual(await fresh.titles(), ['five', 'four', 'one', 'three', 'two'])
      await settle(a, b, fresh)
      await allHave([a, b, fresh], ['five', 'four', 'one', 'three', 'two'])
    }
  )
  assert.equal(writes, 6)
})

test('closed at any write while it takes a new name: nothing is lost', async () => {
  await closing(
    async () => {
      const { world, a } = await one()
      const copy = a.copy()
      await a.add('from a')
      await a.pass()
      await copy.add('from the copy')
      return { world, a, copy }
    },
    ({ copy }) => copy,
    ({ copy }) => copy.pass(),
    async ({ a, copy }) => {
      await settle(a, copy)
      await allHave([a, copy], ['from a', 'from the copy', 'one', 'two'])
    }
  )
})

// ---- 11: storage that broke ----
test("without its state, what's here is older than all the cloud says", async () => {
  for (const [key, value] of [
    ['syncAll', undefined],
    ['syncAll', '{"half'],
    ['syncLink', undefined],
    ['syncEdits', undefined]
  ] as const) {
    const { a, b } = await both()
    await b.remove('one')
    await b.rename('two', 'dos')
    await b.pass()
    await a.add('only here')
    if (value === undefined) a.data.data.delete(key)
    else a.data.data.set(key, value)
    await a.pass()
    await settle(a, b)
    await allHave([a, b], ['dos', 'only here', 'three'])
  }
})

test("without its state, what's here goes out again under a new name", async () => {
  const { world, a } = await one()
  a.data.data.delete('syncAll')
  world.cloud.files.clear()
  await a.add('three')
  await a.pass()
  assert.deepEqual(world.fileNames.length, 1)
  assert.deepEqual(await world.titlesIn(world.fileNames[0] ?? ''), ['one', 'three', 'two'])
})

test('a change made while it starts from nothing again is kept', async () => {
  const { a, b } = await both()
  a.data.data.delete('syncAll')
  await a.add('four')
  let loads = 0
  a.loaded = async () => {
    if (++loads === 3) await a.add('five') // between its reading and writing
  }
  await a.pass()
  a.loaded = null
  await settle(a, b)
  await allHave([a, b], ['five', 'four', 'one', 'three', 'two'])
})

test('sparks and views missing from storage come back, deleted ones do not', async () => {
  const { a, b } = await both()
  await a.change((doc) => {
    allocView(doc, 'Work')
    allocView(doc, 'Home')
  })
  await settle(a, b)
  await a.remove('one')
  await a.change((doc) => {
    doc.views = doc.views.filter(({ title }) => String(title) !== 'Home')
  })
  a.data.data.set('sparks', [])
  a.data.data.set('views', [])
  await a.change((doc) => (doc.prefs.columns = 7))
  await settle(a, b)
  await allHave([a, b], ['three', 'two'])
  assert.deepEqual(
    normalViews((await b.doc()).views).map(({ title }) => title),
    ['Work']
  )
})

test('a label with another name keeps its sparks, also those another browser gave it meanwhile', async () => {
  const { a, b } = await both()
  await a.label('one', 'Work')
  await settle(a, b)
  await b.label('two', 'Work')
  await b.pass()
  await a.change((doc) => joinLabels(doc, [LabelName.parse('Work')], LabelName.parse('Job')))
  await settle(a, b)
  for (const browser of [a, b]) assert.deepEqual(sparkIn(await browser.doc(), 'two').labels, ['Job'])
})

// ---- 12: how sync starts ----
test('an empty cloud has nothing to choose from', async () => {
  const world = new World()
  const a = new Browser(world)
  await world.cloud.create('firedial.json', 'x')
  assert.deepEqual(await world.log(async () => assert.equal(await a.engine.look(await world.cloud.list()), null)), [])
  await world.cloud.create('sync-00000000-0000-4000-8000-000000000000-all', await zipped(NEWER))
  assert.equal(await a.engine.look(await world.cloud.list()), null)
})

test('a look at the cloud shows what all browsers wrote', async () => {
  const { world, a, b } = await both()
  const found = (await new Browser(world).engine.look(await world.cloud.list())) ?? assert.fail()
  assert.equal(plain(found.doc), plain(await a.doc()))
  assert.deepEqual(titlesOf(found.state), ['one', 'three', 'two'])
  assert.deepEqual(found.known, { 'file-1': (await a.link()).all?.version, 'file-2': (await b.link()).all?.version })
})

test('with an empty cloud all sparks and views get new ids, Undo and Redo go on, Date added stays', async () => {
  const world = new World()
  const a = new Browser(world)
  await a.add('one', 'two', 'three')
  await a.change((doc) => {
    allocView(doc, 'Work')
    allocView(doc, 'Home')
    doc.sparks.reverse()
  })
  await a.remove('two')
  const before = await a.doc()
  const old = [...before.sparks, ...normalViews(before.views)].map(({ id }) => id)
  await a.start()
  const doc = await a.doc()
  const now = [...doc.sparks, ...normalViews(doc.views)].map(({ id }) => id)
  assert.equal(now.length, 4)
  assert.deepEqual(
    now.filter((id) => old.includes(id)),
    []
  )
  const byAge = (): string[] => a.tab.doc.sparks.toSorted((x, y) => x.id - y.id).map(({ title }) => String(title))
  assert.deepEqual(byAge(), ['one', 'three'])
  await a.tab.undo()
  assert.deepEqual(
    a.tab.doc.sparks.map(({ title }) => title),
    ['three', 'two', 'one']
  )
  assert.deepEqual(byAge(), ['one', 'two', 'three'])
  await a.tab.redo()
  assert.deepEqual(await a.titles(), ['one', 'three'])
  await a.tab.undo()
  await a.pass()
  assert.deepEqual(await world.titlesIn('A-all'), ['one', 'three', 'two'])
})

test('two that start at the same moment with an empty cloud both have all sparks of both', async () => {
  const world = new World()
  const [a, b] = [new Browser(world), new Browser(world)]
  await a.add('one', 'two')
  await b.add('three', 'four')
  const files = await world.cloud.list()
  for (const each of [a, b]) await each.engine.replace(await each.engine.look(files))
  await settle(a, b)
  await allHave([a, b], ['four', 'one', 'three', 'two'])
})

test("this browser's sparks in place of the cloud's, in all browsers, also with a clock that is behind", async () => {
  const { world, a, b } = await both()
  const c = new Browser(world)
  c.clock = -DAY
  await c.add('mine')
  await c.change((doc) => (doc.prefs.columns = 4))
  await b.change((doc) => (doc.prefs.columns = 7)) // the last change of all
  await b.pass()
  await c.engine.replace(await c.engine.look(await world.cloud.list()))
  assert.deepEqual(await world.log(() => c.pass()), ['create C-all'])
  await settle(a, b, c)
  await allHave([a, b, c], ['mine'])
  assert.equal((await a.doc()).prefs.columns, 4)
})

test("a change made while this browser's sparks replace the cloud's: only what's here in the end counts", async () => {
  const { world, a } = await both()
  const c = new Browser(world)
  await c.add('mine', 'old')
  const found = (await c.engine.look(await world.cloud.list())) ?? assert.fail()
  const theirs = titlesOf(found.state)
  let loads = 0
  c.loaded = async () => {
    if (++loads === 1) await c.remove('old') // between its reading and writing
  }
  await c.engine.replace(found)
  c.loaded = null
  await c.pass()
  assert.deepEqual(await world.titlesIn('C-all'), ['mine', ...theirs]) // of the deleted ones only that they are
  await settle(a, c)
  await allHave([a, c], ['mine'])
})

test("the cloud's sparks in place of this browser's, and Undo brings those back", async () => {
  const { world, a, b } = await both()
  const c = new Browser(world)
  await c.add('mine')
  const files = await world.cloud.list()
  await c.engine.take((await c.engine.look(files)) ?? assert.fail(), files)
  assert.deepEqual(await world.log(() => c.pass()), [])
  await allHave([a, b, c], ['one', 'three', 'two'])
  await c.tab.undo()
  assert.deepEqual(await c.titles(), ['mine'])
})

test('previews of what comes are fetched for it and stored along', async () => {
  const { world, a } = await one()
  const thumb = ThumbId.parse('preview-1')
  await a.change((doc) => (sparkIn(doc, 'one').thumb = thumb))
  await a.pass()
  const b = new Browser(world)
  b.thumbs = { [thumb]: 'data:image/png;base64,AAAA' }
  const asked: [string[], number][] = []
  b.shown = (doc, files) => {
    asked.push([doc.sparks.map(({ title }) => String(title)).toSorted(), files.length])
    return Promise.resolve()
  }
  await b.start()
  assert.deepEqual(asked, [[['one', 'two'], 2]])
  assert.deepEqual([...(await b.tab.thumbs([thumb])).values()], ['data:image/png;base64,AAAA'])
  await a.add('three')
  await a.pass()
  b.data.data.delete('thumb:preview-1')
  await b.pass()
  assert.deepEqual(asked.slice(1), [[['one', 'three', 'two'], 2]])
  assert.deepEqual([...(await b.tab.thumbs([thumb])).values()], ['data:image/png;base64,AAAA'])
})

test('no previews are fetched where nothing comes from the cloud', async () => {
  const a = new Browser(new World())
  await a.add('one')
  a.shown = () => assert.fail('asked for previews')
  await a.start()
  await a.pass()
  assert.deepEqual(await a.titles(), ['one'])
})

// ---- for older versions ----
test('it tells what it knows, once sync has started', async () => {
  const { a } = await one()
  assert.deepEqual(titlesOf((await a.engine.known()) ?? assert.fail()), ['one', 'two'])
  assert.equal(await new Browser(new World()).engine.known(), null)
})

test('a pass tells whether it wrote, and lets something be taken in before that', async () => {
  const { world, a } = await one()
  assert.equal(await a.engine.pass(await world.cloud.list()), false)
  assert.equal(await a.engine.pass(await world.cloud.list(), () => a.add('between')), true)
  assert.deepEqual(await world.titlesIn('A-new'), ['between'])
  // Changed and changed back: something to look at, nothing to write.
  a.data.data.set('rev', 1000)
  assert.equal(await a.engine.pass(await world.cloud.list()), false)
})

test('changes from elsewhere show here and go to the other browsers, also when something changes meanwhile', async () => {
  for (const [times, isDone] of [
    [7, true],
    [8, false]
  ] as const) {
    const { world, a, b } = await both()
    const files = await world.cloud.list()
    let left = times
    a.shown = async (_, given) => {
      assert.equal(given, files)
      if (left-- > 0) await a.add(`n${left}`)
    }
    const task = a.engine.apply(({ state, recent }) => {
      const at = { time: world.now, by: 'elsewhere' }
      for (const target of [state, recent]) target.set('p', new Map(target.get('p')).set('columns', { value: 7, at }))
    }, files)
    if (isDone) await task
    else await assert.rejects(task, Error)
    a.shown = null
    if (isDone) assert.equal(await a.engine.hasNews(), true)
    await settle(a, b)
    await allHave([a, b], [...Array.from({ length: times }, (_, at) => `n${at}`), 'one', 'three', 'two'])
    assert.equal((await b.doc()).prefs.columns, isDone ? 7 : emptyDoc().prefs.columns)
  }
})

test('what comes from the old sync takes the place of what is here, also when something changes meanwhile', async () => {
  for (const [times, isDone] of [
    [7, true],
    [8, false]
  ] as const) {
    const { world, a } = await one()
    const c = new Browser(world)
    await c.add('old')
    const files = await world.cloud.list()
    const { state } = (await a.engine.look(files)) ?? assert.fail()
    let left = times
    c.shown = async () => {
      if (left-- > 0) await c.add(`n${left}`)
    }
    const seen: number[] = []
    const link = await a.link()
    const task = c.engine.join(
      (doc, had) => {
        assert.equal(had, null)
        seen.push(doc.sparks.length)
        return { link, state, recent: new Map() }
      },
      files,
      {}
    )
    if (isDone) await task
    else await assert.rejects(task, Error)
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8])
    assert.equal((await c.titles()).join(), isDone ? 'one,two' : 'n0,n1,n2,n3,n4,n5,n6,n7,old')
  }
})

// ---- 13: duplicates ----
test('the same spark added in two browsers ends as one in all of them', async () => {
  const { world, a, b } = await both()
  const c = new Browser(world)
  await a.change((doc) => (doc.prefs.mergeDuplicates = true))
  await settle(a, b)
  await c.start()
  await a.add('same')
  await a.label('same', 'Work')
  await b.add('same')
  await b.label('same', 'Home')
  await settle(a, b, c)
  await allHave([a, b, c], ['one', 'same', 'three', 'two'])
  assert.deepEqual(sparkIn(await c.doc(), 'same').labels.toSorted(), ['Home', 'Work'])
})

// ---- 14: full or offline ----
test('a full cloud or no connection: the change stays here and goes out later', async () => {
  for (const accident of ['isFull', 'isOffline'] as const) {
    const { world, a, b } = await both()
    await a.add('four')
    const files = await world.cloud.list()
    world.cloud[accident] = true
    await assert.rejects(a.engine.pass(files), /storageQuotaExceeded|create failed/)
    await assert.rejects(a.engine.pass(files), /storageQuotaExceeded|create failed/)
    assert.deepEqual(await a.titles(), ['four', 'one', 'three', 'two'])
    world.cloud[accident] = false
    assert.deepEqual(await world.log(() => a.pass()), ['create A-new'])
    await settle(a, b)
    await allHave([a, b], ['four', 'one', 'three', 'two'])
  }
})

test('a deletion made offline goes out later', async () => {
  const { world, a, b } = await both()
  await a.remove('one')
  world.cloud.isOffline = true
  await assert.rejects(a.engine.pass([]), OfflineError)
  world.cloud.isOffline = false
  await settle(a, b)
  await allHave([a, b], ['three', 'two'])
})

test('a state in a file is as it was written', async () => {
  const state: State = new Map([['s5', new Map([['title', { value: 'x', at: { time: 3, by: 'me' } }]])]])
  assert.deepEqual(await decode(await encode(state, 'me')), state)
})

// ---- found by random tests and by reading ----
test('a spark the background adds through the same store while news come in stays', async () => {
  const { a, b } = await both()
  await b.add('four')
  await b.pass()
  a.remembered = async () => {
    a.remembered = null
    await a.shared.commit((doc) => {
      addTo(doc, 'five')
      return undefined
    })
  }
  await a.pass()
  await settle(a, b)
  await allHave([a, b], ['five', 'four', 'one', 'three', 'two'])
})

test('a file from a newer FireDial is read once, and again after an update of this one', async () => {
  const { world, a } = await both()
  const file = world.file('B-all')
  const content = file.content
  Object.assign(file, { content: await zipped(NEWER), props: { version: 'next' } })
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all'])
  assert.deepEqual(await world.log(() => a.pass()), [])
  const { known, ...link } = await a.link()
  const older = Object.entries(known).map(([id, version]) => [id, version.replace(/ is newer than .*/, ' is newer than 2020-01-01')] as const)
  a.data.data.set('syncLink', { ...link, known: Object.fromEntries(older) })
  file.content = content
  assert.deepEqual(await world.log(() => a.pass()), ['read B-all'])
  assert.deepEqual(await world.log(() => a.pass()), [])
})

test('what it knew of the cloud is lost while the cloud is empty: everything goes there again', async () => {
  const { world, a } = await one()
  a.data.data.delete('syncLink')
  world.cloud.files.clear()
  await settle(a)
  assert.equal(world.fileNames.length, 1)
  const b = new Browser(world)
  await b.start()
  await allHave([a, b], ['one', 'two'])
})

test('a change gets its time when it is noted, not when the cloud can be reached', async () => {
  const { world, a, b } = await both()
  await b.pass()
  await a.rename('one', 'first')
  await a.engine.note()
  world.now += HOUR
  await b.rename('one', 'second')
  await b.pass()
  world.now += HOUR
  await settle(a, b)
  await allHave([a, b], ['second', 'three', 'two'])
})

test('before sync has started there is nothing to note', async () => {
  const world = new World()
  const a = new Browser(world)
  await a.add('one')
  await a.engine.note()
  assert.equal(await readLink(a.data), null)
})

test('a file that is listed but gone keeps nothing else back', async () => {
  const { world, a, b } = await both()
  await b.add('four')
  await b.pass()
  await a.add('five')
  const files = await world.cloud.list()
  for (const [id, { name }] of world.cloud.files) if (!name.includes((await a.link()).client)) world.cloud.files.delete(id)
  await a.engine.pass(files)
  assert.ok((await world.titlesIn('A-new')).includes('five') || (await world.titlesIn('A-all')).includes('five'))
  await settle(a, b)
  await allHave([a, b], ['five', 'four', 'one', 'three', 'two'])
})
