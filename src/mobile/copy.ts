// The phone's copy of what's synced: it opens at once and works offline. Sign out deletes it.

import * as z from 'zod/mini'

import { isStoredImage } from '../images.ts'
import { isThumbId } from '../model.ts'
import type { ThumbId } from '../model.ts'
import { StoredDoc } from '../remote.ts'

// Where the copy is: IndexedDB (shelf.ts), a Map in tests.
export interface Shelf {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  keys(): Promise<string[]>
  remove(keys: readonly string[]): Promise<void>
}

// file and stamp: which state of the cloud's file this is, so an unchanged one isn't read again.
function stateSchema() {
  return z.object({ file: z.string(), stamp: z.string(), doc: StoredDoc, at: z.number() })
}
function iconsSchema() {
  return z.object({ file: z.string(), stamp: z.string(), icons: z.record(z.string(), z.unknown()) })
}
export type KeptState = z.infer<ReturnType<typeof stateSchema>>
export type KeptIcons = z.infer<ReturnType<typeof iconsSchema>>

function prefix(): string {
  return 'preview:'
}

export class Copy {
  private readonly shelf: Shelf

  constructor(shelf: Shelf) {
    this.shelf = shelf
  }

  async state(): Promise<KeptState | null> {
    return stateSchema().safeParse(await this.shelf.get('state')).data ?? null
  }

  async icons(): Promise<KeptIcons | null> {
    return iconsSchema().safeParse(await this.shelf.get('icons')).data ?? null
  }

  saveState(state: KeptState): Promise<void> {
    return this.shelf.set('state', state)
  }

  saveIcons(icons: KeptIcons): Promise<void> {
    return this.shelf.set('icons', icons)
  }

  // '' for one that isn't here.
  async preview(id: ThumbId): Promise<string> {
    const src = await this.shelf.get(`${prefix()}${id}`)
    return typeof src === 'string' && isStoredImage(src) ? src : ''
  }

  savePreview(id: ThumbId, src: string): Promise<void> {
    return this.shelf.set(`${prefix()}${id}`, src)
  }

  // An image never changes under its id: those no spark has any more go.
  async keepPreviews(used: ReadonlySet<ThumbId>): Promise<void> {
    const unused = (await this.shelf.keys()).filter((key) => {
      const id = key.slice(prefix().length)
      return key.startsWith(prefix()) && !(isThumbId(id) && used.has(id))
    })
    await this.shelf.remove(unused)
  }

  async clear(): Promise<void> {
    await this.shelf.remove(await this.shelf.keys())
  }
}
