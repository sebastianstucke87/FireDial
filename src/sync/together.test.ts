// Two browsers with this FireDial change things and sync, through whole Sync objects on one cloud. What both change is changed
// while neither reaches the cloud, the second one later, and then either one syncs first: the result has to be the same.

import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'

import {
  addLabels,
  allocSpark,
  allocView,
  arrangeLabels,
  chipOrder,
  deleteLabels,
  emptyDoc,
  joinLabels,
  keepingLabels,
  knownLabels,
  LabelName,
  LIMITS,
  normalViews,
  removeLabels,
  renameLabel,
  SparkUrl,
  ThumbId,
  toLabel
} from '../model.ts'
import type { Doc, Filter, Spark, View } from '../model.ts'
import { Store } from '../store.ts'
import { Sync } from '../sync.ts'
import { FakeCloud, memory, queueLock } from './fakecloud.ts'

// A change made out of reach of the cloud warns, as it should.
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => void vi.restoreAllMocks())

interface Browser {
  store: Store
  sync: Sync
}
interface World {
  cloud: FakeCloud
  a: Browser
  b: Browser
  pass: () => void // time goes by
}
type Change = (doc: Doc) => void
interface Action {
  change: Change
  gone?: string[] // labels it renames, merges or deletes: the others without a spark stay
}

const commit = (store: Store, { change, gone = [] }: Action): Promise<boolean> =>
  store.commit((doc) => {
    keepingLabels(doc, gone, () => {
      change(doc)
    })
    return undefined
  })
const edit = (browser: Browser, change: Change, gone: string[] = []): Promise<boolean> => commit(browser.store, { change, gone })

// Both have synced the same doc.
async function world(start: Change = () => undefined): Promise<World> {
  let time = Date.UTC(2026, 11, 1)
  const now = (): number => time
  const pass = (): void => void (time += 1000)
  const cloud = new FakeCloud({ now })
  const browser = async (): Promise<Browser> => {
    const kv = memory()
    const store = new Store(kv, queueLock(), undefined, now)
    await store.load()
    return { store, sync: new Sync(store, kv, cloud, now) }
  }
  const [a, b] = [await browser(), await browser()]
  await edit(a, start)
  await a.sync.start('a')
  pass()
  await b.sync.start('b')
  return { cloud, a, b, pass }
}

async function send({ pass }: World, browser: Browser): Promise<void> {
  pass()
  await browser.sync.run(false)
}
async function look({ pass }: World, browser: Browser): Promise<void> {
  pass()
  await browser.sync.run(true)
}

const written = (cloud: FakeCloud): number => cloud.log.filter((each) => /^(create|update|remove) /.test(each)).length

// Each in turn, until neither writes anything any more.
async function settle(both: World, order: readonly Browser[]): Promise<void> {
  for (let round = 0; round < 8; round++) {
    const before = written(both.cloud)
    for (const browser of order) await look(both, browser)
    if (written(both.cloud) === before) return
  }
  assert.fail('they keep writing')
}

// What the two should agree on: all but the ids for what's made next. Labels on a spark have no order of their own.
function shown({ sparks, views, labels, arranged, prefs }: Doc): unknown {
  return { sparks: sparks.map((spark) => ({ ...spark, labels: sorted(spark.labels) })), views, labels, arranged, prefs }
}
const sorted = (names: readonly string[]): string[] => names.toSorted((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))

function agreed({ a, b }: World): Doc {
  assert.deepEqual(shown(b.store.doc), shown(a.store.doc), 'both have the same')
  return a.store.doc
}

// The older change in a, the newer one in b, neither sent yet.
async function apart(start: Change, older: Action, newer: Action): Promise<World> {
  const both = await world(start)
  both.cloud.isOffline = true
  for (const [browser, action] of [
    [both.a, older],
    [both.b, newer]
  ] as const) {
    await commit(browser.store, action)
    await send(both, browser)
  }
  both.cloud.isOffline = false
  return both
}

// The doc both end up with: once with the older change's browser syncing first, once with the newer one's.
async function meet(start: Change, older: Change | Action, newer: Change | Action): Promise<Doc[]> {
  const action = (each: Change | Action): Action => (typeof each === 'function' ? { change: each } : each)
  const docs: Doc[] = []
  for (const isOlderFirst of [true, false]) {
    const both = await apart(start, action(older), action(newer))
    await settle(both, isOlderFirst ? [both.a, both.b] : [both.b, both.a])
    docs.push(agreed(both))
  }
  return docs
}

const names = (...labels: string[]): LabelName[] => labels.map((text) => LabelName.parse(text))
const wear = (doc: Doc, title: string, ...labels: string[]): Spark =>
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null, labels: names(...labels) })
const sparks =
  (...titles: string[]): Change =>
  (doc) => {
    for (const title of titles) wear(doc, title)
  }
const titles = (doc: Doc): string[] => doc.sparks.map((spark) => spark.title)
const sparkOf = (doc: Doc, at = 0): Spark => doc.sparks[at] ?? assert.fail('no spark')
const viewOf = (doc: Doc, at = 0): View => normalViews(doc.views)[at] ?? assert.fail('no view')
const viewTitles = (doc: Doc): string[] => normalViews(doc.views).map((view) => view.title)
const ruled = (doc: Doc, title: string, rule: Partial<Filter>): View => {
  const view = allocView(doc, title)
  view.rule = { ...view.rule, ...rule }
  return view
}
// The view's sparks in their order by hand, by title.
const byHand = (doc: Doc): string[] => viewOf(doc).order.map((id) => doc.sparks.find((spark) => spark.id === id)?.title ?? assert.fail('unknown spark'))

test('what one browser changed is in the other, as one undo step there', async () => {
  const both = await world(sparks('a'))
  await edit(both.a, sparks('x'))
  await edit(both.a, sparks('y'))
  await send(both, both.a)
  await look(both, both.b)
  assert.deepEqual(titles(agreed(both)), ['a', 'x', 'y'])
  await both.b.store.undo()
  assert.deepEqual(titles(both.b.store.doc), ['a'])
})

test('a held-up addition is in beside the newer one, each with an id of its own', async () => {
  for (const doc of await meet(sparks('a'), sparks('x'), sparks('y'))) {
    assert.deepEqual(titles(doc).toSorted(), ['a', 'x', 'y'])
    assert.equal(titles(doc)[0], 'a')
    assert.equal(new Set(doc.sparks.map((spark) => spark.id)).size, 3)
  }
})

test('a held-up deletion stays deleted', async () => {
  const remove: Change = (doc) => void doc.sparks.shift()
  for (const doc of await meet(sparks('a', 'b'), sparks('x'), remove)) assert.deepEqual(titles(doc), ['b', 'x'])
  for (const doc of await meet(sparks('a', 'b'), remove, sparks('x'))) assert.deepEqual(titles(doc), ['b', 'x'])
})

test('labels kept without a spark reach the other browser, and the last one gone is gone there too', async () => {
  const both = await world(sparks('a'))
  await edit(both.a, (doc) => void (doc.labels = names('one', 'two')))
  await send(both, both.a)
  await look(both, both.b)
  assert.deepEqual(both.b.store.doc.labels, ['one', 'two'])
  await edit(both.b, (doc) => void (doc.labels = []), ['one', 'two'])
  await send(both, both.b)
  await look(both, both.a)
  assert.deepEqual(agreed(both).labels, [])
})

test('a label deleted or renamed in one browser stays so when the other one changes something else', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one', 'x', 'y')
    wear(doc, 'two', 'z')
  }
  const other: Change = (doc) => void doc.sparks.pop()
  const cases: [Change, string[]][] = [
    [
      (doc) => {
        deleteLabels(doc, ['x'])
      },
      ['y', 'z']
    ],
    [(doc) => void renameLabel(doc, 'x', 'press'), ['press', 'y', 'z']]
  ]
  for (const [change, wanted] of cases) {
    const there = { change, gone: ['x'] }
    for (const doc of [...(await meet(start, there, other)), ...(await meet(start, other, there))]) {
      assert.deepEqual(sorted(knownLabels(doc)), wanted)
      assert.deepEqual(titles(doc), ['one'])
    }
  }
})

test('a new label stays when the other browser deletes its only spark meanwhile', async () => {
  const give: Change = (doc) => void addLabels(doc.sparks.slice(1), names('new'))
  const remove: Change = (doc) => void doc.sparks.pop()
  // The label came to the spark unseen by the deletion: the spark stays with it.
  for (const doc of [...(await meet(sparks('one', 'two'), give, remove)), ...(await meet(sparks('one', 'two'), remove, give))]) {
    assert.deepEqual([titles(doc), knownLabels(doc)], [['one', 'two'], ['new']])
  }
})

test('a label renamed, merged or deleted in one browser is so where the other one gave it to a spark or a view meanwhile', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one', 'x', 'y')
    wear(doc, 'two', 'x')
    wear(doc, 'three')
    wear(doc, 'four', 'z')
    ruled(doc, 'Mix', { include: names('y') })
  }
  const use: Change = (doc) => {
    addLabels(doc.sparks.slice(2), names('x'))
    viewOf(doc).rule.include.push(...names('x'))
  }
  const cases: [Change, string[][]][] = [
    [(doc) => void renameLabel(doc, 'x', 'press'), [['press', 'y'], ['press'], ['press'], ['press', 'z'], ['press', 'y']]],
    [
      (doc) => {
        joinLabels(doc, ['x'], LabelName.parse('y'))
      },
      [['y'], ['y'], ['y'], ['y', 'z'], ['y']]
    ],
    // Given there without knowing of the deletion: those keep it.
    [
      (doc) => {
        deleteLabels(doc, ['x'])
      },
      [['y'], [], ['x'], ['x', 'z'], ['x', 'y']]
    ]
  ]
  for (const [change, wanted] of cases) {
    const there = { change, gone: ['x'] }
    for (const doc of [...(await meet(start, there, use)), ...(await meet(start, use, there))]) {
      assert.deepEqual([...doc.sparks.map((spark) => sorted(spark.labels)), sorted(viewOf(doc).rule.include)], wanted)
    }
  }
})

test('a label only a view asks for, renamed in one browser, is so on the spark the other one gave it to', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one')
    ruled(doc, 'Mix', { include: names('x') })
  }
  const rename = { change: (doc: Doc) => void renameLabel(doc, 'x', 'press'), gone: ['x'] }
  const give: Change = (doc) => void addLabels(doc.sparks, names('x'))
  for (const doc of [...(await meet(start, rename, give)), ...(await meet(start, give, rename))]) {
    assert.deepEqual([sparkOf(doc).labels, viewOf(doc).rule.include], [['press'], ['press']])
  }
})

test('a label renamed or merged in both browsers gets the newer name', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one', 'x', 'own')
    wear(doc, 'two', 'y')
    wear(doc, 'three', 'z')
  }
  const to = (name: string): Action => ({ change: (doc) => void renameLabel(doc, 'x', name), gone: ['x'] })
  const cases: [string, string, string[][]][] = [
    ['theirs', 'mine', [['mine', 'own'], ['y'], ['z']]],
    ['y', 'theirs', [['own', 'theirs'], ['y'], ['z']]],
    ['theirs', 'y', [['own', 'y'], ['y'], ['z']]]
  ]
  for (const [older, newer, wanted] of cases) {
    for (const doc of await meet(start, to(older), to(newer))) {
      assert.deepEqual(
        doc.sparks.map((spark) => sorted(spark.labels)),
        wanted,
        `${older}, then ${newer}`
      )
    }
  }
})

test('a label merged into one that is renamed in the other browser goes along', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one', 'x')
    wear(doc, 'two', 'y')
  }
  const join: Action = {
    change: (doc) => {
      joinLabels(doc, ['x'], LabelName.parse('y'))
    },
    gone: ['x']
  }
  const rename: Action = { change: (doc) => void renameLabel(doc, 'y', 'new'), gone: ['y'] }
  for (const doc of [...(await meet(start, join, rename)), ...(await meet(start, rename, join))]) {
    assert.deepEqual(
      doc.sparks.map((spark) => spark.labels),
      [['new'], ['new']]
    )
  }
})

test('two labels merged into each other: one is left, the one of the newer merge', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one', 'x')
    wear(doc, 'two', 'y')
  }
  const join = (from: string, to: string): Action => ({
    change: (doc) => {
      joinLabels(doc, [from], LabelName.parse(to))
    },
    gone: [from]
  })
  for (const doc of await meet(start, join('y', 'x'), join('x', 'y'))) {
    assert.deepEqual(
      doc.sparks.map((spark) => spark.labels),
      [['y'], ['y']]
    )
  }
})

test('a spark changed in two browsers has both changes: name, URL, preview and labels each on their own', async () => {
  const start: Change = (doc) => void wear(doc, 'one', 'x', 'y')
  const changes: Change[] = [
    (doc) => void (sparkOf(doc).title = toLabel('renamed')),
    (doc) => void (sparkOf(doc).url = SparkUrl.parse('https://new.example/')),
    (doc) => void (sparkOf(doc).thumb = ThumbId.parse('t')),
    (doc) => void addLabels(doc.sparks, names('new')),
    (doc) => void removeLabels(doc.sparks, ['x'])
  ]
  const values = (spark: Spark): unknown[] => [spark.title, spark.url, spark.thumb, sorted(spark.labels)]
  for (const [at, older] of changes.entries()) {
    for (const newer of changes.slice(at + 1)) {
      const wanted = emptyDoc()
      for (const change of [start, older, newer]) change(wanted)
      for (const doc of await meet(start, older, newer)) assert.deepEqual(values(sparkOf(doc)), values(sparkOf(wanted)))
    }
  }
}, 30_000)

test('a spark changed the same way in two browsers: the newer name, the labels of both', async () => {
  const start: Change = (doc) => void wear(doc, 'one', 'x', 'y', 'z')
  const older: Change = (doc) => {
    sparkOf(doc).title = toLabel('there')
    sparkOf(doc).labels = names('x', 'z', 'theirs', 'shared')
  }
  const newer: Change = (doc) => {
    sparkOf(doc).title = toLabel('here')
    sparkOf(doc).labels = names('y', 'z', 'mine', 'Shared')
  }
  for (const doc of await meet(start, older, newer)) {
    assert.deepEqual([sparkOf(doc).title, sorted(sparkOf(doc).labels)], ['here', ['mine', 'Shared', 'theirs', 'z']])
  }
})

test('a spark deleted in one browser and changed in the other stays, as changed', async () => {
  const rename: Change = (doc) => void (sparkOf(doc, 1).title = toLabel('renamed'))
  const remove: Change = (doc) => void doc.sparks.pop()
  for (const doc of [...(await meet(sparks('one', 'two'), rename, remove)), ...(await meet(sparks('one', 'two'), remove, rename))]) {
    assert.deepEqual(titles(doc), ['one', 'renamed'])
  }
})

test('a view deleted in one browser and renamed in the other stays, under its new name', async () => {
  const start: Change = (doc) => void allocView(doc, 'Trip')
  const rename: Change = (doc) => void (viewOf(doc).title = LabelName.parse('Travel'))
  const remove: Change = (doc) => void (doc.views = doc.views.filter((view) => view.kind === 'all'))
  for (const doc of [...(await meet(start, rename, remove)), ...(await meet(start, remove, rename))]) assert.deepEqual(viewTitles(doc), ['Travel'])
})

test('a view changed in two browsers has both changes: name, sort, match and each chip on their own', async () => {
  const start: Change = (doc) => {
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
  const on =
    (change: (view: View) => void): Change =>
    (doc) => {
      change(viewOf(doc))
    }
  const values = ({ title, sort, rule }: View): unknown[] => [title, sort, rule.all, rule.include, rule.exclude, rule.words]
  for (const [at, older] of changes.entries()) {
    for (const newer of changes.slice(at + 1)) {
      const wanted = emptyDoc()
      for (const change of [start, on(older), on(newer)]) change(wanted)
      for (const doc of await meet(start, on(older), on(newer))) assert.deepEqual(values(viewOf(doc)), values(viewOf(wanted)))
    }
  }
}, 60_000)

test('a view renamed and sorted in both browsers has the newer name and sort', async () => {
  const to =
    (title: string, sort: View['sort']): Change =>
    (doc) => {
      Object.assign(viewOf(doc), { title: LabelName.parse(title), sort })
    }
  for (const doc of await meet((each) => void allocView(each, 'Mix'), to('There', 'date'), to('Here', 'address'))) {
    assert.deepEqual([viewOf(doc).title, viewOf(doc).sort], ['Here', 'address'])
  }
})

test('a view: a label is never included and left out at once, the newer one counts', async () => {
  const start: Change = (doc) => void ruled(doc, 'Mix', { all: true, include: names('a', 'b') })
  const include: Change = (doc) => void viewOf(doc).rule.include.push(...names('x'))
  const exclude: Change = (doc) => void viewOf(doc).rule.exclude.push(...names('X'))
  const rule = (doc: Doc): unknown[] => [viewOf(doc).rule.all, viewOf(doc).rule.include, viewOf(doc).rule.exclude]
  for (const doc of await meet(start, exclude, include)) assert.deepEqual(rule(doc), [true, ['a', 'b', 'x'], []])
  for (const doc of await meet(start, include, exclude)) assert.deepEqual(rule(doc), [true, ['a', 'b'], ['X']])
})

test('a view that each browser took one of its two chips from shows nothing', async () => {
  const start: Change = (doc) => void ruled(doc, 'Mix', { all: true, include: names('a', 'b') })
  const without =
    (name: string): Change =>
    (doc) =>
      void (viewOf(doc).rule.include = viewOf(doc).rule.include.filter((each) => each !== name))
  for (const doc of await meet(start, without('b'), without('a'))) assert.deepEqual([viewOf(doc).rule.all, viewOf(doc).rule.include], [false, []])
})

test('a view emptied in one browser shows every spark, also when the other one took a chip from it before', async () => {
  const start: Change = (doc) => void ruled(doc, 'Mix', { all: true, include: names('a', 'b') })
  const clear: Change = (doc) => void (viewOf(doc).rule.include = [])
  const less: Change = (doc) => void viewOf(doc).rule.include.pop()
  for (const doc of await meet(start, less, clear)) {
    assert.deepEqual([viewOf(doc).rule.all, viewOf(doc).rule.include], [true, []])
  }
})

const manual: Change = (doc) => {
  for (const title of ['one', 'two', 'three']) wear(doc, title, 'Work')
  allocView(doc, 'Work').sort = 'manual'
}
// These, in this order, in front of the others.
const drag =
  (...first: string[]): Change =>
  (doc) => {
    const view = viewOf(doc)
    const ids = doc.sparks.map((spark) => spark.id)
    const front = first.map((title) => doc.sparks.find((spark) => spark.title === title)?.id ?? assert.fail(title))
    view.order = [...front, ...ids.filter((id) => !front.includes(id))]
  }

test('a view sorted by hand in one browser keeps that order when the other one adds a spark or sorts it otherwise', async () => {
  const more: Change = (doc) => void wear(doc, 'four', 'Work')
  const dragged = drag('three', 'one', 'two')
  for (const doc of [...(await meet(manual, more, dragged)), ...(await meet(manual, dragged, more))]) {
    assert.deepEqual(byHand(doc), ['three', 'one', 'two', 'four'])
  }
  const byDate: Change = (doc) => void (viewOf(doc).sort = 'date')
  for (const doc of await meet(manual, byDate, dragged)) assert.deepEqual([viewOf(doc).sort, byHand(doc)], ['date', ['three', 'one', 'two']])
})

test('sorted by hand in both browsers for the first time: the newer order', async () => {
  for (const doc of await meet(manual, drag('two'), drag('three'))) assert.deepEqual(byHand(doc), ['three', 'one', 'two'])
  for (const doc of await meet(manual, drag('three'), drag('two'))) assert.deepEqual(byHand(doc), ['two', 'one', 'three'])
})

test('an order by hand from before: what each browser then dragged to the front is there', async () => {
  const start: Change = (doc) => {
    manual(doc)
    wear(doc, 'four', 'Work')
    drag('four')(doc)
  }
  for (const doc of await meet(start, drag('two', 'four'), drag('three', 'four'))) {
    assert.deepEqual(byHand(doc).slice(0, 2).toSorted(), ['three', 'two'])
    assert.deepEqual(byHand(doc).slice(2), ['four', 'one'])
  }
})

test('the same spark dragged in both browsers is where the newer drag put it', async () => {
  const start: Change = (doc) => {
    manual(doc)
    wear(doc, 'four', 'Work')
  }
  for (const doc of await meet(start, drag('four'), drag('one', 'four'))) assert.deepEqual(byHand(doc), ['one', 'four', 'two', 'three'])
  for (const doc of await meet(start, drag('one', 'four'), drag('four'))) assert.deepEqual(byHand(doc), ['four', 'one', 'two', 'three'])
})

test('chips added in one browser and moved in the other: both show, in the order given', async () => {
  const chips =
    (...words: string[]): Change =>
    (doc) =>
      void (viewOf(doc).rule = {
        ...viewOf(doc).rule,
        words: words.filter((word) => word !== 'Work'),
        order: words.map((word) => (word === 'Work' ? 'label work' : `text ${word}`))
      })
  const start: Change = (doc) => {
    allocView(doc, 'Work')
    chips('Work', 'a')(doc)
  }
  const added = chips('Work', 'a', 'b')
  const moved = chips('a', 'Work')
  for (const doc of [...(await meet(start, added, moved)), ...(await meet(start, moved, added))]) {
    assert.deepEqual(chipOrder(viewOf(doc).rule), ['text a', 'label work', 'text b'])
  }
})

test('undo and redo go through a sync that brought a change of the same spark', async () => {
  const both = await world((doc) => void wear(doc, 'one'))
  const { a, b } = both
  await edit(a, (doc) => void (sparkOf(doc).title = toLabel('renamed')))
  await a.store.undo()
  await edit(b, (doc) => void addLabels(doc.sparks, names('new')))
  await send(both, b)
  await look(both, a)
  const is = (): unknown[] => [sparkOf(a.store.doc).title, sparkOf(a.store.doc).labels]
  assert.deepEqual(is(), ['one', ['new']])
  await a.store.redo()
  assert.deepEqual(is(), ['renamed', ['new']], 'Redo is still there, and leaves alone what came in')
  await a.store.undo()
  assert.deepEqual(is(), ['one', ['new']])
  await a.store.redo()
  await settle(both, [a, b])
  assert.deepEqual([sparkOf(agreed(both)).title, sparkOf(b.store.doc).labels], ['renamed', ['new']])
})

test('undo takes back what came in first, then the change made here before, each only in its own fields', async () => {
  const both = await world((doc) => void wear(doc, 'one'))
  const { a, b } = both
  await edit(b, (doc) => void addLabels(doc.sparks, names('new')))
  await send(both, b)
  await edit(a, (doc) => void (sparkOf(doc).title = toLabel('renamed')))
  await look(both, a)
  const is = (): unknown[] => [sparkOf(a.store.doc).title, sparkOf(a.store.doc).labels]
  assert.deepEqual(is(), ['renamed', ['new']])
  await a.store.undo()
  assert.deepEqual(is(), ['renamed', []])
  await a.store.undo()
  assert.deepEqual(is(), ['one', []])
  await a.store.redo()
  await a.store.redo()
  assert.deepEqual(is(), ['renamed', ['new']])
  await settle(both, [a, b])
  assert.deepEqual([sparkOf(agreed(both)).title, sparkOf(b.store.doc).labels], ['renamed', ['new']])
})

test('the order of the labels by hand comes along, and the newer one counts', async () => {
  const start: Change = (doc) => void wear(doc, 'one', 'a', 'b', 'c')
  const arrange =
    (...labels: string[]): Change =>
    (doc) =>
      void (doc.arranged = names(...labels))
  for (const doc of await meet(start, arrange('b', 'a', 'c'), arrange('c', 'b', 'a'))) assert.deepEqual(doc.arranged, ['c', 'b', 'a'])
  const remove: Action = {
    change: (doc) => {
      deleteLabels(doc, ['b'])
    },
    gone: ['b']
  }
  for (const doc of [...(await meet(start, remove, arrange('c', 'b', 'a'))), ...(await meet(start, arrange('c', 'b', 'a'), remove))]) {
    assert.deepEqual(arrangeLabels(doc, 'manual'), ['c', 'a'])
  }
})

test('a renamed label keeps its age when the other browser changed something else', async () => {
  const start: Change = (doc) => void (doc.labels = names('a', 'b'))
  const rename: Action = { change: (doc) => void renameLabel(doc, 'a', 'x'), gone: ['a'] }
  for (const doc of await meet(start, rename, (each) => void (each.prefs.columns = 4))) {
    assert.deepEqual([doc.labels, doc.prefs.columns], [['x', 'b'], 4])
  }
})

test('settings changed in two browsers: each on its own, the same one as changed last', async () => {
  const columns =
    (count: number): Change =>
    (doc) =>
      void (doc.prefs.columns = count)
  for (const doc of await meet(sparks(), columns(4), (each) => void (each.prefs.layout = 'list'))) {
    assert.deepEqual([doc.prefs.columns, doc.prefs.layout], [4, 'list'])
  }
  for (const doc of await meet(sparks(), columns(4), columns(6))) assert.equal(doc.prefs.columns, 6)
  for (const doc of await meet(sparks(), columns(6), columns(4))) assert.equal(doc.prefs.columns, 4)
})

test('the same URL added in two browsers is one spark with duplicates merged, else two', async () => {
  for (const merge of [true, false]) {
    const start: Change = (doc) => {
      doc.prefs.mergeDuplicates = merge
      wear(doc, 'a')
    }
    for (const doc of await meet(start, sparks('x'), sparks('x'))) assert.deepEqual(titles(doc), merge ? ['a', 'x'] : ['a', 'x', 'x'])
  }
})

test('a label with a comma taken off in one browser is off in the other too', async () => {
  const both = await world((doc) => void wear(doc, 's', 'a,b'))
  assert.deepEqual(sparkOf(both.b.store.doc).labels, ['a,b'])
  await edit(both.b, (doc) => void (sparkOf(doc).labels = []))
  await send(both, both.b)
  await look(both, both.a)
  assert.deepEqual(sparkOf(agreed(both)).labels, [])
})

test('what both added still lands when it is over the limits together', async () => {
  const kept = LIMITS.sparks
  Object.assign(LIMITS, { sparks: 2 })
  try {
    for (const doc of await meet(sparks('a'), sparks('x'), sparks('y'))) assert.deepEqual(titles(doc).toSorted(), ['a', 'x', 'y'])
  } finally {
    Object.assign(LIMITS, { sparks: kept })
  }
})

// Nothing tells that they were meant as one, and either may have chips by now: whoever wants one deletes the other.
test('the same new view made in two browsers stays twice, each as it was made', async () => {
  const make: Change = (doc) => void allocView(doc, 'Work')
  const byDate: Change = (doc) => void (allocView(doc, 'Work').sort = 'date')
  for (const doc of [...(await meet(sparks(), make, byDate)), ...(await meet(sparks(), byDate, make))]) {
    assert.deepEqual(
      normalViews(doc.views)
        .map((view) => [view.title, view.sort])
        .toSorted((a, b) => String(a).localeCompare(String(b))),
      [
        ['Work', 'date'],
        ['Work', 'name']
      ]
    )
  }
})

test('a view emptied in one browser shows every spark, also when the other one takes a chip from it later', async () => {
  const start: Change = (doc) => void ruled(doc, 'Mix', { all: true, include: names('a', 'b') })
  const clear: Change = (doc) => void (viewOf(doc).rule.include = [])
  const less: Change = (doc) => void viewOf(doc).rule.include.pop()
  for (const doc of await meet(start, clear, less)) assert.deepEqual([viewOf(doc).rule.all, viewOf(doc).rule.include], [true, []])
})

test('a label merged into different ones in two browsers: the newer one counts, and what had either of them keeps it', async () => {
  const start: Change = (doc) => {
    wear(doc, 'one', 'x', 'own')
    wear(doc, 'two', 'y')
    wear(doc, 'three', 'z')
  }
  const into = (name: string): Action => ({ change: (doc) => void renameLabel(doc, 'x', name), gone: ['x'] })
  const labelsOf = (doc: Doc): string[][] => doc.sparks.map(({ labels }) => sorted(labels))
  for (const doc of await meet(start, into('y'), into('z'))) assert.deepEqual(labelsOf(doc), [['own', 'z'], ['y'], ['z']])
})
