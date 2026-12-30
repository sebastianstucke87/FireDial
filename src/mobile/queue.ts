// The previews waiting to be read: a few at a time, those on the screen first. One that fails for
// lack of a connection, or with too many requests, is asked again after a pause, longer each time.

import { OfflineError } from '../drive.ts'

export const AT_ONCE = 12 // previews read at the same time
const FIRST_PAUSE = 1000 // ms
const LONGEST_PAUSE = 32_000 // ms

export interface Reading<T> {
  read: (item: T) => Promise<void> // an OfflineError: again later
  isWanted: (item: T) => boolean // not scrolled past meanwhile
  isFirst: (item: T) => boolean // on the screen now
  isComing: (item: T) => boolean // with what is being read for another: it waits, and takes no place
}

export class Queue<T> {
  private readonly reading: Reading<T>
  private readonly waiting = new Set<T>()
  private readonly busy = new Set<T>()
  private pause = 0 // ms, the last one; 0 after a read that worked
  private isPaused = false

  constructor(reading: Reading<T>) {
    this.reading = reading
  }

  // One that waits or is being read isn't asked twice.
  add(item: T): void {
    if (!this.busy.has(item)) this.waiting.add(item)
    this.next()
  }

  // Also for when something that others waited for has come.
  next(): void {
    while (!this.isPaused && this.busy.size < AT_ONCE) {
      const item = this.take()
      if (item === undefined) return
      this.waiting.delete(item)
      this.busy.add(item)
      void this.reading.read(item).then(
        () => {
          this.pause = 0
          this.done(item)
        },
        (error: unknown) => {
          if (error instanceof OfflineError) this.again(item)
          this.done(item)
        }
      )
    }
  }

  private take(): T | undefined {
    for (const item of this.waiting) if (!this.reading.isWanted(item)) this.waiting.delete(item)
    let found: T | undefined
    for (const item of this.waiting) {
      if (this.reading.isComing(item)) continue
      found ??= item
      if (!this.reading.isFirst(item)) continue
      found = item
      break
    }
    return found
  }

  private done(item: T): void {
    this.busy.delete(item)
    this.next()
  }

  // Those that fail together make one pause.
  private again(item: T): void {
    this.waiting.add(item)
    if (this.isPaused) return
    this.isPaused = true
    this.pause = Math.min(this.pause * 2 || FIRST_PAUSE, LONGEST_PAUSE)
    setTimeout(() => {
      this.isPaused = false
      this.next()
    }, this.pause)
  }
}
