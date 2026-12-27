// The copy's place on the phone: one IndexedDB store.

import type { Shelf } from './copy.ts'

const NAME = 'firedial'
const STORE = 'copy'

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result)
    }
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB'))
    }
  })
}

export class PhoneShelf implements Shelf {
  private opened: Promise<IDBDatabase> | null = null
  private isGone = false

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    if (this.isGone) throw new Error('Signed out') // a preview still on its way makes no new copy
    this.opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(NAME, 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE)
      }
      done(request).then(resolve, reject)
    })
    const database = await this.opened
    // Another tab signs out: it can only delete what nobody has open.
    database.onversionchange = () => {
      database.close()
    }
    return database.transaction(STORE, mode).objectStore(STORE)
  }

  async get(key: string): Promise<unknown> {
    return done<unknown>((await this.store('readonly')).get(key))
  }

  async set(key: string, value: unknown): Promise<void> {
    await done((await this.store('readwrite')).put(value, key))
  }

  async keys(): Promise<string[]> {
    return (await done((await this.store('readonly')).getAllKeys())).map(String)
  }

  async remove(keys: readonly string[]): Promise<void> {
    if (!keys.length) return
    const store = await this.store('readwrite')
    await Promise.all(keys.map((key) => done(store.delete(key))))
  }

  // The whole database, for Sign out.
  async destroy(): Promise<void> {
    this.isGone = true
    if (this.opened) (await this.opened).close()
    await done(indexedDB.deleteDatabase(NAME))
  }
}
