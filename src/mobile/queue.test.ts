import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { OfflineError, SignInError } from '../drive.ts'
import { AT_ONCE, Queue } from './queue.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

// Reads that end when the test says so.
function setUp(): {
  queue: Queue<number>
  asked: number[]
  unwanted: Set<number>
  first: Set<number>
  coming: Set<number>
  end: (item: number, error?: Error) => Promise<unknown>
} {
  const asked: number[] = []
  const unwanted = new Set<number>()
  const first = new Set<number>()
  const coming = new Set<number>()
  const open = new Map<number, (error?: Error) => void>()
  const queue = new Queue<number>({
    read: (item) => {
      asked.push(item)
      return new Promise((resolve, reject) => {
        open.set(item, (error) => {
          if (error) reject(error)
          else resolve()
        })
      })
    },
    isWanted: (item) => !unwanted.has(item),
    isFirst: (item) => first.has(item),
    isComing: (item) => coming.has(item)
  })
  const end = (item: number, error?: Error): Promise<unknown> => {
    ;(open.get(item) ?? assert.fail(`${item} isn't being read`))(error)
    return tick()
  }
  return { queue, asked, unwanted, first, coming, end }
}
const full = Array.from({ length: AT_ONCE }, (_, at) => at)

test('a few at once; then those on the screen first, else in the order asked', async () => {
  const { queue, asked, first, end } = setUp()
  for (const item of [...full, 100, 101, 102, 103]) queue.add(item)
  assert.deepEqual(asked, full)
  first.add(102).add(103)
  for (const item of [0, 1, 2, 3]) await end(item)
  assert.deepEqual(asked.slice(AT_ONCE), [102, 103, 100, 101])
})

test('one that waits or is being read is not asked twice; one scrolled past is not asked', async () => {
  const { queue, asked, unwanted, end } = setUp()
  for (const item of [...full, 100, 101, 100, 0]) queue.add(item)
  unwanted.add(100)
  await end(0)
  await end(1)
  assert.deepEqual(asked.slice(AT_ONCE), [101])
  unwanted.clear()
  queue.add(0)
  assert.equal(asked.at(-1), 0)
})

test('one that comes with another waits without taking a place, also on the screen', async () => {
  const { queue, asked, first, coming, end } = setUp()
  first.add(100)
  coming.add(100).add(101)
  for (const item of [100, 101, 102]) queue.add(item)
  assert.deepEqual(asked, [102])
  await end(102)
  assert.deepEqual(asked, [102])
  coming.clear()
  queue.next()
  assert.deepEqual(asked, [102, 100, 101])
})

test('too many requests or no connection: asked again after a pause, longer each time', async () => {
  const { queue, asked, end } = setUp()
  queue.add(1)
  for (const pause of [1000, 2000, 4000, 8000, 16_000, 32_000, 32_000]) {
    const before = asked.length
    await end(1, new OfflineError('429'))
    await tick(pause - 1)
    assert.equal(asked.length, before, `${pause}`)
    await tick(1)
    assert.equal(asked.length, before + 1, `${pause}`)
  }
  await end(1)
  queue.add(2)
  await end(2, new OfflineError('429'))
  await tick(1000) // short again after one that worked
  assert.equal(asked.at(-1), 2)
})

test('those that fail together make one pause, and nothing else starts during it', async () => {
  const { queue, asked, end } = setUp()
  queue.add(1)
  queue.add(2)
  await end(1, new OfflineError('429'))
  await end(2, new OfflineError('429'))
  queue.add(3)
  assert.equal(asked.length, 2)
  await tick(1000)
  assert.deepEqual(asked, [1, 2, 1, 2, 3])
  await end(1, new OfflineError('429'))
  await tick(2000) // the second pause, not the third
  assert.equal(asked.length, 6)
})

test('any other failure is not asked again', async () => {
  const { queue, asked, end } = setUp()
  queue.add(1)
  await end(1, new SignInError('ran out'))
  await tick(60_000)
  assert.deepEqual(asked, [1])
  queue.add(1) // asked anew, as after a sign-in
  assert.deepEqual(asked, [1, 1])
})
