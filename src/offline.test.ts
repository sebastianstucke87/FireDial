import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import {
  addChecks,
  answered,
  CHECK_AGAIN,
  checkAll,
  checkKey,
  checkOpened,
  Checks,
  checksFrom,
  checkTwice,
  checkUrl,
  isCheckable,
  readChecks,
  urlOfKey,
  verdict
} from './offline.ts'
import type { Result } from './offline.ts'
import type { KeyValue } from './store.ts'

function memory(): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get(keys: string | string[]) {
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items: Record<string, unknown>) {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove() {
      return Promise.resolve()
    },
    onChanged() {}
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const answer =
  (status: number): typeof fetch =>
  () =>
    Promise.resolve(new Response(status === 204 ? null : 'page', { status }))
const failing =
  (error: unknown): typeof fetch =>
  () =>
    Promise.reject(error)

test('a page gone (404, 410) is missing; any other answer is online', async () => {
  for (const status of [404, 410]) assert.equal(await checkUrl('https://a.example/', { fetcher: answer(status) }), 'missing')
  for (const status of [200, 204, 301, 401, 403, 429, 500, 503])
    assert.equal(await checkUrl('https://a.example/', { fetcher: answer(status) }), 'online', String(status))
})

test('no answer at all is unreachable; too slow or stopped tells nothing', async () => {
  assert.equal(await checkUrl('https://a.example/', { fetcher: failing(new TypeError('NetworkError')) }), 'unreachable')
  assert.equal(await checkUrl('https://a.example/', { fetcher: failing(new DOMException('slow', 'TimeoutError')) }), 'unknown')
  assert.equal(await checkUrl('https://a.example/', { fetcher: failing(new DOMException('stop', 'AbortError')) }), 'unknown')
  // Only the browser's own timeout and stop say so.
  assert.equal(await checkUrl('https://a.example/', { fetcher: failing(new DOMException('no', 'NetworkError')) }), 'unreachable')
  assert.equal(await checkUrl('https://a.example/', { fetcher: failing(Object.assign(new Error('slow'), { name: 'TimeoutError' })) }), 'unreachable')
})

test('a check sends no cookies, follows redirects and reads no page', async () => {
  const given: (RequestInit | undefined)[] = []
  let cancelled = false
  const body = new ReadableStream({
    cancel() {
      cancelled = true
    }
  })
  await checkUrl('https://a.example/', {
    fetcher: (_url, init) => {
      given.push(init)
      return Promise.resolve(new Response(body, { status: 200 }))
    }
  })
  const [init] = given
  assert.ok(init)
  assert.equal(init.credentials, 'omit')
  assert.equal(init.redirect, 'follow')
  assert.equal(init.cache, 'no-store')
  assert.ok(init.signal)
  assert.ok(cancelled)
})

test('a check stops with the run', async () => {
  const run = new AbortController()
  let signal: AbortSignal | null | undefined
  const result = checkUrl('https://a.example/', {
    signal: run.signal,
    fetcher: (_url, given) =>
      new Promise((_resolve, reject) => {
        signal = given?.signal
        given?.signal?.addEventListener('abort', () => reject(new DOMException('stop', 'AbortError')))
      })
  })
  run.abort()
  assert.equal(await result, 'unknown')
  assert.ok(signal?.aborted)
})

test('a failure is tried once more; the second answer counts', async () => {
  for (const [first, second, expected, tries] of [
    ['online', 'missing', 'online', 1],
    ['unknown', 'missing', 'unknown', 1],
    ['missing', 'online', 'online', 2],
    ['unreachable', 'unreachable', 'unreachable', 2],
    ['missing', 'missing', 'missing', 2]
  ] as const) {
    const answers: Result[] = [first, second]
    let waits = 0
    let calls = 0
    const result = await checkTwice(
      'https://a.example/',
      () => {
        waits += 1
        return Promise.resolve()
      },
      () => {
        calls += 1
        return Promise.resolve(answers.shift() ?? 'unknown')
      }
    )
    assert.equal(result, expected, `${first} then ${second}`)
    assert.equal(calls, tries)
    assert.equal(waits, tries - 1)
  }
})

test('an unreachable site counts as offline only while the connection works', () => {
  assert.equal(verdict('online', false), false)
  assert.equal(verdict('missing', false), true)
  assert.equal(verdict('unreachable', true), true)
  assert.equal(verdict('unreachable', false), null)
  assert.equal(verdict('unknown', true), null)
  assert.ok(answered('online') && answered('missing'))
  assert.ok(!answered('unreachable') && !answered('unknown'))
})

test('only web pages are checked', () => {
  assert.ok(isCheckable('https://a.example/') && isCheckable('http://a.example/') && isCheckable('HTTPS://A.EXAMPLE/'))
  for (const url of ['file:///c:/x.html', 'about:config', 'javascript:alert(1)', 'ftp://a.example/', 'x https://a.example/']) assert.ok(!isCheckable(url), url)
})

test('keys are per URL', () => {
  assert.equal(checkKey('https://a.example/x'), 'check:https://a.example/x')
  assert.equal(urlOfKey('check:https://a.example/x'), 'https://a.example/x')
  assert.equal(urlOfKey('icon:https://a.example'), null)
})

test('checks are kept per URL, for this browser and the next tab', async () => {
  const kv = memory()
  let now = 1000
  const checks = new Checks(kv, () => now)
  await checks.load(['https://a.example/', 'https://b.example/'])
  assert.ok(checks.due('https://a.example/'))
  await checks.save(
    new Map([
      ['https://a.example/', false],
      ['https://b.example/', true]
    ])
  )
  assert.deepEqual(checks.get('https://a.example/'), { at: 1000, offline: false })
  assert.deepEqual([...checks.offline(['https://a.example/', 'https://b.example/', 'https://c.example/'])], ['https://b.example/'])
  assert.deepEqual(kv.data.get('check:https://b.example/'), { at: 1000, offline: true })
  // What answered waits a day; offline is looked at again each time.
  now += CHECK_AGAIN - 1
  assert.ok(!checks.due('https://a.example/'))
  assert.ok(checks.due('https://b.example/'))
  now += 1
  assert.ok(checks.due('https://a.example/'))
  assert.ok(!checks.due('about:blank'))
  const next = new Checks(kv)
  await next.load(['https://a.example/', 'https://b.example/'])
  assert.deepEqual(next.get('https://b.example/'), { at: 1000, offline: true })
  // Another tab changed one: read again.
  await kv.set({ 'check:https://b.example/': { at: 2000, offline: false } })
  await next.load(['https://b.example/'])
  assert.equal(next.get('https://b.example/')?.offline, true)
  next.forget(['https://b.example/'])
  await next.load(['https://b.example/'])
  assert.equal(next.get('https://b.example/')?.offline, false)
  let writes = 0
  await new Checks({ ...kv, set: () => Promise.resolve(void (writes += 1)) }).save(new Map())
  assert.equal(writes, 0)
})

test('a URL is read once, checked or not, until another tab changes it', async () => {
  const kv = memory()
  const asked: string[][] = []
  const checks = new Checks({ ...kv, get: (keys: string | string[]) => Promise.resolve(void asked.push([keys].flat())).then(() => kv.get(keys)) })
  await checks.load(['https://a.example/', 'https://b.example/'])
  await checks.load(['https://a.example/', 'https://b.example/'])
  await checks.save(new Map([['https://c.example/', true]]))
  await checks.load(['https://c.example/'])
  assert.deepEqual(asked, [['check:https://a.example/', 'check:https://b.example/']])
  checks.forget(['https://a.example/'])
  await checks.load(['https://a.example/', 'https://b.example/'])
  assert.deepEqual(asked.at(-1), ['check:https://a.example/'])
})

test('broken entries read as never checked', async () => {
  const kv = memory()
  await kv.set({ 'check:https://a.example/': { at: 'soon', offline: true }, 'check:https://b.example/': 'x' })
  const checks = new Checks(kv)
  await checks.load(['https://a.example/', 'https://b.example/'])
  assert.equal(checks.get('https://a.example/'), undefined)
  assert.equal(checks.get('https://b.example/'), undefined)
  assert.equal((await readChecks(kv, ['https://a.example/', 'https://b.example/'])).size, 0)
  assert.deepEqual(await readChecks(kv, []), new Map())
})

test('the control is the URL on another site that answered last', async () => {
  const kv = memory()
  let now = 1
  const checks = new Checks(kv, () => now)
  const urls = ['https://a.example/1', 'https://a.example/2', 'https://b.example/', 'https://c.example/', 'https://d.example/']
  await checks.load(urls)
  assert.equal(checks.control(urls, 'https://a.example/1'), null)
  await checks.save(new Map([['https://b.example/', false]]))
  now = 3
  await checks.save(
    new Map([
      ['https://a.example/2', false],
      ['https://d.example/', true]
    ])
  )
  now = 2
  await checks.save(new Map([['https://c.example/', false]]))
  assert.equal(checks.control(urls, 'https://a.example/1'), 'https://c.example/')
  assert.equal(checks.control(urls, 'https://c.example/'), 'https://a.example/2')
  // A tie: the first one.
  now = 3
  await checks.save(new Map([['https://c.example/', false]]))
  assert.equal(checks.control(urls, 'https://a.example/1'), 'https://c.example/')
  assert.equal(checks.control(['not a URL'], 'nor this'), null)
})

test('backups and Drive bring checks for the sparks only; the newer one wins', async () => {
  const urls = new Set(['https://a.example/', 'https://b.example/', 'https://c.example/'])
  const parsed = checksFrom(
    {
      'https://a.example/': { at: 5, offline: true },
      'https://b.example/': { at: 5, offline: false },
      'https://c.example/': { at: 'x', offline: true },
      'https://elsewhere.example/': { at: 5, offline: true }
    },
    urls
  )
  assert.deepEqual(
    parsed,
    new Map([
      ['https://a.example/', { at: 5, offline: true }],
      ['https://b.example/', { at: 5, offline: false }]
    ])
  )
  for (const data of [null, 'x', [], 3]) assert.equal(checksFrom(data, urls).size, 0)
  const kv = memory()
  await kv.set({ 'check:https://a.example/': { at: 9, offline: false }, 'check:https://b.example/': { at: 1, offline: true } })
  await addChecks(kv, parsed)
  assert.deepEqual(kv.data.get('check:https://a.example/'), { at: 9, offline: false })
  assert.deepEqual(kv.data.get('check:https://b.example/'), { at: 5, offline: false })
  let writes = 0
  await addChecks({ ...kv, set: () => Promise.resolve(void (writes += 1)) }, new Map([['https://a.example/', { at: 1, offline: true }]]))
  await addChecks({ ...kv, set: () => Promise.resolve(void (writes += 1)) }, new Map([['https://a.example/', { at: 9, offline: true }]]))
  assert.equal(writes, 0)
})

test('Check looks at every URL, tries failures again at the end, and marks them only if some site answered', async () => {
  const urls = ['https://ok.example/', 'https://gone.example/', 'https://down.example/', 'https://hiccup.example/', 'https://slow.example/']
  const answers = new Map<string, Result[]>([
    ['https://ok.example/', ['online']],
    ['https://gone.example/', ['missing', 'missing']],
    ['https://down.example/', ['unreachable', 'unreachable']],
    ['https://hiccup.example/', ['unreachable', 'online']],
    ['https://slow.example/', ['unknown']]
  ])
  const order: string[] = []
  const progress: [number, number][] = []
  const heard: [string, boolean][] = []
  const { found, connected } = await checkAll(urls, {
    check: (url) => {
      order.push(url)
      return Promise.resolve(answers.get(url)?.shift() ?? 'unknown')
    },
    onDone: (done, total) => progress.push([done, total]),
    onFound: (url, offline) => heard.push([url, offline])
  })
  assert.ok(connected)
  assert.deepEqual(
    found,
    new Map([
      ['https://ok.example/', false],
      ['https://gone.example/', true],
      ['https://down.example/', true],
      ['https://hiccup.example/', false]
    ])
  )
  assert.deepEqual(order.slice(5), ['https://gone.example/', 'https://down.example/', 'https://hiccup.example/'])
  assert.deepEqual(progress.at(-1), [8, 8])
  assert.deepEqual(progress[0], [1, 5])
  assert.deepEqual(heard[0], ['https://ok.example/', false])
  assert.deepEqual(new Set(heard.filter(([, offline]) => !offline).map(([url]) => url)), new Set(['https://ok.example/', 'https://hiccup.example/']))
  assert.deepEqual(new Set(heard.filter(([, offline]) => offline).map(([url]) => url)), new Set(['https://gone.example/', 'https://down.example/']))
})

test('Check without a connection marks nothing', async () => {
  const { found, connected } = await checkAll(['https://a.example/', 'https://b.example/'], { check: () => Promise.resolve('unreachable') })
  assert.ok(!connected)
  assert.equal(found.size, 0)
  assert.deepEqual(await checkAll([], { check: () => Promise.resolve('online') }), { found: new Map(), connected: false })
})

test('Check works without listeners, and looks with fetch', async () => {
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(new Response(null, { status: url.includes('gone') ? 404 : 200 })))
  const { found } = await checkAll(['https://ok.example/', 'https://gone.example/'])
  assert.deepEqual(
    found,
    new Map([
      ['https://ok.example/', false],
      ['https://gone.example/', true]
    ])
  )
})

test('a spark opened is looked at with fetch, the retry after a pause', async () => {
  vi.useFakeTimers()
  const asked: string[] = []
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(void asked.push(url)).then(() => new Response(null, { status: 404 })))
  const kv = memory()
  const done = checkOpened('https://a.example/', new Checks(kv), ['https://a.example/'])
  await vi.advanceTimersByTimeAsync(9_999)
  assert.equal(asked.length, 1)
  await vi.advanceTimersByTimeAsync(1)
  await done
  assert.equal(asked.length, 2)
  assert.equal((await readChecks(kv, ['https://a.example/'])).get('https://a.example/')?.offline, true)
})

test('a spark opened is checked when due; unreachable counts only if the control answers', async () => {
  const urls = ['https://a.example/', 'https://b.example/']
  for (const [results, control, expected] of [
    [['online'], null, false],
    [['missing', 'missing'], null, true],
    [['missing', 'online'], null, false],
    [['unknown'], null, undefined],
    [['unreachable', 'unreachable'], 'online', true],
    [['unreachable', 'unreachable'], 'unreachable', undefined],
    [['unreachable', 'unreachable'], 'none', undefined]
  ] as const) {
    const kv = memory()
    const checks = new Checks(kv, () => 100)
    if (control !== 'none') await kv.set({ 'check:https://b.example/': { at: 1, offline: false } })
    const answers: Result[] = [...results, ...(control && control !== 'none' ? [control] : [])]
    const asked: string[] = []
    let waits = 0
    await checkOpened('https://a.example/', checks, urls, {
      check: (url) => {
        asked.push(url)
        return Promise.resolve(answers.shift() ?? 'unknown')
      },
      wait: () => Promise.resolve(void (waits += 1))
    })
    assert.deepEqual((await readChecks(kv, ['https://a.example/'])).get('https://a.example/')?.offline, expected, `${results.join(', ')} / ${control}`)
    assert.equal(waits, results.length - 1)
    assert.equal(kv.data.has('check:https://a.example/'), expected !== undefined)
    // The control only after a site that didn't answer, and only if there is one.
    assert.equal(asked.length, results.length + (control && control !== 'none' ? 1 : 0))
    if (control && control !== 'none') assert.equal(asked.at(-1), 'https://b.example/')
  }
})

test('a spark checked lately is not checked again on opening', async () => {
  const kv = memory()
  await kv.set({ 'check:https://a.example/': { at: 50, offline: false } })
  let asked = 0
  await checkOpened('https://a.example/', new Checks(kv, () => 60), ['https://a.example/'], {
    check: () => Promise.resolve(void (asked += 1)).then(() => 'online' as const)
  })
  assert.equal(asked, 0)
})
