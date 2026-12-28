import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import { OfflineError, SignInError } from '../drive.ts'
import { accountIn, answerIn, keepAccount, Opening, PageAuth, signInUrl } from './signin.ts'
import type { Account, Keep } from './signin.ts'

const HERE = 'https://firedial.org/mobile/'
const NOW = 1_000_000_000
const ACCOUNT: Account = { cloud: 'google-drive', email: 'me@example.com', copy: 'one' }

function keeper(items: Record<string, string> = {}): Keep & { data: Map<string, string> } {
  const data = new Map(Object.entries(items))
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key)
  }
}
const asked = (url: string): URLSearchParams => new URL(url).searchParams
const stateOf = (url: string): string => asked(url).get('state') ?? assert.fail('no state')

afterEach(() => {
  vi.unstubAllGlobals()
})
const online = (onLine: boolean): void => {
  vi.stubGlobal('navigator', { onLine })
}

test('each cloud has its own sign-in page, and is asked for the app folder only', () => {
  const google = signInUrl(keeper(), HERE, 'google-drive')
  assert.equal(new URL(google).host, 'accounts.google.com')
  assert.equal(asked(google).get('scope'), 'https://www.googleapis.com/auth/drive.appdata')
  assert.equal(asked(google).get('redirect_uri'), HERE)
  assert.equal(asked(google).get('prompt'), 'select_account')
  assert.equal(asked(google).has('login_hint'), false)
  const microsoft = signInUrl(keeper(), HERE, 'onedrive', { silent: true, hint: 'me@example.com' })
  assert.equal(new URL(microsoft).host, 'login.microsoftonline.com')
  assert.equal(asked(microsoft).get('scope'), 'Files.ReadWrite.AppFolder User.Read')
  assert.equal(asked(microsoft).get('prompt'), 'none')
  assert.equal(asked(microsoft).get('login_hint'), 'me@example.com')
})

test('opened, not come back to: no answer, and nothing kept changes', () => {
  const keep = keeper({ asked: 'x' })
  assert.deepEqual(answerIn(keep, ''), { kind: 'none' })
  assert.deepEqual(answerIn(keep, 'access_token=t'), { kind: 'none' })
  assert.equal(keep.data.get('asked'), 'x')
})

test('back with a token: signed in, once', () => {
  const keep = keeper()
  const hash = `state=${stateOf(signInUrl(keep, HERE, 'onedrive'))}&access_token=t&expires_in=3600`
  assert.deepEqual(answerIn(keep, hash, NOW), { kind: 'in', cloud: 'onedrive' })
  assert.deepEqual(JSON.parse(keep.data.get('token') ?? ''), { value: 't', until: NOW + 3_540_000 }) // a minute early
  keep.removeItem('token')
  assert.deepEqual(answerIn(keep, hash, NOW), { kind: 'failed' })
  assert.equal(keep.data.has('token'), false)
})

test('an answer nobody here asked for signs nobody in', () => {
  for (const silent of [false, true]) {
    const keep = keeper()
    signInUrl(keep, HERE, 'google-drive', { silent })
    assert.deepEqual(answerIn(keep, 'state=other&access_token=t'), { kind: 'failed' })
    assert.equal(keep.data.has('token'), false)
  }
  for (const kept of ['{', '{"cloud":"dropbox","state":"s","silent":true}', 'null'])
    assert.deepEqual(answerIn(keeper({ asked: kept }), 'state=s&access_token=t'), { kind: 'failed' })
})

test('without a token: the user is asked, changed their mind, or it failed', () => {
  const answer = (silent: boolean, error: string, isTrip = false): unknown => {
    const keep = keeper()
    return answerIn(keep, `state=${stateOf(signInUrl(keep, HERE, 'google-drive', { silent, ...(isTrip && { isTrip }) }))}&error=${error}`)
  }
  assert.deepEqual(answer(true, 'interaction_required', true), { kind: 'paused' })
  assert.deepEqual(answer(true, 'interaction_required'), { kind: 'ask', cloud: 'google-drive' })
  assert.deepEqual(answer(false, 'access_denied'), { kind: 'canceled' })
  assert.deepEqual(answer(false, 'server_error'), { kind: 'failed' })
})

test('back from a trip: signed in as after a tap; a wrong state counts for nothing', () => {
  const keep = keeper()
  const trip = (): string => stateOf(signInUrl(keep, HERE, 'onedrive', { silent: true, isTrip: true }))
  trip()
  assert.deepEqual(answerIn(keep, 'state=other&error=login_required'), { kind: 'failed' })
  assert.deepEqual(answerIn(keep, `state=${trip()}&access_token=t`), { kind: 'in', cloud: 'onedrive' })
  assert.deepEqual(answerIn(keeper({ asked: '{"cloud":"onedrive","state":"s","silent":true}' }), 'state=s&error=x'), { kind: 'ask', cloud: 'onedrive' })
})

test('the page may leave for a trip only just after it was opened, and not once more when back', () => {
  const opened = new Opening('none', NOW)
  assert.equal(opened.isOn(NOW), true)
  assert.equal(opened.isOn(NOW + 14_999), true)
  assert.equal(opened.isOn(NOW + 15_000), false)
  opened.again(NOW + 20_000)
  assert.equal(opened.isOn(NOW + 20_000), true)
  opened.end()
  assert.equal(opened.isOn(NOW + 20_000), false)

  const back = new Opening('in', NOW)
  assert.equal(back.isOn(NOW), false)
  back.again(NOW)
  assert.equal(back.isOn(NOW), true)

  const refused = new Opening('paused', NOW)
  assert.equal(refused.isOn(NOW), false)
  refused.again(NOW)
  assert.equal(refused.isOn(NOW), false)
})

test('the account is kept; anything else there is none', () => {
  const keep = keeper()
  assert.equal(accountIn(keep), null)
  keepAccount(keep, ACCOUNT)
  assert.deepEqual(accountIn(keep), ACCOUNT)
  assert.equal(accountIn(keeper({ account: '{"cloud":"dropbox","email":""}' })), null)
  assert.deepEqual(accountIn(keeper({ account: '{"cloud":"onedrive","email":""}' })), { cloud: 'onedrive', email: '', copy: 'copy' })
  assert.equal(accountIn(keeper({ account: 'not json' })), null)
})

// visit: what the hidden frame comes back with, given the URL's state.
function auth(keep: Keep, visit: (state: string) => string | Promise<string>, now = NOW): { page: PageAuth; urls: string[] } {
  const urls: string[] = []
  const page = new PageAuth(
    keep,
    ACCOUNT,
    HERE,
    async (url) => {
      urls.push(url)
      return visit(stateOf(url))
    },
    () => now
  )
  return { page, urls }
}
const gives =
  (token: string) =>
  (state: string): string =>
    `state=${state}&access_token=${token}&expires_in=3600`

test('the token in hand, as long as it counts', async () => {
  online(true)
  const keep = keeper({ token: JSON.stringify({ value: 'old', until: NOW + 1 }) })
  const { page, urls } = auth(keep, gives('new'))
  assert.equal(await page.token(), 'old')
  assert.equal(urls.length, 0)
  keep.setItem('token', JSON.stringify({ value: 'old', until: NOW }))
  assert.equal(await page.token(), 'new')
  assert.equal(await page.token(), 'new')
  assert.equal(urls.length, 1)
  assert.equal(asked(urls[0] ?? '').get('prompt'), 'none')
  assert.equal(asked(urls[0] ?? '').get('login_hint'), 'me@example.com')
  assert.equal(asked(urls[0] ?? '').get('redirect_uri'), HERE)
  assert.deepEqual(JSON.parse(keep.getItem('token') ?? ''), { value: 'new', until: NOW + 3_540_000 })
})

test('many ask at once: one renewal; the next time, another', async () => {
  online(true)
  let count = 0
  const { page, urls } = auth(keeper(), (state) => gives(`t${++count}`)(state))
  assert.deepEqual(await Promise.all([page.renew(), page.renew(), page.token()]), ['t1', 't1', 't1'])
  assert.equal(await page.renew(), 't2')
  assert.equal(urls.length, 2)
})

test('a renewal that needs the user says so, and the token that ran out is gone', async () => {
  online(true)
  const refused: ((state: string) => string | Promise<string>)[] = [
    (state) => `state=${state}&error=interaction_required`,
    () => gives('t')('other'),
    () => Promise.reject(new Error('blocked'))
  ]
  for (const visit of refused) {
    const keep = keeper({ token: JSON.stringify({ value: 'old', until: NOW + 1 }) })
    await assert.rejects(auth(keep, visit).page.renew(), SignInError)
    assert.equal(keep.getItem('token'), null)
  }
  await assert.rejects(
    auth(keeper(), () => Promise.reject(new Error('blocked'))).page.renew(),
    (error) => error instanceof Error && error.message === 'Google sign-in needs the user' && String(error.cause) === 'Error: blocked'
  )
})

test('offline, nothing is renewed and nothing lost', async () => {
  online(false)
  const keep = keeper({ token: JSON.stringify({ value: 'old', until: NOW - 1 }) })
  const { page, urls } = auth(keep, gives('new'))
  await assert.rejects(page.token(), (error) => error instanceof OfflineError && error.message === 'Offline')
  assert.equal(urls.length, 0)
  assert.ok(keep.getItem('token'))
})
