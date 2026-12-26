// Offline sparks: whether each spark's URL still answers. Only Check asks, for all sparks at once,
// and what it found is kept. Nothing is deleted: the sidebar's Offline lists them, and the user decides.
//
// Offline means a clear answer only: the page is gone (404, 410), or the site doesn't answer at
// all (no such name, refused, a broken certificate: fetch tells these apart no further). A slow
// answer, a login (401, 403), too many requests (429) or a server error (5xx) say the site is
// there. A failure counts only when a second try fails too, and a site that doesn't answer
// only when another site does: this browser's own connection being down marks nothing.
// No cookies go along: FireDial manages bookmarks, not logins.

import * as z from 'zod/mini'

import { runAdaptive } from './favicons.ts'
import type { KeyValue } from './store.ts'

const CHECK_TIMEOUT = 10_000 // ms for an answer: no answer by then tells nothing

// missing: the site answered that the page is gone. unreachable: no answer from the site at all.
// unknown: too slow, or stopped, to tell.
export type Result = 'online' | 'missing' | 'unreachable' | 'unknown'

function isFailure(result: Result): boolean {
  return result === 'missing' || result === 'unreachable'
}
// Some site answered: this browser's connection works.
export function answered(result: Result): boolean {
  return result === 'online' || result === 'missing'
}

// One look at an URL: its headers only, the page itself isn't loaded.
export async function checkUrl(url: string, options: { fetcher?: typeof fetch; signal?: AbortSignal } = {}): Promise<Result> {
  const timeout = AbortSignal.timeout(CHECK_TIMEOUT)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  try {
    const response = await (options.fetcher ?? fetch)(url, { signal, credentials: 'omit', redirect: 'follow', cache: 'no-store' })
    await response.body?.cancel().catch(() => undefined)
    return response.status === 404 || response.status === 410 ? 'missing' : 'online'
  } catch (error) {
    return error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'unknown' : 'unreachable'
  }
}

// A page with such an answer tells of an error, not what the spark is about: no preview of it.
export function isErrorPage(status: number): boolean {
  return status === 404 || status === 410 || status >= 500
}

// What a result says, given whether this browser's connection works: offline, online, or
// nothing to change (null).
export function verdict(result: Result, connected: boolean): boolean | null {
  if (result === 'online') return false
  if (result === 'missing') return true
  if (result === 'unreachable') return connected ? true : null
  return null
}

// Check: every URL once, the failures once more at the end. found: what to keep, offline or not;
// connected: some site answered. onFound hears of each result as soon as it's sure.
export async function checkAll(
  urls: readonly string[],
  options: { check?: (url: string) => Promise<Result>; onDone?: (done: number, total: number) => void; onFound?: (url: string, offline: boolean) => void } = {}
): Promise<{ found: Map<string, boolean>; connected: boolean }> {
  const check = options.check ?? ((url: string) => checkUrl(url))
  const results = new Map<string, Result>()
  let done = 0
  let total = urls.length
  const look = async (url: string): Promise<boolean> => {
    const result = await check(url)
    results.set(url, result)
    if (result === 'online') options.onFound?.(url, false)
    return !isFailure(result)
  }
  const onDone = (): void => {
    done += 1
    options.onDone?.(done, total)
  }
  await runAdaptive(urls, look, { onDone })
  const failed = [...results].filter(([, result]) => isFailure(result)).map(([url]) => url)
  total += failed.length
  await runAdaptive(failed, look, { onDone })
  const connected = [...results.values()].some(answered)
  const found = new Map<string, boolean>()
  for (const [url, result] of results) {
    const offline = verdict(result, connected)
    if (offline === null) continue
    found.set(url, offline)
    if (offline) options.onFound?.(url, true)
  }
  return { found, connected }
}

// The URLs FireDial can check: web pages only.
export function isCheckable(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

function entrySchema() {
  return z.object({ at: z.number(), offline: z.boolean() })
}
export type Check = z.infer<ReturnType<typeof entrySchema>>

function prefix(): string {
  return 'check:'
}
export function checkKey(url: string): string {
  return `${prefix()}${url}`
}
export function urlOfKey(key: string): string | null {
  return key.startsWith(prefix()) ? key.slice(prefix().length) : null
}

// Checks as a backup or Drive has them, { url: { at, offline } }: only the URLs asked for.
export function checksFrom(data: unknown, urls: ReadonlySet<string>): Map<string, Check> {
  const checks = new Map<string, Check>()
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return checks
  const schema = entrySchema()
  for (const [url, entry] of Object.entries(data)) {
    const parsed = schema.safeParse(entry)
    if (urls.has(url) && parsed.success) checks.set(url, { at: parsed.data.at, offline: parsed.data.offline })
  }
  return checks
}

// The checks kept here for these URLs.
export async function readChecks(kv: KeyValue, urls: Iterable<string>): Promise<Map<string, Check>> {
  const keys = [...new Set(urls)].map(checkKey)
  const data = keys.length ? await kv.get(keys) : {}
  const checks = new Map<string, Check>()
  const schema = entrySchema()
  for (const key of keys) {
    const entry = schema.safeParse(data[key])
    const url = urlOfKey(key)
    if (url !== null && entry.success) checks.set(url, entry.data)
  }
  return checks
}

// Checks from a backup or Drive: the newer one of each URL wins, so browsers agree.
export async function addChecks(kv: KeyValue, checks: ReadonlyMap<string, Check>): Promise<void> {
  const have = await readChecks(kv, checks.keys())
  const items: Record<string, Check> = {}
  for (const [url, check] of checks) if (check.at > (have.get(url)?.at ?? -Infinity)) items[checkKey(url)] = check
  if (Object.keys(items).length) await kv.set(items)
}

export class Checks {
  private readonly kv: KeyValue
  private readonly now: () => number
  private readonly known = new Map<string, Check>()
  private readonly read = new Set<string>() // the URLs read, checked or not

  constructor(kv: KeyValue, now: () => number = Date.now) {
    this.kv = kv
    this.now = now
  }

  // Reads the URLs not read yet.
  async load(urls: readonly string[]): Promise<void> {
    const missing = urls.filter((url) => !this.read.has(url))
    for (const url of missing) this.read.add(url)
    for (const [url, check] of await readChecks(this.kv, missing)) this.known.set(url, check)
  }

  get(url: string): Check | undefined {
    return this.known.get(url)
  }

  // The URLs among these found offline.
  offline(urls: Iterable<string>): Set<string> {
    return new Set([...urls].filter((url) => this.known.get(url)?.offline))
  }

  // Whether any of these URLs was ever checked.
  checked(urls: Iterable<string>): boolean {
    return [...urls].some((url) => this.known.has(url))
  }

  // Keeps what checks found: offline (true) or not (false).
  async save(found: ReadonlyMap<string, boolean>): Promise<void> {
    if (!found.size) return
    const items: Record<string, Check> = {}
    for (const [url, offline] of found) {
      const check = { at: this.now(), offline }
      this.known.set(url, check)
      this.read.add(url)
      items[checkKey(url)] = check
    }
    await this.kv.set(items)
  }

  // Another tab or a sync saved these: read again when next asked.
  forget(urls: Iterable<string>): void {
    for (const url of urls) {
      this.known.delete(url)
      this.read.delete(url)
    }
  }
}
