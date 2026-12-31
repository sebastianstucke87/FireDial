import assert from 'node:assert/strict'
import { test } from 'vitest'
import { LAST_TIME, ownFormat, pack, unpack } from './file.ts'
import type { Field, State, Value } from './state.ts'

const stateOf = (entities: Record<string, Record<string, Field>>): State =>
  new Map(Object.entries(entities).map(([key, fields]) => [key, new Map(Object.entries(fields))]))
// A file as text, with one stamp of browser 'a' unless said otherwise.
const file = (parts: Record<string, unknown>): string =>
  JSON.stringify({ format: ownFormat(), by: 'a', clients: ['a'], stamps: [[10, 0]], fields: {}, ...parts })
const opened = (text: string): State => (unpack(text) ?? assert.fail()).state
const keeps = (entity: string, prop: string, value: unknown): boolean =>
  opened(file({ fields: Object.fromEntries([[entity, Object.fromEntries([[prop, [value, 0]]])]]) }))
    .get(entity)
    ?.has(prop) === true
function check(entity: string, prop: string, right: unknown[], wrong: unknown[]): void {
  for (const value of right) assert.ok(keeps(entity, prop, value), `${entity} ${prop} ${JSON.stringify(value)} is kept`)
  for (const value of wrong) assert.ok(!keeps(entity, prop, value), `${entity} ${prop} ${JSON.stringify(value)} is left out`)
}
const at = { time: 10, by: 'a' }

test('what is packed comes out the same, with deleted and living fields', () => {
  const state = stateOf({
    s1: { title: { value: 'One', at }, url: { value: 'https://one.example/', at: { time: 11, by: 'b' }, gone: { time: 12, by: 'c' } } },
    v2: { title: { value: 'Work', at }, '!site x': { value: ['site', 'x'], at } },
    p: { theme: { value: null, at }, columns: { value: 7, at } }
  })
  assert.deepEqual(unpack(pack(state, 'me')), { by: 'me', state })
  assert.deepEqual(unpack(pack(new Map(), 'me')), { by: 'me', state: new Map() })
})

test('the packed text writes each stamp and browser once and refers to them', () => {
  const state = stateOf({
    s1: { title: { value: 'One', at }, pos: { value: 'aaaaaaaa', at: { time: 10, by: 'a' }, gone: { time: 10, by: 'b' } } },
    p: { columns: { value: 7, at: { time: 11, by: 'a' } }, theme: { value: true, at: { time: 10, by: 'b' } } }
  })
  assert.equal(
    pack(state, 'me'),
    '{"format":"2026-12-29","by":"me","clients":["a","b"],"stamps":[[10,0],[10,1],[11,0]],' +
      '"fields":{"s1":{"title":["One",0],"pos":["aaaaaaaa",0,1]},"p":{"columns":[7,2],"theme":[true,1]}}}'
  )
})

test('a file of another format is left alone', () => {
  assert.equal(unpack(file({ format: '2030-01-01' })), null)
})

test('what is no file of ours is an error', () => {
  const texts = [
    '',
    '<html>',
    '{}',
    '[]',
    'null',
    '7',
    '"text"',
    `{"format":"${ownFormat()}"}`,
    '{"by":"a"}',
    `{"format":1,"by":"a"}`,
    `{"format":"${ownFormat()}","by":1}`
  ]
  for (const text of texts) assert.throws(() => unpack(text), text)
  assert.throws(() => unpack('{}'), /not a sync file/)
})

test('a time is a whole number from 0 up to the year 2100', () => {
  assert.equal(LAST_TIME, Date.UTC(2100, 0))
  const read = (stamp: unknown): number | undefined =>
    opened(file({ stamps: [stamp], fields: { p: { x: [1, 0] } } }))
      .get('p')
      ?.get('x')?.at.time
  for (const time of [0, 5, 4102444800000]) assert.equal(read([time, 0]), time)
  for (const time of [-1, 1.5, 4102444800001, '5', null]) assert.equal(read([time, 0]), undefined, String(time))
  for (const stamp of [[], null, 5]) assert.equal(read(stamp), undefined)
})

test('a field whose stamp or browser is missing is left out', () => {
  const fields = { p: { x: [1, 0] } }
  for (const parts of [{ stamps: [] }, { stamps: 5 }, { clients: [] }, { clients: 5 }, { clients: [7] }, { stamps: [[10, 1]] }]) {
    assert.equal(opened(file({ ...parts, fields })).size, 0, JSON.stringify(parts))
  }
  assert.equal(opened(file({ fields: { p: { x: [1, 1], y: [1] } } })).size, 0)
})

test('a field deleted at a broken stamp is left out', () => {
  const stamps = [
    [10, 0],
    [-1, 0]
  ]
  assert.equal(opened(file({ stamps, fields: { p: { x: [1, 0, 1] } } })).size, 0)
})

test('a spark or view needs a whole number as its id', () => {
  for (const kind of ['s', 'v']) {
    for (const id of ['0', '7', '10', '9007199254740991']) assert.ok(keeps(kind + id, 'x', 1), kind + id)
    for (const id of ['', '-1', 'x', 'x1', '1x', '01', 'v1e3', '1e3', '9007199254740993', '99999999999999999999']) {
      assert.ok(!keeps(kind + id, 'x', 1), kind + id)
    }
  }
})

const wrongPlaces = ['', 'abcdefg', 'a'.repeat(65), 'ABCDEFGH', '-abcdefgh', 'abcdefgh-', 12345678, ['abcdefgh'], true]
const places = ['abcdefgh', '01234567', 'z'.repeat(64)]

test('the place of a spark or view is 8 to 64 small letters and digits', () => {
  check('s1', 'pos', places, [...wrongPlaces, null])
  check('v1', 'pos', places, [...wrongPlaces, null])
})

test('the place of a label may also be none', () => {
  for (const prop of ['pos', 'hand']) check('lwork', prop, [...places, null], wrongPlaces)
})

test('labels of a spark or view and its switches are true or false', () => {
  for (const entity of ['s1', 'v1']) {
    for (const prop of ['#work', 'is pinned', 'all', 'strict']) check(entity, prop, [true, false], [null, 'true', 1])
  }
})

test('a spark keeps a title, a whole URL and a preview', () => {
  check('s1', 'title', ['', 'One'], [null, 1])
  const long = `https://${'a'.repeat(3992)}`
  check('s1', 'url', ['https://a.example/', long], ['', ' https://a.example/', 'https://a.example/ ', `${long}a`, 1, null])
  check('s1', 'thumb', [null, 'i1'], ['', 1, true])
})

test('a view keeps a label name as its title', () => {
  check('v1', 'title', ['Work'], ['', '   ', 1, null])
})

test('the kind and sorting of a view are texts', () => {
  for (const prop of ['kind', 'sort']) check('v1', prop, ['', 'visits'], [null, 1, true])
})

test('the places of sparks in a view are under their ids', () => {
  check('v1', '@5', places, [...wrongPlaces, null])
  for (const prop of ['@', '@x', '@-1']) check('v1', prop, [], ['abcdefgh'])
})

test('a chip of a view is none or at least two parts', () => {
  check('v1', '!site x', [null, ['site', 'x'], ['a', 1, 'b']], [[], ['site'], 'site', 2, true])
})

test('a label name has to match its key', () => {
  check('lwork', 'name', ['Work', 'work'], ['Home', '', 1, null])
  check('l', 'name', [], [''])
})

test('a label leads to another one or to none', () => {
  check('lwork', 'becomes', [null, 'home'], [1, true, ['home']])
})

test('a setting is any plain value', () => {
  check('p', 'theme', [null, '', 'dark', true, 0, -1.5, [], ['a', 1]], [{}, { a: 1 }, [true], ['a', null], ['a', {}], [[]]])
  assert.equal(opened(file({ fields: { p: { x: ['big', 0] } } }).replace('"big"', '1e999')).size, 0)
})

test('fields and kinds of entity this version does not know are kept as they are', () => {
  for (const [entity, prop] of [
    ['s1', 'note'],
    ['v1', 'note'],
    ['lwork', 'note'],
    ['p', 'brandNew'],
    ['q5', '#x'],
    ['q', 'pos'],
    ['sx1', 'x']
  ] as const) {
    const value: Value = 'from later'
    assert.equal(keeps(entity, prop, value), entity !== 'sx1', `${entity} ${prop}`)
  }
})

test('one broken field leaves the others of the same spark', () => {
  const state = opened(file({ fields: { s1: { title: ['One', 0], url: [5, 0], thumb: null, pos: ['abcdefgh', 0] }, s2: { url: [5, 0] } } }))
  assert.deepEqual(state, stateOf({ s1: { title: { value: 'One', at }, pos: { value: 'abcdefgh', at } } }))
})

test('fields that are no object are not read', () => {
  for (const fields of [null, 5, 'text', [{ x: [1, 0] }]]) assert.equal(opened(file({ fields })).size, 0, JSON.stringify(fields))
  for (const props of [null, 5, 'text', [[1, 0]]]) assert.equal(opened(file({ fields: { p: props } })).size, 0, JSON.stringify(props))
})

test('nothing named __proto__ is taken over', () => {
  const state = opened(file({ fields: {} }).replace('"fields":{}', '"fields":{"__proto__":{"x":[1,0]},"p":{"__proto__":[1,0],"y":[2,0]}}'))
  assert.deepEqual(state, stateOf({ p: { y: { value: 2, at } } }))
})

test('a field deleted at a stamp that is not in the file is left out', () => {
  for (const gone of [1, -1, 'x']) assert.equal(opened(file({ fields: { p: { x: [1, 0, gone] } } })).size, 0, String(gone))
  assert.deepEqual(opened(file({ fields: { p: { x: [1, 0, 0] } } })), stateOf({ p: { x: { value: 1, at, gone: at } } }))
})

test('a list with a number that is not finite is refused', () => {
  for (const huge of ['1e999', '-1e999']) {
    const text = file({ fields: { p: { x: [['a', 'big'], 0], y: [[1, 2], 0] } } }).replace('"big"', huge)
    assert.deepEqual(opened(text), stateOf({ p: { y: { value: [1, 2], at } } }), huge)
  }
})
