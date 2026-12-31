import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { SyncState } from '../sync.ts'
import { justLooked, Pace, waitFor } from './pace.ts'

const NOW = 1_000_000
const moment = { now: NOW, lastPull: NOW, lastChange: -Infinity, status: 'ok' } as const

test('looks every 30 s while nothing happens', () => {
  assert.equal(waitFor(moment), 30_000)
  assert.equal(waitFor({ ...moment, lastPull: NOW - 29_999 }), 1)
  assert.equal(waitFor({ ...moment, lastPull: NOW - 30_000 }), 0)
  assert.equal(waitFor({ ...moment, lastPull: NOW - 90_000 }), 0)
  assert.equal(waitFor({ ...moment, lastPull: 0 }), 0)
  assert.equal(waitFor({ ...moment, status: 'syncing' }), 30_000)
})

test('looks every 5 s for 2 minutes after a change', () => {
  assert.equal(waitFor({ ...moment, lastChange: NOW }), 5000)
  assert.equal(waitFor({ ...moment, lastChange: NOW - 119_999 }), 5000)
  assert.equal(waitFor({ ...moment, lastChange: NOW - 120_000 }), 30_000)
})

test('a clock put back: looks now, and a change ahead of it no longer counts', () => {
  assert.equal(waitFor({ ...moment, lastPull: NOW + 1 }), 0)
  assert.equal(waitFor({ ...moment, lastChange: NOW + 1 }), 30_000)
})

test('offline keeps to 30 s, also after a change', () => {
  assert.equal(waitFor({ ...moment, status: 'offline', lastChange: NOW }), 30_000)
})

test('never by timer when sync is off or waits for the user', () => {
  for (const status of ['off', 'signin', 'choose'] as const) assert.equal(waitFor({ ...moment, status }), null)
})

test('a look is fresh for 5 s', () => {
  assert.equal(justLooked(NOW, NOW), true)
  assert.equal(justLooked(NOW, NOW - 4999), true)
  assert.equal(justLooked(NOW, NOW - 5000), false)
  assert.equal(justLooked(NOW, NOW + 1), false)
  assert.equal(justLooked(NOW, NOW - 9000, NOW - 1, NOW + 7), true)
})

// Time, timers and pages that share one sync state.
function world() {
  let now = NOW
  let timers: { at: number; run: () => void }[] = []
  const pages: Pace[] = []
  const shared: Pick<SyncState, 'status' | 'lastPull'> = { status: 'ok', lastPull: NOW }
  const looks: number[] = [] // seconds after the start
  const set = (change: Partial<typeof shared>): void => {
    Object.assign(shared, change)
    for (const page of pages) page.changed(shared)
  }
  const open = (answers = true) => {
    const tab = { visible: true }
    const pace = new Pace({
      now: () => now,
      after: (ms, run) => {
        const timer = { at: now + ms, run }
        timers.push(timer)
        return () => {
          timers = timers.filter((each) => each !== timer)
        }
      },
      isVisible: () => tab.visible,
      ask: () => {
        looks.push((now - NOW) / 1000)
        if (answers) set({ lastPull: now })
      }
    })
    pages.push(pace)
    pace.changed(shared)
    return { pace, tab }
  }
  const pass = (seconds: number): void => {
    const end = now + seconds * 1000
    for (let runs = 0; runs < 1000; runs++) {
      const next = timers.toSorted((a, b) => a.at - b.at)[0]
      if (!next || next.at > end) {
        now = end
        return
      }
      timers = timers.filter((each) => each !== next)
      now = next.at
      next.run()
    }
    assert.fail('timers without end')
  }
  return { open, pass, set, looks, pending: () => timers.length, clock: (to: number) => (now = to) }
}

test('a visible page keeps looking with one timer', () => {
  const w = world()
  w.open()
  w.pass(90)
  assert.deepEqual(w.looks, [30, 60, 90])
  assert.equal(w.pending(), 1)
})

test('after a change it looks every 5 s, then every 30 s again', () => {
  const w = world()
  const { pace } = w.open()
  w.pass(1)
  pace.edited()
  w.pass(14)
  assert.deepEqual(w.looks, [5, 10, 15])
  w.pass(165)
  assert.deepEqual(w.looks.slice(22), [115, 120, 125, 155])
})

test('several pages together look once per interval', () => {
  const w = world()
  w.open()
  w.pass(7)
  w.open()
  w.open()
  w.pass(83)
  assert.deepEqual(w.looks, [30, 60, 90])
})

test('a look that gets no answer is tried again only after the whole interval', () => {
  const w = world()
  w.set({ lastPull: 0 })
  const { pace } = w.open(false)
  w.pass(60)
  assert.deepEqual(w.looks, [0, 30, 60])
  pace.edited()
  w.pass(10)
  assert.deepEqual(w.looks, [0, 30, 60, 65, 70])
})

test('a page shown or focused looks at once if the last look was 5 s or more ago', () => {
  const w = world()
  const { pace } = w.open()
  w.pass(4)
  pace.look()
  assert.deepEqual(w.looks, [])
  w.pass(1)
  pace.look()
  pace.look()
  assert.deepEqual(w.looks, [5])
  w.pass(30)
  assert.deepEqual(w.looks, [5, 35])
})

test('a look on focus without an answer is not repeated within 5 s', () => {
  const w = world()
  w.set({ lastPull: 0 })
  const { pace } = w.open(false)
  pace.look()
  w.pass(4)
  pace.look()
  assert.deepEqual(w.looks, [0])
  w.pass(1)
  pace.look()
  assert.deepEqual(w.looks, [0, 5])
})

test('a hidden page never asks, and asks again once shown', () => {
  const w = world()
  const { pace, tab } = w.open()
  tab.visible = false
  w.pass(30) // its timer was set while it was visible
  pace.look()
  pace.edited()
  w.pass(60)
  assert.deepEqual(w.looks, [])
  assert.equal(w.pending(), 0)
  tab.visible = true
  pace.look()
  assert.deepEqual(w.looks, [90])
  assert.equal(w.pending(), 1)
})

test('does not ask while sync is off, and only on focus while it waits for a sign-in', () => {
  const w = world()
  const { pace } = w.open()
  w.set({ status: 'off', lastPull: 0 })
  pace.look()
  w.pass(60)
  assert.deepEqual(w.looks, [])
  w.set({ status: 'signin' })
  w.pass(60)
  assert.deepEqual(w.looks, [])
  assert.equal(w.pending(), 0)
  pace.look()
  assert.deepEqual(w.looks, [120])
})

test('a clock put back makes it look at once, and then in step again', () => {
  const w = world()
  w.open()
  w.clock(NOW - 3_600_000)
  w.set({})
  w.pass(30)
  assert.deepEqual(w.looks, [-3600, -3570])
})

test('a page that does not know the sync state yet asks nothing', () => {
  let asks = 0
  const pace = new Pace({ now: () => NOW, after: () => () => undefined, isVisible: () => true, ask: () => asks++ })
  pace.look()
  assert.equal(asks, 0)
})
