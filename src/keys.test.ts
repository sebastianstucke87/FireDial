import assert from 'node:assert/strict'
import { test } from 'vitest'

import { keyAnswer, tileAt, tileBeside } from './keys.ts'
import type { Box, KeyAction, KeyFocus, KeyPress, KeyState } from './keys.ts'
import { LabelName, makeView, SparkId, sparkSchema, ViewId } from './model.ts'

const news = makeView(ViewId.parse(2), 'normal', LabelName.parse('news'))
const all = makeView(ViewId.parse(1), 'all', LabelName.parse('All'))
const spark = sparkSchema().parse({ id: SparkId.parse(1), title: 'Alpha', url: 'https://alpha.example' })

const row: KeyFocus = { on: 'row', id: news.id, view: news, open: false }
const openRow: KeyFocus = { ...row, open: true }
const builtIn: KeyFocus = { on: 'row', id: all.id, view: all, open: false }
const link: KeyFocus = { on: 'spark', itself: true, link: true, spark }
const blocked: KeyFocus = { on: 'spark', itself: true, link: false, spark }
const inSpark: KeyFocus = { on: 'spark', itself: false, link: false, spark }
const viewTile: KeyFocus = { on: 'viewTile', itself: true, link: false, spark: undefined }
const addTile: KeyFocus = { on: 'addTile', itself: true, link: false, spark: undefined }
const inAddTile: KeyFocus = { ...addTile, itself: false }
const other: KeyFocus = { on: 'other' }

type Held = Partial<Omit<KeyPress, 'key'>>
const pressed = (key: string, held: Held = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, ...held })
const state = (some: Partial<KeyState> = {}): KeyState => ({
  dialog: false,
  typing: false,
  menu: false,
  marked: false,
  searching: false,
  editing: false,
  narrow: false,
  focus: other,
  ...some
})

const ctrl = { ctrlKey: true }
const meta = { metaKey: true }
const shift = { shiftKey: true }
const alt = { altKey: true }
const editing = { editing: true }

type Case = [string, Held, Partial<KeyState>, KeyAction]

// Every one of these takes the key from the browser.
function taken(cases: Case[]): void {
  for (const [key, held, some, action] of cases) {
    assert.deepEqual(keyAnswer(pressed(key, held), state(some)), { action, prevent: true }, JSON.stringify([key, held, some]))
  }
}
// And these leave it alone, with nothing to do.
function left(cases: [string, Held, Partial<KeyState>][]): void {
  for (const [key, held, some] of cases) {
    assert.deepEqual(keyAnswer(pressed(key, held), state(some)), { action: { do: 'none' }, prevent: false }, JSON.stringify([key, held, some]))
  }
}

test('in a dialog or a field no key does anything', () => {
  for (const busy of [{ dialog: true }, { typing: true }]) {
    left([
      ['Escape', {}, { ...busy, menu: true }],
      ['z', ctrl, busy],
      ['/', {}, busy],
      ['Delete', {}, { ...busy, ...editing }]
    ])
  }
})

test('Esc takes back one thing at a time: the menu, the marks, the search, Edit', () => {
  const everything = { menu: true, marked: true, searching: true, editing: true }
  const cases: [Partial<KeyState>, KeyAction][] = [
    [everything, { do: 'closeMenu' }],
    [{ ...everything, menu: false }, { do: 'unmark' }],
    [{ searching: true, editing: true }, { do: 'clearSearch' }],
    [editing, { do: 'leaveEdit' }],
    [{}, { do: 'none' }],
    [{ ...editing, focus: row }, { do: 'leaveEdit' }]
  ]
  for (const [some, action] of cases) assert.deepEqual(keyAnswer(pressed('Escape', ctrl), state(some)), { action, prevent: false }, JSON.stringify(some))
})

test('Ctrl+Z undoes and Ctrl+Y or Ctrl+Shift+Z redoes, in Edit or not, wherever the focus is', () => {
  taken([
    ['z', ctrl, {}, { do: 'undo' }],
    ['z', meta, { focus: link }, { do: 'undo' }],
    ['Z', { ...ctrl, ...shift }, {}, { do: 'redo' }],
    ['y', ctrl, { focus: row, ...editing }, { do: 'redo' }],
    ['Y', ctrl, {}, { do: 'redo' }]
  ])
})

test('where it is narrow or without Ctrl there is no undo', () => {
  left([
    ['z', ctrl, { narrow: true }],
    ['y', meta, { narrow: true, ...editing }],
    ['z', {}, {}],
    ['y', shift, {}],
    ['x', ctrl, editing]
  ])
})

test('Ctrl+A marks all in Edit only', () => {
  taken([
    ['a', ctrl, editing, { do: 'markAll' }],
    ['A', meta, { ...editing, focus: row, narrow: true }, { do: 'markAll' }]
  ])
  left([
    ['a', ctrl, {}],
    ['a', {}, editing]
  ])
})

test('Enter and Space on a row open it, and in Edit the open one is renamed with them', () => {
  taken([
    ['Enter', {}, { focus: row }, { do: 'openRow', id: news.id }],
    [' ', {}, { focus: row }, { do: 'openRow', id: news.id }],
    ['Enter', ctrl, { focus: openRow }, { do: 'openRow', id: news.id }],
    ['Enter', {}, { focus: row, ...editing }, { do: 'openRow', id: news.id }],
    ['Enter', {}, { focus: openRow, ...editing }, { do: 'editRow', id: news.id }],
    ['Enter', shift, { focus: openRow, ...editing }, { do: 'editRow', id: news.id }]
  ])
})

test('in Edit, Space or Ctrl+Enter marks a view or label, also the open one', () => {
  taken([
    [' ', {}, { focus: row, ...editing }, { do: 'toggleRow', view: news }],
    [' ', {}, { focus: openRow, ...editing }, { do: 'toggleRow', view: news }],
    ['Enter', ctrl, { focus: row, ...editing }, { do: 'toggleRow', view: news }],
    ['Enter', meta, { focus: openRow, ...editing }, { do: 'toggleRow', view: news }]
  ])
})

test('a built-in row has no mark and no name to change', () => {
  taken([
    [' ', {}, { focus: builtIn, ...editing }, { do: 'openRow', id: all.id }],
    ['Enter', ctrl, { focus: builtIn, ...editing }, { do: 'openRow', id: all.id }]
  ])
})

test('a row that stands for nothing takes the key and does nothing', () => {
  const gone: KeyFocus = { on: 'row', id: null, view: undefined, open: false }
  taken([
    ['Enter', {}, { focus: gone }, { do: 'none' }],
    [' ', {}, { focus: gone, ...editing }, { do: 'none' }]
  ])
})

test('Enter or Space on the + tile opens it', () => {
  taken([
    ['Enter', {}, { focus: addTile }, { do: 'openAddTile' }],
    [' ', ctrl, { focus: addTile, ...editing }, { do: 'openAddTile' }]
  ])
  left([
    ['Enter', {}, { focus: inAddTile }],
    [' ', {}, { focus: inAddTile, ...editing }],
    ['x', {}, { focus: addTile }]
  ])
})

test('Delete deletes in Edit, wherever the focus is, and once when held down', () => {
  taken([other, row, link, viewTile, addTile].map((focus): Case => ['Delete', {}, { ...editing, focus }, { do: 'delete' }]))
  left([
    ['Delete', {}, { focus: link }],
    ['Delete', { repeat: true }, { ...editing, focus: link }]
  ])
})

test('Enter on a spark that is no link clicks it; a link clicks itself', () => {
  taken([
    ['Enter', {}, { focus: blocked }, { do: 'clickTile' }],
    ['Enter', ctrl, { focus: blocked, ...editing }, { do: 'clickTile' }],
    ['Enter', {}, { focus: viewTile }, { do: 'clickTile' }]
  ])
  left([
    ['Enter', {}, { focus: link }],
    ['Enter', {}, { focus: link, ...editing }],
    ['Enter', {}, { focus: inSpark }],
    ['Enter', {}, {}]
  ])
})

test('Space marks the focused tile in Edit, and is the key of a view tile', () => {
  taken([
    [' ', {}, { focus: link, ...editing }, { do: 'clickTile' }],
    [' ', shift, { focus: blocked, ...editing }, { do: 'clickTile' }],
    [' ', alt, { focus: viewTile }, { do: 'clickTile' }]
  ])
  left([
    [' ', {}, { focus: link }],
    [' ', {}, { focus: blocked }],
    [' ', ctrl, { focus: link, ...editing }],
    [' ', meta, { focus: viewTile }],
    [' ', {}, { focus: inSpark, ...editing }],
    [' ', {}, editing]
  ])
})

test('F2 edits the focused spark, in Edit or not', () => {
  taken([
    ['F2', {}, { focus: link }, { do: 'editSpark', spark }],
    ['F2', {}, { focus: inSpark, ...editing }, { do: 'editSpark', spark }]
  ])
})

test('F2 does nothing with a key held, where it is narrow, or on what is no spark', () => {
  left([
    ['F2', ctrl, { focus: link }],
    ['F2', meta, { focus: link }],
    ['F2', alt, { focus: link }],
    ['F2', shift, { focus: link }],
    ['F2', {}, { focus: link, narrow: true }],
    ['F2', {}, { focus: { on: 'spark', itself: true, link: true, spark: undefined } }],
    ['F2', {}, { focus: viewTile }],
    ['F2', {}, { focus: addTile }],
    ['F2', {}, { focus: row }],
    ['F2', {}, {}]
  ])
})

test('the arrows move the focus from a tile, whatever is held', () => {
  taken([
    ['ArrowRight', {}, { focus: link }, { do: 'move', to: 1 }],
    ['ArrowLeft', ctrl, { focus: inSpark }, { do: 'move', to: -1 }],
    ['ArrowDown', shift, { focus: viewTile }, { do: 'move', to: 'down' }],
    ['ArrowUp', alt, { focus: inAddTile, narrow: true }, { do: 'move', to: 'up' }]
  ])
  left([
    ['ArrowDown', {}, {}],
    ['ArrowRight', {}, { focus: row }]
  ])
})

test('the key / goes to the search from anywhere but with Ctrl', () => {
  taken([other, row, link, addTile].map((focus): Case => ['/', shift, { focus }, { do: 'focusSearch' }]))
  left([
    ['/', ctrl, {}],
    ['/', meta, { focus: link }]
  ])
})

// Three tiles in a row, a group head, two, and one more row of one:
//   0  1  2
//   3  4
//   5
const at = (left: number, top: number): Box => ({ left, top, bottom: top + 100 })
const boxes = [at(0, 0), at(100, 0), at(200, 0), at(0, 150), at(100, 150), at(0, 250)]

test('up and down lead to the nearest tile of the next row that way', () => {
  const cases: [number, 'down' | 'up', number | undefined][] = [
    [0, 'down', 3],
    [1, 'down', 4],
    [2, 'down', 4],
    [3, 'down', 5],
    [4, 'down', 5],
    [5, 'down', undefined],
    [5, 'up', 3],
    [4, 'up', 1],
    [3, 'up', 0],
    [2, 'up', undefined],
    [9, 'down', undefined]
  ]
  for (const [from, way, to] of cases) assert.equal(tileBeside(boxes, from, way), to, `${from} ${way}`)
})

test('a tile further on is not the one, however near it is to the side', () => {
  const boxes = [at(200, 0), at(0, 150), at(200, 300)]
  assert.equal(tileBeside(boxes, 0, 'down'), 1)
  assert.equal(tileBeside(boxes, 2, 'up'), 1)
})

test('a row is all that overlaps its first tile that way, and of two as near the first wins', () => {
  // beside the one below: one a bit lower, one that only touches it from below
  const uneven = [at(100, 0), at(0, 100), at(200, 150), at(100, 200)]
  assert.equal(tileBeside(uneven, 0, 'down'), 1)
  assert.equal(tileBeside([at(100, 200), at(100, 0), at(200, 50), at(0, 100)], 0, 'up'), 2)
})

test('the search is before the first tile and above the first row, the last tile ends the way', () => {
  const cases: [number, 1 | -1 | 'down' | 'up', number | 'search'][] = [
    [0, 1, 1],
    [2, 1, 3],
    [5, 1, 5],
    [3, -1, 2],
    [1, -1, 0],
    [0, -1, 'search'],
    [1, 'down', 4],
    [5, 'down', 5],
    [4, 'up', 1],
    [1, 'up', 'search']
  ]
  for (const [from, to, found] of cases)
    assert.equal(
      tileAt(boxes, from, to, (box) => box),
      found,
      `${from} ${to}`
    )
  assert.equal(
    tileAt([at(0, 0), at(100, 0)], 0, 'down', (box) => box),
    1
  )
})

test('a tile that starts beside this one is not in the next row, though it reaches into it', () => {
  assert.equal(tileBeside([at(100, 0), at(0, 100), at(100, 50)], 0, 'down'), 1)
  assert.equal(tileBeside([at(100, 100), at(0, 0), at(100, 50)], 0, 'up'), 1)
})
