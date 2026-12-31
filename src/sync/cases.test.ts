// Sync case by case: what a user would expect when two browsers changed things before they synced, switching from the
// sync by state.json, and the edge cases that the random runs of random.test.ts don't reach by themselves.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { applySide, diff } from '../history.ts'
import {
  addLabels,
  allocSpark,
  allocView,
  canonicalize,
  deleteLabels,
  emptyDoc,
  joinLabels,
  keepingLabels,
  LabelName,
  LIMITS,
  moveInView,
  normalViews,
  renameLabel,
  SparkId,
  SparkUrl,
  toLabel,
  ViewId
} from '../model.ts'
import type { Doc, Spark, View } from '../model.ts'
import { docItems, parseDoc } from '../store.ts'
import { rebase } from '../rebase.ts'
import { LAST_TIME, ownFormat, pack, unpack } from './file.ts'
import { arrangeTo } from './places.ts'
import { plain, read } from './read.ts'
import { latest, mergeInto } from './state.ts'
import type { Field, State, Value } from './state.ts'
import { generator } from './testing.ts'
import { travel } from './travel.ts'
import { heal, write } from './write.ts'

// Seconds each: too long to repeat for every mutant, which others find.
const isMutating = process.env['STRYKER_MUTATOR_WORKER'] !== undefined

const label = (name: string): LabelName => LabelName.parse(name)
const urlOf = (title: string): SparkUrl => SparkUrl.parse(`https://${title}.example/`)
const add = (doc: Doc, title: string, ...labels: string[]): Spark =>
  allocSpark(doc, { title: toLabel(title), url: urlOf(title), thumb: null, labels: labels.map(label) })
const of = (doc: Doc, title: string): Spark => doc.sparks.find((spark) => spark.title === title) ?? assert.fail(`${title} is gone`)
const remove = (doc: Doc, title: string): void => void (doc.sparks = doc.sparks.filter((spark) => spark.title !== title))
const retitle = (doc: Doc, title: string, to: string): void => void (of(doc, title).title = toLabel(to))
const all = (doc: Doc): View => doc.views.find(({ kind }) => kind === 'all') ?? assert.fail('no All')
const work = (doc: Doc): View => normalViews(doc.views)[0] ?? assert.fail('no view')

// Six sparks and a view on them, both sorted by hand.
function sixSparks(): Doc {
  const doc = emptyDoc()
  for (const title of ['one', 'two', 'three', 'four', 'five', 'six']) add(doc, title, 'Work')
  allocView(doc, label('Work'))
  for (const view of doc.views) view.sort = 'manual'
  canonicalize(doc)
  return doc
}

// Stands for the clock that new ids come from: each browser's own, later ones' higher.
const idsFrom = (by: string): number => 1_000_000 * (by.charCodeAt(0) - 90)

interface Sender {
  state: State
  by: string
  time: number
}

class Browser implements Sender {
  state: State = new Map()
  doc: Doc
  time = 1000
  readonly by: string

  constructor(by: string, doc: Doc, version = 10) {
    this.by = by
    write(this.state, doc, { at: { time: version, by: 'start' } })
    this.doc = read(this.state)
  }

  change(edit: (doc: Doc) => void, renames: [string, string][] = [], gone: string[] = renames.map(([from]) => from)): this {
    const doc = structuredClone(this.doc)
    this.doc = doc
    doc.nextSparkId = Math.max(doc.nextSparkId, idsFrom(this.by))
    doc.nextViewId = Math.max(doc.nextViewId, idsFrom(this.by))
    keepingLabels(doc, gone, () => edit(doc))
    canonicalize(doc)
    write(this.state, doc, { at: { time: ++this.time, by: this.by }, renames })
    assert.equal(plain(read(this.state)), plain(doc))
    return this
  }

  // Reads the others' files.
  pull(...others: Sender[]): this {
    for (const other of others) mergeInto(this.state, unpack(pack(other.state, other.by))?.state ?? new Map())
    this.doc = { ...read(this.state), nextSparkId: this.doc.nextSparkId, nextViewId: this.doc.nextViewId }
    this.time = Math.max(this.time, ...others.map((other) => other.time))
    return this
  }

  sent(): Sender {
    return { state: structuredClone(this.state), by: this.by, time: this.time }
  }

  spark(title: string): Spark {
    return of(this.doc, title)
  }

  titles(): string {
    return this.doc.sparks.map((spark) => spark.title).join(' ')
  }
}

// Each reads what the other had before; then they agree.
function both(a: Browser, b: Browser): void {
  const [fromA, fromB] = [a.sent(), b.sent()]
  a.pull(fromB)
  b.pull(fromA)
  assert.equal(plain(a.doc), plain(b.doc))
}
const pair = (): [Browser, Browser] => [new Browser('a', sixSparks()), new Browser('b', sixSparks())]
// Has nothing yet and reads only the files.
function newcomer(by = 'c'): Browser {
  const browser = new Browser(by, emptyDoc())
  browser.state = new Map()
  return browser
}

test('two change the title and the URL of one spark: both changes stay', () => {
  const [a, b] = pair()
  a.change((doc) => retitle(doc, 'one', 'uno'))
  b.change((doc) => void (of(doc, 'one').url = urlOf('new')))
  both(a, b)
  assert.equal(a.spark('uno').url, 'https://new.example/')
})

test('one deletes a spark, one changed it before: the change stays', () => {
  const [a, b] = pair()
  b.change((doc) => retitle(doc, 'one', 'uno'))
  a.time = 5000 // deletes later, but without having seen it
  a.change((doc) => remove(doc, 'one'))
  both(a, b)
  a.spark('uno')
})

test('one deletes a spark, one only drags it: it goes', () => {
  const [a, b] = pair()
  a.change((doc) => remove(doc, 'one'))
  b.time = 5000
  b.change((doc) => moveInView(doc, all(doc), [of(doc, 'one').id], null, true))
  both(a, b)
  assert.ok(!a.titles().includes('one'))
})

test('one renames a label, one gives it to a spark meanwhile: that one has the new name', () => {
  const [a, b] = pair()
  b.change((doc) => void add(doc, 'new', 'Work'))
  a.change((doc) => void renameLabel(doc, label('Work'), label('Job')), [['Work', 'Job']])
  both(a, b)
  assert.deepEqual(a.spark('new').labels, ['Job'])
  assert.ok(!a.doc.labels.includes(label('Work')))
})

test('undoing a merge of labels gives each spark its own back, new ones too', () => {
  const [a, b] = pair()
  a.change((doc) => void add(doc, 'news', 'News'))
  both(a, b)
  const before = a.doc
  a.change((doc) => joinLabels(doc, [label('Work')], label('News')), [['Work', 'News']])
  const step = diff(before, a.doc, null, null) ?? assert.fail('nothing merged')
  b.change((doc) => void add(doc, 'new', 'Work'))
  both(a, b)
  assert.deepEqual([a.spark('one').labels, a.spark('new').labels], [['News'], ['News']])
  a.change((doc) => applySide(doc, step.before))
  both(a, b)
  assert.deepEqual([a.spark('one').labels, a.spark('news').labels], [['Work'], ['News']])
})

test('two rename a label differently: the spark has the later name in both, the other name stays without sparks', () => {
  const [a, b] = pair()
  a.change((doc) => void renameLabel(doc, label('Work'), label('Job')), [['Work', 'Job']])
  b.time++
  b.change((doc) => void renameLabel(doc, label('Work'), label('Office')), [['Work', 'Office']])
  both(a, b)
  assert.deepEqual([a.spark('one').labels, a.doc.labels], [['Office'], ['Job', 'Office']])
})

test('two merge two labels the other way round: one is left, not none', () => {
  const [a, b] = pair()
  a.change((doc) => void add(doc, 'news', 'News'))
  both(a, b)
  a.change((doc) => joinLabels(doc, [label('Work')], label('News')), [['Work', 'News']])
  b.change((doc) => joinLabels(doc, [label('News')], label('Work')), [['News', 'Work']])
  both(a, b)
  assert.equal(new Set(a.doc.sparks.flatMap((spark) => spark.labels)).size, 1)
})

test('one deletes a label, one gives it to a spark meanwhile: that spark has it', () => {
  const [a, b] = pair()
  a.change((doc) => deleteLabels(doc, [label('Work')]), [], ['Work'])
  b.change((doc) => void add(doc, 'new', 'Work'))
  both(a, b)
  assert.deepEqual([a.spark('new').labels, a.spark('one').labels], [['Work'], []])
})

test('two drag different sparks: both are where they were put', () => {
  const [a, b] = pair()
  a.change((doc) => moveInView(doc, all(doc), [of(doc, 'six').id], of(doc, 'one').id, false))
  b.change((doc) => moveInView(doc, all(doc), [of(doc, 'two').id], of(doc, 'five').id, true))
  both(a, b)
  assert.equal(a.titles(), 'six one three four five two')
})

test('two drag several sparks to the same place: each group stays together', () => {
  const [a, b] = pair()
  a.change((doc) => moveInView(doc, all(doc), [of(doc, 'three').id, of(doc, 'four').id], of(doc, 'one').id, true))
  b.change((doc) => moveInView(doc, all(doc), [of(doc, 'five').id, of(doc, 'six').id], of(doc, 'one').id, true))
  both(a, b)
  assert.ok(['one three four five six two', 'one five six three four two'].includes(a.titles()), a.titles())
})

test('both add sparks at the end: all are there, each group together', () => {
  const [a, b] = pair()
  a.change((doc) => ['a1', 'a2', 'a3'].forEach((title) => add(doc, title)))
  b.change((doc) => ['b1', 'b2', 'b3'].forEach((title) => add(doc, title)))
  both(a, b)
  assert.match(a.titles(), /(a1 a2 a3 b1 b2 b3|b1 b2 b3 a1 a2 a3)$/)
})

test('one hundred drags to the same place: places stay short', () => {
  const [a] = pair()
  for (let at = 0; at < 100; at++) {
    a.change((doc) => {
      const dragged = doc.sparks[at % 2 ? 5 : 2]?.id ?? assert.fail('no spark to drag')
      moveInView(doc, all(doc), [dragged], doc.sparks[0]?.id ?? null, true)
    })
  }
  const longest = Math.max(...[...a.state.values()].map((fields) => String(fields.get('pos')?.value ?? '').length))
  assert.ok(longest <= 40, `longest place ${longest}`)
})

test('two change the filter of one view: both labels are in, a label taken in and out at once is one of the two', () => {
  const [a, b] = pair()
  a.change((doc) => void (work(doc).rule = { ...work(doc).rule, include: [label('Work'), label('Home')], exclude: [label('X')] }))
  b.change((doc) => void (work(doc).rule = { ...work(doc).rule, include: [label('Work'), label('News'), label('X')] }))
  both(a, b)
  const { include, exclude } = work(a.doc).rule
  assert.ok(include.includes(label('Home')) && include.includes(label('News')))
  assert.equal([...include, ...exclude].filter((name) => name === 'X').length, 1)
})

test('undo takes back what came from another browser, for all', () => {
  const [a, b] = pair()
  const before = b.doc
  a.change((doc) => remove(doc, 'one'))
  b.pull(a)
  const step = diff(before, b.doc, null, null) ?? assert.fail('nothing came')
  b.change((doc) => applySide(doc, step.before))
  a.pull(b)
  a.spark('one')
})

test('undo and redo of a title leave alone what another browser changed in between', () => {
  const [a, b] = pair()
  const before = a.doc
  a.change((doc) => retitle(doc, 'one', 'uno'))
  const step = diff(before, a.doc, null, null) ?? assert.fail('nothing changed')
  both(a, b)
  b.change((doc) => {
    of(doc, 'uno').url = urlOf('new')
    add(doc, 'other', 'Work')
  })
  a.pull(b).change((doc) => travel(doc, step, 'undo'))
  assert.equal(a.spark('one').url, 'https://new.example/')
  a.change((doc) => travel(doc, step, 'redo'))
  b.pull(a)
  assert.equal(b.spark('uno').url, 'https://new.example/')
  b.spark('other')
})

test('undo of a deletion brings the spark back to its place, others stay where another browser put them', () => {
  const [a, b] = pair()
  const before = a.doc
  a.change((doc) => remove(doc, 'three'))
  const step = diff(before, a.doc, null, null) ?? assert.fail('nothing deleted')
  both(a, b)
  b.change((doc) => moveInView(doc, all(doc), [of(doc, 'six').id], of(doc, 'one').id, false))
  a.pull(b).change((doc) => travel(doc, step, 'undo'))
  b.pull(a)
  assert.equal(b.titles(), 'six one two three four five')
})

test('redo of a change to a spark that another browser deleted meanwhile: it stays deleted', () => {
  const [a, b] = pair()
  const before = a.doc
  a.change((doc) => retitle(doc, 'one', 'uno'))
  const step = diff(before, a.doc, null, null) ?? assert.fail('nothing changed')
  a.change((doc) => travel(doc, step, 'undo'))
  both(a, b)
  b.change((doc) => remove(doc, 'one'))
  a.pull(b).change((doc) => travel(doc, step, 'redo'))
  b.pull(a)
  assert.equal(b.titles(), 'two three four five six')
})

test('a label given to a spark that another browser deleted meanwhile brings it back whole, for a new browser too', () => {
  const [a, b] = pair()
  a.change((doc) => remove(doc, 'one'))
  b.change((doc) => addLabels([of(doc, 'one')], [label('Office')]))
  both(a, b)
  assert.equal(newcomer().pull(b, a).spark('one').url, a.spark('one').url)
})

test('a restored backup counts for all, a change made meanwhile stays', () => {
  const [a, b] = pair()
  const backup = structuredClone(a.doc)
  a.change((doc) => void (doc.sparks = []))
  both(a, b)
  b.change((doc) => void add(doc, 'new', 'Work'))
  a.change((doc) => void (doc.sparks = structuredClone(backup.sparks)))
  both(a, b)
  assert.equal(a.titles().split(' ').toSorted().join(' '), 'five four new one six three two')
})

test('fields that a newer version adds go through an older one', () => {
  const [a, b] = pair()
  a.state.get('s0')?.set('note', { value: 'hello', at: { time: 2000, by: 'a' } })
  a.state.set('x1', new Map([['title', { value: 'something new', at: { time: 2000, by: 'a' } }]]))
  b.pull(a).change((doc) => retitle(doc, 'one', 'uno'))
  const c = newcomer().pull(b)
  assert.equal(c.state.get('s0')?.get('note')?.value, 'hello')
  assert.equal(c.state.get('x1')?.get('title')?.value, 'something new')
})

test('two changes with the same stamp (a copied profile): the same result in either order', () => {
  const make = (value: string): State => new Map([['s1', new Map([['title', { value, at: { time: 1, by: 'a' } }]])]])
  const [one, two] = [make('x'), make('y')]
  mergeInto(one, make('y'))
  mergeInto(two, make('x'))
  assert.deepEqual(one, two)
})

test('a browser cleaned up for good: its changes are in the file of the one who did it', () => {
  const [a, b] = pair()
  b.change((doc) => void add(doc, 'last', 'Work'))
  a.pull(b) // then a writes its file and deletes the one of b
  newcomer().pull(a).spark('last')
})

test('one makes two sparks with the same URL one, another deletes the one that stays without knowing: the URL is still there', () => {
  const [a, b] = pair()
  const c = new Browser('c', sixSparks())
  c.change((doc) => void add(doc, 'one', 'News')) // had not seen the first one, say
  b.pull(c)
  b.change((doc) => void (doc.sparks = doc.sparks.filter((spark, at, sparks) => sparks.findIndex((other) => other.url === spark.url) === at)))
  a.change((doc) => remove(doc, 'one'))
  both(a, b)
  a.spark('one')
})

test('a spark is back with a new title that another browser then replaces; one who never saw it back deletes it: it stays', () => {
  const [a, b] = pair()
  const c = new Browser('c', sixSparks())
  a.change((doc) => remove(doc, 'one'))
  const old = sixSparks().sparks[0] ?? assert.fail('no spark')
  a.change((doc) => void doc.sparks.push({ ...old, title: toLabel('back') }))
  c.time = 5000
  c.change((doc) => retitle(doc, 'one', 'uno'))
  b.pull(c)
  b.change((doc) => remove(doc, 'uno'))
  both(a, b)
  a.spark('uno')
})

test('two labels that become one, one in and one out at the same place: the same whichever was read first', () => {
  const at = { time: 20, by: 'x' }
  const chips: [string, Field][] = [
    ['!label a', { value: ['in', 'i0000000', ''], at }],
    ['!label b', { value: ['out', 'i0000000', ''], at }]
  ]
  const shown = (order: [string, Field][]): string => {
    const view = new Map<string, Field>([['title', { value: 'Mine', at }], ...order])
    const renamed = new Map<string, Field>([['becomes', { value: 'a', at }]])
    const state: State = new Map([
      ['v5', view],
      ['lb', renamed]
    ])
    return plain(read(state))
  }
  assert.equal(shown(chips), shown(chips.toReversed()))
})

test('no room between two places: the list gets new ones', () => {
  const places = new Map([
    ['a', 'i0000000ab'],
    ['b', 'i0000000ab0']
  ])
  const made = arrangeTo(['a', 'x', 'b'], (id) => places.get(id) ?? null, '1z')
  const order = ['a', 'x', 'b'].map((id) => made.get(id) ?? places.get(id) ?? '')
  assert.deepEqual(order.toSorted(), order)
})

// ---- switching from the sync by state.json ----

test('two switch at once from the same state.json: the same', () => {
  const [a, b] = pair()
  assert.equal(pack(a.state, 'x'), pack(b.state, 'x'))
  both(a, b)
})

test('one switches later with changes not sent yet: they are in, and what it had not seen stays', () => {
  const old = sixSparks() // what b last synced
  const changed = structuredClone(old)
  add(changed, 'froma', 'Work')
  const a = new Browser('a', changed, 11).change((doc) => retitle(doc, 'two', 'due'))
  const local = structuredClone(old)
  add(local, 'fromb', 'Work')
  retitle(local, 'one', 'uno')
  remove(local, 'three')
  const b = newcomer('b').pull(a)
  const target = rebase(old, local, read(b.state))
  b.change((doc) => Object.assign(doc, target))
  a.pull(b)
  assert.equal(a.titles().split(' ').toSorted().join(' '), 'due five four froma fromb six uno')
})

test('two switch later, each with new sparks not sent yet: all are there', () => {
  const old = sixSparks()
  const a = new Browser('a', old, 11)
  const switched = (by: string): Browser => {
    const local = structuredClone(old)
    add(local, `from${by}`, 'Work')
    const browser = newcomer(by).pull(a)
    // Its new sparks get ids from its own clock: the next free number would be the same in both.
    const remote = read(browser.state)
    remote.nextSparkId = idsFrom(by)
    return browser.change((doc) => Object.assign(doc, rebase(old, local, remote)))
  }
  const [b, c] = [switched('b'), switched('c')]
  both(b, c)
  assert.deepEqual([b.spark('fromb').url, b.spark('fromc').url], ['https://fromb.example/', 'https://fromc.example/'])
})

test('an old version wrote state.json once more while one switched: what it added is in, nothing goes', () => {
  const [a] = pair()
  a.change((doc) => void add(doc, 'after', 'Work'))
  const late = sixSparks() // version 11, made from version 10 without knowing of the switch
  retitle(late, 'one', 'uno')
  add(late, 'late', 'Work')
  mergeInto(a.state, new Browser('start', late, 11).state)
  a.doc = read(a.state)
  a.spark('uno')
  a.spark('late')
  a.spark('after')
})

// The order of the ids stays: it's the one of Date added.
function renumbered(doc: Doc): Doc {
  const ranks = (ids: number[]): Map<number, number> => new Map(ids.toSorted((a, b) => a - b).map((id, at) => [id, at]))
  const [sparks, views] = [ranks(doc.sparks.map(({ id }) => id)), ranks(doc.views.map(({ id }) => id))]
  const spark = (id: SparkId): SparkId => SparkId.parse(sparks.get(id))
  return {
    ...structuredClone(doc),
    sparks: doc.sparks.map((each) => ({ ...each, id: spark(each.id) })),
    views: doc.views.map((each) => ({ ...each, id: ViewId.parse(views.get(each.id)), order: each.order.map(spark) })),
    nextSparkId: sparks.size,
    nextViewId: views.size
  }
}

test('back to state.json: small ids again, the same doc', () => {
  const [a] = pair()
  a.change((doc) => {
    add(doc, 'new', 'Home')
    allocView(doc, label('Home'))
    addLabels([of(doc, 'one')], [label('Home')])
  })
  const back = renumbered(a.doc)
  assert.ok(Math.max(...back.sparks.map(({ id }) => id), ...back.views.map(({ id }) => id)) < 100)
  const show = (doc: Doc): unknown => [
    doc.sparks.map(({ title, url, labels }) => [title, url, labels]),
    doc.views.map((view) => [view.title, view.rule, view.order.map((id) => doc.sparks.find((spark) => spark.id === id)?.title)])
  ]
  assert.deepEqual(show(back), show(a.doc))
})

// ---- edge cases of syncing many browsers ----

// count sparks with ids from start on, half in Work and half in Home, and a view.
function docWith(count = 6, start = 1): Doc {
  const doc = emptyDoc()
  doc.nextSparkId = start
  for (let at = 0; at < count; at++) add(doc, `n${start + at}`, at % 2 ? 'Work' : 'Home')
  allocView(doc, label('Work'))
  for (const view of doc.views) view.sort = 'manual'
  canonicalize(doc)
  return doc
}
function stateOf(doc: Doc, time = 10, by = 'a'): State {
  const state: State = new Map()
  write(state, doc, { at: { time, by } })
  return state
}
const opened = (text: string): State => unpack(text)?.state ?? new Map()
function change(state: State, by: string, edit: (doc: Doc) => void, time = latest(state) + 1): State {
  const doc = read(state)
  edit(doc)
  canonicalize(doc)
  return write(state, doc, { at: { time, by } })
}
// As a browser has them that read these files.
function merged(...states: State[]): State {
  const into: State = new Map()
  for (const state of states) mergeInto(into, opened(pack(state, 'm')))
  return into
}
const firstTitle = (doc: Doc, title: string): void => {
  if (doc.sparks[0]) doc.sparks[0].title = toLabel(title)
}

// ---- files with something wrong in them ----
const isBag = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
function paths(value: unknown, at: string[] = []): string[][] {
  return isBag(value) ? [at, ...Object.entries(value).flatMap(([key, each]) => paths(each, [...at, key]))] : [at]
}

// Takes out, adds or replaces one thing anywhere in a few places.
function spoil(raw: unknown, spots: readonly string[][], random: () => number): void {
  const junk: unknown[] = [null, '', ' ', 'x', '__proto__', '\ud800', 0, -1, 1.5, 1e308, 2 ** 53, true, false, [], [[]], {}, { a: 1 }, 'a'.repeat(9000)]
  junk.push(['in'], ['in', '', ''], [1, 2, 3])
  const keys = ['s-1', 'sx', 'v1e3', 'l', '__proto__', '@x', '!label ', 'q9', 's99999999999999999999']
  for (let count = 1 + Math.floor(random() * 4); count > 0; count--) {
    const path = spots[Math.floor(random() * spots.length)] ?? []
    let at = raw
    for (const key of path.slice(0, -1)) at = (isBag(at) ? at[key] : null) ?? null
    if (!isBag(at)) continue
    const last = String(path.at(-1))
    if (random() < 0.2) delete at[last]
    else if (random() < 0.3 && !Array.isArray(at)) at[keys[Math.floor(random() * keys.length)] ?? ''] = structuredClone(at[last] ?? null)
    else at[last] = junk[Math.floor(random() * junk.length)] ?? null
  }
}

// What must hold after reading a broken file: theirs is what was left of it.
function checkBroken(good: State, theirs: State): void {
  const other = change(structuredClone(good), 'c', (doc) => {
    doc.nextSparkId = 500
    add(doc, 'mine', 'Home')
  })
  const [one, two] = [structuredClone(good), structuredClone(theirs)]
  mergeInto(one, other)
  mergeInto(one, theirs)
  mergeInto(two, other)
  mergeInto(two, good)
  assert.equal(plain(read(one)), plain(read(two)), 'the order matters')
  assert.equal(plain(read(opened(pack(one, 'x')))), plain(read(one)), 'packed it is something else')
  assert.ok(
    read(one).sparks.some((spark) => spark.title === 'mine'),
    'the own change is gone'
  )
  const items = parseDoc({ ...structuredClone(docItems(read(one))) })
  assert.equal(items.sparks.length, read(one).sparks.length, 'cannot be stored as it is')
  const [time, state] = [latest(one) + 1, structuredClone(one)]
  assert.ok(Number.isSafeInteger(time) && time > latest(one), 'no later time is left')
  change(state, 'd', (doc) => void add(doc, 'after', 'Work'))
  assert.ok(read(state).sparks.some((spark) => spark.title === 'after'))
  const mended = structuredClone(one) // a spark whose place was broken gets one with the next change, once
  write(mended, read(mended), { at: { time, by: 'd' } })
  const patch = write(mended, read(mended), { at: { time: time + 1, by: 'd' } })
  assert.equal(patch.size, 0, `only looking changes something: ${JSON.stringify([...patch].map(([key, fields]) => [key, [...fields]]))}`)
}

test.skipIf(isMutating)('300 files with something wrong in them: nothing stops, nobody differs, what is whole stays', { timeout: 120_000 }, () => {
  const good = stateOf(docWith())
  const theirs = change(structuredClone(good), 'b', (doc) => {
    doc.sparks.shift()
    add(doc, 'more', 'Work')
  })
  const text = pack(merged(good, theirs), 'b')
  const spots = paths(JSON.parse(text)).filter((path) => path.length)
  let refused = 0
  for (let seed = 1; seed <= 300; seed++) {
    const raw: unknown = JSON.parse(text)
    spoil(raw, spots, generator(seed))
    let broken: ReturnType<typeof unpack>
    try {
      broken = unpack(JSON.stringify(raw))
    } catch {
      refused += 1
      continue // no file of ours: left alone until it's written again
    }
    try {
      checkBroken(good, broken?.state ?? new Map())
    } catch (error) {
      throw new Error(`seed ${seed}`, { cause: error })
    }
  }
  assert.ok(refused < 150, `${refused} not read at all`)
})

test('a time far beyond: left out, others can still change the spark', () => {
  const state = stateOf(docWith())
  const changed = structuredClone(state)
  change(changed, 'b', (doc) => firstTitle(doc, 'forever'))
  const raw = pack(changed, 'b')
  assert.ok(raw.includes('[11,'), 'the time to replace')
  const poisoned = merged(state, opened(raw.replace('[11,', `[${2 ** 53},`)))
  assert.equal(read(poisoned).sparks[0]?.title, 'n1')
  const late = merged(state, opened(raw.replace('[11,', `[${LAST_TIME - 5},`)))
  change(late, 'c', (doc) => firstTitle(doc, 'later'))
  assert.equal(read(merged(late)).sparks[0]?.title, 'later')
})

test("from a newer version: what this one doesn't know goes through it unchanged", () => {
  const state = stateOf(docWith())
  const at = { time: 20, by: 'new' }
  const view = `v${work(read(state)).id}`
  const extra: [string, string, Value][] = [
    ['s1', 'note', 'from later'],
    [view, 'sort', 'visits'],
    [view, '!site example.org', ['site', 'i0000009', 'example.org']],
    ['p', 'theme', 'sepia'],
    ['p', 'brandNew', 7],
    ['q5', 'x', 'an own kind']
  ]
  for (const [key, prop, value] of extra) state.set(key, (state.get(key) ?? new Map<string, Field>()).set(prop, { value, at }))
  const here = merged(state)
  change(here, 'old', (doc) => {
    add(doc, 'more', 'Work')
    firstTitle(doc, 'changed')
    work(doc).rule.words.push('rome')
    doc.prefs.columns = 7
  })
  for (const [key, prop, value] of extra) assert.deepEqual(merged(here).get(key)?.get(prop)?.value, value, `${key} ${prop}`)
})

test('a file in a newer format: left alone, not an error', () => {
  assert.equal(unpack(pack(stateOf(docWith()), 'a').replace(ownFormat(), '2030-01-01')), null)
})

test('no file of ours, e.g. the sign-in page of a hotel network: an error, never an empty state', () => {
  for (const text of ['', '<html>', '{}', '[]', 'null', '{"files":[]}']) assert.throws(() => unpack(text), Error, text)
})

test('own sync state lost, the sparks still there: joins again, brings back nothing deleted, loses nothing', () => {
  const cloud = stateOf(docWith())
  const old = read(cloud) // what the browser still has
  add(old, 'unsent', 'Home')
  const own = old.sparks.at(-1) ?? assert.fail('no spark')
  own.id = SparkId.parse(777)
  change(cloud, 'b', (doc) => {
    doc.sparks.shift()
    firstTitle(doc, 'newer')
  })
  const again = stateOf(old, 0, 'a2') // older than all
  const doc = read(merged(cloud, again))
  assert.equal(
    doc.sparks
      .map((spark) => spark.title)
      .toSorted()
      .join(' '),
    'n3 n4 n5 n6 newer unsent'
  )
})

test('storage broken or emptied: what is missing comes back, only what was deleted here goes', () => {
  const state = stateOf(docWith())
  for (const [doc, gone, left] of [
    [emptyDoc(), new Set<string>(), 'n1 n2 n3 n4 n5 n6'],
    [{ ...read(state), sparks: read(state).sparks.slice(3) }, new Set(['s1']), 'n2 n3 n4 n5 n6']
  ] as const) {
    const here = structuredClone(state)
    write(here, heal(here, doc, gone), { at: { time: 30, by: 'a' } })
    const titles = read(here).sparks.map(({ title }) => title)
    assert.equal(titles.toSorted().join(' '), left)
    assert.equal(normalViews(read(here).views).length, 1)
  }
})

test('a list of files cut short or empty: what is here stays', () => {
  assert.equal(plain(read(merged(stateOf(docWith()), new Map()))), plain(read(stateOf(docWith()))))
})

test('the same file twice, under two ids (an answer got lost): nothing doubles', () => {
  const state = stateOf(docWith())
  assert.equal(plain(read(merged(state, state, state))), plain(read(state)))
})

test('two browsers started at the same moment, the cloud still empty: the sparks of both are there', () => {
  const [a, b] = [stateOf(docWith(3, 1_000), 10, 'a'), stateOf(docWith(3, 2_000), 11, 'b')]
  assert.equal(read(merged(a, b)).sparks.length, 6)
})

test('two browsers that had numbered their sparks alike: new ids when sync starts keep them apart', () => {
  const renumber = (first: number): Doc => {
    const doc = docWith(3, 1)
    for (const [at, spark] of doc.sparks.entries()) spark.id = SparkId.parse(first + at)
    canonicalize(doc)
    return doc
  }
  const [one, two] = [renumber(5_000_000), renumber(9_000_000)]
  for (const spark of two.sparks) Object.assign(spark, { title: toLabel(`b${spark.id}`), url: urlOf(`b${spark.id}`) })
  assert.equal(read(merged(stateOf(one, 10, 'a'), stateOf(two, 11, 'b'))).sparks.length, 6)
})

test('labels added in two browsers, each within the limit, together over it: none is cut off', () => {
  const state = stateOf(docWith(1))
  const [a, b] = [structuredClone(state), structuredClone(state)]
  const wear =
    (letter: string) =>
    (doc: Doc): void => {
      doc.sparks[0]?.labels.push(...Array.from({ length: LIMITS.labelsPerSpark - 10 }, (_, at) => label(`${letter}${at}`)))
    }
  change(a, 'a', wear('a'))
  change(b, 'b', wear('b'))
  const together = merged(a, b)
  const marks = (): number => [...(together.get('s1') ?? [])].filter(([prop, { value }]) => prop.startsWith('#') && value === true).length
  assert.equal(marks(), 81) // Home and 40 of each
  change(together, 'c', (doc) => firstTitle(doc, 'changed'))
  assert.equal(marks(), 81, 'after a new title')
  change(together, 'c', (doc) => void doc.sparks[0]?.labels.shift())
  assert.equal(marks(), 80, 'after taking one label off')
})

test.skipIf(isMutating)('2000 sparks put at the same spot one after the other: places stay short, few get a new one', () => {
  let order = Array.from({ length: 50 }, (_, at) => at)
  const places = arrangeTo(order, () => null, 'aa')
  let [longest, moved] = [0, 0]
  for (let id = 100; id < 2100; id++) {
    order = [...order.slice(0, 25), id, ...order.slice(25)]
    const got = arrangeTo(order, (each) => places.get(each) ?? null, 'bc')
    moved += got.size
    for (const [each, where] of got) places.set(each, where)
    longest = Math.max(longest, ...[...got.values()].map((where) => where.length))
    assert.deepEqual(
      order.toSorted((a, b) => ((places.get(a) ?? '') < (places.get(b) ?? '') ? -1 : 1)),
      order
    )
  }
  assert.ok(longest <= 40, `longest place ${longest}`)
  assert.ok(moved < 100_000, `${moved} places written for 2000 sparks`)
})

test('only reading never writes: 5 browsers take turns looking', () => {
  const browsers = ['a', 'b', 'c', 'd', 'e']
  const everything = merged(...browsers.map((by, at) => stateOf(docWith(3, 100 * at + 1), 10 + at, by)))
  for (const by of browsers) assert.equal(write(everything, read(everything), { at: { time: 99, by } }).size, 0)
})

test('a label that one browser writes with a blank at the end is the same one in all', () => {
  const state = stateOf(docWith())
  change(state, 'a', (doc) => void doc.sparks[0]?.labels.push(label('WIKI')))
  const there = merged(state)
  const doc = read(there)
  doc.sparks[1]?.labels.push(label('WIKI '))
  write(there, doc, { at: { time: 50, by: 'b' } })
  const keys = [...there.keys()].filter((key) => key.startsWith('lw') && key !== 'lwork')
  assert.deepEqual(keys, ['lwiki'])
})
