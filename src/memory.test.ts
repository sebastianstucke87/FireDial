import assert from 'node:assert/strict'
import { test } from 'vitest'

import { MemoryKeyValue } from './memory.ts'
import type { KeyValue } from './store.ts'

test('what is set can be read, one key or several; unknown ones are left out', async () => {
  const kv = new MemoryKeyValue()
  await kv.set({ a: 1, b: [2] })
  assert.deepEqual(await kv.get('a'), { a: 1 })
  assert.deepEqual(await kv.get(['a', 'b', 'c']), { a: 1, b: [2] })
  assert.deepEqual(Object.keys(await kv.get('c')), [])
})

// As storage.local: what's handed in or out is a copy.
test('changing what was set or read changes nothing stored', async () => {
  const kv = new MemoryKeyValue()
  const given = { list: [1] }
  await kv.set({ given })
  given.list.push(2)
  const read = await kv.get('given')
  assert.deepEqual(read, { given: { list: [1] } })
  Object.assign(Object(read['given']), { list: [3] })
  assert.deepEqual(await kv.get('given'), { given: { list: [1] } })
})

test('removed keys are gone, one or several', async () => {
  const kv = new MemoryKeyValue()
  await kv.set({ a: 1, b: 2, c: 3 })
  await kv.remove('a')
  assert.deepEqual(await kv.get(['a', 'b', 'c']), { b: 2, c: 3 })
  await kv.remove(['b', 'c'])
  assert.deepEqual(await kv.get(['a', 'b', 'c']), {})
})

test('two have nothing in common, and no change is ever told', async () => {
  const [one, other]: KeyValue[] = [new MemoryKeyValue(), new MemoryKeyValue()]
  let told = 0
  one?.onChanged(() => told++)
  await one?.set({ a: 1 })
  assert.deepEqual(await other?.get('a'), {})
  assert.equal(told, 0)
})
