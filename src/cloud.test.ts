import assert from 'node:assert/strict'
import { beforeEach, test } from 'vitest'

import { cloudFor, currentDrive, deviceName } from './cloud.ts'
import type { CloudId } from './drive.ts'
import { GoogleDrive, OfflineError, SignInError } from './drive.ts'
import { OneDrive } from './onedrive.ts'

// The requests made, and what the browser's sign-in window was asked.
const requests: { url: string; method: string }[] = []
const signIns: string[] = []
let stored: Record<string, unknown> = {}
let os = 'win'
let email = 'a@example.com' // of the account signed in to
let isDown = false
let expired = '' // a token that no longer counts

beforeEach(() => {
  requests.length = 0
  signIns.length = 0
  stored = { syncToken: 'tok' }
  email = 'a@example.com'
  isDown = false
  expired = ''
})

Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
Object.assign(globalThis, {
  browser: {
    runtime: { getURL: (path: string) => `/${path}`, getPlatformInfo: () => Promise.resolve({ os }) },
    identity: {
      getRedirectURL: () => 'https://id.example/',
      launchWebAuthFlow: ({ url }: { url: string }) => {
        signIns.push(url)
        const state = new URL(url).searchParams.get('state') ?? ''
        return Promise.resolve(`https://id.example/#access_token=new&state=${state}`)
      }
    },
    storage: {
      session: {
        get: () => Promise.resolve({ ...stored }),
        set: (values: Record<string, unknown>) => {
          stored = { ...stored, ...values }
          return Promise.resolve()
        },
        remove: () => {
          stored = {}
          return Promise.resolve()
        }
      }
    }
  },
  fetch: (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    requests.push({ url, method: init?.method ?? 'GET' })
    if (isDown) return Promise.reject(new TypeError('no connection'))
    if (expired && new Headers(init?.headers).get('Authorization') === `Bearer ${expired}`) return Promise.resolve(new Response('', { status: 401 }))
    if (url.endsWith('$batch')) return Promise.resolve(new Response(JSON.stringify({ responses: [{ id: '0', status: 204 }] })))
    if (url.includes('/me?')) return Promise.resolve(new Response(JSON.stringify({ mail: email })))
    if (url.includes('/about?')) return Promise.resolve(new Response(JSON.stringify({ user: { emailAddress: email } })))
    return Promise.resolve(new Response(JSON.stringify({ id: 'x', name: 'n', value: [], files: [], revisions: [] })))
  }
})

test('each cloud by the name the user knows, with its own drive', () => {
  const hint = (): Promise<string> => Promise.resolve('')
  assert.equal(cloudFor('google-drive').name, 'Google Drive')
  assert.equal(cloudFor('onedrive').name, 'OneDrive')
  assert.equal(cloudFor('onedrive').id, 'onedrive')
  assert.ok(cloudFor('google-drive').drive(hint) instanceof GoogleDrive)
  assert.ok(cloudFor('onedrive').drive(hint) instanceof OneDrive)
})

test('signing in goes to the sign-in of each cloud, with the account as a hint', async () => {
  await cloudFor('onedrive').signIn(true, 'a@example.com')
  await cloudFor('google-drive').signIn(false)
  const microsoft = new URL(signIns[0] ?? assert.fail('no Microsoft sign-in'))
  const google = new URL(signIns[1] ?? assert.fail('no Google sign-in'))
  assert.equal(microsoft.origin, 'https://login.microsoftonline.com')
  assert.equal(microsoft.searchParams.get('scope'), 'Files.ReadWrite.AppFolder User.Read')
  assert.equal(microsoft.searchParams.get('prompt'), 'select_account')
  assert.equal(microsoft.searchParams.get('login_hint'), 'a@example.com')
  assert.equal(google.origin, 'https://accounts.google.com')
  assert.equal(google.searchParams.get('prompt'), 'none')
  assert.equal(google.searchParams.get('login_hint'), null)
  assert.equal(stored['syncToken'], 'new')
})

for (const id of ['google-drive', 'onedrive'] satisfies CloudId[]) {
  test(`${id}: signing in again keeps the token only for the account sync uses`, async () => {
    email = 'other@example.com'
    await assert.rejects(cloudFor(id).signIn(true, 'a@example.com'), SignInError)
    assert.equal(stored['syncToken'], 'tok', 'of another account')
    isDown = true
    await assert.rejects(cloudFor(id).signIn(true, 'a@example.com'), OfflineError)
    assert.equal(stored['syncToken'], 'tok', 'whose it is stays open')
    isDown = false
    expired = 'new'
    await assert.rejects(cloudFor(id).signIn(true, 'a@example.com'), SignInError)
    assert.equal(stored['syncToken'], 'tok', 'the cloud refuses it')
    expired = ''
    email = 'A@Example.com'
    assert.equal(await cloudFor(id).signIn(true, 'a@example.com'), 'new')
    assert.equal(stored['syncToken'], 'new', 'the same, written another way')
  })

  test(`${id}: the first sign-in takes any account`, async () => {
    email = 'other@example.com'
    assert.equal(await cloudFor(id).signIn(true), 'new')
    assert.deepEqual(requests, [])
  })

  test(`${id}: a token renewed for another account reads and writes nothing`, async () => {
    expired = 'tok'
    email = 'other@example.com'
    const drive = cloudFor(id).drive(() => Promise.resolve('a@example.com'))
    await assert.rejects(drive.list(), SignInError)
    await assert.rejects(drive.create('c', 'body'), SignInError)
    const tried = requests.filter(({ url }) => !/\/me\?|\/about\?/.test(url))
    assert.equal(tried.length, 2, 'once each, with the token that ran out')
    assert.equal(stored['syncToken'], 'tok')
  })
}

test('OneDrive access is only forgotten; Google takes it back too', async () => {
  await cloudFor('onedrive').revokeAccess()
  assert.deepEqual(stored, {})
  assert.deepEqual(requests, [])
  stored = { syncToken: 'tok' }
  await cloudFor('google-drive').revokeAccess()
  assert.deepEqual(stored, {})
  assert.deepEqual(requests, [{ url: 'https://oauth2.googleapis.com/revoke', method: 'POST' }])
})

test('the current drive follows the cloud sync uses, call by call', async () => {
  let cloud: CloudId = 'onedrive'
  const drive = currentDrive(
    () => Promise.resolve(cloud),
    () => Promise.resolve('a@example.com')
  )
  assert.equal(await drive.email(), 'a@example.com')
  await drive.list()
  await drive.read('r')
  await drive.find('f')
  await drive.versions('v')
  await drive.readVersion('v', '1.0', false)
  await drive.create('c', 'body')
  await drive.update('u', 'body')
  await drive.remove(['d'])
  await drive.backup('b', new Blob(['{}']))
  assert.deepEqual(
    requests.map(({ url, method }) => `${method} ${url.replace('https://graph.microsoft.com/v1.0', '')}`),
    [
      'GET /me?$select=mail,userPrincipalName',
      'GET /me/drive/special/approot:/Sync:/children?%24select=id%2Cname%2Cdescription%2Cfile%2ClastModifiedDateTime&%24top=1000',
      'GET /me/drive/items/r/content',
      'GET /me/drive/items/f?%24select=id%2Cname%2Cdescription%2Cfile%2ClastModifiedDateTime',
      'GET /me/drive/items/v/versions',
      'GET /me/drive/items/v/versions/1.0/content',
      'PUT /me/drive/special/approot:/Sync/c:/content',
      'PUT /me/drive/items/u/content',
      'POST /$batch',
      'PUT /me/drive/special/approot:/b:/content'
    ]
  )
  requests.length = 0
  cloud = 'google-drive'
  await drive.read('r')
  assert.deepEqual(requests, [{ url: 'https://www.googleapis.com/drive/v3/files/r?alt=media', method: 'GET' }])
})

test('the device: browser and system, as people call them', async () => {
  const names: string[] = []
  for (os of ['win', 'mac', 'linux', 'cros', 'android', 'openbsd', 'fuchsia']) names.push(await deviceName())
  assert.deepEqual(names, [
    'Firefox on Windows',
    'Firefox on macOS',
    'Firefox on Linux',
    'Firefox on ChromeOS',
    'Firefox on Android',
    'Firefox on OpenBSD',
    'Firefox on fuchsia'
  ])
})
