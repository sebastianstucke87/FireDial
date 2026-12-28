// What a preview's image tells about how to show it.

import { mainColor } from '../color.ts'
import { fillOf } from '../fill.ts'
import type { Fill, Pixels } from '../fill.ts'
import { el } from './dom.ts'

export const SMALL_IMAGE = 128 // px wide: an icon rather than a screenshot
const COLOR_SAMPLE = 32 // px: the size an image is read at for its main color
const TILE = { width: 176, height: 99 } // px: the size it is read at for its edges, as in a tile
const LEAST = 8 // px of a very long image's short side

function pixelsOf(img: HTMLImageElement, width: number, height: number): Pixels | undefined {
  const context = el('canvas', { width, height }).getContext('2d', { willReadFrequently: true })
  if (!context) return undefined
  context.imageSmoothingQuality = 'high'
  context.drawImage(img, 0, 0, width, height)
  return context.getImageData(0, 0, width, height)
}

// Behind an image that doesn't fill its box. null: it can't be read.
export function readFill(img: HTMLImageElement): Fill | null {
  try {
    const small = pixelsOf(img, COLOR_SAMPLE, COLOR_SAMPLE)
    const main = small ? mainColor(small.data, small.width, small.height) : null
    if (main === null) return null
    const { naturalWidth: width, naturalHeight: height } = img
    if (width < SMALL_IMAGE) return { wide: main, square: main } // an icon has space all around
    const scale = Math.min(TILE.width / width, TILE.height / height)
    const pixels = pixelsOf(img, Math.max(LEAST, Math.round(width * scale)), Math.max(LEAST, Math.round(height * scale)))
    return pixels ? fillOf(pixels, main) : null
  } catch {
    return null // images from other sites can't be read
  }
}

export function showFill(box: HTMLElement, { wide, square }: Fill): void {
  if (wide) box.style.setProperty('--fill-wide', wide)
  if (square) box.style.setProperty('--fill-square', square)
}
