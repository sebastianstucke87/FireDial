// Stryker disable all: only the tests use this file
// A cloud in memory for the unit tests of sync, shared by the browsers of one test, with hooks for
// accidents. With wholeSeconds it behaves as OneDrive does, without as Google Drive.

import { MissingError, OfflineError } from '../drive.ts'
import type { Drive, DriveFile, FileVersion } from '../drive.ts'
import type { KeyValue, Lock } from '../store.ts'

interface FakeVersion {
  number: number
  content: string
  changed: number
}

interface FakeFile {
  name: string
  content: string
  props: Record<string, string>
  changed: number
  versions: FakeVersion[] // the oldest first, the last is the current content
}

export interface FakeCloudOptions {
  now: () => number
  wholeSeconds?: boolean
  keeps?: number // versions of each file, the current one among them
}

export class FakeCloud implements Drive {
  readonly files = new Map<string, FakeFile>()
  readonly backups: { name: string; content: Blob }[] = []
  readonly log: string[] = [] // 'create name'; remove: the names of the whole batch
  isOffline = false
  isFull = false
  // 'before': nothing happened; 'after': it happened, but the answer got lost.
  fails: ((request: string, name: string) => 'before' | 'after' | null) | null = null
  // Awaited before the request takes effect: another browser can act meanwhile.
  before: ((request: string, name: string) => Promise<void>) | null = null

  private readonly options: FakeCloudOptions
  private next = 1

  constructor(options: FakeCloudOptions) {
    this.options = options
  }

  private async request<T>(request: string, name: string, act: () => T): Promise<T> {
    this.log.push(name ? `${request} ${name}` : request)
    await this.before?.(request, name)
    const failure = this.isOffline ? 'before' : (this.fails?.(request, name) ?? null)
    if (failure === 'before') throw new OfflineError(`Fake cloud: ${request} failed`)
    const result = act()
    if (failure === 'after') throw new OfflineError(`Fake cloud: the answer to ${request} got lost`)
    return result
  }

  private nameOf(id: string): string {
    return this.files.get(id)?.name ?? id
  }

  private file(id: string): FakeFile {
    const file = this.files.get(id)
    if (!file) throw new MissingError(`Fake cloud: no file ${id}`)
    return file
  }

  private time(): number {
    const now = this.options.now()
    return this.options.wholeSeconds ? now - (now % 1000) : now
  }

  private shown(id: string, file: FakeFile): DriveFile {
    return { id, name: file.name, props: { ...file.props }, changed: file.changed }
  }

  private idOf(version: FakeVersion): string {
    return this.options.wholeSeconds ? `${version.number}.0` : `rev-${version.number}`
  }

  list(): Promise<DriveFile[]> {
    return this.request('list', '', () => [...this.files].map(([id, file]) => this.shown(id, file)))
  }

  read(id: string): Promise<string> {
    return this.request('read', this.nameOf(id), () => this.file(id).content)
  }

  find(id: string): Promise<DriveFile | null> {
    return this.request('find', this.nameOf(id), () => {
      const file = this.files.get(id)
      return file ? this.shown(id, file) : null
    })
  }

  versions(id: string): Promise<FileVersion[]> {
    return this.request('versions', this.nameOf(id), () => {
      let order = -1
      return this.file(id).versions.map((version) => {
        // As the real adapters: OneDrive's numbers, or Google's times, pushed apart where equal.
        order = this.options.wholeSeconds ? version.number : Math.max(version.changed, order + 1)
        return { id: this.idOf(version), order, changed: version.changed }
      })
    })
  }

  readVersion(id: string, version: string, isNewest: boolean, isHead = false): Promise<string> {
    const part = (content: string): string => (isHead ? content.slice(0, 300) : content)
    return this.request(isHead ? 'readHead' : 'readVersion', this.nameOf(id), () => {
      const file = this.file(id)
      // OneDrive's adapter reads the newest one as the file, and Graph refuses it by its version.
      if (this.options.wholeSeconds && isNewest) return part(file.content)
      const found = file.versions.find((each) => this.idOf(each) === version)
      if (!found) throw new MissingError(`Fake cloud: no version ${version} of ${file.name}`)
      if (this.options.wholeSeconds && found === file.versions.at(-1)) throw new Error('Fake cloud: 400, the current version')
      return part(found.content)
    })
  }

  create(name: string, content: string, props: Record<string, string> = {}): Promise<DriveFile> {
    return this.request('create', name, () => {
      if (this.isFull) throw new Error('storageQuotaExceeded')
      const id = `file-${this.next++}`
      const changed = this.time()
      const file = { name, content, props: { ...props }, changed, versions: [{ number: 1, content, changed }] }
      this.files.set(id, file)
      return this.shown(id, file)
    })
  }

  update(id: string, content: string, props: Record<string, string> = {}): Promise<void> {
    return this.request('update', this.nameOf(id), () => {
      if (this.isFull) throw new Error('storageQuotaExceeded')
      const file = this.file(id)
      file.content = content
      file.changed = this.time()
      // Google merges the props, OneDrive's description is written whole, and only when there are some.
      if (Object.keys(props).length) file.props = this.options.wholeSeconds ? { ...props } : { ...file.props, ...props }
      file.versions.push({ number: (file.versions.at(-1)?.number ?? 0) + 1, content, changed: file.changed })
      file.versions.splice(0, file.versions.length - Math.max(1, this.options.keeps ?? Infinity))
    })
  }

  remove(ids: readonly string[]): Promise<void> {
    const names = ids.map((id) => this.nameOf(id)).join(' ')
    return this.request('remove', names, () => {
      for (const id of ids) this.files.delete(id)
    })
  }

  email(): Promise<string> {
    return this.request('email', '', () => 'someone@example.com')
  }

  backup(name: string, content: Blob): Promise<void> {
    return this.request('backup', name, () => {
      this.backups.push({ name, content })
    })
  }
}

export function memory(): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get(keys) {
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove(keys) {
      for (const key of [keys].flat()) data.delete(key)
      return Promise.resolve()
    },
    onChanged() {}
  }
}

export function queueLock(): Lock {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
}
