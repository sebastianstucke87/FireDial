import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'

import { diff } from '../history.ts'
import type { Step } from '../history.ts'
import { canonicalize, emptyDoc, LabelName, makeView, SparkId, SparkUrl, toLabel, ViewId } from '../model.ts'
import type { Doc, Spark } from '../model.ts'
import { renumber } from './renumber.ts'

// The random leap is none, so that the new ids can be written down.
beforeEach(() => {
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => array)
})

const id = (value: number): SparkId => SparkId.parse(value)
const viewId = (value: number): ViewId => ViewId.parse(value)
const spark = (value: number, title = `s${value}`): Spark => ({
  id: id(value),
  title: toLabel(title),
  url: SparkUrl.parse(`https://s${value}.example/`),
  thumb: null,
  labels: [LabelName.parse('Work')]
})

// Sparks 7, 3 and 5 in this order; views All (0) and 20, 10, each with an order of its own.
function start(): Doc {
  const doc: Doc = { ...emptyDoc(), nextSparkId: 100, nextViewId: 200 }
  const [work, home] = [makeView(viewId(20), 'normal', LabelName.parse('Work')), makeView(viewId(10), 'normal', LabelName.parse('Home'))]
  work.order = [id(5), id(7), id(3)]
  const all = makeView(viewId(0), 'all', LabelName.parse('All'))
  all.order = [id(7), id(3), id(5)]
  doc.views = [all, work, home]
  doc.sparks = [spark(7), spark(3), spark(5)]
  return doc
}
const stepOf = (before: Doc, after: Doc, active: number | null = null): Step => {
  const shown = active === null ? null : viewId(active)
  return diff(before, after, shown, null) ?? assert.fail('nothing changed')
}
const idsOf = (items: readonly { id: number }[]): number[] => items.map((item) => item.id)

test('all sparks and views get new ids, the oldest the lowest, and stay in their order', () => {
  const { doc, steps } = renumber(start(), [], 0)
  assert.deepEqual(idsOf(doc.sparks), [102, 100, 101])
  assert.deepEqual(
    doc.sparks.map(({ title }) => title),
    ['s7', 's3', 's5']
  )
  assert.deepEqual(idsOf(doc.views), [0, 201, 200])
  assert.deepEqual(
    doc.views.map(({ order }) => order),
    [[102, 100, 101], [101, 102, 100], []]
  )
  assert.deepEqual([doc.nextSparkId, doc.nextViewId], [103, 202])
  assert.deepEqual(steps, [])
})

test('the new ids are past the clock, where no other browser had any', () => {
  const now = Date.UTC(2026, 0) + 5_000_000
  const { doc } = renumber(start(), [], now)
  assert.deepEqual(idsOf(doc.sparks), [now * 1024 + 2, now * 1024, now * 1024 + 1])
  assert.deepEqual(idsOf(doc.views), [0, 5001, 5000])
})

test('what was given stays as it was', () => {
  const [doc, after] = [start(), start()]
  after.sparks.pop()
  const steps = [stepOf(doc, after, 20)]
  const copy = structuredClone({ doc, steps })
  renumber(doc, steps, 0)
  assert.deepEqual({ doc, steps }, copy)
})

test('a deleted spark and a deleted view get new ids in the undo steps, by their age', () => {
  const before = start()
  before.sparks.push(spark(4))
  before.views.push(makeView(viewId(15), 'normal', LabelName.parse('Old')))
  const { doc, steps } = renumber(start(), [stepOf(before, start(), 15)], 0)
  assert.deepEqual(idsOf(doc.sparks), [103, 100, 102]) // 3, 4, 5, 7
  assert.deepEqual(idsOf(doc.views), [0, 202, 200]) // 10, 15, 20
  assert.deepEqual([doc.nextSparkId, doc.nextViewId], [104, 203])
  const [step] = steps
  assert.deepEqual(step?.before.sparks, [{ id: 101, value: { ...spark(4), id: 101 } }])
  assert.deepEqual(step.after.sparks, [{ id: 101, value: null }])
  assert.deepEqual(step.before.views, [{ id: 201, value: makeView(viewId(201), 'normal', LabelName.parse('Old')) }])
  assert.deepEqual(step.after.views, [{ id: 201, value: null }])
  assert.deepEqual(
    [step.before.sparkOrder, step.after.sparkOrder],
    [
      [103, 100, 102, 101],
      [103, 100, 102]
    ]
  )
  assert.deepEqual(
    [step.before.viewOrder, step.after.viewOrder],
    [
      [0, 202, 200, 201],
      [0, 202, 200]
    ]
  )
  assert.deepEqual([step.before.active, step.after.active], [201, null])
})

test('a view in an undo step shows its sparks in their order, with their new ids', () => {
  const after = start()
  const [, work] = after.views
  assert.ok(work)
  work.order = [id(3), id(5), id(7)]
  const { steps } = renumber(after, [stepOf(start(), after)], 0)
  assert.deepEqual(
    [steps[0]?.before.views, steps[0]?.after.views].map((views) => views?.map((view) => [view.id, view.value?.id, view.value?.order])),
    [[[201, 201, [101, 102, 100]]], [[201, 201, [100, 101, 102]]]]
  )
})

test('an undo step that changed no order and no view keeps saying so', () => {
  const after = start()
  after.prefs.columns = 9
  const { steps } = renumber(after, [stepOf(start(), after)], 0)
  assert.deepEqual(steps, [stepOf(start(), after)])
})

test('All keeps its id, also in an undo step', () => {
  const [before, after] = [start(), start()]
  const [all] = after.views
  assert.ok(all)
  all.order = [id(3), id(5), id(7)]
  const { doc, steps } = renumber(after, [stepOf(before, after, 0)], 0)
  assert.equal(doc.views[0]?.id, 0)
  assert.deepEqual(idsOf(steps[0]?.before.views ?? []), [0])
  assert.equal(steps[0]?.before.active, 0)
})

test('the doc is still one that is in order', () => {
  const { doc } = renumber(start(), [], 0)
  const again = structuredClone(doc)
  canonicalize(again)
  assert.deepEqual(idsOf(again.sparks), idsOf(doc.sparks))
  assert.deepEqual(idsOf(again.views), idsOf(doc.views))
})
