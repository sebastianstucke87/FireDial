import assert from 'node:assert/strict'
import { test } from 'vitest'

import { SparkId } from './model.ts'
import { smallName } from './remote.ts'

test('25 sparks share a file of small previews, by their ids', () => {
  const names = [0, 24, 25, 49, 50, 5000].map((id) => smallName(SparkId.parse(id)))
  assert.deepEqual(names, ['small-0.json', 'small-0.json', 'small-1.json', 'small-1.json', 'small-2.json', 'small-200.json'])
})
