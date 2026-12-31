import assert from 'node:assert/strict'
import { test } from 'vitest'

import { entryOf, iconOfView, isLabelId, isListedId, Lists } from './lists.ts'
import { allocSpark, allocView, emptyDoc, LabelName, SparkUrl, toLabel, ViewId } from './model.ts'
import type { Doc, View } from './model.ts'

const label = (text: string): LabelName => LabelName.parse(text)

function add(doc: Doc, title: string, url: string, ...labels: string[]): void {
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(url), thumb: null, labels: labels.map(label) })
}

// Two pairs of duplicates, two sparks without a label, two labels.
function sample(): Doc {
  const doc = emptyDoc()
  add(doc, 'f', 'https://two.example/', 'web')
  add(doc, 'b', 'https://one.example/')
  add(doc, 'e', 'https://one.example/', 'News', 'web')
  add(doc, 'a', 'https://two.example/', 'web')
  add(doc, 'c', 'https://three.example/')
  return doc
}

const titles = (views: View[]): string[] => views.map((view) => view.title)
const entry = (lists: Lists, doc: Doc, name: string): View => lists.of(doc).entries.find((view) => view.title === name) ?? assert.fail(name)
const found = (lists: Lists, doc: Doc, view: View, offline: string[] = []): string[] => lists.sparks(doc, view, new Set(offline)).map((spark) => spark.title)

test('the built-in entries are listed A to Z, each only with its setting', () => {
  const doc = emptyDoc()
  const { entries } = new Lists().of(doc)
  assert.deepEqual(
    entries.map((view) => [view.id, view.kind, view.title]),
    [
      [900_000_000, 'all', 'Duplicates'],
      [900_000_001, 'all', 'Empty'],
      [900_000_002, 'all', 'Offline'],
      [900_000_003, 'all', 'Unlabeled']
    ]
  )
  for (const [pref, left] of [
    ['showDuplicates', ['Empty', 'Offline', 'Unlabeled']],
    ['showEmpty', ['Duplicates', 'Offline', 'Unlabeled']],
    ['showOffline', ['Duplicates', 'Empty', 'Unlabeled']],
    ['showUnlabeled', ['Duplicates', 'Empty', 'Offline']]
  ] as const) {
    assert.deepEqual(titles(new Lists().of({ ...doc, prefs: { ...doc.prefs, [pref]: false } }).entries), left, pref)
  }
})

test('Empty lists the views that show no spark, then the labels on none, each A to Z', () => {
  const lists = new Lists()
  const doc = sample()
  assert.deepEqual(lists.empty(doc), [])
  assert.deepEqual(new Lists().empty({ ...emptyDoc(), views: doc.views }), [], 'All is none of them')
  const full = allocView(doc, label('News')) // shows e
  const [zoo, attic] = [allocView(doc, label('Zoo')), allocView(doc, label('attic'))]
  doc.labels = [label('zebra'), label('Apple'), label('WEB'), label('news')]
  const later = { ...doc }
  assert.deepEqual(
    lists.empty(later).map((view) => [view.title, isLabelId(view.id)]),
    [
      ['attic', false],
      ['Zoo', false],
      ...lists
        .of(later)
        .labels.filter((view) => !['news', 'web'].includes(view.title.toLowerCase()))
        .map((view) => [view.title, true])
    ]
  )
  assert.ok(titles(lists.empty(later)).includes('Apple') && titles(lists.empty(later)).includes('zebra'))
  assert.deepEqual(found(lists, later, entry(lists, later, 'Empty')), [], 'no sparks')
  // as shown now: a filter being edited
  const draft = later.views.map((view) => (view.id === full.id ? { ...view, rule: zoo.rule } : view.id === zoo.id ? { ...view, rule: full.rule } : view))
  assert.deepEqual(titles(lists.empty(later, draft)).slice(0, 2), [attic.title, 'News'])
})

test('the labels are listed A to Z, each with an id that stays', () => {
  const lists = new Lists()
  const doc = sample()
  const { labels } = lists.of(doc)
  assert.deepEqual(
    labels.map((view) => [view.kind, view.title]),
    [
      ['normal', 'News'],
      ['normal', 'web']
    ]
  )
  const ids = labels.map((view) => view.id)
  assert.ok(ids.every((id) => isLabelId(id)))
  add(doc, 'g', 'https://g.example/', 'apple')
  const later = new Lists().of({ ...doc }).labels // as after a reload
  assert.deepEqual(titles(later), ['apple', 'News', 'web'])
  assert.deepEqual(
    later.slice(1).map((view) => view.id),
    ids
  )
  assert.equal(lists.idOf(label('NEWS')), ids[0])
})

test('every label has an id of its own, worked out from its name', () => {
  const lists = new Lists()
  assert.equal(lists.idOf(label('a')), 900_000_197)
  assert.equal(lists.idOf(label('ab')), 900_000_100 + 97 * 1_114_129 + 98)
  const names = Array.from({ length: 5000 }, (_, at) => `Label number ${at}`).concat('Aa', 'BB', 'x'.repeat(400), '🔥', '日本', '日木')
  const ids = names.map((name) => lists.idOf(label(name)))
  assert.equal(new Set(ids).size, names.length)
  assert.ok(ids.every((id) => Number.isSafeInteger(id) && isLabelId(id)))
})

test('every label is listed, also without a spark; the name of a view whose label is gone is none', () => {
  const doc = emptyDoc()
  const trip = allocView(doc, label('Trip'))
  assert.deepEqual(titles(new Lists().of(doc).labels), ['Trip'])
  assert.deepEqual(titles(new Lists().of({ ...emptyDoc(), labels: [label('Kept')] }).labels), ['Kept'])
  trip.rule = { ...trip.rule, include: [] }
  assert.deepEqual(titles(new Lists().of({ ...doc }).labels), [])
})

test('each entry and label shows its sparks by name, the duplicates group by group', () => {
  const lists = new Lists()
  const doc = sample()
  assert.deepEqual(
    lists.sparks(doc, entry(lists, doc, 'Duplicates'), new Set()).map((spark) => [spark.title, spark.url]),
    [
      ['a', 'https://two.example/'],
      ['f', 'https://two.example/'],
      ['b', 'https://one.example/'],
      ['e', 'https://one.example/']
    ]
  )
  assert.deepEqual(found(lists, doc, entry(lists, doc, 'Offline')), [])
  assert.deepEqual(found(lists, doc, entry(lists, doc, 'Offline'), ['https://three.example/', 'https://one.example/']), ['b', 'c', 'e'])
  assert.deepEqual(found(lists, doc, entry(lists, doc, 'Unlabeled')), ['b', 'c'])
  const web = lists.label(doc, 'WEB') ?? assert.fail()
  assert.deepEqual(found(lists, doc, web), ['a', 'e', 'f'])
  const kept = { ...doc, labels: [label('empty')] }
  assert.deepEqual(found(lists, kept, lists.label(kept, 'empty') ?? assert.fail()), [])
})

test('a listed view is found by its id', () => {
  const lists = new Lists()
  const doc = sample()
  const { entries, labels } = lists.of(doc)
  for (const view of [...entries, ...labels]) assert.equal(lists.view(doc, view.id), view)
  assert.equal(lists.view(doc, ViewId.parse(0)), undefined)
  assert.equal(lists.label(doc, 'gone'), undefined)
})

test('ids tell entries and labels from stored views', () => {
  const ids = [0, 899_999_999, 900_000_000, 900_000_003, 900_000_099, 900_000_100, 900_000_101].map((id) => ViewId.parse(id))
  assert.deepEqual(ids.map(isListedId), [false, false, true, true, true, true, true])
  assert.deepEqual(ids.map(isLabelId), [false, false, false, false, false, true, true])
  assert.deepEqual(ids.map(entryOf), [undefined, undefined, 'duplicates', 'unlabeled', undefined, undefined, undefined])
  assert.deepEqual(
    [900_000_001, 900_000_002].map((id) => entryOf(ViewId.parse(id))),
    ['empty', 'offline']
  )
})

test('what is listed is worked out once for each doc', () => {
  const lists = new Lists()
  const doc = sample()
  const first = lists.of(doc)
  assert.equal(lists.of(doc), first)
  const next = { ...doc, sparks: [] }
  assert.notEqual(lists.of(next), first)
  assert.deepEqual(lists.of(next).similar, [])
  assert.equal(lists.of(next), lists.of(next))
})

test('the sidebar lists All when it is shown, or when there is no other view', () => {
  const lists = new Lists()
  const doc = emptyDoc()
  const built = (each: Doc): string[] => titles(lists.listing(each).builtIn)
  const hidden = { ...doc, views: [...doc.views], prefs: { ...doc.prefs, showAll: false } }
  assert.deepEqual(built(doc), ['All', 'Duplicates', 'Empty', 'Offline', 'Unlabeled'])
  assert.deepEqual(built(hidden), built(doc))
  allocView(hidden, label('Zoo'))
  allocView(hidden, label('Attic'))
  hidden.prefs.viewSort = 'name'
  assert.deepEqual(built(hidden), ['Duplicates', 'Empty', 'Offline', 'Unlabeled'])
  assert.deepEqual(titles(lists.listing(hidden).own), ['Attic', 'Zoo'])
  assert.deepEqual(titles(lists.listing(hidden, doc.views).builtIn), built(doc), 'the views as given')
})

test('a view is arranged by its own sort, the labels by the one they share, an entry by name', () => {
  const lists = new Lists()
  const doc = sample()
  const own = allocView(doc, label('web'))
  own.sort = 'date'
  doc.prefs.labelSort = 'address'
  const arranged = (view: View): string =>
    lists
      .arranged(doc, view, new Set(['https://two.example/']))
      .map((spark) => spark.title)
      .join('')
  assert.equal(arranged(own), 'aef')
  assert.equal(arranged(lists.label(doc, 'web') ?? assert.fail()), 'efa')
  assert.equal(arranged(entry(lists, doc, 'Offline')), 'af')
  assert.equal(arranged(entry(lists, doc, 'Unlabeled')), 'bc')
})

test('every view has an icon', () => {
  const lists = new Lists()
  const doc = sample()
  const own = allocView(doc, label('Mine'))
  const { builtIn, labels } = lists.listing(doc)
  assert.deepEqual([...builtIn, own, ...labels.slice(0, 1)].map(iconOfView), ['grid', 'copy', 'none', 'globe-off', 'tag-off', 'sidebar', 'tag'])
})

test('the sparks of a view are worked out once for each doc', () => {
  const lists = new Lists()
  const doc = sample()
  const web = allocView(doc, label('web'))
  const shown = (of: Doc, view: View): string[] => lists.members(of, view).map((spark) => spark.title)
  const members = lists.members(doc, web)
  assert.deepEqual(shown(doc, web), ['f', 'e', 'a'])
  assert.equal(lists.members(doc, web), members, 'kept')
  const edited: View = { ...web, rule: { ...web.rule, strict: true, include: [label('news')] } }
  assert.deepEqual(shown(doc, edited), ['e'], 'the filter being edited is another view')
  assert.deepEqual(shown(doc, web), ['f', 'e', 'a'])
  assert.deepEqual(shown({ ...doc, sparks: doc.sparks.slice(1) }, web), ['e', 'a'], 'a new doc')
})
