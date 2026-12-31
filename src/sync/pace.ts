// When FireDial asks the cloud for news. Pages share the time of the last look: together once.

import type { SyncState } from '../sync.ts'

const SLOW = 30_000 // ms
const FAST = 5000 // ms; also how fresh a look must be for a page just shown to skip its own
const HOT = 120_000 // ms after a change

// The latest of the times that are not ahead of now: a clock put back says nothing about them.
function latest(now: number, ...times: number[]): number {
  return Math.max(...times.filter((time) => time <= now))
}

export function justLooked(now: number, ...looks: number[]): boolean {
  return now - latest(now, ...looks) < FAST
}

type Moment = { now: number; lastPull: number; lastChange: number; status: SyncState['status'] }

// ms until the next look is due; null: not by timer.
export function waitFor({ now, lastPull, lastChange, status }: Moment): number | null {
  if (status === 'off' || status === 'signin' || status === 'choose') return null
  const hot = status !== 'offline' && now - latest(now, lastChange) < HOT
  return Math.max(0, latest(now, lastPull) + (hot ? FAST : SLOW) - now)
}

interface Page {
  now(): number
  after(ms: number, run: () => void): () => void // returns how to call it off
  isVisible(): boolean
  ask(): void
}

export class Pace {
  private readonly page: Page
  private status: SyncState['status'] = 'off'
  private lastPull = 0
  private lastChange = 0
  private asked = 0 // a look without an answer leaves lastPull as it was
  private cancel: (() => void) | undefined

  constructor(page: Page) {
    this.page = page
  }

  // The sync state as it is in storage now.
  changed({ status, lastPull }: Pick<SyncState, 'status' | 'lastPull'>): void {
    this.status = status
    this.lastPull = lastPull
    this.plan()
  }

  // The doc changed, here or from the cloud.
  edited(): void {
    this.lastChange = this.page.now()
    this.plan()
  }

  // The page opened, was shown, hidden or focused.
  look(): void {
    if (this.status !== 'off' && !justLooked(this.page.now(), this.lastPull, this.asked)) this.ask()
    this.plan()
  }

  private ask(): void {
    if (!this.page.isVisible()) return
    this.asked = this.page.now()
    this.page.ask()
  }

  private plan(): void {
    this.cancel?.()
    if (!this.page.isVisible()) return
    const now = this.page.now()
    const { lastChange, status } = this
    const wait = waitFor({ now, lastPull: latest(now, this.lastPull, this.asked), lastChange, status })
    if (wait === null) return
    this.cancel = this.page.after(wait, () => {
      this.ask()
      this.plan()
    })
  }
}
