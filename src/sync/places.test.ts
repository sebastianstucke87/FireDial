import assert from 'node:assert/strict'
import { test } from 'vitest'

import { arrangeTo, between } from './places.ts'

const arranged = (order: string[], places: Record<string, string>, salt = 'aa'): Map<string, string> => arrangeTo(order, (id) => places[id] ?? null, salt)

const rising = (places: string[]): boolean => places.every((place, at) => at === 0 || (places[at - 1] ?? '') < place)

test('a first list gets rising places of 8 characters', () => {
  assert.deepEqual(between(null, null, 3, ''), ['i0000000', 'i0000001', 'i0000002'])
  assert.deepEqual(between(null, null, 37, '').slice(35), ['i000000z', 'i0000010'])
})

test('a place before the first or after the last is one step away, with the salt', () => {
  assert.deepEqual(between(null, 'i0000000', 1, 'ab'), ['hzzzzzzzab'])
  assert.deepEqual(between('i0000000', null, 1, 'ab'), ['i0000001ab'])
  assert.deepEqual(between('i0000005xy', null, 1, 'ab'), ['i0000006ab'])
})

test('a place between two is as short as it can be', () => {
  assert.deepEqual(between('i0000000', 'i0000002', 1, 'ab'), ['i0000001ab'])
  assert.deepEqual(between('i0000000', 'i0000001', 1, ''), ['i0000000i'])
  assert.deepEqual(between('i0000000', 'i00000010', 1, ''), ['i0000000i'])
  assert.deepEqual(between('i0000001aa', 'i0000003', 1, ''), ['i0000002'])
  assert.deepEqual(between('a', 'c', 1, ''), ['b0'])
})

test('a place is never the beginning of the next one', () => {
  assert.deepEqual(between('i0000000z', 'i0000001i', 1, ''), ['i00000018'])
})

test('several put in together are numbered behind one common start', () => {
  assert.deepEqual(between('i0000000', 'i0000002', 3, 'ab'), ['i0000001ab0', 'i0000001ab1', 'i0000001ab2'])
  assert.deepEqual(between('i0000000', null, 36, '').slice(35), ['i0000001z'])
  assert.deepEqual(between('i0000000', null, 37, '').slice(35), ['i00000010z', 'i000000110'])
})

test("two browsers' items put in at one spot do not mix", () => {
  const one = between('i0000000', 'i0000001', 3, 'aa')
  const other = between('i0000000', 'i0000001', 3, 'bb')
  const sorted = [...other, ...one].sort()
  assert.deepEqual(sorted, [...one, ...other])
})

test('a list already in order gets no new places', () => {
  assert.deepEqual(arranged(['a', 'b'], { a: 'i0000000', b: 'i0000001' }), new Map())
  assert.deepEqual(arranged([], {}), new Map())
})

test('a list without any places gets a first set', () => {
  assert.deepEqual(
    arranged(['a', 'b'], {}),
    new Map([
      ['a', 'i0000000'],
      ['b', 'i0000001']
    ])
  )
})

test('only what is outside the longest rising run moves', () => {
  const one = arranged(['a', 'b', 'c', 'd'], { a: 'i0000003', b: 'i0000001', c: 'i0000002', d: 'i0000004' })
  assert.deepEqual(one, new Map([['a', 'i0000000aa']]))

  const places = { a: 'i0000005', b: 'i0000001', c: 'i0000006', d: 'i0000002', e: 'i0000003', f: 'i0000004' }
  assert.deepEqual(
    arranged(['a', 'b', 'c', 'd', 'e', 'f'], places),
    new Map([
      ['a', 'i0000000aa'],
      ['c', 'i0000001iaa']
    ])
  )
})

test('of two items with the same place one moves', () => {
  assert.deepEqual(arranged(['a', 'b'], { a: 'i0000005', b: 'i0000005' }), new Map([['a', 'i0000004aa']]))
})

test('items without a place get one where they are wanted', () => {
  assert.deepEqual(arranged(['a', 'n', 'b'], { a: 'i0000001', b: 'i0000003' }), new Map([['n', 'i0000002aa']]))
  assert.deepEqual(
    arranged(['a', 'n', 'm'], { a: 'i0000001' }),
    new Map([
      ['n', 'i0000002aa0'],
      ['m', 'i0000002aa1']
    ])
  )
})

test('one item without a place at the end gets one', () => {
  assert.deepEqual(arranged(['a', 'n'], { a: 'i0000001' }), new Map([['n', 'i0000002aa']]))
})

const fresh = new Map([
  ['x', 'i0000000'],
  ['y', 'i0000001'],
  ['z', 'i0000002']
])

test('no room between two places gives the whole list new ones', () => {
  assert.deepEqual(arranged(['x', 'y', 'z'], { x: 'ab', z: 'ab0' }), fresh)
})

test('no room before the lowest place gives the whole list new ones', () => {
  assert.deepEqual(arranged(['x', 'y', 'z'], { y: '00000000', z: '00000001' }, ''), fresh)
})

test('room for only some of the items put in gives the whole list new places', () => {
  assert.deepEqual(arranged(['x', 'y', 'z'], { z: '000000001' }, ''), fresh)
})

test('no room after the highest place gives the whole list new ones', () => {
  assert.deepEqual(arranged(['x', 'y', 'z'], { x: 'zzzzzzzy', y: 'zzzzzzzz' }), fresh)
})

test('a place may be 40 characters long, one more gives the whole list new ones', () => {
  const salt = 'a'.repeat(32)
  assert.deepEqual(arranged(['x', 'y'], { y: 'i0000000' }, salt), new Map([['x', `hzzzzzzz${salt}`]]))
  assert.deepEqual(
    arranged(['x', 'y'], { y: 'i0000000' }, `${salt}a`),
    new Map([
      ['x', 'i0000000'],
      ['y', 'i0000001']
    ])
  )
})

test('2000 items put in at one spot always sort right', () => {
  const places = new Map<number, string>()
  const order = [-2, -1]
  for (let at = 0; at < 2000; at++) {
    order.splice(1, 0, at)
    order.splice(20, order.length - 21) // the older ones go, or the test takes seconds
    for (const [id, place] of arrangeTo(order, (each) => places.get(each) ?? null, 'aa')) places.set(id, place)
    assert.ok(rising(order.map((id) => places.get(id) ?? '')))
  }
})

test('random reordering always ends in the wanted order', () => {
  let seed = 7
  const random = (below: number): number => {
    seed = (seed * 48271) % 2147483647
    return seed % below
  }
  const places = new Map<number, string>()
  const order: number[] = []
  for (let round = 0; round < 300; round++) {
    const moved = order.length < 30 ? round : (order.splice(random(order.length), 1)[0] ?? assert.fail())
    order.splice(random(order.length + 1), 0, moved)
    for (const [id, place] of arrangeTo(order, (each) => places.get(each) ?? null, 'aa')) places.set(id, place)
    assert.ok(rising(order.map((id) => places.get(id) ?? '')))
  }
})
