// Whether this page is the tour. The tour is this same page once more, on examples: whatever it keeps
// stays in memory (keyValue), so nothing of it is ever saved, synced or made a bookmark. Reloading
// leaves it. It takes nothing from the other files here.

import * as z from 'zod/mini'
import { MemoryKeyValue } from '../memory.ts'
import { normalizePrefs } from '../model.ts'
import type { Prefs } from '../model.ts'
import { browserKeyValue, webLock } from '../store.ts'
import type { KeyValue, Lock } from '../store.ts'

// Told through the tab's history entry, which outlives one reload: the page writes its own into it.
export const isTour = z.object({ tour: z.literal(true) }).safeParse(history.state).success
if (isTour) history.replaceState(null, '')

// What the tour leaves to the page after it, in this tab alone. An entry written while the page goes would be lost.
const LEFT = 'firedial:tour'
const Left = z.object({
  isEnded: z.boolean(), // by its button, not by a reload
  prefs: z.record(z.string(), z.unknown()) // the settings changed in it
})
function takeLeft(): z.infer<typeof Left> | undefined {
  try {
    const text = sessionStorage.getItem(LEFT)
    sessionStorage.removeItem(LEFT)
    return Left.safeParse(JSON.parse(text ?? 'null')).data
  } catch {
    return undefined // no sessionStorage: the settings are as before the tour
  }
}
const left = takeLeft()
// The tour was just ended: the welcome goes on where it leads.
export const isTourOver = left?.isEnded === true
// Settings changed in the tour that was just left: they stay.
export const tourPrefs: Readonly<Record<string, unknown>> = left?.prefs ?? {}

export const keyValue: KeyValue = isTour ? new MemoryKeyValue() : browserKeyValue
export const lock: Lock = isTour ? (task) => task() : webLock

export function startTour(): void {
  history.replaceState({ tour: true }, '')
  location.reload()
}

let isEnded = false

// The settings the tour starts with are the user's own.
export async function ownPrefs(): Promise<Prefs> {
  const { prefs } = await browserKeyValue.get('prefs')
  return normalizePrefs(prefs)
}

// From now on leaving the page, by whatever way, keeps the settings changed since.
export function keepPrefs(now: () => Prefs): void {
  const before = new Map<string, unknown>(Object.entries(now()))
  window.addEventListener('pagehide', () => {
    const prefs = Object.fromEntries(Object.entries(now()).filter(([name, value]) => value !== before.get(name)))
    try {
      sessionStorage.setItem(LEFT, JSON.stringify({ isEnded, prefs }))
    } catch {
      // as above
    }
  })
}

export function endTour(): void {
  isEnded = true
  location.reload()
}
