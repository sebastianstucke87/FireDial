// The real store and engine against a made-up cloud, with accidents at every request and every write here: answers that get lost,
// changes at the same moment, browsers that close halfway, copied profiles, storage that breaks, a month that passes, files that
// somebody deletes. At the end all must agree, no spark may be lost, and nobody may go on writing.
// EXCHANGE_RUNS=2000 looks for longer, EXCHANGE_SEED=880 EXCHANGE_RUNS=1 repeats a run that failed.

import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'

import { allocSpark, joinLabels, knownLabels, LabelName, SparkUrl, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { Store } from '../store.ts'
import type { KeyValue } from '../store.ts'
import { Engine } from './engine.ts'
import { FakeCloud, memory, queueLock } from './fakecloud.ts'
import { plain } from './read.ts'
import { generator } from './testing.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined) // files that can't be read
})

class ClosedError extends Error {}

class World {
  readonly random: () => number
  readonly cloud: FakeCloud
  readonly browsers: Browser[]
  readonly added = new Set<string>()
  readonly deleted = new Set<string>()
  readonly events = { closed: 0, 'no answer': 0, 'at the same moment': 0, copied: 0, broken: 0, 'no state': 0, 'a month later': 0, 'all deleted': 0 }
  now = 1_798_000_000_000
  isCalm = true
  titles = 0
  meanwhile: Promise<void> = Promise.resolve() // may go on after the request it interrupted has failed
  private isBusy = false

  constructor(seed: number) {
    this.random = generator(seed)
    this.cloud = new FakeCloud({ now: () => this.now, wholeSeconds: this.random() < 0.5 })
    this.browsers = [new Browser(this), new Browser(this), new Browser(this)]
    this.cloud.fails = () => {
      if (this.isCalm || this.random() > 0.05) return null
      this.events['no answer']++
      return this.random() < 0.5 ? 'before' : 'after'
    }
    this.cloud.before = async () => {
      if (this.isCalm || this.isBusy || this.random() > 0.1) return
      const other = this.pick(this.browsers)
      if (!other) return
      this.isBusy = true
      this.events['at the same moment']++
      this.meanwhile = other.try(() => other.act())
      await this.meanwhile
      this.isBusy = false
    }
  }
  pick<T>(list: readonly T[]): T | undefined {
    return list[Math.floor(this.random() * list.length)]
  }
}

class Browser {
  readonly data: ReturnType<typeof memory>
  isAway = false
  hasStarted = false
  writesLeft = Infinity
  store: Store
  private engine: Engine
  private readonly world: World
  private readonly clock: number

  constructor(world: World, data = memory()) {
    this.world = world
    this.data = data
    this.clock = (world.random() - 0.5) * 4 * HOUR
    ;[this.store, this.engine] = this.open()
  }
  private open(): [Store, Engine] {
    this.writesLeft = Infinity
    const kv: KeyValue = {
      ...this.data,
      set: (items) => (this.writesLeft-- <= 0 ? Promise.reject(new ClosedError()) : this.data.set(items))
    }
    const now = (): number => Math.floor(this.world.now + this.clock)
    const store = new Store(kv, queueLock(), () => Promise.resolve(1), now)
    const [previews, device] = [() => Promise.resolve({}), () => Promise.resolve('Test')]
    return [store, new Engine({ store, kv, drive: this.world.cloud, now, previews, device })]
  }
  // What the user or the engine does; it may close halfway, or the cloud may not answer.
  async try(task: () => Promise<void>): Promise<void> {
    try {
      await task()
    } catch (error) {
      if (error instanceof ClosedError) {
        ;[this.store, this.engine] = this.open()
        this.world.events.closed++
      } else if (!(error instanceof Error) || !error.message.startsWith('Fake cloud')) throw error
    }
  }

  // Something the user does, noting which sparks came and went.
  async act(): Promise<void> {
    await this.store.load()
    const had = new Set(this.store.doc.sparks.map(({ url }) => String(url)))
    try {
      const chance = this.world.random()
      if (chance > 0.93) await this.store.undo()
      else if (chance > 0.89) await this.store.redo()
      else await this.change(chance)
    } finally {
      await this.store.load()
      for (const { url } of this.store.doc.sparks) if (!had.delete(url)) this.world.added.add(url)
      for (const url of had) this.world.deleted.add(url)
    }
  }
  private async change(chance: number): Promise<void> {
    await this.store.commit(
      (doc) => {
        edit(this.world, doc, chance)
        return undefined
      },
      { unchecked: true }
    )
  }
  async sync(): Promise<void> {
    const files = await this.world.cloud.list()
    if (this.hasStarted) {
      await this.engine.pass(files)
      return
    }
    const found = await this.engine.look(files)
    if (found && !this.store.doc.sparks.length) await this.engine.take(found, files)
    else await this.engine.replace(found)
    this.hasStarted = true
  }
}

function edit(world: World, doc: Doc, chance: number): void {
  const spark = world.pick(doc.sparks)
  const label = LabelName.parse(world.pick(['Work', 'Home', 'News', 'later']) ?? 'x')
  const known = world.pick(knownLabels(doc))
  if (chance < 0.35 || !spark) {
    const title = `t${world.titles++}`
    allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null, labels: [label] })
  } else if (chance < 0.45) doc.sparks = doc.sparks.filter((each) => each !== spark)
  else if (chance < 0.65) spark.title = toLabel(`t${world.titles++}`)
  else if (chance < 0.75) spark.labels = spark.labels.length ? [] : [label]
  else if (chance < 0.8) doc.prefs.columns = 3 + Math.floor(world.random() * 5)
  else if (chance < 0.85) doc.sparks.push(...doc.sparks.splice(0, 1))
  else if (known) joinLabels(doc, [known], label)
}

// ---- what goes wrong ----
async function copyProfile(world: World, browser: Browser): Promise<void> {
  if (world.browsers.length >= 6) return
  const data = memory()
  for (const [key, value] of browser.data.data) data.data.set(key, structuredClone(value))
  const copy = new Browser(world, data)
  copy.hasStarted = true
  world.browsers.push(copy)
  await copy.store.load()
  world.events.copied++
}
// Some sparks are gone from storage, or the state is. What only this browser knew nobody can bring back.
function breakSparks(world: World, { data: { data } }: Browser): void {
  const sparks = data.get('sparks')
  const kept = Array.isArray(sparks) ? sparks.filter(() => world.random() < 0.5) : []
  const [had, has, state] = [JSON.stringify(sparks), JSON.stringify(kept), String(data.get('syncAll'))]
  for (const url of world.added) if (had.includes(url) && !has.includes(url) && !state.includes(url)) world.deleted.add(url)
  data.set('sparks', kept)
  world.events.broken++
}
function loseState(world: World, { data: { data } }: Browser): void {
  const [state, sparks] = [String(data.get('syncAll')), JSON.stringify(data.get('sparks'))]
  for (const url of world.added) if (state.includes(url) && !sparks.includes(url)) world.deleted.add(url)
  data.delete('syncAll')
  world.events['no state']++
}
function deleteAll({ cloud, events }: World): void {
  for (const [id, { name }] of cloud.files) if (name.startsWith('sync-')) cloud.files.delete(id)
  events['all deleted']++
}
async function accident(world: World, browser: Browser): Promise<void> {
  if (world.random() < 0.08) browser.writesLeft = Math.floor(world.random() * 5)
  if (world.random() < 0.01) await copyProfile(world, browser)
  if (world.random() < 0.01) breakSparks(world, browser)
  if (world.random() < 0.005) loseState(world, browser)
  if (world.random() < 0.004) deleteAll(world)
}

// ---- a run ----
async function start({ browsers }: World): Promise<void> {
  const [first] = browsers
  assert.ok(first)
  for (let at = 0; at < 4; at++) await first.act()
  for (const browser of browsers) {
    await browser.store.load()
    await browser.sync()
  }
}
async function play(world: World): Promise<void> {
  world.isCalm = false
  for (let step = 0; step < 60; step++) {
    await world.meanwhile
    world.now += world.random() * 60_000
    const browser = world.pick(world.browsers)
    assert.ok(browser)
    if (world.random() < 0.06) browser.isAway = !browser.isAway
    if (world.random() < 0.02) {
      world.now += 32 * DAY
      world.events['a month later']++
    }
    if (world.random() < 0.7) await browser.try(() => browser.act())
    await accident(world, browser)
    if (!browser.isAway && world.random() < 0.7) await browser.try(() => browser.sync())
  }
  await world.meanwhile
  world.isCalm = true
}
// All look and send until nothing more gets written.
async function calmDown(world: World): Promise<boolean> {
  const writes = (): number => world.cloud.log.filter((line) => /^(create|update)/.test(line)).length
  for (let round = 0; round < 12; round++) {
    const before = writes()
    for (const browser of world.browsers) {
      browser.writesLeft = Infinity
      world.now += 1000
      await browser.sync()
    }
    if (writes() === before) return true
  }
  return false
}
async function run(world: World): Promise<string[]> {
  await start(world)
  await play(world)
  const problems = (await calmDown(world)) ? [] : ['they never stop writing']
  const docs: Doc[] = []
  for (const { store } of world.browsers) {
    await store.load()
    docs.push(store.doc)
  }
  const [right] = docs
  assert.ok(right)
  docs.forEach((doc, at) => {
    if (plain(doc) !== plain(right)) problems.push(`browser ${at} differs:\n  ${plain(doc)}\n  ${plain(right)}`)
  })
  const urls = new Set(right.sparks.map(({ url }) => String(url)))
  for (const url of world.added) if (!urls.has(url) && !world.deleted.has(url)) problems.push(`${url} is lost`)
  if (world.cloud.files.size > 20) problems.push(`${world.cloud.files.size} files`)
  return problems
}

// Together under 4 seconds, with every kind of accident among them.
const runs = Number(process.env['EXCHANGE_RUNS'] ?? 8)
const first = Number(process.env['EXCHANGE_SEED'] ?? 1)
// Not checked for a run by hand, nor under Stryker: changed code may shift the numbers without being wrong.
const isFixed = !process.env['EXCHANGE_RUNS'] && !process.env['EXCHANGE_SEED'] && !process.env['STRYKER_MUTATOR_WORKER']

test('browsers that sync while much goes wrong all agree and lose no spark', { timeout: Math.max(120_000, runs * 5000) }, async () => {
  const happened = new Map<string, number>()
  for (let seed = first; seed < first + runs; seed++) {
    let problems: string[]
    try {
      const world = new World(seed)
      problems = await run(world)
      for (const [event, count] of Object.entries(world.events)) happened.set(event, (happened.get(event) ?? 0) + count)
    } catch (error) {
      problems = [error instanceof Error ? (error.stack ?? error.message) : String(error)]
    }
    assert.equal(problems.slice(0, 3).join('\n').slice(0, 5000), '', `seed ${seed} failed; EXCHANGE_SEED=${seed} EXCHANGE_RUNS=1 repeats it`)
  }
  if (isFixed) for (const [event, count] of happened) assert.ok(count, `the fixed seeds never had: ${event}`)
})
