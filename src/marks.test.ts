import assert from 'node:assert/strict'
import { test } from 'vitest'

import { Lists } from './lists.ts'
import { asMarks, isMarked, isMixed, nothingElse } from './marks.ts'
import { allocView, emptyDoc, LabelName, SparkId, ViewId } from './model.ts'

const web = LabelName.parse('web')

test('nothing else is marked than what is said', () => {
  assert.deepEqual(nothingElse({}), { sparks: [], views: [], labels: [] })
  assert.deepEqual(nothingElse({ labels: [web] }), { sparks: [], views: [], labels: [web] })
})

test('views and labels from one list are told apart', () => {
  const doc = emptyDoc()
  const view = allocView(doc, 'Mine')
  const label = { ...view, id: new Lists().idOf(web), title: web }
  assert.deepEqual(asMarks([label, view]), { sparks: [], views: [view.id], labels: ['web'] })
  assert.deepEqual(asMarks([]), nothingElse({}))
})

test('a view is marked by its id, a label by its name in any case', () => {
  const doc = emptyDoc()
  const view = allocView(doc, 'web')
  const label = { ...view, id: new Lists().idOf(web), title: web }
  const marked = nothingElse({ labels: [LabelName.parse('WEB')] })
  assert.equal(isMarked(marked, label), true)
  assert.equal(isMarked(marked, view), false)
  assert.equal(isMarked(nothingElse({ views: [view.id] }), view), true)
  assert.equal(isMarked(nothingElse({ views: [view.id] }), label), false)
})

test('a mix has more than one kind, however many of one', () => {
  const [sparks, views] = [[1, 2].map((id) => SparkId.parse(id)), [ViewId.parse(1)]]
  assert.equal(isMixed(nothingElse({})), false)
  assert.equal(isMixed(nothingElse({ sparks })), false)
  assert.equal(isMixed(nothingElse({ sparks, views })), true)
  assert.equal(isMixed(nothingElse({ views, labels: [web] })), true)
  assert.equal(isMixed({ sparks, views, labels: [web] }), true)
})
