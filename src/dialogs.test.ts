import assert from 'node:assert/strict'
import { test } from 'vitest'

import { batchOf, labelChanges, onHowMany, onSome, openedFilter, savedFilter } from './dialogs.ts'
import { LabelName } from './model.ts'
import type { Filter } from './model.ts'

const names = (text: string): LabelName[] =>
  text
    .split(' ')
    .filter(Boolean)
    .map((each) => LabelName.parse(each))
const rule = (parts: Partial<Filter> = {}): Filter => ({ all: false, include: [], exclude: [], words: [], order: [], ...parts })

test('Edit view opens with every chip of the rule, in its order', () => {
  const plain = rule({ include: names('Work a'), exclude: names('b'), words: ['x'], strict: true })
  assert.deepEqual(openedFilter(plain), { ...plain, order: ['label work', 'label a', 'label b', 'text x'] })
  const own = { ...plain, order: ['text x', 'label a'] }
  assert.deepEqual(openedFilter(own).order, ['text x', 'label a', 'label work', 'label b'])
})

test('saved unchanged, the rule stays the very one it was', () => {
  const before = rule({ include: names('a'), exclude: names('c b') })
  const picked = openedFilter(before)
  assert.equal(savedFilter(before, { ...picked, include: names('A'), exclude: names('B C') }), before)
})

test('each change counts, and makes the filter all there is', () => {
  const before = rule({ include: names('a b') })
  const opened = openedFilter(before)
  const changes: Partial<Filter>[] = [
    { all: true },
    { include: names('a b c'), order: ['label a', 'label b', 'label c'] },
    { include: names('a'), exclude: names('b') },
    { order: ['label b', 'label a'] }
  ]
  for (const change of changes) assert.deepEqual(savedFilter(before, { ...opened, ...change }), { ...opened, ...change, strict: true })
})

test('a batch counts each label once, whatever its case, and tells those only some have', () => {
  const batch = batchOf([{ labels: names('news web') }, { labels: names('News') }, { labels: names('news wiki') }])
  assert.equal(batch.size, 3)
  assert.deepEqual(
    [...batch.counts],
    [
      ['news', 3],
      ['web', 1],
      ['wiki', 1]
    ]
  )
  assert.deepEqual(onSome(batch), ['web', 'wiki'])
  assert.deepEqual(
    names('NEWS web other').map((label) => onHowMany(batch, label)),
    ['3 of 3', '1 of 3', '0 of 3']
  )
})

test('Edit labels adds and removes only what was changed', () => {
  const batch = batchOf([{ labels: names('news web') }, { labels: names('news wiki') }])
  const changes = (picked: string, some: string): string => {
    const { added, removed } = labelChanges(batch, names(picked), names(some))
    return `+${added.join()} -${removed.join()}`
  }
  assert.equal(changes('news web wiki', 'web wiki'), '+ -', 'as it opened')
  assert.equal(changes('news web wiki', 'wiki'), '+web -', 'to all')
  assert.equal(changes('news wiki new', 'WIKI'), '+new -web')
  assert.equal(changes('', ''), '+ -news,web,wiki')
  assert.equal(changes('NEWS web wiki', 'web wiki'), '+ -', 'whatever its case')
})
