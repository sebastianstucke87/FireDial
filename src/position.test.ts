// Where Undo and Redo are: how the page knows whether something was changed since a point.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { allocSpark, LIMITS, SparkUrl, toLabel } from './model.ts'
import { Store } from './store.ts'
import type { KeyValue, Lock } from './store.ts'

// A small limit: the oldest steps go after a few changes.
Object.assign(LIMITS, { undo: 3 })

function memory(): KeyValue {
  const data = new Map<string, unknown>()
  return {
    get(keys) {
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove(keys) {
      for (const key of [keys].flat()) data.delete(key)
      return Promise.resolve()
    },
    onChanged() {
      // no other tab listens here
    }
  }
}

const lock: Lock = (task) => task()

const add = (store: Store, title: string): Promise<boolean> =>
  store.commit((doc) => {
    allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null })
    return undefined
  })

test('the position counts the steps before, through changes, undo and redo', async () => {
  const kv = memory()
  const store = new Store(kv, lock)
  await store.load()
  assert.equal(store.position, 0)
  await add(store, 'a')
  await add(store, 'b')
  assert.equal(store.position, 2)
  await store.commit(() => undefined)
  assert.equal(store.position, 2, 'a change of nothing is no step')
  await store.undo()
  assert.equal(store.position, 1)
  await store.redo()
  assert.equal(store.position, 2)
  const other = new Store(kv, lock)
  await other.load()
  assert.equal(other.position, 2)
  await store.undo()
  await store.undo()
  await store.undo()
  assert.equal(store.position, 0)
})

test('the position goes on counting when the oldest steps are dropped', async () => {
  const store = new Store(memory(), lock)
  await store.load()
  for (const title of ['a', 'b', 'c', 'd', 'e']) await add(store, title)
  assert.equal(store.position, 5)
  while (store.canUndo) await store.undo()
  assert.equal(store.position, 2)
})
