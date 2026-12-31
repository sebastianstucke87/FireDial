import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { allocSpark, allocView, emptyDoc, SparkUrl, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { editsKey, leapIds, noEdits, parseEdits, withChange } from './edits.ts'
import type { Edits } from './edits.ts'

// Sparks 0 and 1, the view All (0) and the view Work (3).
function filled(): Doc {
  const doc = emptyDoc()
  for (const name of ['a', 'b']) allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: null })
  allocView(doc, 'Work')
  return doc
}
// The dice always show this.
function dice(value: number): void {
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    if (array instanceof Uint32Array) array[0] = value
    return array
  })
}

test('the notes are stored as syncEdits, and new ones have seen everything', () => {
  assert.equal(editsKey(), 'syncEdits')
  assert.deepEqual(noEdits(7), { rev: 7, seen: 7, gone: [], renames: [] })
})

test('stored notes read as they are', () => {
  const edits = { rev: 3, seen: 2, gone: ['s1', 'v4'], renames: [['old', 'new']] }
  assert.deepEqual(parseEdits(edits), edits)
})

test('nothing stored and anything broken mean sync is off', () => {
  const good = { rev: 1, seen: 1, gone: [], renames: [] }
  const broken = [
    undefined,
    null,
    'syncEdits',
    {},
    { ...good, rev: '1' },
    { ...good, seen: null },
    { ...good, gone: [1] },
    { ...good, gone: 's1' },
    { ...good, renames: [['one']] },
    { ...good, renames: [[1, 2]] }
  ]
  for (const raw of broken) assert.equal(parseEdits(raw), null, JSON.stringify(raw))
})

test('sparks and views that went are noted, each once, after those noted before', () => {
  const after = filled()
  after.sparks = after.sparks.filter((spark) => spark.id !== 1)
  after.views = after.views.filter((view) => view.title !== 'Work')
  const edits: Edits = { rev: 1, seen: 1, gone: ['s9', 's1'], renames: [] }
  assert.deepEqual(withChange(edits, filled(), after, [1, 2]).gone, ['s9', 's1', 'v3'])
})

test('those that came back are taken off again', () => {
  const edits: Edits = { rev: 1, seen: 1, gone: ['s0', 'v3', 's9'], renames: [] }
  assert.deepEqual(withChange(edits, emptyDoc(), filled(), [1, 2]).gone, ['s9'])
})

test('new names follow the noted ones; what sync has seen stays', () => {
  const edits: Edits = { rev: 4, seen: 2, gone: [], renames: [['a', 'b']] }
  assert.deepEqual(withChange(edits, filled(), filled(), [4, 5], [['c', 'd']]), {
    rev: 5,
    seen: 2,
    gone: [],
    renames: [
      ['a', 'b'],
      ['c', 'd']
    ]
  })
  assert.deepEqual(withChange(edits, filled(), filled(), [4, 5]).renames, [['a', 'b']])
})

test('the revision stays behind once something else changed the store', () => {
  const edits: Edits = { rev: 4, seen: 4, gone: [], renames: [] }
  assert.equal(withChange(edits, filled(), filled(), [5, 6]).rev, 4)
})

// Ten seconds into 2026.
const NOW = Date.UTC(2026, 0, 1, 0, 0, 10, 999)

test('ids leap after the clock, by a random step', () => {
  dice(2 ** 30 + 7)
  const doc = { nextSparkId: 5, nextViewId: 3 }
  leapIds(doc, NOW)
  assert.deepEqual(doc, { nextSparkId: NOW * 1024 + 7, nextViewId: 10 + 49_031 })
})

test('ids leap after the highest id where that is further than the clock', () => {
  dice(2)
  const doc = { nextSparkId: 4_000_000_000_000_000, nextViewId: 5000 }
  leapIds(doc, NOW)
  assert.deepEqual(doc, { nextSparkId: 4_000_000_000_000_002, nextViewId: 5002 })
})

test('two leaps from the same ids differ', () => {
  const [one, two] = [
    { nextSparkId: 0, nextViewId: 1 },
    { nextSparkId: 0, nextViewId: 1 }
  ]
  leapIds(one, NOW)
  leapIds(two, NOW)
  assert.notEqual(one.nextSparkId, two.nextSparkId)
})
