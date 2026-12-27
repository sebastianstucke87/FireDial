// What a preview's image tells about how to show it.

import { mainColor } from '../color.ts'
import { el } from './dom.ts'

export const SMALL_IMAGE = 128 // px wide: an icon rather than a screenshot
const COLOR_SAMPLE = 32 // px: the size an image is read at for its main color

// Behind an image that doesn't fill its box. null: it can't be read.
export function readColor(img: HTMLImageElement): string | null {
  const context = el('canvas', { width: COLOR_SAMPLE, height: COLOR_SAMPLE }).getContext('2d', { willReadFrequently: true })
  try {
    context?.drawImage(img, 0, 0, COLOR_SAMPLE, COLOR_SAMPLE)
    const pixels = context?.getImageData(0, 0, COLOR_SAMPLE, COLOR_SAMPLE)
    return pixels ? mainColor(pixels.data, COLOR_SAMPLE, COLOR_SAMPLE) : null
  } catch {
    return null // images from other sites can't be read
  }
}
