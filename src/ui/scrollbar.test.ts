import { describe, expect, it } from 'vitest'

import { scrollAt, sideOf, thumbOf } from './scrollbar.ts'

const sizes = { view: 500, content: 2000, track: 478 }

describe('the thumb', () => {
  it('is as long as the share in view, and goes from one end of the track to the other', () => {
    expect(thumbOf(sizes, 0)).toEqual({ size: 119.5, at: 0 })
    expect(thumbOf(sizes, 750)).toEqual({ size: 119.5, at: 179.25 })
    expect(thumbOf(sizes, 1500)).toEqual({ size: 119.5, at: 358.5 })
  })

  it('is never shorter than 32 px, or longer than the track', () => {
    expect(thumbOf({ ...sizes, content: 100_000 }, 99_500)).toEqual({ size: 32, at: 446 })
    expect(thumbOf({ view: 40, content: 400, track: 18 }, 360)).toEqual({ size: 18, at: 0 })
  })

  it('stays in the track when scrolled past an end', () => {
    expect(thumbOf(sizes, -20).at).toBe(0)
    expect(thumbOf(sizes, 1600).at).toBe(358.5)
  })
})

describe('a press on the track', () => {
  it('pages toward the pointer until the thumb is under it', () => {
    expect([sideOf(sizes, 750, 100), sideOf(sizes, 750, 200), sideOf(sizes, 750, 400)]).toEqual([-1, 0, 1])
    expect(sideOf(sizes, 1500, 400)).toBe(0)
  })
})

describe('a drag', () => {
  it('scrolls to where the thumb is held', () => {
    expect(scrollAt(sizes, 179.25)).toBe(750)
    expect(scrollAt({ ...sizes, content: 100_000 }, 446)).toBe(99_500)
  })

  it('stops at both ends', () => {
    expect(scrollAt(sizes, -50)).toBe(0)
    expect(scrollAt(sizes, 900)).toBe(1500)
  })

  it('does nothing where the thumb fills the track', () => {
    expect(scrollAt({ view: 40, content: 400, track: 18 }, 5)).toBe(0)
  })
})
