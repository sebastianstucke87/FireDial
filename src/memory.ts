// Storage that is gone with the page: for the tour, whose examples are never kept.

import type { KeyValue } from './store.ts'

export class MemoryKeyValue implements KeyValue {
  private readonly items = new Map<string, unknown>()

  get(keys: string | string[]): Promise<Record<string, unknown>> {
    const known = [keys].flat().filter((key) => this.items.has(key))
    return Promise.resolve(Object.fromEntries(known.map((key) => [key, structuredClone(this.items.get(key))])))
  }

  set(items: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(items)) this.items.set(key, structuredClone(value))
    return Promise.resolve()
  }

  remove(keys: string | string[]): Promise<void> {
    for (const key of [keys].flat()) this.items.delete(key)
    return Promise.resolve()
  }

  // No other page can change it.
  onChanged(): void {}
}
