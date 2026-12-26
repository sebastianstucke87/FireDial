// What two browsers changed before they synced stays, both of it.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { mergeView, withSameLabels } from './merge.ts'
import { allocSpark, allocView, emptyDoc, joinLabels, LabelName, makeView, SparkUrl, toLabel, ViewId } from './model.ts'
import type { Filter, View } from './model.ts'

const name = (text: string): LabelName => LabelName.parse(text)
const view = (include: string[], words: string[] = [], all = false): View => ({
  ...makeView(ViewId.parse(1), 'normal', name('V')),
  rule: { all, include: include.map(name), exclude: [], words, order: [], strict: true } satisfies Filter
})

test('a label spelled anew in the other browser stays so, also when this one changed the list', () => {
  const merged = mergeView(view(['work']), view(['work', 'x']), view(['Work']))
  assert.deepEqual(merged.rule.include, ['Work', 'x'])
})

test('labels in a new order here stay so when the other browser changed nothing', () => {
  assert.deepEqual(mergeView(view(['a', 'b']), view(['b', 'a']), view(['a', 'b'])).rule.include, ['b', 'a'])
})

test('two filters nobody put in order stay without an order', () => {
  assert.deepEqual(mergeView(view(['a']), view(['a', 'b']), view(['a', 'c'])).rule.order, [])
})

test('a filter both browsers emptied between them does not show everything, also with words on one side', () => {
  const merged = mergeView(view(['a', 'b'], ['w'], true), view(['a'], ['w'], true), view(['b'], [], true))
  assert.deepEqual(merged.rule.include, [])
  assert.deepEqual(merged.rule.words, [])
  assert.equal(merged.rule.all, false)
})

test('a label renamed only in filters is renamed in the other browser too, not deleted', () => {
  const base = emptyDoc()
  const first = allocView(base, 'First')
  first.rule = { ...first.rule, include: [name('First'), name('old')] }
  allocView(base, 'Second')
  const local = structuredClone(base)
  joinLabels(local, ['old'], name('new'))
  const remote = structuredClone(base)
  allocSpark(remote, { title: toLabel('t'), url: SparkUrl.parse('https://a.example/'), thumb: null, labels: [name('old')] })
  const [, , there] = withSameLabels(base, local, remote)
  assert.deepEqual(there.sparks[0]?.labels, ['new'])
})
