import assert from 'node:assert/strict'
import { test } from 'vitest'

import { byPlace, compare, followed, isContent, isLeft, isThere, latest, mergeInto, newer, same, sortedByPlace, textOf } from './state.ts'
import type { Entity, Field, Stamp, State, Value } from './state.ts'

const at = (time: number, by = 'a'): Stamp => ({ time, by })
const field = (value: Value, time = 1, by = 'a'): Field => ({ value, at: at(time, by) })
const deleted = (value: Value, time: number, gone: number): Field => ({ value, at: at(time), gone: at(gone) })
const entity = (fields: Record<string, Field>): Entity => new Map(Object.entries(fields))
const one = (each: Field): State => new Map([['s1', entity({ title: each })]])
const renamed = (steps: Record<string, Field>): State =>
  new Map(Object.entries(steps).map(([key, becomes]): [string, Entity] => [`l${key}`, entity({ becomes })]))

// Both ways round and each once more: always the same.
function merged(a: Field, b: Field): Field | undefined {
  const [there, back] = [one(a), one(b)]
  mergeInto(there, one(b))
  mergeInto(back, one(a))
  assert.deepEqual(there, back)
  assert.equal(mergeInto(there, one(a)), false)
  assert.equal(mergeInto(there, one(b)), false)
  assert.deepEqual(there, back)
  return there.get('s1')?.get('title')
}

test('stamps go by time, then by the browser', () => {
  assert.equal(compare(at(5, 'a'), at(3, 'b')), 2)
  assert.equal(compare(at(3, 'b'), at(5, 'a')), -2)
  assert.equal(compare(at(3, 'a'), at(3, 'b')), -1)
  assert.equal(compare(at(3, 'b'), at(3, 'a')), 1)
  assert.equal(compare(at(3, 'a'), at(3, 'a')), 0)
})

test('the newer of two stamps, either of which may be missing', () => {
  const [old, late] = [at(1), at(2)]
  assert.equal(newer(old, late), late)
  assert.equal(newer(late, old), late)
  assert.equal(newer(undefined, old), old)
  assert.equal(newer(old, undefined), old)
  assert.equal(newer(undefined, undefined), undefined)
  assert.equal(newer(old, at(1)), old)
})

test('the newer value wins', () => {
  assert.deepEqual(merged(field('old', 1, 'b'), field('new', 2, 'a')), field('new', 2, 'a'))
})

test('at the same time the name of the browser decides', () => {
  assert.deepEqual(merged(field('z', 1, 'a'), field('y', 1, 'b')), field('y', 1, 'b'))
})

test('with the same stamp the value decides', () => {
  assert.deepEqual(merged(field('one'), field('two')), field('two'))
  assert.deepEqual(merged(field(['in', 'B', '']), field(['in', 'C', ''])), field(['in', 'C', '']))
})

test('a deletion is merged on its own: the newer one, whichever value wins', () => {
  assert.deepEqual(merged(deleted('old', 1, 4), field('new', 3)), deleted('new', 3, 4))
  assert.deepEqual(merged(deleted('old', 1, 2), deleted('new', 3, 1)), deleted('new', 3, 2))
  assert.deepEqual(merged(field('same'), deleted('same', 1, 1)), deleted('same', 1, 1))
})

test('without a deletion a merged field has none', () => {
  assert.deepEqual(Object.keys(merged(field('old', 1), field('new', 2)) ?? {}), ['value', 'at'])
})

test('merging says whether anything changed', () => {
  const into: State = new Map()
  assert.equal(mergeInto(into, new Map()), false)
  assert.equal(mergeInto(into, one(field('T', 2))), true)
  assert.deepEqual(into, one(field('T', 2)))
  assert.equal(mergeInto(into, one(field('T', 2))), false)
  assert.equal(mergeInto(into, one(field('older', 1))), false)
  assert.equal(mergeInto(into, one(deleted('older', 1, 1))), true)
  assert.equal(mergeInto(into, one(field('newer', 3))), true)
  assert.deepEqual(into, one(deleted('newer', 3, 1)))
})

test('merging adds what one side lacks and leaves the other side alone', () => {
  const into: State = new Map([['s1', entity({ title: field('T') })]])
  const from: State = new Map([
    ['s1', entity({ url: field('https://a.example/') })],
    ['s2', entity({ title: field('U') })]
  ])
  assert.equal(mergeInto(into, from), true)
  assert.deepEqual(
    into,
    new Map([
      ['s1', entity({ title: field('T'), url: field('https://a.example/') })],
      ['s2', entity({ title: field('U') })]
    ])
  )
  assert.deepEqual(from.get('s1'), entity({ url: field('https://a.example/') }))
})

test("a value that's the very same isn't read again: most are at every sync", () => {
  const value = Object.assign(['in', 'A', ''], { toJSON: () => assert.fail('read') })
  assert.equal(mergeInto(one(field(value)), one(field(value))), false)
})

test('the latest time of any field', () => {
  assert.equal(latest(new Map()), 0)
  const state: State = new Map([
    ['s1', entity({ title: field('T', 3), url: field('u', 7) })],
    ['s2', entity({ title: field('U', 5) })]
  ])
  assert.equal(latest(state), 7)
})

test('what counts as content', () => {
  for (const prop of ['title', 'url', 'all', 'strict', 'is a']) assert.equal(isContent(prop, field(false)), true, prop)
  for (const prop of ['pos', 'thumb', 'sort', 'kind', '@1', 'this is ', '']) assert.equal(isContent(prop, field(true)), false, prop)
  assert.equal(isContent('#news', field(true)), true)
  assert.equal(isContent('#news', field(false)), false)
  assert.equal(isContent('c#', field(true)), false)
  assert.equal(isContent('!label news', field(['in', 'A', ''])), true)
  assert.equal(isContent('!label news', field(null)), false)
  assert.equal(isContent('hey!', field('x')), false)
})

test('a field is left if it was never deleted or changed after that', () => {
  assert.equal(isLeft(field('T')), true)
  assert.equal(isLeft(deleted('T', 1, 1)), false)
  assert.equal(isLeft(deleted('T', 1, 2)), false)
  assert.equal(isLeft(deleted('T', 3, 2)), true)
})

test('a spark is there until all its content is deleted', () => {
  assert.equal(isThere(entity({ title: field('T') })), true)
  assert.equal(isThere(entity({ title: deleted('T', 1, 1), url: deleted('u', 1, 1) })), false)
  assert.equal(isThere(entity({})), false)
})

test('a deleted spark comes back with a later title, a label or a sign of life', () => {
  const gone = { title: deleted('T', 1, 1), url: deleted('u', 1, 1) }
  assert.equal(isThere(entity({ ...gone, title: deleted('new', 2, 1) })), true)
  assert.equal(isThere(entity({ ...gone, '#news': field(true, 2) })), true)
  assert.equal(isThere(entity({ ...gone, 'is b': field(true, 2) })), true)
})

test('a new place, a new preview or a label taken off brings nothing back', () => {
  const gone = { title: deleted('T', 1, 1), url: deleted('u', 1, 1) }
  assert.equal(isThere(entity({ ...gone, pos: field('B', 2), thumb: field('t', 2), '#news': field(false, 2) })), false)
})

test("without a title nothing is there: the rest hasn't come yet", () => {
  assert.equal(isThere(entity({ url: field('u'), '#news': field(true) })), false)
})

test('the text of a field, or null', () => {
  assert.equal(textOf(entity({ title: field('T') }), 'title'), 'T')
  assert.equal(textOf(entity({ title: field(5) }), 'title'), null)
  assert.equal(textOf(entity({}), 'title'), null)
  assert.equal(textOf(undefined, 'title'), null)
})

test('a label never renamed leads to itself', () => {
  const follow = followed(renamed({ back: field(null) }))
  assert.equal(follow('news'), 'news')
  assert.equal(follow('back'), 'back')
})

test('renames of renames lead to the last name', () => {
  const follow = followed(renamed({ a: field('b', 3), b: field('c', 1), c: field('d', 2) }))
  assert.equal(follow('a'), 'd')
  assert.equal(follow('c'), 'd')
  assert.equal(follow('d'), 'd')
})

test('in a circle the oldest step does not count, wherever one starts', () => {
  const state = renamed({ a: field('b', 5), b: field('c', 3), c: field('a', 4), x: field('y', 1), y: field('a', 2) })
  for (const start of ['a', 'b', 'c', 'x', 'y']) assert.equal(followed(state)(start), 'b', start)
})

test('in a circle of steps with the same stamp the first name wins', () => {
  const state = renamed({ b: field('c'), c: field('a'), a: field('b') })
  for (const start of ['a', 'b', 'c']) assert.equal(followed(state)(start), 'a', start)
})

test('where a label leads is looked up once', () => {
  const state = renamed({ a: field('b') })
  const follow = followed(state)
  assert.equal(follow('a'), 'b')
  state.set('la', entity({ becomes: field('c', 2) }))
  assert.equal(follow('a'), 'b')
  assert.equal(followed(state)('a'), 'c')
})

test('by place: the same place goes by id, those without one go last', () => {
  const items: [number, string | null][] = [
    [10, null],
    [3, 'B'],
    [9, null],
    [20, 'A'],
    [2, 'B'],
    [1, 'z']
  ]
  assert.deepEqual(byPlace(items), [20, 2, 3, 1, 9, 10])
  assert.deepEqual(byPlace(items.toReversed()), [20, 2, 3, 1, 9, 10])
  assert.deepEqual(
    byPlace([
      ['b', null],
      ['a', null]
    ]),
    ['a', 'b']
  )
})

test('things by place come back in order', () => {
  assert.deepEqual(
    sortedByPlace([
      [1, 'B', 'second'],
      [2, 'A', 'first']
    ]),
    ['first', 'second']
  )
})

test('the same goes by content', () => {
  assert.equal(same([1, 'a'], [1, 'a']), true)
  assert.equal(same([1, 'a'], ['a', 1]), false)
})
