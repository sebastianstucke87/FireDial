import assert from 'node:assert/strict'
import { test } from 'vitest'

import { defaultPrefs, emptyDoc, LabelName, normalizePrefs, SparkId, SparkUrl, toLabel, ViewId } from '../model.ts'
import type { Doc, Filter, Spark, View } from '../model.ts'
import { allId, chips, isChip, plain, read, withAll } from './read.ts'
import type { Entity, Field, State, Value } from './state.ts'

type Given = Value | Field // a value alone was set at time 1
const isField = (given: Given): given is Field => typeof given === 'object' && given !== null && !Array.isArray(given)
const later = (value: Value, time: number): Field => ({ value, at: { time, by: 'a' } })
const stateOf = (entities: Record<string, Record<string, Given>>): State =>
  new Map(
    Object.entries(entities).map(([key, fields]): [string, Entity] => [
      key,
      new Map(Object.entries(fields).map(([prop, given]): [string, Field] => [prop, isField(given) ? given : later(given, 1)]))
    ])
  )
const spark = (more: Record<string, Given> = {}): Record<string, Given> => ({ title: 'T', url: 'https://a.example/', ...more })
const all = { title: 'All', kind: 'all' }
const names = (...list: string[]): LabelName[] => list.map((name) => LabelName.parse(name))

// The one view there is beside All.
function viewIn(fields: Record<string, Given>, more: Record<string, Record<string, Given>> = {}): View {
  const { views } = read(stateOf({ v0: all, v1: { title: 'Mine', strict: true, ...fields }, ...more }))
  return views.find(({ id }) => id === 1) ?? assert.fail('no view')
}
const ruleOf = (fields: Record<string, Given>, more: Record<string, Record<string, Given>> = {}): Filter => viewIn(fields, more).rule
const rule = (more: Partial<Filter> = {}): Filter => ({ all: false, include: [], exclude: [], words: [], order: [], ...more })
const viewOf = (id: number, title: string, more: Partial<View> = {}): View => ({
  id: ViewId.parse(id),
  kind: 'normal',
  title: LabelName.parse(title),
  sort: 'name',
  order: [],
  rule: rule(),
  ...more
})
const sparkOf = (id: number, ...labels: string[]): Spark => ({
  id: SparkId.parse(id),
  title: toLabel('T'),
  url: SparkUrl.parse('https://a.example/'),
  thumb: null,
  labels: names(...labels)
})
const docOf = (more: Partial<Doc>): Doc => ({ ...emptyDoc(), ...more })

test('an empty state is a doc with nothing but All', () => {
  const doc = read(new Map())
  assert.deepEqual(
    doc.views.map(({ kind }) => kind),
    ['all']
  )
  assert.deepEqual([doc.sparks, doc.labels, doc.arranged, doc.nextSparkId], [[], [], [], 0])
  assert.deepEqual(doc.prefs, normalizePrefs({}))
})

test('sparks in the order of their places, with all they have', () => {
  const doc = read(
    stateOf({
      v0: all,
      s7: { title: ' Seven ', url: 'https://7.example/', thumb: 'pic', pos: 'B', '#news': true, '#art': true, '#old': false, 'c#': true },
      s3: { title: 'Three', url: 'https://3.example/', thumb: null, pos: 'C' },
      s5: { title: 'Five', url: 'https://5.example/', pos: 'A' },
      lnews: { name: 'News' }
    })
  )
  assert.deepEqual(doc.sparks, [
    { id: 5, title: 'Five', url: 'https://5.example/', thumb: null, labels: [] },
    { id: 7, title: 'Seven', url: 'https://7.example/', thumb: 'pic', labels: ['art', 'News'] },
    { id: 3, title: 'Three', url: 'https://3.example/', thumb: null, labels: [] }
  ])
  assert.equal(doc.nextSparkId, 8)
  assert.deepEqual(doc.views[0]?.order, [5, 7, 3])
})

test("a spark that's deleted or has no URL is left out, one without a title in words has none", () => {
  const gone = (value: Value): Field => ({ value, at: { time: 1, by: 'a' }, gone: { time: 1, by: 'a' } })
  const doc = read(
    stateOf({
      v0: all,
      s1: { title: gone('T'), url: gone('https://1.example/') },
      s2: { title: 'No URL' },
      s3: { title: 'Empty', url: '' },
      s4: { title: null, url: 'https://4.example/' }
    })
  )
  assert.deepEqual(
    doc.sparks.map(({ id, title }) => [id, title]),
    [[4, '']]
  )
})

test('a label under its old name shows under the new one, once', () => {
  const doc = read(
    stateOf({ v0: all, s1: spark({ '#old': true, '#new': true, '#older': true }), lolder: { becomes: 'old' }, lold: { becomes: 'new' }, lnew: { name: 'New' } })
  )
  assert.deepEqual(doc.sparks[0]?.labels, ['New'])
})

test("a spark keeps more labels than one may get by hand: they're not cut", () => {
  const labels = Array.from({ length: 60 }, (_, at) => `#label ${at}`)
  const doc = read(stateOf({ v0: all, s1: spark(Object.fromEntries(labels.map((label) => [label, true]))) }))
  assert.equal(doc.sparks[0]?.labels.length, 60)
})

test('views in the order of their places, All as view 0', () => {
  const doc = read(
    stateOf({
      v4: { title: 'Four', strict: true, pos: 'A' },
      v0: { ...all, pos: 'B' },
      v2: { title: 'Two', strict: true, pos: 'C' },
      v9: { pos: 'A' }
    })
  )
  assert.deepEqual(
    doc.views.map(({ id, kind, title }) => [id, kind, title]),
    [
      [4, 'normal', 'Four'],
      [0, 'all', 'All'],
      [2, 'normal', 'Two']
    ]
  )
  assert.equal(doc.nextViewId, 5)
  assert.equal(allId(), 0)
})

test('a view without a title in words is called View', () => {
  assert.equal(viewIn({ title: 5 }).title, 'View')
})

test("a view's sort: one from a newer version counts as by name", () => {
  for (const sort of ['manual', 'address', 'date', 'name']) assert.equal(viewIn({ sort }).sort, sort)
  assert.equal(viewIn({ sort: 'color' }).sort, 'name')
  assert.equal(viewIn({}).sort, 'name')
})

test('a view has its own order: sparks without a place there follow', () => {
  const sparks = { s1: spark({ pos: 'A' }), s2: spark({ pos: 'B' }), s3: spark({ pos: 'C' }) }
  assert.deepEqual(viewIn({ all: true, '@3': 'A', '@2': 'B', '@1': null, 'x@1': 'A', '1': '0' }, sparks).order, [3, 2, 1])
})

test('a spark whose place in a view went follows like one that never had any', () => {
  const sparks = { s1: spark({ pos: 'A' }), s2: spark({ pos: 'B' }), s3: spark({ pos: 'C' }) }
  assert.deepEqual(viewIn({ all: true, '@2': 'A', '@3': null }, sparks).order, [2, 1, 3])
})

test("a filter's chips, by what they do and in their order", () => {
  const chipped = {
    '!text two words': ['text', 'A', 'Two  words'],
    '!label work': ['out', 'B', ''],
    '!label news': ['in', 'C', ''],
    '!label art': ['in', 'D', ''],
    'label !': ['in', 'E', '']
  }
  assert.deepEqual(ruleOf(chipped, { lnews: { name: 'News' } }), {
    all: false,
    include: ['News', 'art'],
    exclude: ['work'],
    words: ['Two  words'],
    order: ['text two words', 'label work', 'label news', 'label art'],
    strict: true
  })
})

test('an order that only repeats the lists is none', () => {
  assert.deepEqual(ruleOf({ '!label a': ['in', 'A', ''], '!label b': ['out', 'B', ''] }).order, [])
})

test('strict is there only when set', () => {
  // A view from before strict asks for its own label too, and is strict from then on.
  assert.deepEqual(ruleOf({ strict: false, '!label a': ['in', 'A', ''] }).include, ['Mine', 'a'])
  assert.deepEqual(ruleOf({ '!label a': ['in', 'A', ''] }), rule({ include: names('a'), strict: true }))
  const several = { strict: false, all: true, '!label a': ['in', 'A', ''], '!label b': ['in', 'B', ''] }
  assert.deepEqual(ruleOf(several), rule({ all: true, include: names('a', 'b') }))
})

test('chips of a type from a newer version are left out', () => {
  assert.deepEqual(ruleOf({ '!color red': ['color', 'A', 'red'], '!empty': [], '!label a': ['in', 'B', ''] }), rule({ include: names('a'), strict: true }))
  for (const type of ['in', 'out', 'text']) assert.equal(isChip(type), true)
  for (const type of ['color', '', undefined]) assert.equal(isChip(type), false)
})

test('a chip cut short goes first and says nothing', () => {
  assert.deepEqual(ruleOf({ '!label a': ['in', 'A', ''], '!label b': ['in'] }).include, ['b', 'a'])
  assert.deepEqual(ruleOf({ '!text a': ['text', 'A'] }).words, [''])
})

test('two chips that became one label: the first place counts, whichever is read first', () => {
  const became = { lold: { becomes: 'new' }, lnew: { name: 'New' } }
  const [first, second] = [{ '!label old': ['out', 'A', ''] }, { '!label new': ['in', 'B', ''] }]
  for (const both of [
    { ...first, ...second },
    { ...second, ...first }
  ]) {
    assert.deepEqual(ruleOf(both, became), rule({ exclude: names('New'), strict: true }))
  }
})

test('two chips that became one label at the same place: in counts, whichever is read first', () => {
  const became = { lold: { becomes: 'new' }, lnew: { name: 'New' } }
  const [first, second] = [{ '!label old': ['in', 'A', ''] }, { '!label new': ['out', 'A', ''] }]
  for (const both of [
    { ...first, ...second },
    { ...second, ...first }
  ]) {
    assert.deepEqual(ruleOf(both, became), rule({ include: names('New'), strict: true }))
  }
})

test('Match all goes once two browsers emptied the filter: it would show everything', () => {
  assert.equal(ruleOf({ all: later(true, 2), '!label a': later(null, 3), '!label b': later(null, 1) }).all, false)
})

test('Match all goes too if only chips of a newer version are left', () => {
  assert.equal(ruleOf({ all: later(true, 2), '!label a': later(null, 3), '!color red': ['color', 'A', 'red'] }).all, false)
})

test('Match all stays', () => {
  const [on, out] = [later(true, 2), later(null, 3)]
  assert.equal(ruleOf({ all: on, '!label a': out, '!label b': ['in', 'A', ''] }).all, true, 'with a chip left')
  assert.equal(ruleOf({ all: on, '!label a': later(null, 2), '!label b': later(null, 1) }).all, true, 'set as the last chip went')
  assert.equal(ruleOf({ all: on, '!label a': later(null, 2), '!label b': out }).all, true, 'one took out all of them, another one took out one later')
  assert.equal(ruleOf({ all: on, sort: later('date', 3) }).all, true, 'something else changed later')
  assert.equal(ruleOf({ all: on, '!color red': later(['color', 'A', 'red'], 3) }).all, true, 'a chip of a newer version is there')
})

test('Match all is only on when it says so', () => {
  assert.equal(ruleOf({ '!label a': ['in', 'A', ''] }).all, false)
  assert.equal(ruleOf({ all: false, '!label a': ['in', 'A', ''] }).all, false)
})

test('the two lists of labels, each in its own order', () => {
  const doc = read(
    stateOf({
      v0: all,
      la: { name: 'A', pos: 'B', hand: 'X' },
      lb: { name: 'B', pos: 'A', hand: 'Y' },
      lc: { name: 'C', pos: 'C', hand: null },
      ld: { name: 'D' }
    })
  )
  assert.deepEqual(doc.labels, ['B', 'A', 'C'])
  assert.deepEqual(doc.arranged, ['A', 'B'])
})

test('a renamed label keeps its place until the new one has its own', () => {
  const state = { v0: all, lx: { pos: 'B' }, lold: { becomes: 'new', pos: 'C' }, lolder: { becomes: 'new', pos: 'A' }, lnew: { name: 'New' } }
  assert.deepEqual(read(stateOf(state)).labels, ['New', 'x'])
  assert.deepEqual(read(stateOf({ ...state, lnew: { name: 'New', pos: 'D' } })).labels, ['x', 'New'])
})

test('settings: those there, the default for the others, none a newer version added', () => {
  const doc = read(stateOf({ v0: all, p: { columns: 7, theme: 'dark', layout: 'spiral', confetti: true } }))
  assert.deepEqual(doc.prefs, { ...normalizePrefs({}), columns: 7, theme: 'dark' })
})

test('things of a kind a newer version added are left out', () => {
  assert.deepEqual(read(stateOf({ v0: all, x1: spark({ pos: 'A', columns: 7 }) })), read(stateOf({ v0: all })))
})

test('All gets the id 0, the others keep theirs', () => {
  const [mine, everything] = [viewOf(2, 'Mine'), viewOf(5, 'All', { kind: 'all' })]
  const doc = docOf({ views: [mine, everything] })
  assert.deepEqual(withAll(doc), { ...doc, views: [mine, { ...everything, id: 0 }] })
  assert.equal(everything.id, 5)
})

test('a doc whose All has the id 0 is given back as it is', () => {
  const doc = docOf({ views: [viewOf(0, 'All', { kind: 'all' }), viewOf(2, 'Mine')] })
  assert.equal(withAll(doc), doc)
})

test('another view with the id of All is an error', () => {
  const doc = docOf({ views: [viewOf(0, 'Mine'), viewOf(5, 'All', { kind: 'all' })] })
  assert.throws(() => withAll(doc), { message: 'a view has the id of All' })
})

test('what a filter asks for, however its lists are ordered', () => {
  const given = rule({ include: names('B', 'a'), exclude: names('D', 'c'), words: ['y', 'x'], order: ['text y'] })
  assert.deepEqual(chips(given), [
    ['text y', 'label b', 'label a', 'label d', 'label c', 'text x'],
    ['a', 'b'],
    ['c', 'd'],
    ['x', 'y']
  ])
})

test("plain: all that counts of a doc, a label's spelling doesn't", () => {
  const { columns, theme } = defaultPrefs()
  const doc = docOf({
    sparks: [sparkOf(1, 'Zoo', 'Épée', 'art')],
    views: [viewOf(5, 'All', { kind: 'all', order: [SparkId.parse(1)] }), viewOf(2, 'Mine', { rule: rule({ include: names('Zoo') }) })],
    labels: names('Zoo', 'art'),
    arranged: names('Art')
  })
  const parsed: unknown = JSON.parse(plain(doc))
  assert.ok(typeof parsed === 'object' && parsed && 'prefs' in parsed && Array.isArray(parsed.prefs))
  const { prefs, ...rest } = parsed
  assert.deepEqual(rest, {
    sparks: [[1, 'T', 'https://a.example/', null, ['art', 'zoo', 'épée']]],
    views: [
      [0, 'all', 'All', 'name', [1], false, false, [[], [], [], []]],
      [2, 'normal', 'Mine', 'name', [], false, false, [['label zoo'], ['zoo'], [], []]]
    ],
    labels: ['zoo', 'art'],
    arranged: ['art'],
    names: ['art', 'mine', 'zoo', 'épée']
  })
  assert.equal(prefs.length, Object.keys(defaultPrefs()).length)
  assert.deepEqual(prefs[2], ['columns', columns])
  assert.deepEqual(prefs.at(-2), ['theme', theme])
})

test('plain: another order of the labels on a spark or of the settings is the same doc', () => {
  const settings = defaultPrefs()
  const { columns, ...others } = settings
  const [one, two] = [docOf({ sparks: [sparkOf(1, 'a', 'B')], prefs: settings }), docOf({ sparks: [sparkOf(1, 'b', 'a')], prefs: { ...others, columns } })]
  assert.equal(plain(one), plain(two))
})

test('plain: a strict filter is another one', () => {
  const [loose, strict] = [rule({ include: names('Mine') }), rule({ include: names('Mine'), strict: true })]
  assert.notEqual(plain(docOf({ views: [viewOf(2, 'Mine', { rule: loose })] })), plain(docOf({ views: [viewOf(2, 'Mine', { rule: strict })] })))
})
