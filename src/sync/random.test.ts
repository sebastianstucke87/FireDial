// What sync must survive. Up to 7 made-up browsers change everything a user can, offline and with wrong clocks; they see
// each other's files late or half, lose answers, close halfway, get copied profiles, are put back from an old disk backup,
// break their storage and clean up or delete files. At the end all must agree and no change may be lost.
// SYNC_RUNS=2000 looks for longer, SYNC_SEED=880 SYNC_RUNS=1 repeats a run that failed. testing.ts has the browsers.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { applySide } from '../history.ts'
import {
  addLabels,
  allocSpark,
  allocView,
  canonicalize,
  deleteLabels,
  deleteView,
  emptyDoc,
  joinLabels,
  keepingLabels,
  knownLabels,
  labelKey,
  LabelName,
  moveInView,
  normalViews,
  removeLabels,
  SparkUrl,
  ThumbId,
  toLabel,
  withOrder
} from '../model.ts'
import type { Doc, Spark, SparkId, View, ViewId } from '../model.ts'
import { plain, read } from './read.ts'
import { copy, isNewer, World } from './testing.ts'
import type { Browser, Write } from './testing.ts'
import { travel } from './travel.ts'

// ---- what a user does ----
interface Choice {
  chance: number // which of the changes it is
  spark: SparkId | undefined
  view: ViewId | undefined
  label: LabelName
  some: Set<SparkId> // those selected
  other: LabelName | undefined // one to rename, merge or delete
}

function choose(world: World, doc: Doc): Choice {
  // Few names, so that they meet often; some that trip up code.
  const labels = ['Work', 'work', 'Home', 'News', 'To do', 'Später', 'constructor', '__proto__', '#1', 'a/b', '!x', '@7']
  const chance = world.random()
  const spark = world.pick(doc.sparks)?.id
  const view = world.pick(normalViews(doc.views))?.id
  const label = LabelName.parse(world.pick(labels) ?? 'x')
  const some = new Set(doc.sparks.filter(() => world.random() < 0.3).map(({ id }) => id))
  return { chance, spark, view, label, some, other: world.pick(knownLabels(doc)) }
}

function addSpark(world: World, doc: Doc, label: LabelName): void {
  const title = toLabel(`t${Math.floor(world.random() * 99)}`)
  allocSpark(doc, { title, url: SparkUrl.parse(`https://n${Math.floor(world.random() * 40)}.example/`), thumb: null, labels: [label] })
}

// Edit, a new preview, labels on the selected ones, Delete.
function changeSpark(world: World, doc: Doc, spark: Spark, { chance, some, label }: Choice): void {
  const chosen = doc.sparks.filter(({ id }) => some.has(id))
  if (chance < 0.24) spark.title = toLabel(`t${Math.floor(world.random() * 99)}`)
  else if (chance < 0.28) spark.url = SparkUrl.parse(`https://u${Math.floor(world.random() * 400)}.example/`)
  else if (chance < 0.33) spark.thumb = ThumbId.parse(`p${Math.floor(world.random() * 99)}`)
  else if (chance < 0.43) addLabels(chosen, [label])
  else if (chance < 0.48) removeLabels(chosen, [label])
  else doc.sparks = doc.sparks.filter(({ id }) => id !== spark.id)
}

// Dragging sparks within a view.
function drag(world: World, doc: Doc, view: View, some: ReadonlySet<SparkId>): void {
  const target = world.pick(view.order) ?? null
  moveInView(doc, view, [...some], target, world.random() < 0.5)
}

function changeFilter(world: World, view: View, label: LabelName): void {
  const words = ['alpha', 'beta', '!label work', 'label work', '@1']
  const isLabel = (name: LabelName): boolean => labelKey(name) === labelKey(label)
  const include = view.rule.include.filter(() => world.random() < 0.6)
  const kept = view.rule.words.filter(() => world.random() < 0.6)
  const exclude = [...view.rule.exclude.filter(() => world.random() < 0.6), ...(world.random() < 0.4 ? [label] : [])].filter(
    (name) => !include.some((other) => labelKey(other) === labelKey(name))
  )
  if (world.random() < 0.5 && !exclude.some(isLabel) && !include.some(isLabel)) include.push(label)
  if (world.random() < 0.4) kept.push(world.pick(words.filter((word) => !kept.includes(word))) ?? 'gamma')
  view.rule = withOrder({
    all: world.random() < 0.3,
    include,
    exclude: exclude.filter((name, i) => exclude.findIndex((other) => labelKey(other) === labelKey(name)) === i),
    words: kept,
    order: [],
    strict: true
  })
}

// Views, the orders and the settings.
function changePage(world: World, doc: Doc, { chance, view, some, label }: Choice): void {
  const at = doc.views.find(({ id }) => id === view)
  if (chance < 0.62 && at) deleteView(doc, at, world.random() < 0.2)
  else if (chance < 0.72 && at) drag(world, doc, at, some)
  else if (chance < 0.78) {
    const all = doc.views.find(({ kind }) => kind === 'all')
    if (all) drag(world, doc, all, some)
  } else if (chance < 0.86 && at) changeFilter(world, at, label)
  else if (chance < 0.88) doc.views.push(...doc.views.splice(Math.floor(world.random() * doc.views.length), 1))
  else if (chance < 0.91) doc.arranged = knownLabels(doc).toSorted(() => world.random() - 0.5)
  else if (chance < 0.94) doc.prefs.columns = 3 + Math.floor(world.random() * 5)
}

function act(world: World, browser: Browser): void {
  const choice = choose(world, browser.doc)
  const { chance, label, other } = choice
  world.commit(browser, (doc) => {
    const spark = doc.sparks.find(({ id }) => id === choice.spark)
    keepingLabels(doc, [], () => {
      if (chance < 0.14 || !spark) addSpark(world, doc, label)
      else if (chance < 0.56) changeSpark(world, doc, spark, choice)
      else if (chance < 0.6) allocView(doc, label)
      else changePage(world, doc, choice)
    })
    if (!world.isRenaming || !other) return
    if (chance > 0.94 && chance < 0.98) {
      joinLabels(doc, [other], label) // rename or merge
      browser.renames.push([other, label])
    } else if (chance >= 0.98) deleteLabels(doc, [other])
  })
  if (world.random() < 0.95) world.save(browser) // else it closed right after the change
}

function undo(world: World, browser: Browser): void {
  const step = browser.steps.pop()
  if (!step) return
  browser.undone.push(step)
  world.commit(browser, (doc) => (world.isFine ? travel(doc, step, 'undo') : applySide(doc, step.before)), true)
  world.save(browser)
}

// Also after others' changes came in between, which ends Redo in the app: harder than what happens there.
function redo(world: World, browser: Browser): void {
  const step = browser.undone.pop()
  if (!step) return
  browser.steps.push(step)
  world.commit(browser, (doc) => (world.isFine ? travel(doc, step, 'redo') : applySide(doc, step.after)), true)
  world.save(browser)
}

// A backup read in: every spark goes and comes again with a new id, as Import does it.
function readIn(world: World, browser: Browser): void {
  world.commit(browser, (doc) => {
    const old = doc.sparks.filter(() => world.random() < 0.8)
    doc.sparks = []
    for (const { title, url, thumb, labels } of old) allocSpark(doc, { title, url, thumb, labels: [...labels] })
  })
  world.save(browser)
}

// ---- what goes wrong ----
function copyProfile(world: World, browser: Browser): void {
  if (world.random() >= 0.004 || world.browsers.length >= 7) return
  world.browsers.push(copy(browser))
  world.events.copied += 1
}

// Put back from an old disk backup: doc, sync state and id as they were then.
function putBack(world: World, browser: Browser, old: Browser): void {
  const had = browser.seen
  Object.assign(browser, copy(old))
  // The cloud's files deleted first, then its author put back: nobody has the change any more.
  const newest = [...world.files.values()].flatMap((versions) => versions.at(-1) ?? [])
  const alive = new Set([...newest, ...world.browsers].flatMap(({ seen }) => [...seen]))
  const wasDeleted = (each: Write): boolean => [...world.files.values()].some((versions) => versions.at(-1)?.data === null && versions.at(-2)?.seen.has(each))
  for (const each of had) if (!alive.has(each) && wasDeleted(each)) world.destroyed.add(each)
  world.events['put back'] += 1
}

// Somebody deletes all files in the cloud.
function deleteAll(world: World): void {
  for (const [name, versions] of world.files) {
    for (const each of versions.at(-1)?.seen ?? []) if (!world.browsers.some(({ seen }) => seen.has(each))) world.destroyed.add(each)
    world.deletedFile(name)
  }
  world.events.deleted += 1
}

// Some or all of what's stored can't be read any more.
function breakStorage(world: World, browser: Browser): void {
  const share = world.later() < 0.3 ? 0 : world.later()
  const sparks = browser.doc.sparks.filter(() => world.later() < share)
  const views = browser.doc.views.filter(({ kind }) => kind === 'all' || world.later() < share)
  const broken = { ...browser.doc, sparks, views }
  canonicalize(broken)
  browser.unwritten ??= browser.doc
  browser.doc = broken
  world.events.broken += 1
}

// ---- a run ----
// Each else draws a number of its own: the chances add up one after the other.
function use(world: World, browser: Browser): void {
  if (world.random() < 0.6) return act(world, browser)
  if (world.random() < 0.3) return undo(world, browser)
  if (world.random() < 0.3) return redo(world, browser)
  if (world.random() < 0.02) readIn(world, browser)
}

function accident(world: World, browser: Browser, backups: Map<Browser, Browser>): void {
  copyProfile(world, browser)
  if (world.later() < 0.02) backups.set(browser, copy(browser))
  const old = world.later() < 0.01 ? backups.get(browser) : undefined
  if (old) putBack(world, browser, old)
  if (world.later() < 0.001) deleteAll(world)
  if (world.later() < 0.02) breakStorage(world, browser)
}

function sync(world: World, browser: Browser): void {
  if (world.random() < 0.6) world.look(browser, false)
  if (world.random() < 0.6) world.push(browser)
  if (world.random() < 0.01) world.cleanUp(browser, world.pick([...world.files.keys()]) ?? '')
}

// All read and send everything until nothing more gets written.
function calmDown(world: World): void {
  const count = (): number => [...world.files.values()].reduce((sum, versions) => sum + versions.length, 0)
  let rounds = 0
  for (let isQuiet = false; !isQuiet && rounds < 12; rounds++) {
    const before = count()
    for (const browser of world.browsers) {
      world.look(browser, true)
      world.push(browser)
    }
    isQuiet = count() === before
  }
  if (rounds >= 12) world.problems.push('they never stop writing')
  for (const browser of world.browsers) world.look(browser, true)
}

function play(world: World): void {
  const backups = new Map<Browser, Browser>()
  for (let step = 0; step < 120; step++) {
    world.time += world.random() * 20_000
    const browser = world.pick(world.browsers)
    if (!browser) continue
    if (world.random() < 0.04) browser.isAway = !browser.isAway
    use(world, browser)
    accident(world, browser, backups)
    if (!browser.isAway) sync(world, browser)
  }
  calmDown(world)
}

// ---- what must hold at the end ----
// A browser that has nothing and reads only the files.
function newcomer(world: World): Browser {
  const fresh = world.newBrowser(emptyDoc(), 'z', 0)
  fresh.state.clear()
  world.look(fresh, true)
  return fresh
}

// The changes somebody can still know of: what a browser that never came back hadn't sent nobody can.
function known(world: World): Set<Write> {
  const everywhere = [...[...world.files.values()].flat(), ...world.browsers].flatMap(({ seen }) => [...seen])
  return new Set(everywhere.filter((each) => !world.destroyed.has(each) || world.browsers.some(({ seen }) => seen.has(each))))
}

// Each field is as its newest change made it, and nobody who made another one had seen that change.
function checkNothingLost(world: World, doc: Doc): void {
  const sent = known(world)
  const newest = new Map<string, Write>()
  for (const each of world.writes) if (sent.has(each) && isNewer(each, newest.get(each.register))) newest.set(each.register, each)
  for (const each of world.writes) {
    const last = newest.get(each.register)
    if (world.isRenaming && each.register.includes(' #')) continue // a renamed label is one change, not one for each spark
    if (last && last !== each && sent.has(each) && each.seen.has(last)) {
      world.problems.push(`${each.register}: an older change won over one made with it in view`)
    }
  }
  if (world.isRenaming) return
  const sparks = new Map<number, Spark>(doc.sparks.map((spark) => [spark.id, spark]))
  for (const [register, each] of newest) checkField(world, register, each, sparks)
}

function checkField(world: World, register: string, last: Write, sparks: ReadonlyMap<number, Spark>): void {
  const space = register.indexOf(' ')
  const [id, what] = [register.slice(0, space), register.slice(space + 1)]
  const spark = sparks.get(Number(id))
  if (!spark) {
    const isContent = what.startsWith('is ') || what === 'title' || what === 'url' || (what.startsWith('#') && last.value === true)
    const isDeleted = world.deletions.some((gone) => gone.spark === Number(id) && isKnownTo(gone.seen, last, id, what))
    if (isContent && !isDeleted) world.problems.push(`${register}: lost, its spark is gone though nobody who deleted it knew of this change`)
    return
  }
  const is = valueOf(spark, what)
  // Two copies of one profile at the same moment: one stamp, one of the two counts.
  const isTie = world.writes.some(
    (other) => other !== last && other.register === register && other.at.time === last.at.time && other.at.by === last.at.by && other.value === is
  )
  if (is !== last.value && !isTie) world.problems.push(`${register}: is ${String(is)}, not ${String(last.value)}`)
}

// Whether who had seen these knew of the change. Whoever saw a later change of this spark by the same browser knew that
// it was back.
function isKnownTo(seen: ReadonlySet<Write>, last: Write, id: string, what: string): boolean {
  if (seen.has(last)) return true
  const all = [...seen]
  if (all.some(({ register, at }) => register === last.register && at.time === last.at.time && at.by === last.at.by)) return true
  return what.startsWith('is ') && all.some(({ register, at }) => register.startsWith(`${id} `) && at.by === last.at.by && at.time >= last.at.time)
}

function valueOf(spark: Spark, what: string): unknown {
  if (what.startsWith('is ')) return true
  if (what === 'title') return spark.title
  if (what === 'url') return spark.url
  if (what === 'thumb') return spark.thumb
  return spark.labels.some((label) => `#${labelKey(label)}` === what)
}

function run(world: World): string[] {
  play(world)
  const fresh = newcomer(world)
  const right = plain(read(fresh.state))
  for (const browser of world.browsers) {
    if (plain(browser.doc) !== right) world.problems.push(`${browser.by} differs from a new browser:\n  ${plain(browser.doc)}\n  ${right}`)
  }
  checkNothingLost(world, read(fresh.state))
  return world.problems
}

// As many as fit in about 4 seconds; from 9 on, these eight have every kind of accident among them.
const runs = Number(process.env['SYNC_RUNS'] ?? 8)
const first = Number(process.env['SYNC_SEED'] ?? 9)
// Not checked for a run by hand, nor under Stryker: changed code may shift the numbers without being wrong.
const isFixed = !process.env['SYNC_RUNS'] && !process.env['SYNC_SEED'] && !process.env['STRYKER_MUTATOR_WORKER']

test('browsers that change everything while much goes wrong all agree and lose nothing', { timeout: Math.max(120_000, runs * 5000) }, () => {
  const happened = new Map<string, number>()
  for (let seed = first; seed < first + runs; seed++) {
    let problems: string[]
    try {
      const world = new World(seed)
      problems = run(world)
      for (const [event, count] of Object.entries(world.events)) happened.set(event, (happened.get(event) ?? 0) + count)
    } catch (error) {
      problems = [error instanceof Error ? (error.stack ?? error.message) : String(error)]
    }
    assert.equal(problems.slice(0, 3).join('\n').slice(0, 5000), '', `seed ${seed} failed; SYNC_SEED=${seed} SYNC_RUNS=1 repeats it`)
  }
  if (isFixed) for (const [event, count] of happened) assert.ok(count, `the fixed seeds never had: ${event}`)
})
