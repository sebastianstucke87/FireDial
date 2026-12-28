import assert from 'node:assert/strict'
import { test } from 'vitest'

import { Lists } from '../lists.ts'
import { allocSpark, allocView, canonicalize, emptyDoc, LabelName, SparkUrl, toLabel, ViewId } from '../model.ts'
import type { Doc, Spark } from '../model.ts'
import { Picker } from './pick.ts'
import type { Keep } from './signin.ts'

const label = (text: string): LabelName => LabelName.parse(text)
const ALL = ViewId.parse(0)

function keeper(): Keep & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key)
  }
}

function add(doc: Doc, title: string, url: string, ...labels: string[]): void {
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(url), thumb: null, labels: labels.map(label) })
}

// The views zoo and Attic, in this order; the labels Attic, web, zoo.
function sample(): Doc {
  const doc = emptyDoc()
  add(doc, 'c', 'https://one.example/', 'web', 'zoo')
  add(doc, 'a', 'https://three.example/', 'web')
  add(doc, 'b', 'https://two.example/')
  add(doc, 'd', 'https://four.example/', 'zoo', 'web')
  allocView(doc, label('zoo'))
  allocView(doc, label('Attic'))
  for (const view of doc.views) view.sort = 'manual'
  canonicalize(doc)
  return doc
}

const titles = (sparks: Spark[]): string => sparks.map((spark) => spark.title).join('')
const names = (picker: Picker, doc: Doc): string[][] => picker.choices(doc).map(({ name, choices }) => [name, ...choices.map((choice) => choice.name)])
const picked = (picker: Picker, doc: Doc): string[] =>
  picker.choices(doc).flatMap(({ choices }) => choices.filter((each) => each.isPicked).map((each) => each.name))
function idOf(doc: Doc, name: string, group = 0): ViewId {
  return new Picker(keeper(), 'one').choices(doc)[group]?.choices.find((each) => each.name === name)?.id ?? assert.fail(name)
}

test('the views, the built-in ones first, and the labels, each with its icon', () => {
  const doc = sample()
  const choices = new Picker(keeper(), 'one').choices(doc)
  assert.deepEqual(
    choices.map((group) => [group.name, ...group.choices.map(({ name, icon, isPicked }) => [name, icon, isPicked])]),
    [
      ['Views', ['All', 'grid', true], ['Unlabeled', 'tag-off', false], ['zoo', 'sidebar', false], ['Attic', 'sidebar', false]],
      ['Labels', ['Attic', 'tag', false], ['web', 'tag', false], ['zoo', 'tag', false]]
    ]
  )
  assert.equal(choices[0]?.choices[0]?.id, ALL)
  assert.equal(idOf(doc, 'web', 1), new Lists().idOf(label('web')))
})

test('they are sorted and hidden as in the sidebar; without labels there is one group', () => {
  const doc = sample()
  Object.assign(doc.prefs, { viewSort: 'name', labelListSort: 'manual', showUnlabeled: false })
  doc.arranged = [label('zoo'), label('web'), label('Attic')]
  assert.deepEqual(names(new Picker(keeper(), 'one'), doc), [
    ['Views', 'All', 'Attic', 'zoo'],
    ['Labels', 'zoo', 'web', 'Attic']
  ])
  assert.deepEqual(names(new Picker(keeper(), 'one'), emptyDoc()), [['Views', 'All', 'Unlabeled']])
})

test('a view shows its sparks in its own sort, the labels in the one they share', () => {
  const doc = sample()
  const picker = new Picker(keeper(), 'one')
  const found = (name: string, group = 0): string => {
    picker.pick(idOf(doc, name, group))
    assert.deepEqual(picked(picker, doc), [name])
    assert.equal(picker.nameOfOpen(doc), name)
    return titles(picker.found(doc, ''))
  }
  assert.equal(titles(picker.found(doc, '')), 'cabd')
  for (const view of doc.views) if (view.title === 'zoo') view.order.reverse()
  assert.equal(found('zoo'), 'dc')
  assert.equal(found('Attic'), '')
  assert.equal(found('Unlabeled'), 'b')
  doc.prefs.labelSort = 'date'
  assert.equal(found('web', 1), 'dac')
  doc.prefs.labelSort = 'address'
  assert.equal(found('web', 1), 'dca')
  assert.equal(found('All'), 'cabd')
})

test('a search finds the sparks of all views, by name', () => {
  const doc = sample()
  const picker = new Picker(keeper(), 'one')
  picker.pick(idOf(doc, 'Unlabeled'))
  assert.equal(titles(picker.found(doc, 'WEB')), 'acd')
  assert.equal(titles(picker.found(doc, 'two.example')), 'b')
  assert.equal(titles(picker.found(doc, 'zzz')), '')
})

test('the pick is kept for this account only', () => {
  const doc = sample()
  const keep = keeper()
  new Picker(keep, 'one').pick(idOf(doc, 'web', 1))
  assert.deepEqual([...keep.data.keys()], ['pick'])
  assert.deepEqual(picked(new Picker(keep, 'one'), doc), ['web'])
  assert.deepEqual(picked(new Picker(keep, 'another'), doc), ['All'])
  for (const broken of ['{', '{}', '{"copy":"one","id":"web"}']) {
    keep.setItem('pick', broken)
    assert.deepEqual(picked(new Picker(keep, 'one'), doc), ['All'], broken)
  }
})

test('an update keeps the pick; one that is gone leads to the first view, until it is back', () => {
  const doc = sample()
  const picker = new Picker(keeper(), 'one')
  picker.pick(idOf(doc, 'zoo'))
  const renamed = { ...doc, views: doc.views.map((view) => (view.title === 'zoo' ? { ...view, title: label('Zoo 2') } : view)) }
  assert.deepEqual(picked(picker, renamed), ['Zoo 2'])
  const without = { ...doc, views: doc.views.filter((view) => view.title !== 'zoo') }
  assert.deepEqual(picked(picker, without), ['All'])
  assert.equal(titles(picker.found(without, '')), 'cabd')
  const hidden = { ...without, prefs: { ...doc.prefs, showAll: false, showUnlabeled: false } }
  assert.deepEqual(picked(picker, hidden), ['Attic'])
  assert.deepEqual(picked(picker, doc), ['zoo'])
})

test('views the phone does not list are not opened either', () => {
  const doc = sample()
  const picker = new Picker(keeper(), 'one')
  const offline = new Lists().of(doc).entries.find((view) => view.title === 'Offline') ?? assert.fail()
  picker.pick(offline.id)
  assert.deepEqual(picked(picker, doc), ['All'])
})

test('without any view, all sparks are there', () => {
  const doc = { ...sample(), views: [] }
  doc.prefs.showUnlabeled = false
  const picker = new Picker(keeper(), 'one')
  assert.deepEqual(names(picker, doc)[0], ['Views'])
  assert.equal(titles(picker.found(doc, '')), 'cabd')
  assert.equal(picker.nameOfOpen(doc), '')
  assert.equal(picker.emptyWords(doc, ''), 'No sparks')
})

test('what the page says without a spark', () => {
  const doc = sample()
  const picker = new Picker(keeper(), 'one')
  assert.equal(picker.emptyWords(doc, 'zzz'), 'No matches')
  picker.pick(idOf(doc, 'Attic'))
  assert.equal(picker.emptyWords(doc, ''), 'No sparks')
  picker.pick(idOf(doc, 'Unlabeled'))
  assert.equal(picker.emptyWords(doc, ''), 'No unlabeled sparks')
  assert.equal(picker.emptyWords(doc, 'zzz'), 'No matches')
  assert.equal(picker.emptyWords(emptyDoc(), 'zzz'), 'No sparks')
})
