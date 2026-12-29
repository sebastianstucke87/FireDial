// Small previews made in the background, which has no page to draw in (Chrome's is a worker).

import { blobToDataUrl, isStoredImage, shrinkSizes } from './images.ts'
import { SMALL_QUALITY, SMALL_WIDTH } from './small.ts'

async function shrunk(image: ImageBitmap): Promise<Blob> {
  let from: ImageBitmap | OffscreenCanvas = image
  for (const { width, height } of shrinkSizes(image.width, image.height, SMALL_WIDTH)) {
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')?.drawImage(from, 0, 0, width, height)
    from = canvas
  }
  if (from instanceof OffscreenCanvas) return from.convertToBlob({ type: 'image/webp', quality: SMALL_QUALITY })
  throw new Error('Nothing was drawn')
}

// The image at most SMALL_WIDTH wide, or as it is when that's no larger; '' when it can't be read here.
export async function shrinkSmall(src: string): Promise<string> {
  if (!isStoredImage(src)) return ''
  try {
    const original = await (await fetch(src)).blob()
    const image = await createImageBitmap(original)
    try {
      const small = await shrunk(image)
      return small.size < original.size ? await blobToDataUrl(small) : src
    } finally {
      image.close()
    }
  } catch {
    return ''
  }
}
