// Updated browsers next to older FireDials, which know only state.json, on one made-up cloud.

import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'
import * as z from 'zod/mini'

import { allocSpark, allocView, emptyDoc, LabelName, normalViews, SparkUrl, toLabel } from '../model.ts'
import type { Doc, Filter, Spark, View } from '../model.ts'
import { parseDoc, Store } from '../store.ts'
import { Bridge } from './bridge.ts'
import { Engine } from './engine.ts'
import type { Found } from './engine.ts'
import { FakeCloud, memory, queueLock } from './fakecloud.ts'
import type { FakeCloudOptions } from './fakecloud.ts'
import { OlderFireDial } from './olderfiredial.ts'
import type { OlderOptions } from './olderfiredial.ts'
import { plain } from './read.ts'
import { takenIn } from './takeover.ts'

const START = 1_798_000_000_000
const SECOND = 1000
const HOUR = 3600 * SECOND

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined))

class World {
  now = START
  readonly cloud: FakeCloud

  constructor(options: Omit<FakeCloudOptions, 'now'> = {}) {
    this.cloud = new FakeCloud({ now: () => this.now, ...options })
  }
  older(options: OlderOptions = {}): OlderFireDial {
    return new OlderFireDial(this.cloud, { now: () => this.now, ...options })
  }
  private get file() {
    return [...this.cloud.files.values()].find(({ name }) => name === 'state.json') ?? assert.fail('no state.json')
  }
  get props(): Record<string, string> {
    return this.file.props
  }
  get content(): string {
    return this.file.content
  }
  get versions() {
    return this.file.versions
  }
  get id(): string {
    return [...this.cloud.files].find(([, { name }]) => name === 'state.json')?.[0] ?? assert.fail('no state.json')
  }
  // What an older FireDial would show.
  get doc(): Doc {
    return parseDoc(z.object({ doc: z.record(z.string(), z.unknown()) }).parse(JSON.parse(this.content)).doc)
  }
  get isMarked(): boolean {
    return /"mark":\d/.test(this.content)
  }
  // Only the versions from there on are left.
  forget(count: number): void {
    this.versions.splice(0, count)
  }
  // Once, right before or after the next time state.json is written.
  atWrite(when: 'before' | 'after', task: () => Promise<void>): void {
    const { cloud } = this
    const update = cloud.update.bind(cloud)
    cloud.update = async (id, content, props) => {
      if (cloud.files.get(id)?.name !== 'state.json') return update(id, content, props)
      cloud.update = update
      if (when === 'before') await task()
      await update(id, content, props)
      if (when === 'after') await task()
    }
  }
}

const add = (doc: Doc, title: string): Spark => allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null })
const spark = (doc: Doc, site: string): Spark => doc.sparks.find(({ url }) => url === `https://${site}.example/`) ?? assert.fail(`no spark ${site}`)
const view = (doc: Doc, title: string): View => normalViews(doc.views).find((each) => String(each.title) === title) ?? assert.fail(`no view ${title}`)
const names = (...texts: string[]): LabelName[] => texts.map((text) => LabelName.parse(text))
const titlesOf = (doc: Doc): string[] => doc.sparks.map(({ title }) => String(title)).toSorted()
const viewsOf = (doc: Doc): string[] => normalViews(doc.views).map(({ title }) => String(title))
const adding =
  (...titles: string[]) =>
  (doc: Doc): void =>
    titles.forEach((title) => add(doc, title))
const renaming =
  (site: string, title: string) =>
  (doc: Doc): void =>
    void (spark(doc, site).title = toLabel(title))
const removing =
  (site: string) =>
  (doc: Doc): void =>
    void doc.sparks.splice(doc.sparks.indexOf(spark(doc, site)), 1)

// An updated browser. kv: of an older one that is updated.
class Browser {
  readonly kv: ReturnType<typeof memory>
  readonly world: World
  readonly store: Store
  readonly engine: Engine
  readonly bridge: Bridge
  clock = 0

  constructor(world: World, kv = memory()) {
    this.world = world
    this.kv = kv
    const now = (): number => world.now + this.clock
    this.store = new Store(kv, queueLock(), () => Promise.resolve(1), now)
    const options = { store: this.store, kv, drive: world.cloud, now, device: () => Promise.resolve('Firefox') }
    this.engine = new Engine({ ...options, previews: () => Promise.resolve({}) })
    this.bridge = new Bridge({ ...options, engine: this.engine })
  }
  async start(): Promise<void> {
    const files = await this.world.cloud.list()
    const found = await this.bridge.look(files, await this.doc())
    if (found) await this.engine.take(found, files)
    else await this.engine.replace(null)
    await this.cycle()
  }
  // As sync does it. closes: after sending, before state.json.
  async run({ closes = false } = {}): Promise<void> {
    this.world.now += SECOND
    const { number, last } = await this.sync()
    if (await this.bridge.isDue(number)) await this.bridge.begin(await this.world.cloud.list(), number, last)
    await this.cycle(closes)
  }
  private async cycle(closes = false): Promise<void> {
    const files = await this.world.cloud.list()
    const hasWritten = await this.engine.pass(files, () => this.bridge.takeIn(files))
    if (!closes) await this.bridge.serve(files, hasWritten)
  }
  async sync(): Promise<{ number: number; last: number }> {
    const { sync } = await this.kv.get('sync')
    const { version, last } = z.object({ version: z.number(), last: z.optional(z.object({ at: z.number() })) }).parse(sync)
    return { number: version, last: last?.at ?? 0 }
  }
  async isDue(): Promise<boolean> {
    return this.bridge.isDue((await this.sync()).number)
  }
  async change(change: (doc: Doc) => void): Promise<void> {
    this.world.now += SECOND
    await this.store.commit(
      (doc) => {
        change(doc)
        return undefined
      },
      { unchecked: true }
    )
  }
  async doc(): Promise<Doc> {
    await this.store.load()
    return this.store.doc
  }
  async titles(): Promise<string[]> {
    return titlesOf(await this.doc())
  }
}

interface Setting {
  world: World
  a: Browser
  b: Browser
  older: OlderFireDial
}
// Two updated ones and an older one, all with the same; lacks: what the older one doesn't know.
async function together(
  start: (doc: Doc) => void = adding('a', 'b'),
  { lacks, ...options }: { lacks?: string[]; keeps?: number; wholeSeconds?: boolean } = {}
): Promise<Setting> {
  const world = new World(options)
  const a = new Browser(world)
  await a.store.load()
  await a.change((doc) => {
    doc.prefs.mergeDuplicates = false // it would hide one that's there twice
    start(doc)
  })
  await a.start()
  const b = new Browser(world)
  await b.start()
  const older = world.older({ lacks: lacks ?? [] })
  await older.run()
  for (const each of [a, b, a]) await each.run()
  return { world, a, b, older }
}
// The older one changes something and writes it.
async function writes({ world }: { world: World }, older: OlderFireDial, change: (doc: Doc) => void): Promise<void> {
  await older.change(change)
  world.now += SECOND
  await older.run()
}
// All look until each has read what the others wrote; then all have these sparks and state.json too.
async function allHave(world: World, all: readonly (Browser | OlderFireDial)[], titles: readonly string[]): Promise<void> {
  for (let round = 0; round < 3; round++) {
    for (const each of all) await each.run()
    world.now += 61 * SECOND
  }
  for (const each of all) assert.deepEqual(await each.titles(), titles)
  assert.deepEqual(titlesOf(world.doc), titles)
  const docs = await Promise.all(all.flatMap((each) => (each instanceof Browser ? [each.doc()] : [])))
  assert.equal(new Set(docs.map(plain)).size, 1, 'the same in all updated ones')
  const { content } = world
  for (const each of all) await each.run()
  assert.equal(world.content, content, 'and nobody goes on writing')
}

// The second one looks and writes while the first one reads what an older one wrote.
async function atOnce(a: Browser, b: Browser): Promise<void> {
  const { cloud } = a.world
  cloud.before = async (request) => {
    if (request !== 'readVersion') return
    cloud.before = null
    await b.run()
  }
  await a.run()
  assert.equal(cloud.before, null)
}

// ---- what an older one writes ----

test('what an older one adds, changes and deletes is in all updated ones, once', async () => {
  const { world, a, b, older } = await together(adding('a', 'b', 'c'))
  await writes({ world }, older, (doc) => {
    add(doc, 'new')
    renaming('a', 'renamed')(doc)
    removing('b')(doc)
  })
  const { content } = world
  await a.run()
  assert.deepEqual(await a.titles(), ['c', 'new', 'renamed'])
  assert.equal(world.content, content, 'it says what is known: not written again')
  await allHave(world, [a, b, older], ['c', 'new', 'renamed'])
})

test('two updated ones take in the same write at the same time: it is there once, with the same id', async () => {
  const { world, a, b, older } = await together()
  await writes({ world }, older, adding('new'))
  await atOnce(a, b)
  await allHave(world, [a, b, older], ['a', 'b', 'new'])
})

test('what an older one wrote is told from what it started from, not from the newest', async () => {
  const { world, a, b, older } = await together()
  await older.change(adding('theirs'))
  await older.look()
  await a.change((doc) => {
    add(doc, 'ours')
    renaming('b', 'renamed')(doc)
  })
  await a.run()
  world.now += SECOND
  await older.send() // without having seen what a wrote
  assert.deepEqual(titlesOf(world.doc), ['a', 'b', 'theirs'])
  await allHave(world, [b, a, older], ['a', 'ours', 'renamed', 'theirs'])
})

test('two older ones write at the same moment: nothing is lost', async () => {
  const { world, a, b, older } = await together()
  const other = world.older()
  await other.run()
  await older.change(adding('one'))
  await other.change((doc) => {
    add(doc, 'two')
    removing('a')(doc)
  })
  await older.send()
  await other.send()
  assert.equal(world.versions.at(-1)?.content.slice(0, 20), world.versions.at(-2)?.content.slice(0, 20), 'the same number')
  await allHave(world, [a, b, older, other], ['b', 'one', 'two'])
})

test('an older one writes at the same moment as an updated one: the next look finds it', async () => {
  for (const when of ['before', 'after'] as const) {
    const { world, a, b, older } = await together()
    await older.change(adding('theirs'))
    world.atWrite(when, () => older.send())
    await a.change(adding('ours'))
    await a.run()
    assert.deepEqual(await a.titles(), ['a', 'b', 'ours'])
    assert.equal(world.isMarked, when === 'before')
    await a.run()
    assert.deepEqual(await a.titles(), ['a', 'b', 'ours', 'theirs'])
    await allHave(world, [a, b, older], ['a', 'b', 'ours', 'theirs'])
  }
})

test('two older ones gave the same id to two sparks and views: what each does later is done to its own', async () => {
  const { world, a, b, older } = await together()
  const other = world.older()
  await other.run()
  for (const [each, title] of [
    [older, 'one'],
    [other, 'two']
  ] as const) {
    // prettier-ignore
    await each.change((doc) => {
      add(doc, title)
      allocView(doc, title)
    })
  }
  const ids = [spark(await older.doc(), 'one').id, spark(await other.doc(), 'two').id]
  assert.equal(ids[0], ids[1])
  await older.send()
  await other.send()
  await other.change((doc) => {
    renaming('two', 'second')(doc)
    view(doc, 'two').title = LabelName.parse('Second')
  })
  await other.send()
  await atOnce(a, b)
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'b', 'one', 'second'])
  assert.deepEqual(viewsOf(await a.doc()).toSorted(), ['Second', 'one'])
  await other.change(removing('two'))
  await other.send() // it has the other one's id for it still
  await allHave(world, [a, b, older, other], ['a', 'b', 'one'])
  assert.deepEqual(viewsOf(await b.doc()).toSorted(), ['Second', 'one'])
})

test('the version an older one started from is gone from the cloud: nothing counts as deleted', async () => {
  const { world, a, b, older } = await together()
  await a.change(adding('ours'))
  await a.run()
  await older.change((doc) => {
    add(doc, 'theirs')
    removing('b')(doc)
  })
  await older.send()
  world.forget(world.versions.length - 1)
  await allHave(world, [b, a, older], ['a', 'b', 'ours', 'theirs'])
})

test('what was changed here after an older one wrote stays', async () => {
  const { world, a, b, older } = await together()
  await writes({ world }, older, (doc) => {
    renaming('a', 'theirs')(doc)
    removing('b')(doc)
  })
  await a.change((doc) => {
    renaming('a', 'ours')(doc)
    renaming('b', 'kept')(doc)
  })
  await allHave(world, [a, b, older], ['kept', 'ours'])
})

test('a wrong clock here changes nothing: what an older one wrote after it saw this counts', async () => {
  const { world, a, b, older } = await together()
  a.clock = 5 * HOUR
  await a.change(renaming('a', 'ours'))
  await a.run()
  await older.look()
  await writes({ world }, older, renaming('a', 'theirs'))
  await allHave(world, [b, a, older], ['b', 'theirs'])
})

test('whole seconds, as OneDrive has them: several writes in one of them are told apart', async () => {
  const { world, a, b, older } = await together(undefined, { wholeSeconds: true })
  const other = world.older()
  await other.run()
  await older.change(adding('one'))
  await other.change(adding('two'))
  await older.send()
  await other.send()
  await older.change(adding('three'))
  await older.send()
  assert.equal(new Set(world.versions.slice(-3).map(({ changed }) => changed)).size, 1)
  await allHave(world, [a, b, older, other], ['a', 'b', 'one', 'three', 'two'])
})

// ---- what an older one can't know ----

test('labels, their order, settings and Line stay when an older one does not know them, and its own changes come', async () => {
  const lacks = ['labels', 'arranged', 'showDuplicates', 'labelSort', 'viewSort']
  const start = (doc: Doc): void => {
    adding('a', 'b')(doc)
    doc.labels = names('one', 'two')
    doc.arranged = names('two', 'one')
    Object.assign(doc.prefs, { showDuplicates: false, labelSort: 'date', layout: 'rows' })
  }
  const { world, a, b, older } = await together(start, { lacks })
  await writes({ world }, older, (doc) => {
    doc.prefs.columns = 7
    doc.prefs.layout = 'wide'
  })
  await allHave(world, [a, b, older], ['a', 'b'])
  for (const doc of [await a.doc(), await b.doc(), world.doc]) {
    assert.deepEqual([doc.labels, doc.arranged], [names('one', 'two'), names('two', 'one')])
    const { showDuplicates, labelSort, layout, columns } = doc.prefs
    assert.deepEqual([showDuplicates, labelSort, layout, columns], [false, 'date', 'rows', 7])
  }
  await writes({ world }, older, (doc) => void (doc.prefs.layout = 'list'))
  await a.run()
  assert.equal((await a.doc()).prefs.layout, 'list')
})

test('a filter stays as it is when an older one knows less of it, and state.json has all of it again at once', async () => {
  const rules: [all: boolean, include: string[], exclude: string[], words: string[], order: string[]][] = [
    [false, ['x'], [], [], []],
    [false, ['x'], ['y', 'Trip'], [], []],
    [false, ['x', 'Trip'], ['y'], [], []],
    [true, ['x'], ['Trip'], [], []],
    [true, ['Trip'], [], [], []],
    [true, ['x', 'y'], [], [], []],
    [true, [], ['x'], [], []],
    [false, ['x'], [], ['rome'], ['text rome', 'label x']],
    [true, ['x'], [], ['rome'], ['text rome', 'label x']],
    [true, [], [], ['bus', 'rome'], []]
  ]
  for (const lacks of [
    ['order', 'strict'],
    ['words', 'order', 'strict']
  ]) {
    for (const [all, include, exclude, words, order] of rules) {
      const rule: Filter = { all, include: names(...include), exclude: names(...exclude), words, order, strict: true }
      const start = (doc: Doc): void => {
        adding('a', 'b')(doc)
        allocView(doc, 'Trip').rule = structuredClone(rule)
      }
      const { world, a, b, older } = await together(start, { lacks })
      await writes({ world }, older, adding('new'))
      assert.doesNotMatch(world.content, /strict/)
      await a.run()
      assert.deepEqual(view(world.doc, 'Trip').rule, rule)
      await b.run()
      for (const each of [a, b]) assert.deepEqual([view(await each.doc(), 'Trip').rule, await each.titles()], [rule, ['a', 'b', 'new']])
    }
  }
})

test('an older one changes a filter: the order goes on with the chips that are left', async () => {
  const start = (doc: Doc): void => void Object.assign(allocView(doc, 'Trip').rule, { words: ['rome', 'bus'], order: ['text bus', 'label trip', 'text rome'] })
  const { world, a, older } = await together(start, { lacks: ['order'] })
  await writes({ world }, older, (doc) => void (view(doc, 'Trip').rule.words = ['new', 'bus']))
  await a.run()
  const { words, order } = view(await a.doc(), 'Trip').rule
  assert.deepEqual([words.toSorted(), order], [['bus', 'new'], ['text bus', 'label trip', 'text new']]) // prettier-ignore
})

test('names with a comma stay when an older one can not read them, and what it does change comes', async () => {
  const start = (doc: Doc): void => {
    add(doc, 'a').labels = names('x', 'old', 'red, blue')
    add(doc, 'b').labels = names('red, blue')
    allocView(doc, 'cats, dogs')
    allocView(doc, 'Plain').rule = { all: true, include: names('red, blue', 'x'), exclude: names('no, never'), words: [], order: [], strict: true }
    allocView(doc, 'salt, pepper')
  }
  const { world, a, b, older } = await together(start, { lacks: ['commas', 'labels', 'arranged', 'words', 'order', 'strict'] })
  const views = structuredClone((await a.doc()).views)
  assert.deepEqual(viewsOf(await older.doc()), ['View', 'Plain'])
  await writes({ world }, older, (doc) => {
    spark(doc, 'a').labels = names('x', 'theirs')
    spark(doc, 'b').labels = names('theirs')
  })
  for (const each of [a, b, a, b]) await each.run()
  for (const doc of [await a.doc(), await b.doc(), world.doc]) {
    assert.deepEqual([spark(doc, 'a').labels.toSorted(), spark(doc, 'b').labels.toSorted()], [names('red, blue', 'theirs', 'x'), names('red, blue', 'theirs')]) // prettier-ignore
    assert.deepEqual(doc.views, views)
  }
  await older.run()
  await writes({ world }, older, (doc) => void (view(doc, 'View').title = LabelName.parse('New')))
  await a.run()
  assert.deepEqual(viewsOf(await a.doc()), ['New', 'Plain', 'salt, pepper'])
})

test('All renamed by an older one is All here, and its own views for Unlabeled and Offline do not come', async () => {
  const { world, a, older } = await together()
  await writes({ world }, older, adding('new'))
  const gone = ['unlabeled', 'offline'].map((kind, at) => ({ id: 50 + at, kind, title: kind, sort: 'name', order: [], rule: {} }))
  const last = world.versions.at(-1) ?? assert.fail()
  last.content = last.content
    .replace('"title":"All"', '"title":"Everything"')
    .replace('"views":[', `"views":[${gone.map((each) => JSON.stringify(each)).join()},`)
  assert.match(last.content, /Everything/)
  await a.run()
  assert.deepEqual((await a.doc()).views.map(({ kind, title }) => `${kind} ${title}`), ['all All']) // prettier-ignore
  assert.deepEqual(await a.titles(), ['a', 'b', 'new'])
})

// ---- state.json for the older ones ----

test('whoever changes something writes state.json at once, with its mark; an older one takes it', async () => {
  const { world, a, older } = await together()
  const before = Number(world.props['version'])
  await a.change(adding('new'))
  await a.run()
  assert.deepEqual(titlesOf(world.doc), ['a', 'b', 'new'])
  const { version, device, savedAt, mark } = z
    .object({ version: z.number(), device: z.string(), savedAt: z.number(), mark: z.number() })
    .parse(JSON.parse(world.content))
  assert.deepEqual([device, savedAt, mark], ['Firefox', world.now, world.now])
  assert.ok(version >= before + 2 && version < before + 2 + 1_000_000)
  assert.deepEqual(world.props, { version: String(version), device: 'Firefox', savedAt: String(world.now), sparks: '3', mark: String(version) })
  await older.run()
  assert.deepEqual(await older.titles(), ['a', 'b', 'new'])
})

test('two that write at the same time use different numbers', async () => {
  const { world, a, b } = await together()
  await b.change(adding('two'))
  world.atWrite('before', () => b.run())
  await a.change(adding('one'))
  await a.run()
  const numbers = world.versions.slice(-2).map(({ content }) => /"version":(\d+)/.exec(content)?.[1])
  assert.equal(new Set(numbers).size, 2)
})

test('one that closed before it wrote state.json: another one does, a minute after it first saw that', async () => {
  const { world, a, b } = await together()
  await a.change(adding('new'))
  await a.run({ closes: true })
  await b.run()
  assert.deepEqual(await b.titles(), ['a', 'b', 'new'])
  world.now += 59 * SECOND - 1
  await b.run() // a second later still
  assert.deepEqual(titlesOf(world.doc), ['a', 'b'])
  world.now -= SECOND - 1
  await b.run()
  assert.deepEqual(titlesOf(world.doc), ['a', 'b', 'new'], 'after exactly a minute')
})

test('the minute starts over once state.json was right again, and a clock put back does not stretch it', async () => {
  const { world, a, b } = await together()
  await a.change(adding('new'))
  await a.run({ closes: true })
  await b.run()
  await a.change(removing('new'))
  await a.run({ closes: true })
  await b.run()
  world.now += HOUR
  await a.change(adding('again'))
  await a.run({ closes: true })
  await b.run()
  assert.deepEqual(titlesOf(world.doc), ['a', 'b'])
  b.clock = -HOUR
  await b.run()
  assert.deepEqual(titlesOf(world.doc), ['a', 'again', 'b'])
})

test('state.json that is right is not written, however long', async () => {
  const { world, a, b } = await together()
  const { content } = world
  for (let round = 0; round < 3; round++) {
    for (const each of [a, b]) await each.run()
    world.now += HOUR
  }
  assert.equal(world.content, content)
  assert.equal(world.cloud.log.at(-1), 'list')
})

test('state.json deleted is written again, with a higher number', async () => {
  const { world, a, b, older } = await together()
  const number = Number(world.props['version'])
  world.cloud.files.delete(world.id)
  await a.run()
  assert.ok(Number(world.props['version']) > number)
  await writes({ world }, older, adding('new'))
  await allHave(world, [b, a, older], ['a', 'b', 'new'])
})

test('Google keeps the old props: the mark counts only with its own version', async () => {
  const { world, older } = await together()
  assert.equal(world.props['mark'], world.props['version'])
  await writes({ world }, older, adding('new'))
  assert.ok(world.props['mark'])
  assert.notEqual(world.props['mark'], world.props['version'])
})

test('nothing is read twice, and nothing is asked while state.json is the one known', async () => {
  const { world, a, b, older } = await together()
  const { log } = world.cloud
  await a.run()
  await writes({ world }, older, adding('new'))
  await a.run()
  const from = log.length
  await a.run()
  assert.deepEqual(log.slice(from), ['list'])
  await b.run()
  await writes({ world }, older, adding('newer'))
  const next = log.length
  await b.run()
  assert.equal(log.slice(next).filter((line) => line === 'readHead state.json').length, 1)
  assert.ok(b.kv.data.has('syncVersions'))
})

test('before anything is known here, nothing is written', async () => {
  const world = new World()
  await new Browser(world).bridge.serve([], true)
  assert.deepEqual(world.cloud.log, [])
})

// ---- a start ----

const look = async (world: World, own = emptyDoc()): Promise<Found> =>
  (await new Browser(world).bridge.look(await world.cloud.list(), own)) ?? assert.fail('nothing there')

test('a start with an empty cloud finds nothing', async () => {
  assert.equal(await new Browser(new World()).bridge.look([], emptyDoc()), null)
})

test('a start where only state.json is there takes it, with what it does not know as here', async () => {
  const world = new World()
  const older = world.older({ lacks: ['showDuplicates'] })
  await writes({ world }, older, adding('a'))
  const own = emptyDoc()
  own.prefs.showDuplicates = false
  const found = await look(world, own)
  assert.deepEqual([titlesOf(found.doc), found.doc.prefs.showDuplicates, found.isUnsent, found.known], [['a'], false, true, {}]) // prettier-ignore
  assert.deepEqual(found.state.get(`s${spark(found.doc, 'a').id}`)?.get('title')?.at, { time: 1, by: 'start' }, 'as old as its number: any change is newer')
  assert.deepEqual(takenIn(found.state, world.id), { order: world.now, time: world.now })
  const [a, b] = [new Browser(world), new Browser(world)]
  for (const each of [a, b]) await each.start()
  await allHave(world, [a, b, older], ['a'])
})

test('a start where the cloud shows no versions of state.json takes only what the updated ones wrote', async () => {
  const { world } = await together()
  world.cloud.versions = () => Promise.resolve([])
  assert.deepEqual(titlesOf((await look(world)).doc), ['a', 'b'])
})

test('a start with files of updated ones: a write of an older one that nobody took in yet is in it', async () => {
  const { world, a, b, older } = await together()
  const before = await look(world)
  assert.deepEqual([titlesOf(before.doc), before.isUnsent], [['a', 'b'], undefined])
  await writes({ world }, older, adding('new'))
  const found = await look(world)
  assert.deepEqual([titlesOf(found.doc), found.isUnsent], [['a', 'b', 'new'], true])
  assert.equal(Object.keys(found.known).length, Object.keys(before.known).length)
  assert.ok(Object.keys(found.known).length)
  const c = new Browser(world)
  await c.start()
  assert.deepEqual(await c.titles(), ['a', 'b', 'new'])
  await allHave(world, [a, b, c, older], ['a', 'b', 'new'])
})

// ---- the update, and the way back ----

test('the first time after the update: what was not sent yet is there too', async () => {
  const world = new World()
  const [one, two] = [world.older(), world.older()]
  await writes({ world }, one, adding('a', 'b', 'c'))
  await two.run()
  const kv = memory()
  const older = world.older({ kv })
  await older.run()
  await writes({ world }, one, renaming('c', 'theirs'))
  await older.change((doc) => {
    add(doc, 'mine')
    removing('b')(doc)
  })
  const a = new Browser(world, kv)
  assert.equal(await a.isDue(), true)
  await a.run()
  assert.equal(await a.isDue(), false)
  assert.deepEqual(await a.titles(), ['a', 'mine', 'theirs'])
  await allHave(world, [a, one, two], ['a', 'mine', 'theirs'])
})

test('two are updated, each with something not sent yet: both have both, each under one id', async () => {
  const world = new World()
  const kvs = [memory(), memory()]
  const olders = kvs.map((kv) => world.older({ kv }))
  const [first, second] = olders
  assert.ok(first && second)
  await writes({ world }, first, adding('a', 'b'))
  await second.run()
  await first.change(adding('one'))
  await second.change((doc) => {
    add(doc, 'two')
    renaming('a', 'renamed')(doc)
  })
  const [a, b] = kvs.map((kv) => new Browser(world, kv))
  assert.ok(a && b)
  await allHave(world, [a, b], ['b', 'one', 'renamed', 'two'])
})

test('an older one that is updated after others have been for long: nothing of theirs goes', async () => {
  const { world, a, b } = await together()
  const kv = memory()
  const older = world.older({ kv })
  await older.run()
  await a.change((doc) => {
    add(doc, 'ours')
    removing('b')(doc)
  })
  await a.run()
  await older.change((doc) => {
    add(doc, 'mine')
    renaming('a', 'renamed')(doc)
  })
  const c = new Browser(world, kv)
  await allHave(world, [c, a, b], ['mine', 'ours', 'renamed'])
})

test('sync was never on, or stopped: there is nothing to go over from', async () => {
  const a = new Browser(new World())
  assert.equal(await a.bridge.isDue(0), false)
})

test('back to an older release and forward again: told by the number, or by a change it made', async () => {
  for (const hasSent of [true, false]) {
    const { world, a, b, older: other } = await together()
    assert.equal(await a.isDue(), false)
    const back = world.older({ kv: a.kv })
    await back.run()
    assert.equal(await a.isDue(), false, 'it did nothing')
    await back.change((doc) => {
      add(doc, 'meanwhile')
      removing('b')(doc)
    })
    if (hasSent) await back.run()
    await b.change(adding('ours'))
    await b.run()
    assert.equal(await a.isDue(), true)
    await a.run()
    assert.deepEqual(await a.titles(), ['a', 'meanwhile', 'ours'])
    assert.equal(await a.isDue(), false)
    await allHave(world, [a, b, other], ['a', 'meanwhile', 'ours'])
  }
})

test('all go back to an older release and forward again, long after: what they did is there', async () => {
  for (const kept of [Infinity, 2, 1]) {
    const { world, a, b } = await together(adding('a', 'b', 'c'))
    const backs = [a, b].map(({ kv }) => world.older({ kv }))
    const [one, two] = backs
    assert.ok(one && two)
    for (const [at, back] of [one, two, one, two].entries()) {
      await writes({ world }, back, adding(`n${at}`))
    }
    await writes({ world }, one, removing('b'))
    await writes({ world }, two, renaming('a', 'renamed'))
    await one.run()
    if (kept < Infinity) world.forget(world.versions.length - kept)
    await allHave(world, [a, b], ['c', 'n0', 'n1', 'n2', 'n3', 'renamed'])
  }
})

// ---- what each browser remembers of it ----

test('the rest of what sync has noted stays when state.json is read or written', async () => {
  const { world, a, b } = await together()
  for (const each of [a, b]) {
    const { sync } = await each.kv.get('sync')
    await each.kv.set({ sync: { ...z.record(z.string(), z.unknown()).parse(sync), on: true, device: 'mine' } })
  }
  await a.change(adding('new'))
  await a.run()
  await b.run()
  for (const each of [a, b]) assert.deepEqual(each.kv.data.get('sync'), { on: true, device: 'mine', version: Number(world.props['version']) })
})

test('the old sync was at work here: another number, or a revision nobody noted', async () => {
  const { a } = await together()
  const { number } = await a.sync()
  assert.deepEqual([await a.bridge.isDue(number), await a.bridge.isDue(number + 1)], [false, true])
  await a.kv.remove('syncEdits')
  assert.equal(await a.bridge.isDue(number), true)
})

test('a browser that only read state.json has nothing to send, and notes nothing new', async () => {
  const { world, a, b } = await together()
  await a.change(adding('new'))
  await a.run()
  const from = world.cloud.log.length
  await b.run()
  assert.deepEqual(world.cloud.log.slice(from).filter((line) => /^(create|update)/.test(line)), []) // prettier-ignore
  const set = vi.spyOn(b.kv, 'set')
  await b.run()
  assert.deepEqual(set.mock.calls, [])
})

test('the cloud shows no versions of state.json: nothing is taken in or found, and it is still written', async () => {
  const { world, a, older } = await together()
  await writes({ world }, older, adding('new'))
  const versions = world.cloud.versions.bind(world.cloud)
  world.cloud.versions = () => Promise.resolve([])
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'b'])
  const number = Number(world.props['version'])
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const c = new Browser(world)
  await c.start()
  assert.ok(Number(world.props['version']) > number)
  assert.deepEqual(titlesOf(world.doc), ['a', 'b'])
  world.cloud.versions = versions
  await allHave(world, [a, c, older], ['a', 'b', 'new'])
  for (const [id, { name }] of world.cloud.files) if (name !== 'state.json') world.cloud.files.delete(id)
  world.cloud.versions = () => Promise.resolve([])
  assert.equal(await new Browser(world).bridge.look(await world.cloud.list(), emptyDoc()), null)
})

test('the next number is at least two more, and a new state.json is written once', async () => {
  const { world, a } = await together()
  const number = Number(world.props['version'])
  vi.spyOn(Math, 'random').mockReturnValue(0)
  await a.change(adding('new'))
  await a.run()
  assert.equal(Number(world.props['version']), number + 2)
  world.cloud.files.delete(world.id)
  const from = world.cloud.log.length
  await a.run()
  assert.deepEqual(world.cloud.log.slice(from).filter((line) => line.endsWith(' state.json')), ['create state.json']) // prettier-ignore
})

test('what is known here is broken: what an older one wrote meanwhile comes in all the same', async () => {
  const { world, a, b, older } = await together()
  await writes({ world }, older, adding('new'))
  await a.kv.set({ syncAll: 'broken' })
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'b', 'new'])
  await allHave(world, [b, a, older], ['a', 'b', 'new'])
})

test('what is known here is broken: an old write whose start is gone does not undo what came after it', async () => {
  const world = new World()
  const a = new Browser(world)
  await a.store.load()
  await a.change(adding('a'))
  await a.start()
  const older = world.older()
  await older.run()
  await writes({ world }, older, renaming('a', 'theirs'))
  await a.run()
  await a.change(renaming('a', 'ours'))
  await a.run()
  world.forget(world.versions.length - 2)
  for (const [id, { name }] of world.cloud.files) if (name !== 'state.json') world.cloud.files.delete(id)
  await a.kv.set({ syncAll: 'broken' })
  await a.run()
  assert.deepEqual(await a.titles(), ['ours'])
})

test('state.json deleted in OneDrive starts with the first version again: writes to it count', async () => {
  const { world, a, b, older } = await together(undefined, { wholeSeconds: true })
  for (const title of ['x', 'y', 'z']) {
    await a.change(renaming('a', title))
    await a.run()
  }
  await b.run()
  world.cloud.files.delete(world.id)
  await a.run()
  await older.look()
  await writes({ world }, older, renaming('a', 'theirs'))
  world.forget(1)
  await a.run()
  assert.deepEqual(await a.titles(), ['b', 'theirs'])
  await allHave(world, [a, b, older], ['b', 'theirs'])
})

test('the start is gone, and a clock here is ahead: what it changed after seeing this counts', async () => {
  const { world, a, older } = await together()
  a.clock = 5 * HOUR
  await a.change(renaming('a', 'ours'))
  await a.run()
  await older.run()
  await writes({ world }, older, renaming('a', 'theirs'))
  world.forget(world.versions.length - 1)
  await a.run()
  assert.deepEqual(await a.titles(), ['b', 'theirs'])
})

// ---- the update, step by step ----

test('the first one to be updated reads one version, not all of them', async () => {
  const world = new World()
  const [older, kv] = [world.older(), memory()]
  for (const title of ['a', 'b', 'c']) await writes({ world }, older, adding(title))
  await world.older({ kv }).run()
  const from = world.cloud.log.length
  await new Browser(world, kv).run()
  assert.equal(world.cloud.log.slice(from).filter((line) => line === 'readVersion state.json').length, 2) // once more after it
})

test('two are updated at the same moment, each with a new spark by the same id: both are there', async () => {
  const world = new World()
  const kvs = [memory(), memory()]
  const olders = kvs.map((kv) => world.older({ kv }))
  for (const [at, title] of ['one', 'two'].entries()) {
    const older = olders[at] ?? assert.fail()
    await older.run()
    if (!at) await writes({ world }, older, adding('a'))
    if (!at) await olders[1]?.run()
    await older.change(adding(title))
  }
  const [a, b] = kvs.map((kv) => new Browser(world, kv))
  assert.ok(a && b)
  world.cloud.before = async (request) => {
    if (request !== 'create') return
    world.cloud.before = null
    await b.run()
  }
  await a.run()
  await allHave(world, [a, b], ['a', 'one', 'two'])
})

test('what was not sent counts as changed at the update, however wrong the clock is', async () => {
  const { world, a, b } = await together()
  const kv = memory()
  const older = world.older({ kv })
  await older.run()
  await a.change(renaming('a', 'ours'))
  await a.run()
  await older.look()
  await older.change(renaming('a', 'mine'))
  const c = new Browser(world, kv)
  c.clock = -HOUR
  await c.run()
  assert.deepEqual(await c.titles(), ['b', 'mine'])
  await allHave(world, [a, b, c], ['b', 'mine'])
})

test('what was not sent, of a spark that has another id by now, goes to its own', async () => {
  const { world, a, b, older } = await together()
  const kv = memory()
  const other = world.older({ kv })
  await other.run()
  await older.change(adding('one'))
  await other.change(adding('two'))
  await older.send()
  await other.send()
  await a.run()
  await other.change(renaming('two', 'second'))
  const c = new Browser(world, kv)
  await c.run()
  assert.deepEqual(await c.titles(), ['a', 'b', 'one', 'second'])
  await allHave(world, [a, b, c], ['a', 'b', 'one', 'second'])
})

// A goes back to an older release.
const goesBack = (world: World, { kv }: Browser): OlderFireDial => world.older({ kv })

test('back and forward again: what state.json had not been told of yet is there once', async () => {
  const { world, a, b, older } = await together()
  await a.change((doc) => {
    add(doc, 'new')
    allocView(doc, 'Trip')
  })
  await a.run({ closes: true })
  const back = goesBack(world, a)
  await back.change((doc) => void (view(doc, 'Trip').title = LabelName.parse('Journey')))
  await a.run()
  assert.ok(a.kv.data.has('syncServed'))
  assert.deepEqual([await a.titles(), viewsOf(await a.doc())], [['a', 'b', 'new'], ['Journey']])
  await allHave(world, [a, b, older], ['a', 'b', 'new'])
})

test('back and forward again: what was known of state.json is looked at anew', async () => {
  const { world, a } = await together()
  await goesBack(world, a).change(adding('new'))
  const { number, last } = await a.sync()
  await a.bridge.begin(await world.cloud.list(), number, last)
  assert.deepEqual(a.kv.data.get('syncServed'), { file: '', number, order: 0, latest: 0, since: 0, isOwn: false })
})

test('back and forward again while state.json is gone: what came through it is still there', async () => {
  const { world, a, older } = await together()
  const back = goesBack(world, a)
  await writes({ world }, older, (doc) => {
    add(doc, 'theirs')
    renaming('a', 'renamed')(doc)
  })
  await back.run()
  world.cloud.files.delete(world.id)
  await a.run()
  assert.deepEqual(await a.titles(), ['b', 'renamed', 'theirs'])
  assert.deepEqual(titlesOf(world.doc), ['b', 'renamed', 'theirs'])
})

test('back and forward again, its version is gone: what it had read is there, but what others changed later counts', async () => {
  const { world, a, b, older } = await together(adding('a', 'b', 'c'))
  const back = goesBack(world, a)
  await b.change(renaming('b', 'before'))
  await b.run() // and is off
  await writes({ world }, older, (doc) => {
    add(doc, 'n1')
    renaming('b', 'theirs')(doc)
    renaming('c', 'theirs')(doc)
  })
  await back.run()
  await b.change(renaming('c', 'ours')) // without having seen that
  await b.engine.pass(await world.cloud.list())
  await writes({ world }, older, adding('n2'))
  await writes({ world }, older, adding('n3'))
  world.forget(world.versions.length - 1)
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'n1', 'n2', 'n3', 'ours', 'theirs'])
  await allHave(world, [a, b, older], ['a', 'n1', 'n2', 'n3', 'ours', 'theirs'])
})

test('back and forward again without a time noted: what it had read is newer than what it knew', async () => {
  const { world, a, older } = await together()
  await a.change(renaming('a', 'ours'))
  await a.run()
  const back = goesBack(world, a)
  await writes({ world }, older, renaming('a', 'theirs'))
  await back.run()
  const { number } = await a.sync()
  await a.kv.set({ sync: { version: number } })
  await writes({ world }, older, adding('n'))
  world.forget(world.versions.length - 1)
  await a.run()
  assert.deepEqual(await a.titles(), ['b', 'n', 'theirs'])
})

test('all versions are there: they say when each change was made, not the last one read', async () => {
  for (const forgets of [false, true]) {
    const { world, a, b, older } = await together()
    const back = goesBack(world, a)
    await writes({ world }, older, renaming('a', 'theirs'))
    await b.run()
    const taken = world.versions.length
    await b.change(renaming('a', 'ours'))
    await b.engine.pass(await world.cloud.list()) // closed before state.json
    await writes({ world }, older, adding('n'))
    await back.run()
    if (forgets) world.forget(taken - 1) // the last one taken in is still there
    await a.run()
    assert.deepEqual(await a.titles(), ['b', 'n', 'ours'])
  }
})

test('the version it read was written or taken in by an updated one: nothing in it counts as changed later', async () => {
  for (const isByOlder of [false, true]) {
    const { world, a, b, older } = await together()
    const c = new Browser(world)
    await c.start()
    for (const [each, title] of [
      [b, 'first'],
      [c, 'second']
    ] as const) {
      // prettier-ignore
      await each.change(renaming('a', title))
      await each.engine.note() // that's its time
    }
    await b.run()
    if (isByOlder) {
      await writes({ world }, older, adding('n'))
      await b.run()
    }
    const back = goesBack(world, a)
    await back.run()
    await back.change(renaming('b', 'mine'))
    await c.engine.pass(await world.cloud.list())
    world.forget(world.versions.length - 1)
    await a.run()
    assert.deepEqual(await a.titles(), ['mine', ...(isByOlder ? ['n'] : []), 'second'])
  }
})

test('an older one updated late, versions gone: what it had read comes, and what it never saw stays', async () => {
  const start = (doc: Doc): void => {
    adding('a', 'b')(doc)
    allocView(doc, 'Trip')
  }
  const { world, a, older } = await together(start)
  const kv = memory()
  const late = world.older({ kv })
  await a.change((doc) => {
    add(doc, 'ours')
    allocView(doc, 'Mine')
  })
  await a.run({ closes: true })
  await writes({ world }, older, (doc) => {
    renaming('a', 'renamed')(doc)
    add(doc, 'n1')
    view(doc, 'Trip').title = LabelName.parse('Journey')
  })
  await writes({ world }, older, adding('n2'))
  await late.run()
  world.forget(world.versions.length - 1)
  const c = new Browser(world, kv)
  await c.run()
  assert.deepEqual([await c.titles(), viewsOf(await c.doc()).toSorted()], [['b', 'n1', 'n2', 'ours', 'renamed'], ['Journey', 'Mine']]) // prettier-ignore
  await allHave(world, [c, a, older], ['b', 'n1', 'n2', 'ours', 'renamed'])
})

test('the first one to be updated takes state.json as it is, whatever it had read before', async () => {
  const world = new World()
  const [older, kv] = [world.older(), memory()]
  await writes({ world }, older, adding('a', 'b'))
  await writes({ world }, older, renaming('a', 'first'))
  await world.older({ kv }).run()
  await writes({ world }, older, renaming('a', 'second'))
  world.forget(1)
  const a = new Browser(world, kv)
  await a.run()
  assert.deepEqual(await a.titles(), ['b', 'second'])
})

test('back and forward again: a write from before what it had read, its start gone, brings only its new sparks', async () => {
  const { world, a, b, older } = await together()
  await older.change((doc) => {
    add(doc, 'n')
    renaming('a', 'theirs')(doc)
  })
  await b.change(renaming('b', 'ours'))
  world.atWrite('before', () => older.send()) // b's write hides it
  await b.run()
  world.forget(world.versions.length - 2)
  const back = goesBack(world, a)
  await back.run()
  await back.change(adding('mine'))
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'mine', 'n', 'ours'])
})

test('back and forward again: a new spark others took in already is there once, by the same id', async () => {
  const { world, a, b, older } = await together()
  const back = goesBack(world, a)
  await writes({ world }, older, adding('n1'))
  await b.run()
  await b.change(adding('ours'))
  await b.run()
  await writes({ world }, older, adding('n2'))
  await writes({ world }, older, adding('n3'))
  await back.run()
  world.forget(world.versions.length - 1)
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'b', 'n1', 'n2', 'n3', 'ours'])
  await allHave(world, [a, b, older], ['a', 'b', 'n1', 'n2', 'n3', 'ours'])
})

test('updated while state.json is gone, with nobody updated before: all that is here goes up', async () => {
  for (const hidesVersions of [false, true]) {
    const world = new World()
    const [older, kv] = [world.older(), memory()]
    await writes({ world }, older, adding('a', 'b'))
    const mine = world.older({ kv })
    await mine.run()
    await mine.change((doc) => {
      add(doc, 'mine')
      removing('b')(doc)
    })
    if (hidesVersions) world.cloud.versions = () => Promise.resolve([])
    else world.cloud.files.delete(world.id)
    const a = new Browser(world, kv)
    await a.run()
    assert.deepEqual(await a.titles(), ['a', 'mine'])
    const { id } = spark(await a.doc(), 'a')
    assert.deepEqual((await a.engine.known())?.get(`s${id}`)?.get('title')?.at, { time: 1, by: 'start' }, 'the same in every browser')
    assert.deepEqual(titlesOf(world.doc), ['a', 'mine'])
  }
})

test('with nothing synced the old way, there is nothing to go over', async () => {
  const { world, a } = await together()
  await a.kv.remove('syncBase')
  const [before, from] = [structuredClone(a.kv.data), world.cloud.log.length]
  await a.bridge.begin(await world.cloud.list(), 0, 0)
  assert.deepEqual(a.kv.data, before)
  assert.deepEqual(world.cloud.log.slice(from), ['list'])
})

test('back and forward again: of two versions with the same number, the one it had read says when', async () => {
  const { world, a, b, older } = await together()
  const [back, other] = [goesBack(world, a), world.older()]
  await other.run()
  await writes({ world }, older, renaming('a', 'theirs'))
  await other.look()
  await older.change(adding('one'))
  await other.change(renaming('b', 'two'))
  await older.send()
  await back.look()
  world.now += SECOND
  await b.change(renaming('a', 'ours'))
  await b.engine.note()
  world.now += SECOND
  await other.send()
  await b.engine.pass(await world.cloud.list())
  world.forget(world.versions.length - 2)
  await a.run()
  assert.deepEqual(await a.titles(), ['one', 'ours', 'two'])
})

test('back and forward again: a spark deleted in a version that is gone and brought back later is there', async () => {
  const { world, a, older } = await together()
  const back = goesBack(world, a)
  const was = structuredClone(spark(await older.doc(), 'b'))
  await writes({ world }, older, removing('b'))
  await writes({ world }, older, adding('n'))
  await back.run()
  await writes({ world }, older, (doc) => void doc.sparks.push(was)) // undone there
  world.forget(world.versions.length - 2)
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'b', 'n'])
})

test('back and forward again: a new spark that got another URL before it was read is there once', async () => {
  const { world, a, older } = await together()
  const back = goesBack(world, a)
  await writes({ world }, older, renaming('b', 'renamed'))
  await writes({ world }, older, adding('one'))
  await writes({ world }, older, adding('new'))
  await writes({ world }, older, (doc) => void (spark(doc, 'new').url = SparkUrl.parse('https://other.example/')))
  await back.run()
  world.forget(world.versions.length - 3)
  await a.run()
  assert.deepEqual(await a.titles(), ['a', 'new', 'one', 'renamed'])
})
