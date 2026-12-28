import assert from 'node:assert/strict'
import { test } from 'vitest'
import { fillOf } from './fill.ts'
import type { Pixels } from './fill.ts'

type Pixel = readonly [red: number, green: number, blue: number, alpha?: number]

const MAIN = '#123456'
const WHITE: Pixel = [255, 255, 255]
const DARK: Pixel = [32, 48, 64]
const RED: Pixel = [200, 0, 0]
const BLUE: Pixel = [0, 0, 200]
const LIGHT: Pixel = [200, 200, 200]
const GREY: Pixel = [130, 130, 130]

const paint = (width: number, height: number, at: (x: number, y: number) => Pixel): Pixels => ({
  width,
  height,
  data: Array.from({ length: width * height }, (_, index) => {
    const [red, green, blue, alpha = 255] = at(index % width, Math.floor(index / width))
    return [red, green, blue, alpha]
  }).flat()
})

const at = (background: string, layer: number): string[] => [...(background.split('no-repeat')[layer] ?? '').matchAll(/#[0-9a-f]{6}/g)].map(([color]) => color)
const reds = (colors: readonly string[]): number[] => colors.map((color) => Number.parseInt(color.slice(1, 3), 16))

test('each side of a square image goes on in its own color', () => {
  const { wide, square } = fillOf(
    paint(40, 40, (x) => (x < 20 ? LIGHT : GREY)),
    MAIN
  )
  assert.equal(
    wide,
    'linear-gradient(to bottom, #c8c8c8, #c8c8c8) left / 50% 100% no-repeat, linear-gradient(to bottom, #828282, #828282) right / 50% 100% no-repeat'
  )
  assert.match(square, /^linear-gradient\(to right, .* top \/ 100% 50% no-repeat, linear-gradient\(to right, .* bottom \/ 100% 50% no-repeat$/)
})

test('a wide image goes on above and below', () => {
  const { wide, square } = fillOf(
    paint(80, 20, (_, y) => (y < 10 ? RED : BLUE)),
    MAIN
  )
  const expected =
    'linear-gradient(to right, #c80000, #c80000) top / 100% 50% no-repeat, linear-gradient(to right, #0000c8, #0000c8) bottom / 100% 50% no-repeat'
  assert.equal(wide, expected)
  assert.equal(square, expected)
})

test('an image between the two shapes is filled at the sides in 16:9, above and below in a square', () => {
  const { wide, square } = fillOf(
    paint(48, 36, () => RED),
    MAIN
  )
  assert.match(wide, /to bottom/)
  assert.match(square, /to right/)
})

test('a high image is filled at the sides in both', () => {
  const { wide, square } = fillOf(
    paint(20, 60, () => RED),
    MAIN
  )
  assert.match(wide, /to bottom/)
  assert.equal(square, wide)
})

test('an edge that changes its color goes on as a gradient', () => {
  const { wide } = fillOf(
    paint(99, 99, (_, y) => [250 - 2 * y, 100, 100]),
    MAIN
  )
  for (const side of [0, 1]) {
    const shades = reds(at(wide, side))
    assert.equal(shades.length, 9)
    assert.deepEqual(
      shades,
      shades.toSorted((a, b) => b - a)
    )
    assert.deepEqual(shades, [242, 226, 200, 176, 152, 128, 102, 78, 62])
  }
})

test('a gradient ignores single odd pixels', () => {
  const { wide } = fillOf(
    paint(99, 99, (x, y) => (y === 49 && x === 0 ? BLUE : [250 - 2 * y, 100, 100])),
    MAIN
  )
  assert.equal(at(wide, 0)[4], '#986464')
})

test('a circle that touches the edge leaves the ground its color', () => {
  const { wide, square } = fillOf(
    paint(99, 99, (x, y) => (Math.hypot(x - 49, y - 49) <= 49.5 ? DARK : WHITE)),
    MAIN
  )
  for (const fill of [wide, square]) assert.deepEqual([...at(fill, 0), ...at(fill, 1)], ['#ffffff', '#ffffff', '#ffffff', '#ffffff'])
})

// The colors at the left side of an image 100 places high, whose places have the color given.
const leftOf = (color: (y: number) => Pixel): string[] =>
  at(
    fillOf(
      paint(100, 100, (_, y) => color(y)),
      MAIN
    ).wide,
    0
  )

test('an edge with a little of another color at one end is still plain', () => {
  const upTo = (places: number): string[] => leftOf((y) => (y < places ? GREY : LIGHT))
  assert.deepEqual(upTo(10), ['#c8c8c8', '#c8c8c8'])
  assert.equal(upTo(11).length, 9)
})

test('what touches the edge may take two fifths of it', () => {
  const inTheMiddle = (places: number): string[] => leftOf((y) => (y >= 50 - places / 2 && y < 50 + places / 2 ? GREY : LIGHT))
  assert.deepEqual(inTheMiddle(40), ['#c8c8c8', '#c8c8c8'])
  assert.equal(inTheMiddle(42).length, 9)
})

test('both corners need the color of the ground', () => {
  const from = (start: number): string[] => leftOf((y) => (y >= start && y < start + 30 ? GREY : LIGHT))
  assert.equal(from(35).length, 2)
  assert.equal(from(0).length, 9)
  assert.equal(from(70).length, 9)
})

test('colors close to each other are one, those further apart are not', () => {
  const steps = (step: number): string[] => leftOf((y) => (y < 30 ? [100 + step, 100, 100] : [100, 100, 100]))
  assert.equal(steps(24).length, 2)
  assert.equal(steps(25).length, 9)
})

test('a color on the border of two groups counts as one', () => {
  // 126 and 130 are in different groups, and neither alone makes up three fifths of the edge.
  assert.deepEqual(
    leftOf((y) => (y >= 37 && y < 63 ? RED : y % 2 ? [126, 126, 126] : [130, 130, 130])),
    ['#808080', '#808080']
  )
})

test('a gradient that would look like bars gives way to the main color, on both sides', () => {
  const half = (step: number, side: (x: number) => boolean): string =>
    fillOf(
      paint(100, 100, (x, y) => (side(x) && y < 50 ? [100 + step, 100, 100] : [100, 100, 100])),
      MAIN
    ).wide
  for (const side of [(x: number) => x < 50, (x: number) => x >= 50]) {
    assert.match(half(150, side), /^linear-gradient/)
    assert.equal(half(151, side), MAIN)
  }
})

test('an image see-through at an edge has the main color around it', () => {
  for (const [x, y] of [
    [0, 50],
    [2, 50],
    [97, 50],
    [99, 50]
  ]) {
    const image = paint(100, 100, (column, row) => (column === x && row === y ? [255, 0, 0, 254] : RED))
    assert.equal(fillOf(image, MAIN).wide, MAIN)
  }
  const inside = paint(100, 100, (x, y) => (x === 50 && y === 50 ? [0, 0, 0, 0] : RED))
  assert.notEqual(fillOf(inside, MAIN).wide, MAIN)
  const thirdIn = paint(100, 100, (x) => (x === 3 || x === 96 ? [0, 0, 0, 0] : RED))
  assert.notEqual(fillOf(thirdIn, MAIN).wide, MAIN)
})

test('a color just near enough to the largest group counts into the edge color', () => {
  assert.deepEqual(
    leftOf((y) => (y < 30 ? [124, 100, 100] : [100, 100, 100])),
    ['#6b6464', '#6b6464']
  )
})

test('a corner just near enough to the edge color is in it', () => {
  const places = (y: number): number => (y < 50 ? 100 : y < 60 ? 112 : y < 65 ? 200 : 126)
  assert.deepEqual(
    leftOf((y) => [places(y), 100, 100]),
    ['#666464', '#666464']
  )
})

test('of two groups of one size, the first is the edge color', () => {
  const places = (y: number): number => (y < 20 || y >= 80 ? 100 : y < 60 ? 200 : 116)
  assert.deepEqual(
    leftOf((y) => [places(y), 100, 100]),
    ['#696464', '#696464']
  )
})
