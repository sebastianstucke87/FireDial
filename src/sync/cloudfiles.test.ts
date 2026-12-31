import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import { test } from 'vitest'

import { decode, encode, syncFileName, syncFileOf } from './cloudfiles.ts'
import type { Field, State } from './state.ts'

const client = '0f8b6c2e-1a3d-4e5f-9a7b-2c4d6e8f0a1b'
const zipped = (text: string): string => gzipSync(text).toString('base64')

test('each browser has a file with all it knows and one with its changes', () => {
  assert.equal(syncFileName(client, 'all'), 'sync-0f8b6c2e-1a3d-4e5f-9a7b-2c4d6e8f0a1b-all')
  assert.equal(syncFileName(client, 'new'), 'sync-0f8b6c2e-1a3d-4e5f-9a7b-2c4d6e8f0a1b-new')
  assert.deepEqual(syncFileOf(syncFileName(client, 'all')), { client, part: 'all' })
  assert.deepEqual(syncFileOf(syncFileName(client, 'new')), { client, part: 'new' })
})

test('other names are none of sync', () => {
  const names = [
    'state.json',
    'sync-x',
    'sync-x-all',
    `sync-${client}`,
    `sync-${client}-old`,
    `sync-${client}-all.bak`,
    `sync-${client}-new2`,
    `old-sync-${client}-all`,
    `sync-${client}0-all`,
    `sync-${client.slice(1)}-all`
  ]
  for (const name of names) assert.equal(syncFileOf(name), null, name)
})

const at = { time: 10, by: client }
function sparks(count: number): State {
  const field = (value: string): Field => ({ value, at })
  return new Map(
    Array.from({ length: count }, (_, index) => [
      `s${index}`,
      new Map([
        ['title', field(`Grüße 🔥 ${index}`)],
        ['url', field(`https://example.org/${index}/ä`)]
      ])
    ])
  )
}

test('what is encoded decodes to the same, with emoji and umlauts', async () => {
  const state = sparks(3)
  assert.deepEqual(await decode(await encode(state, client)), state)
})

test('3,000 sparks come back the same', async () => {
  const state = sparks(3000)
  const content = await encode(state, client)
  assert.ok(content.length > 8192)
  // deepEqual would write out the difference: gigabytes once a mutant loses them all, which ended CI's runner
  assert.ok(isDeepStrictEqual(await decode(content), state))
})

test('a file is zipped text in base64 that names its browser', async () => {
  const text = gunzipSync(Buffer.from(await encode(new Map(), client), 'base64')).toString()
  assert.deepEqual(JSON.parse(text), { format: '2026-12-29', by: client, clients: [], stamps: [], fields: {} })
})

test('half a file, what is not base64 and what is not zipped throw', async () => {
  const content = await encode(sparks(50), client)
  await assert.rejects(decode(content.slice(0, Math.floor(content.length / 8) * 4)))
  await assert.rejects(decode('not base64!'))
  await assert.rejects(decode(btoa('{"format":"2026-12-29"}')))
  await assert.rejects(decode(zipped('{}')))
})

test('a file of a newer format is left alone', async () => {
  assert.equal(await decode(zipped('{"format":"2999-01-01","by":"x"}')), null)
})
