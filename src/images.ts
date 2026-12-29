// Previews and icons are kept as data URLs only. A web address would be loaded from its site
// every time a new tab shows it: slow, gone offline, and a connection nobody asked for.

import { LimitError, LIMITS } from './model.ts'

// Only images: a data URL of another type (text/html, say, from a file or a synced Drive) is no preview.
export function isStoredImage(src: string): boolean {
  return /^data:image\/[a-z0-9.+-]+[;,]/i.test(src)
}

// The image a response carries, read only up to the limit: a larger one stops loading there.
export async function readImage(response: Response, max: number = LIMITS.imageBytes): Promise<Blob> {
  const tooLarge = new LimitError(`Previews can't be over ${Math.round(max / 1024 ** 2)} MB`)
  if (Number(response.headers.get('Content-Length')) > max) {
    await response.body?.cancel().catch(() => undefined)
    throw tooLarge
  }
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = (response.body ?? new Blob().stream()).getReader() // no body: an empty one
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge
    }
    chunks.push(part.value)
  }
  return new Blob(chunks, { type: (response.headers.get('Content-Type') ?? '').replace(/;.*/, '').trim() })
}

// The sizes to draw an image in, one from the other, until it's max wide. Halved down to under twice
// the width first: drawn in one go, text gets jagged. A narrower one is drawn once, as large as it is.
export function shrinkSizes(width: number, height: number, max: number): { width: number; height: number }[] {
  const sizes: { width: number; height: number }[] = []
  for (let half = { width, height }; half.width > max * 2;) {
    half = { width: Math.round(half.width / 2), height: Math.round(half.height / 2) }
    sizes.push(half)
  }
  const last = Math.min(width, max)
  return [...sizes, { width: last, height: Math.round((height * last) / width) }]
}

// Workers have no FileReader everywhere, so by hand. In chunks: spreading a whole image overflows the stack.
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const chunks = Array.from({ length: Math.ceil(bytes.length / 0x8000) }, (_, index) =>
    String.fromCharCode(...bytes.subarray(index * 0x8000, (index + 1) * 0x8000))
  )
  const binary = chunks.join('')
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
}

// Chrome's own copy of a page's icon (the favicon permission), from its cache: no request to the site.
export function faviconPath(pageUrl: string, size: number): string {
  return `/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`
}

// Access to just these sites, asked for when the user wants something from them and given back after.
export function siteAccess(origins: readonly string[]): { origins: string[] } {
  return { origins: origins.map((origin) => `${origin}/*`) }
}
