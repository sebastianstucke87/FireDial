import assert from 'node:assert/strict'
import { test } from 'vitest'

import { applySide, diff, parseStep, stepKey, stepThumbs } from './history.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  canonicalize,
  emptyDoc,
  LabelName,
  LIMITS,
  moveInView,
  newThumbId,
  SparkUrl,
  toLabel,
  ViewId
} from './model.ts'
import type { Doc, Spark, ThumbId, View } from './model.ts'

const ALL = ViewId.parse(0)

// All, Organize, Home (a, b) and Work (c, d), and a label kept without a spark.
function doc(): Doc {
  const value = emptyDoc()
  const home = allocView(value, 'Home')
  const work = allocView(value, 'Work')
  value.labels = [LabelName.parse('kept')]
  for (const [view, title] of [
    [home, 'a'],
    [home, 'b'],
    [work, 'c'],
    [work, 'd']
  ] as const)
    addTo([allocSpark(value, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example`), thumb: null })], view)
  canonicalize(value)
  return value
}

const titles = (value: Doc): string[] => value.sparks.map((spark) => `${spark.labels.join('+')}:${spark.title}`)
const viewTitles = (value: Doc): string[] => value.views.map((view) => view.title)
const viewOf = (value: Doc, title: string): View => {
  const view = value.views.find((each) => each.title === title)
  assert.ok(view, title)
  return view
}

// Makes a change, then checks that its step leads back and forth between both docs.
function roundTrip(change: (value: Doc) => void): { before: Doc; after: Doc } {
  const before = doc()
  const after = structuredClone(before)
  change(after)
  canonicalize(after)
  const step = diff(before, after, ALL, ALL)
  assert.ok(step)
  const back = structuredClone(after)
  applySide(back, step.before)
  assert.deepEqual(back, { ...before, nextViewId: after.nextViewId, nextSparkId: after.nextSparkId })
  const forth = structuredClone(before)
  applySide(forth, step.after)
  assert.deepEqual({ ...forth, nextViewId: after.nextViewId, nextSparkId: after.nextSparkId }, after)
  return { before, after }
}

test('no change is no step', () => {
  assert.equal(diff(doc(), doc(), ALL, ALL), null)
})

test('a step undoes and redoes added, removed, edited and relabeled sparks', () => {
  roundTrip((value) => {
    addTo([allocSpark(value, { title: toLabel('e'), url: SparkUrl.parse('https://e.example'), thumb: null })], viewOf(value, 'Home'))
  })
  roundTrip((value) => {
    value.sparks = value.sparks.filter((spark) => spark.title !== 'b')
  })
  roundTrip((value) => {
    const [first] = value.sparks
    if (first) first.title = toLabel('renamed')
  })
  roundTrip((value) => {
    addTo(
      value.sparks.filter((spark) => spark.title === 'a'),
      viewOf(value, 'Work')
    )
  })
})

test('a step undoes and redoes the order of sparks, of a view and of views', () => {
  roundTrip((value) => {
    const all = viewOf(value, 'All')
    moveInView(value, all, all.order.slice(1, 2), all.order[0] ?? null, false)
  })
  roundTrip((value) => {
    const work = viewOf(value, 'Work')
    moveInView(value, work, work.order.slice(1, 2), work.order[0] ?? null, false)
  })
  roundTrip((value) => {
    value.views.reverse()
  })
  roundTrip((value) => {
    viewOf(value, 'Home').sort = 'date'
  })
})

test('a step undoes and redoes added views and settings', () => {
  roundTrip((value) => {
    allocView(value, 'New')
  })
  roundTrip((value) => {
    value.prefs = { ...value.prefs, columns: 7 }
  })
})

test('a step undoes and redoes the labels kept without a spark, the last one gone too', () => {
  roundTrip((value) => {
    value.labels.push(LabelName.parse('more'))
  })
  const { before, after } = roundTrip((value) => {
    value.labels = []
  })
  const step = diff(before, after, ALL, ALL)
  assert.ok(step)
  assert.deepEqual([step.before.labels, step.after.labels], [['kept'], []])
  assert.deepEqual([step.before.sparks, step.before.views, step.before.sparkOrder, step.before.viewOrder, step.before.prefs], [[], [], null, null, null])
  assert.deepEqual(parseStep(JSON.parse(JSON.stringify(step))), step, 'as stored')
})

test('a step from before labels were kept, or with broken ones, leaves them alone', () => {
  const before = doc()
  const after = structuredClone(before)
  after.prefs.columns = 7
  const step = diff(before, after, ALL, ALL)
  assert.ok(step)
  const { labels: _, ...old } = step.before
  for (const side of [old, { ...old, labels: 'x' }]) {
    const read = parseStep({ before: side, after: step.after })
    assert.ok(read)
    assert.equal(read.before.labels, null)
    applySide(after, read.before)
    assert.deepEqual(after.labels, ['kept'])
  }
  const many = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => `l${index}`)
  assert.deepEqual(
    parseStep({ before: { ...old, labels: [...many, 'L1', 5] }, after: old })?.before.labels,
    many,
    'each valid one once, more than a spark holds'
  )
})

test('an old step with views of a kind that is gone brings none of them back', () => {
  const value = doc()
  const view = (id: number, kind: string, title: string): object => ({ id, value: { id, kind, title, sort: 'name', order: [], rule: {} } })
  const side = (...views: object[]): object => ({ sparks: [], views, sparkOrder: null, viewOrder: [21, 0, 20, 4, 7, 22], active: 21 })
  const step = parseStep({
    before: side(view(20, 'unlabeled', 'Unlabeled'), view(21, 'offline', 'Offline'), view(22, 'normal', 'Old')),
    after: side()
  })
  assert.ok(step)
  applySide(value, step.before)
  assert.deepEqual(viewTitles(value), ['All', 'Organize', 'Home', 'Work', 'Old'])
  assert.equal(new Set(value.views.map((each) => each.kind)).size, 3)
})

test('a step with an order from before Organize leaves it right after All, first without All', () => {
  for (const [order, expected] of [
    [
      [7, 0, 4],
      ['Work', 'All', 'Organize', 'Home']
    ],
    [
      [7, 4],
      ['Organize', 'Work', 'Home', 'All']
    ],
    [
      [7, 0, 4, 1],
      ['Work', 'All', 'Home', 'Organize']
    ]
  ] as const) {
    const value = doc()
    const side = { sparks: [], views: [], sparkOrder: null, viewOrder: order, active: null }
    const step = parseStep({ before: side, after: side })
    assert.ok(step)
    applySide(value, step.before)
    assert.deepEqual(viewTitles(value), expected)
  }
})

test('a step from an older FireDial with Organize as a normal view, renamed there, brings no second one', () => {
  const value = doc()
  const mark = value.views[1]?.rule
  const side = (title: string): object => ({
    sparks: [],
    views: [{ id: 9, value: { id: 9, kind: 'normal', title, sort: 'name', order: [], rule: mark } }],
    sparkOrder: null,
    viewOrder: null,
    active: null
  })
  const step = parseStep({ before: side('Tidy'), after: side('Neat') })
  assert.ok(step)
  applySide(value, step.before)
  assert.deepEqual(viewTitles(value), ['All', 'Home', 'Work', 'Tidy'])
  applySide(value, step.after)
  assert.deepEqual(viewTitles(value), ['All', 'Home', 'Work', 'Neat'])
  assert.equal(value.views[3]?.kind, 'organize')
})

test('a step tells what each side looked like, and only what changed', () => {
  const before = doc()
  const after = structuredClone(before)
  allocSpark(after, { title: toLabel('e'), url: SparkUrl.parse('https://e.example'), thumb: null })
  canonicalize(after)
  const step = diff(before, after, ALL, ViewId.parse(2))
  assert.ok(step)
  assert.deepEqual(
    step.before.sparks.map(({ id, value }) => [id, value]),
    [[4, null]]
  )
  assert.equal(step.after.sparks[0]?.value?.title, 'e')
  assert.deepEqual(
    step.after.views.map(({ value }) => value?.title),
    ['All'],
    'the view whose order took the new spark'
  )
  assert.deepEqual(step.before.sparkOrder, [0, 1, 2, 3])
  assert.deepEqual(step.after.sparkOrder, [0, 1, 2, 3, 4])
  assert.equal(step.before.viewOrder, null)
  assert.equal(step.before.prefs, null)
  assert.deepEqual([step.before.labels, step.after.labels], [null, null])
  assert.deepEqual([step.before.active, step.after.active], [0, 2])
})

test('undo leaves what others changed since then', () => {
  const before = doc()
  const after = structuredClone(before)
  after.views.reverse()
  const step = diff(before, after, ALL, ALL)
  assert.ok(step)
  const now = structuredClone(after)
  const theirs = allocView(now, 'Theirs')
  allocSpark(now, { title: toLabel('x'), url: SparkUrl.parse('https://x.example'), thumb: null })
  now.prefs.columns = 6
  now.labels.push(LabelName.parse('theirs'))
  canonicalize(now)
  applySide(now, step.before)
  assert.deepEqual(viewTitles(now), ['All', 'Organize', 'Home', 'Work', 'Theirs'])
  assert.deepEqual(titles(now), ['Home:a', 'Home:b', 'Work:c', 'Work:d', ':x'])
  assert.equal(now.prefs.columns, 6)
  assert.deepEqual(now.labels, ['kept', 'theirs'])
  assert.ok(now.views.some((view) => view.id === theirs.id))
})

test('the thumbnails a step holds on to', () => {
  const thumbs: ThumbId[] = [newThumbId(), newThumbId()]
  const before = doc()
  const after = structuredClone(before)
  const [first, second] = after.sparks
  if (first) first.thumb = thumbs[0] ?? null
  if (second) second.thumb = thumbs[1] ?? null
  const step = diff(before, after, ALL, ALL)
  assert.ok(step)
  assert.deepEqual(stepThumbs(step), thumbs)
})

test('a stored step reads back as it was, its settings checked', () => {
  const before = doc()
  const after = structuredClone(before)
  after.prefs = { ...after.prefs, columns: 7 }
  allocSpark(after, { title: toLabel('e'), url: SparkUrl.parse('https://e.example'), thumb: null })
  canonicalize(after)
  const step = diff(before, after, ALL, ALL)
  assert.deepEqual(parseStep(JSON.parse(JSON.stringify(step))), step)
  assert.ok(step)
  const { prefs: _, ...withoutPrefs } = step.before
  const stored = { before: withoutPrefs, after: { ...step.after, prefs: { columns: 99 } } }
  assert.equal(parseStep(stored)?.after.prefs?.columns, 8)
  assert.equal(parseStep(stored)?.before.prefs, null)
  assert.equal(parseStep('garbage'), null)
  assert.equal(stepKey(3), 'step:3')
})

test('labels added on sparks of two views go back with one step', () => {
  const docs = LabelName.parse('docs')
  const { before, after } = roundTrip((value) => {
    assert.equal(
      addLabels(
        value.sparks.filter((spark) => ['a', 'c'].includes(spark.title)),
        [docs]
      ),
      2
    )
  })
  assert.deepEqual(
    before.sparks.map((spark: Spark) => spark.labels),
    [['Home'], ['Home'], ['Work'], ['Work']]
  )
  assert.deepEqual(
    after.sparks.map((spark: Spark) => spark.labels),
    [['Home', 'docs'], ['Home'], ['Work', 'docs'], ['Work']]
  )
  const step = diff(before, after, ALL, ALL)
  assert.ok(step)
  assert.deepEqual(parseStep(JSON.parse(JSON.stringify(step))), step, 'a stored step keeps the labels')
})

test('hiding Organize is a change to the settings alone: going back and forth keeps what became of the view since', () => {
  const before = doc()
  const after = structuredClone(before)
  after.prefs.showOrganize = false
  canonicalize(after)
  const step = diff(before, after, null, null)
  assert.ok(step)
  assert.deepEqual([step.before.views, step.after.views], [[], []])
  const [, mark] = [before, after].map((value) => viewOf(value, 'Organize').rule.exclude)
  viewOf(after, 'Organize').title = LabelName.parse('Tidy')
  applySide(after, step.before)
  assert.equal(after.prefs.showOrganize, true)
  assert.deepEqual(viewOf(after, 'Tidy').rule, viewOf(before, 'Organize').rule)
  applySide(after, step.after)
  assert.deepEqual(viewOf(after, 'Tidy').rule.exclude, mark, 'the mark follows')
  // Anything else about it is a change to the view, and so is a rule to any other.
  for (const title of ['Organize', 'Home']) {
    const changed = structuredClone(before)
    viewOf(changed, title).rule.exclude.unshift(LabelName.parse('x'))
    assert.deepEqual(
      diff(before, changed, null, null)?.after.views.map((view) => view.id),
      [viewOf(before, title).id]
    )
  }
})
