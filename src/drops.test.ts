import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  addedSays,
  afterHalf,
  changedBy,
  droppedOn,
  leftOut,
  newIn,
  newViewDrop,
  newViewTakes,
  NO_SPARKS,
  overSwitch,
  rowDrop,
  rowMark,
  sparkDrag,
  sparkDrop,
  sparkMark,
  switchTakes,
  takesSparks,
  viewDrag
} from './drops.ts'
import type { Drag, Page } from './drops.ts'
import type { Side } from './lists.ts'
import { nothingElse } from './marks.ts'
import type { Marks } from './marks.ts'
import { LabelName, makeView, SparkId, ViewId } from './model.ts'
import type { Item, View } from './model.ts'

const spark = (id: number): SparkId => SparkId.parse(id)
const viewId = (id: number): ViewId => ViewId.parse(id)
const label = (name: string): LabelName => LabelName.parse(name)
const own = (id: number, title: string): View => makeView(viewId(id), 'normal', label(title))

const news = own(1, 'news')
const mine = own(2, 'Mine')
const all = makeView(viewId(0), 'all', label('All'))
const web = own(900_000_100, 'web') // a label's row
const idea = own(900_000_101, 'idea')
const entry = makeView(viewId(900_000_000), 'all', label('Duplicates'))

const sparks = (...ids: number[]): Drag => ({ type: 'spark', held: nothingElse({ sparks: ids.map(spark) }) })
const views = (...ids: number[]): Drag => ({ type: 'view', held: nothingElse({ views: ids.map(viewId) }) })
const labels = (...names: string[]): Drag => ({ type: 'label', held: nothingElse({ labels: names.map(label) }) })

const item = (id: number, ...names: string[]): Item => ({ id: spark(id), title: 'Delta', url: 'https://delta.test/', labels: names.map(label) })

test('a spark is dragged alone, or with all that is marked if it is marked', () => {
  const marks: Marks = nothingElse({ sparks: [spark(1), spark(2)], labels: [label('web')] })
  assert.deepEqual(sparkDrag(spark(2), marks), { type: 'spark', held: marks })
  assert.deepEqual(sparkDrag(spark(3), marks), sparks(3))
})

test('a view or label is dragged alone, or with all that is marked if it is marked', () => {
  const marks = nothingElse({ views: [news.id], labels: [label('web')] })
  assert.deepEqual(viewDrag(news, marks), { type: 'view', held: marks })
  assert.deepEqual(viewDrag(mine, marks), views(2))
  assert.deepEqual(viewDrag(web, marks), { type: 'label', held: marks })
  assert.deepEqual(viewDrag(own(900_000_100, 'WEB'), marks), { type: 'label', held: marks })
  assert.deepEqual(viewDrag(idea, marks), labels('idea'))
})

test('built-in entries are not dragged', () => {
  for (const view of [all, entry, undefined]) assert.equal(viewDrag(view, nothingElse({})), null)
})

test('the half of a box the pointer is in', () => {
  const box = { left: 100, top: 10, width: 40, height: 20 }
  for (const [clientX, clientY, vertical, after] of [
    [0, 21, true, true],
    [0, 20, true, false],
    [200, 19, true, false],
    [121, 0, false, true],
    [120, 0, false, false],
    [119, 50, false, false]
  ] as const) {
    assert.equal(afterHalf(box, { clientX, clientY }, vertical), after, `${clientX}, ${clientY}, ${vertical}`)
  }
})

const open: Page = { active: news.id, searching: false }
const listed: Page = { active: entry.id, searching: false }
const searching: Page = { active: news.id, searching: true }

test('what a drop on a spark would merge is that one and those held, nothing off a spark', () => {
  assert.deepEqual(droppedOn(spark(3), sparks(1, 2)), nothingElse({ sparks: [3, 1, 2].map(spark) }))
  assert.deepEqual(droppedOn(null, sparks(1, 2)), nothingElse({}))
})

test('a spark is marked before or after, or as the twin it would be merged with', () => {
  const merged = [[spark(3), spark(1)]]
  for (const [name, drag, over, page, groups, after, mark] of [
    ['before', sparks(1), 3, open, [], false, 'before'],
    ['after', sparks(1), 3, open, [], true, 'after'],
    ['the + tile has no after', sparks(1), null, open, [], true, 'before'],
    ['the dragged one', sparks(1, 3), 3, open, [], true, null],
    ['while searching', sparks(1), 3, searching, [], false, null],
    ['a view dragged', views(1), 3, open, [], false, null],
    ['the twin', sparks(1), 3, listed, merged, true, 'twin'],
    ['not a twin', sparks(1), 4, listed, merged, false, null],
    ['no groups', sparks(1), 3, listed, [], false, null],
    ['off a spark', sparks(1), null, listed, merged, false, null]
  ] as const) {
    assert.equal(sparkMark(drag, over === null ? null : spark(over), page, groups, after), mark, name)
  }
})

test('a drop on a spark puts those held before or after it', () => {
  const reorder = { do: 'reorder', sparks: [spark(1), spark(2)], target: spark(3), after: true }
  assert.deepEqual(sparkDrop(sparks(1, 2), spark(3), open, [], true), reorder)
  assert.deepEqual(sparkDrop(sparks(1, 2), spark(3), open, [], false), { ...reorder, after: false })
  assert.deepEqual(sparkDrop(sparks(1, 2), null, open, [], true), { ...reorder, target: null, after: false })
})

test('on a built-in view or a label a drop on the twin merges', () => {
  const merged = [[spark(3), spark(1)]]
  assert.deepEqual(sparkDrop(sparks(1), spark(3), listed, merged, false), { do: 'merge', groups: merged })
  assert.deepEqual(sparkDrop(sparks(1), spark(3), { active: web.id, searching: false }, [], true), { do: 'merge', groups: [] })
})

test('the sparks take no drop while searching, and only of sparks', () => {
  assert.equal(sparkDrop(sparks(1), spark(3), searching, [], false), null)
  assert.equal(sparkDrop(labels('web'), spark(3), open, [], false), null)
})

const filtered = (all: boolean, include: string[], exclude: string[]): View => ({
  ...mine,
  rule: { ...mine.rule, all, include: include.map(label), exclude: exclude.map(label) }
})

test('a view gets the labels it does not show yet, with Match all only those it excludes', () => {
  const given = ['a', 'b', 'c'].map(label)
  assert.deepEqual(newIn(filtered(false, ['A'], ['b']), given), ['b', 'c'])
  assert.deepEqual(newIn(filtered(true, ['a'], ['B']), given), ['b'])
})

test('the rows mark what takes the drop: before, after or into it', () => {
  for (const [name, drag, target, after, mark] of [
    ['a view before a view', views(2), news, false, 'before'],
    ['a view after a view', views(2), news, true, 'after'],
    ['a view on itself', views(1), news, false, null],
    ['a view on a label', views(2), web, false, null],
    ['a view on a built-in entry', views(2), all, false, null],
    ['sparks into a view', sparks(1), news, true, 'into'],
    ['sparks into a label', sparks(1), web, true, 'into'],
    ['sparks on a built-in entry', sparks(1), entry, false, null],
    ['a label before a label', labels('idea'), web, false, 'before'],
    ['a label after a label', labels('idea'), web, true, 'after'],
    ['a label on itself', labels('WEB'), web, false, null],
    ['a label on a built-in entry', labels('web'), entry, false, null],
    ['a label into a view', labels('web'), mine, true, 'into'],
    ['a label into the view called so', labels('mine'), filtered(false, [], []), false, null],
    ['a label the view shows already', labels('web'), filtered(false, ['web'], []), false, null],
    ['no view', sparks(1), undefined, false, null]
  ] as const) {
    assert.equal(rowMark(drag, target, after), mark, name)
    assert.equal(rowDrop(drag, target, after) === null, mark === null, name)
  }
})

test('a drop on a row adds, includes or puts in order', () => {
  assert.deepEqual(rowDrop(sparks(1, 2), news, true), { do: 'addSparks', sparks: [spark(1), spark(2)], view: news.id })
  assert.deepEqual(rowDrop(sparks(1), web, false), { do: 'addSparks', sparks: [spark(1)], view: web.id })
  assert.deepEqual(rowDrop(views(2), news, true), { do: 'orderViews', views: [mine.id], target: news.id, after: true })
  assert.deepEqual(rowDrop(labels('idea'), web, false), { do: 'orderLabels', labels: ['idea'], target: 'web', after: false })
  assert.deepEqual(rowDrop(labels('web'), mine, true), { do: 'include', labels: ['web'], view: mine.id })
})

test('the switch takes sparks and labels, never a view', () => {
  assert.equal(switchTakes(sparks(1)), true)
  assert.equal(switchTakes(labels('web')), true)
  assert.equal(switchTakes(views(1)), false)
})

test('held over the switch the other list opens; the open one takes only while a list is lent', () => {
  for (const [drag, to, side, lent, does] of [
    [sparks(1), 'labels', 'views', null, 'open'],
    [sparks(1), 'views', 'views', null, null],
    [labels('web'), 'views', 'views', 'labels', 'over'],
    [labels('web'), 'labels', 'views', 'labels', 'open'],
    [views(1), 'labels', 'views', null, null],
    [views(1), 'views', 'views', 'labels', null]
  ] as const) {
    assert.equal(overSwitch(drag, to, side, lent), does, `${drag.type} over ${to}, shown ${side}, lent ${lent}`)
  }
})

const mixed = (type: Drag['type']): Drag => ({ type, held: nothingElse({ sparks: [spark(1)], labels: [label('idea')] }) })

test('the + takes sparks, several labels, or one without a view; in Labels only sparks; never both', () => {
  const taken: [Drag, Side, boolean][] = [
    [sparks(1), 'views', true],
    [labels('idea'), 'views', true],
    [labels('news', 'mine'), 'views', true],
    [labels('News'), 'views', false],
    [labels(), 'views', false],
    [views(1), 'views', false],
    [{ type: 'view', held: mixed('view').held }, 'views', false],
    [sparks(1), 'labels', true],
    [labels('idea'), 'labels', false],
    [mixed('label'), 'labels', false],
    [mixed('spark'), 'labels', false],
    [mixed('label'), 'views', false],
    [mixed('spark'), 'views', false]
  ]
  for (const [drag, side, takes] of taken) {
    assert.equal(newViewTakes(drag, side, [news, mine]), takes, `${JSON.stringify(drag)} in ${side}`)
  }
})

test('a drop on the + asks for a name for sparks, and makes a view of labels', () => {
  assert.deepEqual(newViewDrop(sparks(1), 'views', null, []), { do: 'name', sparks: [spark(1)], unmark: null })
  assert.deepEqual(newViewDrop(labels('web'), 'views', null, []), { do: 'viewFromLabels', labels: ['web'], unmark: null })
  assert.equal(newViewDrop(views(1), 'views', null, []), null)
})

test('the + of a list lent keeps it open, and what is marked in the other one goes', () => {
  assert.deepEqual(newViewDrop(sparks(1), 'labels', 'views', []), { do: 'name', sparks: [spark(1)], unmark: 'views' })
  assert.deepEqual(newViewDrop(labels('web'), 'views', 'labels', []), { do: 'viewFromLabels', labels: ['web'], unmark: 'labels' })
})

test('only views of your own take sparks', () => {
  assert.equal(takesSparks(news), true)
  assert.equal(takesSparks(web), true)
  assert.equal(takesSparks(all), false)
  assert.equal(takesSparks(undefined), false)
  assert.equal(NO_SPARKS, 'Built-in views take no sparks: drop them on a view of your own')
})

test('a spark changes by a drop if it lacks the label or does not show in the view', () => {
  const strict = filtered(true, ['Mine', 'web'], [])
  assert.equal(changedBy([item(1), item(2, 'mine'), item(3, 'mine', 'web'), item(4, 'web')], strict), 3)
  assert.equal(changedBy([item(1, 'news')], news), 0)
})

test('the sparks the filter leaves out are told', () => {
  const strict = filtered(true, ['Mine', 'web'], [])
  assert.equal(leftOut([item(1, 'Mine', 'web')], strict), null)
  assert.equal(leftOut([item(1, 'Mine'), item(2, 'Mine', 'web')], strict), '1 spark left out by the filter')
  assert.equal(leftOut([item(1), item(2)], strict), '2 sparks left out by the filter')
})

test('after a drop: what was left out, else how many were added, else that all were there', () => {
  const given = [item(1, 'news')]
  assert.deepEqual(addedSays(1, given, news), { by: 'tell', text: '1 added' })
  assert.deepEqual(addedSays(2, given, undefined), { by: 'tell', text: '2 added' })
  assert.deepEqual(addedSays(0, given, news), { by: 'notify', text: 'Already added' })
  assert.deepEqual(addedSays(1, given, mine), { by: 'notify', text: '1 spark left out by the filter' })
})
