// The copy's place on the phone: an IndexedDB database for each sign-in. Deleting one waits for every
// tab that has it open, and a sleeping tab never lets go: under a name of its own, the next sign-in
// doesn't wait for that.

import type { Shelf } from './copy.ts'

const STORE = 'copy'
const PATIENCE = 3000 // ms a database has to open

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

// Every copy but this one goes; one a sleeping tab still has open, once that tab is gone.
export async function dropOthers(name: string | null): Promise<void> {
  for (const other of await indexedDB.databases()) if (other.name !== undefined && other.name !== name) indexedDB.deleteDatabase(other.name)
}

export class PhoneShelf implements Shelf {
  private readonly name: string
  private opened: Promise<IDBDatabase> | null = null
  private isGone = false

  constructor(name: string) {
    this.name = name
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    if (this.isGone) throw new Error('Signed out') // a preview still on its way makes no new copy
    return this.open(mode)
  }

  private async open(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(this.name, 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE)
      }
      done(request).then(resolve, reject)
      setTimeout(() => {
        reject(new Error('The copy does not open'))
      }, PATIENCE)
    })
    const database = await this.opened.catch((error: unknown) => {
      this.opened = null // the next one tries again
      throw error
    })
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

  // For Sign out: emptied at once, whoever else has it open, and then deleted.
  async destroy(): Promise<void> {
    this.isGone = true
    await done((await this.open('readwrite')).clear())
    ;(await this.opened)?.close()
    indexedDB.deleteDatabase(this.name)
  }
}
