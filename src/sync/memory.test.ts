import assert from 'node:assert/strict'
import { test } from 'vitest'

import { memory } from './fakecloud.ts'
import { linkItems, memoryItems, memoryKeys, newLink, readLink, readMemory } from './memory.ts'
import type { Link, Memory } from './memory.ts'
import type { State } from './state.ts'

const stateWith = (title: string): State => new Map([['s5', new Map([['title', { value: title, at: { time: 7, by: 'x' } }]])]])
const link = (): Link => ({
  client: 'me',
  all: { id: 'file-1', version: 'v1' },
  new: { id: 'file-2', version: 'v2' },
  trying: { part: 'new', version: 'v3' },
  known: { 'file-9': 'v9' },
  isUnsent: true,
  isWholeDue: false,
  isKept: true,
  tidiedAt: 12
})
const full = (): Memory => ({ link: link(), state: stateWith('all of it'), recent: stateWith('recent') })

test('what sync remembers comes back as it was stored', async () => {
  const kv = memory()
  await kv.set(memoryItems(full()))
  assert.deepEqual(await readMemory(kv), full())
  assert.deepEqual(await readLink(kv), link())
  assert.deepEqual([...kv.data.keys()].toSorted(), ['syncAll', 'syncLink', 'syncNew'])
  assert.deepEqual(memoryKeys().toSorted(), ['syncAll', 'syncLink', 'syncNew'])
})

test('how far it is gets stored alone', async () => {
  const kv = memory()
  await kv.set(memoryItems(full()))
  await kv.set(linkItems({ ...link(), isUnsent: false, trying: null }))
  assert.deepEqual(await readMemory(kv), { ...full(), link: { ...link(), isUnsent: false, trying: null } })
})

test('a new browser knows no files, has nothing to send and writes everything first', () => {
  const { client, ...rest } = newLink()
  assert.match(client, /^[\da-f-]{36}$/)
  assert.notEqual(newLink().client, client)
  assert.deepEqual(rest, { trying: null, known: {}, isUnsent: false, isWholeDue: true, isKept: false, tidiedAt: 0 })
})

test('a browser that wrote nothing yet has no files of its own', async () => {
  const kv = memory()
  const fresh = newLink()
  await kv.set(linkItems(fresh))
  assert.deepEqual(await readLink(kv), fresh)
})

test('there is nothing to remember before sync starts', async () => {
  assert.equal(await readMemory(memory()), null)
  assert.equal(await readLink(memory()), null)
})

test('a state that is missing, broken, no text or from a newer version counts as none', async () => {
  for (const broken of [undefined, '{"half', 5, null, '{"format":"2999-01-01","by":"x"}', '{}']) {
    const kv = memory()
    await kv.set({ ...memoryItems(full()), syncAll: broken })
    assert.equal(await readMemory(kv), null, String(broken))
  }
})

test('a broken note of how far it is counts as none', async () => {
  for (const broken of [undefined, 'x', { ...link(), client: 5 }, { ...link(), all: { id: 'file-1' } }, { ...link(), trying: { part: 'old', version: 'v' } }]) {
    const kv = memory()
    await kv.set({ ...memoryItems(full()), syncLink: broken })
    assert.equal(await readMemory(kv), null, JSON.stringify(broken))
    assert.equal(await readLink(kv), null, JSON.stringify(broken))
  }
})

test('without its recent changes, the next file has to hold everything', async () => {
  for (const broken of [undefined, '{"half', '{"format":"2999-01-01","by":"x"}']) {
    const kv = memory()
    await kv.set({ ...memoryItems(full()), syncNew: broken })
    assert.deepEqual(await readMemory(kv), { link: { ...link(), isWholeDue: true }, state: stateWith('all of it'), recent: new Map() }, String(broken))
  }
})
