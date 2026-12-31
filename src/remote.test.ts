import assert from 'node:assert/strict'
import { test } from 'vitest'

import { SparkId } from './model.ts'
import { previewsName, smallName } from './remote.ts'

test('a file of small previews is called after the first spark in it', () => {
  assert.equal(previewsName(SparkId.parse(0)), 'previews-0.json')
  assert.equal(previewsName(SparkId.parse(2 ** 53 - 1)), 'previews-9007199254740991.json')
})

test('an older FireDial has 25 sparks share a file, by their ids', () => {
  const names = [0, 24, 25, 49, 50, 5000].map((id) => smallName(SparkId.parse(id)))
  assert.deepEqual(names, ['small-0.json', 'small-0.json', 'small-1.json', 'small-1.json', 'small-2.json', 'small-200.json'])
})
