// Sync as the user sees it: starting it, the first sync's question, its status, a sign-in that ran
// out, stopping and deleting. A proxy in this file plays Google and Microsoft: Firefox gets every
// address from it, so nothing leaves this computer. FireDial itself runs unchanged.

import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createSecure } from 'node:https'
import type { Server as SecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { after, before, beforeEach, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'
import { click, driver, edit, is, js, press, ready, seed, stored, texts, tiles, toasts, told, undo, until, visible } from './seeded.ts'
import type { Seed } from './seeded.ts'

const EMAIL = 'someone@example.com'

// ---- The fake clouds ----

interface CloudFile {
  id: string
  name: string
  content: string
  props: Record<string, string>
  place: 'sync' | 'backup' // sync's own files, or the folder the user sees
}

interface Cloud {
  files: Map<string, CloudFile>
  nextId: number
  token: string // the one that counts; another gets a 401
  signedIn: boolean // the account answers without asking the user
  isDown: boolean // no connection
  failsBackup: boolean
  closesWindow: boolean // the sign-in page waits for the user
  held: (() => void)[] | null // answers to written previews and deletes wait here
  log: string[]
}

const cloud: Cloud = {
  files: new Map<string, CloudFile>(),
  nextId: 1,
  token: '',
  signedIn: true,
  isDown: false,
  failsBackup: false,
  closesWindow: false,
  held: null,
  log: []
}

function resetCloud(): void {
  release()
  cloud.files.clear()
  cloud.log.length = 0
  Object.assign(cloud, { token: '', signedIn: true, isDown: false, failsBackup: false, closesWindow: false })
}
function release(): void {
  const held = cloud.held ?? []
  cloud.held = null
  for (const go of held) go()
}
const pass = (): Promise<void> => {
  if (cloud.held) return new Promise((resolve) => cloud.held?.push(resolve))
  return Promise.resolve()
}

const inSync = (): CloudFile[] => [...cloud.files.values()].filter((file) => file.place === 'sync')
const backups = (): CloudFile[] => [...cloud.files.values()].filter((file) => file.place === 'backup')
const titlesIn = (content = ''): string[] => [...content.matchAll(/"title":"(Alpha|Beta|Gamma|Delta|Zeta|Omega)"/g)].map((match) => match[1] ?? '').toSorted()
const inCloud = (): string => titlesIn(inSync().find((file) => file.name === 'state.json')?.content).join()

function save(name: string, content: string, props: Record<string, string>, place: CloudFile['place']): CloudFile {
  const known = [...cloud.files.values()].find((file) => file.name === name && file.place === place)
  const file = { id: known?.id ?? `file-${cloud.nextId++}`, name, content, props: known && !Object.keys(props).length ? known.props : props, place }
  cloud.files.set(file.id, file)
  cloud.log.push(`${place} ${name}`)
  return file
}

type Json = Record<string, unknown>
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null
function parse(text: string): Json {
  const value: unknown = JSON.parse(text)
  assert.ok(isJson(value))
  return value
}
function propsOf(value: unknown): Record<string, string> {
  return isJson(value) ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, String(each)])) : {}
}

const answer = (response: ServerResponse, status: number, body: unknown = {}, headers: Record<string, string> = {}): void => {
  response.writeHead(status, {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization,content-type,x-upload-content-type',
    'access-control-allow-methods': '*',
    'access-control-expose-headers': 'location',
    ...headers
  })
  response.end(typeof body === 'string' ? body : JSON.stringify(body))
}

// The sign-in page: straight back with a token, as for an account that's signed in and has agreed.
function signInPage(url: URL, response: ServerResponse): void {
  const isAsking = url.searchParams.get('prompt') !== 'none'
  cloud.log.push(`sign-in ${url.host} ${isAsking ? 'asking' : 'silent'} ${url.searchParams.get('login_hint') ?? ''}`.trim())
  if (isAsking && cloud.closesWindow) return answer(response, 200, '<!doctype html><title>Sign in</title>', { 'content-type': 'text/html' })
  const back = new URL(url.searchParams.get('redirect_uri') ?? '')
  const hash = new URLSearchParams({ state: url.searchParams.get('state') ?? '' })
  if (isAsking || cloud.signedIn) {
    cloud.signedIn = true
    cloud.token = randomBytes(8).toString('hex')
    hash.set('access_token', cloud.token)
  } else hash.set('error', 'interaction_required')
  back.hash = hash.toString()
  return answer(response, 302, '', { location: back.href })
}

async function googleDrive(request: IncomingMessage, url: URL, body: string, response: ServerResponse): Promise<void> {
  const id = decodeURIComponent(/\/files\/([^/]+)$/.exec(url.pathname)?.[1] ?? '')
  const shown = (file: CloudFile): Json => ({ id: file.id, name: file.name, appProperties: file.props })
  if (url.pathname.endsWith('/about')) return answer(response, 200, { user: { emailAddress: EMAIL } })
  if (url.pathname.startsWith('/batch/')) {
    const ids = [...body.matchAll(/^DELETE \/drive\/v3\/files\/(\S+)/gm)].map((match) => decodeURIComponent(match[1] ?? ''))
    await pass()
    for (const each of ids) cloud.files.delete(each)
    return answer(response, 200, ids.map(() => 'HTTP/1.1 204 No Content\r\n').join('\r\n'))
  }
  if (url.pathname.startsWith('/upload/')) {
    const type = url.searchParams.get('uploadType')
    if (type === 'resumable') {
      if (cloud.failsBackup) return answer(response, 500)
      const name = String(parse(body)['name'])
      return answer(response, 200, {}, { location: `https://www.googleapis.com/upload/session?name=${encodeURIComponent(name)}` })
    }
    if (url.pathname === '/upload/session') return answer(response, 200, shown(save(url.searchParams.get('name') ?? '', body, {}, 'backup')))
    const [, metadata = '{}', content = ''] = body.split(/^--firedial-.*$/m).map((part) => part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''))
    const { name, appProperties } = parse(metadata)
    const file = save(cloud.files.get(id)?.name ?? String(name), content, propsOf(appProperties), 'sync')
    if (file.name.startsWith('thumb-')) await pass()
    return answer(response, 200, shown(file))
  }
  if (id) return answer(response, 200, cloud.files.get(id)?.content ?? '')
  if (request.method === 'POST') return answer(response, 200, { id: 'folder', name: 'FireDial' })
  if (url.searchParams.get('spaces') === 'drive') return answer(response, 200, { files: [] })
  return answer(response, 200, { files: inSync().map(shown) })
}

async function oneDrive(request: IncomingMessage, url: URL, body: string, response: ServerResponse): Promise<void> {
  const path = decodeURIComponent(url.pathname)
  const shown = (file: CloudFile): Json => ({ id: file.id, name: file.name, file: {}, description: JSON.stringify(file.props).replaceAll('"', '&quot;') })
  if (path.endsWith('/me')) return answer(response, 200, { mail: EMAIL })
  if (path.endsWith('/$batch')) {
    const { requests } = parse(body)
    assert.ok(Array.isArray(requests))
    await pass()
    const responses = requests.filter(isJson).map((each) => {
      cloud.files.delete(decodeURIComponent(String(each['url']).split('/').at(-1) ?? ''))
      return { id: each['id'], status: 204 }
    })
    return answer(response, 200, { responses })
  }
  if (path.endsWith(':/children')) return inSync().length ? answer(response, 200, { value: inSync().map(shown) }) : answer(response, 404)
  const named = /approot:\/(Sync\/)?([^/]+):\/content$/.exec(path)
  if (named) {
    if (!named[1] && cloud.failsBackup) return answer(response, 500)
    return answer(response, 200, shown(save(named[2] ?? '', body, {}, named[1] ? 'sync' : 'backup')))
  }
  const file = cloud.files.get(/\/items\/([^/]+)/.exec(path)?.[1] ?? '')
  if (!file) return answer(response, 404)
  if (request.method === 'GET') return answer(response, 200, file.content)
  if (request.method === 'PUT') save(file.name, body, {}, 'sync')
  else file.props = propsOf(parse(String(parse(body)['description'])))
  return answer(response, 200, shown(file))
}

async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', `https://${request.headers.host ?? 'none'}`)
  const chunks: Uint8Array[] = []
  for await (const chunk of request) if (chunk instanceof Uint8Array) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString('utf8')
  if (request.method === 'OPTIONS') return answer(response, 204, '')
  if (url.host === 'accounts.google.com' || url.host === 'login.microsoftonline.com') return signInPage(url, response)
  if (url.host === 'oauth2.googleapis.com') {
    cloud.log.push('revoked')
    return answer(response, 200)
  }
  const isGoogle = url.host === 'www.googleapis.com'
  if (!isGoogle && url.host !== 'graph.microsoft.com') return answer(response, 404) // Firefox's own errands
  if (cloud.isDown) return void request.socket.destroy()
  if (request.headers.authorization !== `Bearer ${cloud.token}`) return answer(response, 401)
  return (isGoogle ? googleDrive : oneDrive)(request, url, body, response)
}

// A certificate of its own for the proxy, made for each run: Node makes keys, but no certificates.
function certificate(): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
    const content = Buffer.concat(parts)
    const { length } = content
    const size = length < 128 ? [length] : length < 256 ? [0x81, length] : [0x82, length >> 8, length & 255]
    return Buffer.concat([Buffer.from([tag, ...size]), content])
  }
  const sequence = (...parts: Uint8Array[]): Buffer => der(0x30, ...parts)
  const algorithm = sequence(der(0x06, Buffer.from('2a8648ce3d040302', 'hex'))) // ECDSA with SHA-256
  const name = sequence(der(0x31, sequence(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from('FireDial test')))))
  const time = (at: number): Buffer => der(0x17, Buffer.from(`${new Date(at).toISOString().replace(/\D/g, '').slice(2, 14)}Z`))
  const day = 86_400_000
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1, ...randomBytes(8)])),
    algorithm,
    name,
    sequence(time(Date.now() - day), time(Date.now() + 30 * day)),
    name,
    publicKey.export({ type: 'spki', format: 'der' })
  )
  const signature = der(0x03, Buffer.from([0]), sign('sha256', body, privateKey))
  const cert = sequence(body, algorithm, signature).toString('base64')
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.replace(/(.{64})/g, '$1\n').trimEnd()}\n-----END CERTIFICATE-----\n`
  }
}

const secure: SecureServer = createSecure(certificate(), (request, response) => {
  serve(request, response).catch((error: unknown) => {
    console.error('The fake cloud:', error)
    request.socket.destroy()
  })
})
const sockets = new Set<Duplex>()
const proxy = createServer((_, response) => {
  response.writeHead(404).end()
}).on('connect', (_: IncomingMessage, socket: Duplex) => {
  sockets.add(socket)
  socket.on('error', () => undefined).on('close', () => sockets.delete(socket))
  socket.write('HTTP/1.1 200 OK\r\n\r\n')
  secure.emit('connection', socket)
})

// ---- What the tests share ----

const status = async (): Promise<string> => (await texts('#syncStatus')).join()
const dialog = (): Promise<string> => js("return document.querySelector('dialog[open]')?.getAttribute('aria-label') ?? ''")
const real = async (selector: string): Promise<void> => {
  const button = await driver.findElement(By.css(selector))
  await js('arguments[0].scrollIntoView({ block: "center" })', button)
  await button.click()
}
const inDialog = (selector: string): Promise<void> => real(`dialog[open] ${selector}`)
const isOff = (): Promise<boolean> => visible('#syncOff')
const signInShown = async (): Promise<string[]> => {
  const shown: string[] = []
  for (const button of await driver.findElements(By.css('#syncOn [data-sync]'))) if (await button.isDisplayed()) shown.push(await button.getText())
  return shown
}

const GOOGLE = '#syncOff [data-cloud=google-drive]'
const ONEDRIVE = '#syncOff [data-cloud=onedrive]'
const HERE: NonNullable<Seed['sparks']> = [
  ['Alpha', 'alpha'],
  ['Beta', 'beta'],
  ['Gamma', 'gamma']
]

const synced = (): Promise<void> => is('synced', status, 'Synced just now')
async function start(button = GOOGLE): Promise<void> {
  await real(button)
  await until('sync on', async () => !(await isOff()))
  await synced()
}

// What another browser left in the cloud: a FireDial like this one, with these sparks.
async function cloudHas(titles: string[], { version = 7, minutes = 5 } = {}): Promise<void> {
  const [views, labels, prefs] = [await stored('views'), await stored('labels'), await stored('prefs')]
  const sparks = titles.map((title, id) => ({ id: id + 50, title, url: `https://example.com/${title}`, labels: [], thumb: null }))
  const doc = { views, labels, prefs, sparks, nextIds: { view: 90, spark: 90 } }
  const device = 'Chrome on macOS'
  save('state.json', JSON.stringify({ version, device, savedAt: Date.now() - minutes * 60_000 - 5000, doc }), { version: String(version) }, 'sync')
  cloud.log.length = 0
}

before(async () => {
  await new Promise<void>((resolve) => {
    proxy.listen(0, '127.0.0.1', resolve)
  })
  const address: string | AddressInfo | null = proxy.address()
  assert.ok(address !== null && typeof address === 'object')
  await ready
  await driver.setContext(firefox.Context.CHROME)
  await js(
    `const numbers = { 'network.proxy.http_port': arguments[0], 'network.proxy.ssl_port': arguments[0], 'security.cert_pinning.enforcement_level': 0, 'network.proxy.type': 1 }
    const flags = { 'network.proxy.failover_direct': false, 'network.stricttransportsecurity.preloadlist': false }
    for (const name of ['http', 'ssl']) Services.prefs.setStringPref('network.proxy.' + name, '127.0.0.1')
    for (const [name, value] of Object.entries(flags)) Services.prefs.setBoolPref(name, value)
    for (const [name, value] of Object.entries(numbers)) Services.prefs.setIntPref(name, value)
    Cc['@mozilla.org/security/certoverride;1'].getService(Ci.nsICertOverrideService).setDisableAllSecurityChecksAndLetAttackersInterceptMyData(true)`,
    address.port
  )
  await driver.setContext(firefox.Context.CONTENT)
})

after(() => {
  for (const socket of sockets) socket.destroy()
  proxy.close()
})

beforeEach(async () => {
  resetCloud()
  await driver.executeAsyncScript(`const done = arguments[0]
    Promise.all([
      browser.storage.local.remove(['sync', 'syncBase', 'syncIcons', 'syncChecks', 'syncProgress']),
      browser.storage.session.remove('syncToken')
    ]).then(() => done())`)
  await seed({ sparks: HERE })
  await edit()
  await until('Sync is off', isOff)
})

// ---- Starting ----

for (const { name, button, host } of [
  { name: 'Google Drive', button: GOOGLE, host: 'accounts.google.com' },
  { name: 'OneDrive', button: ONEDRIVE, host: 'login.microsoftonline.com' }
]) {
  test(`${name}, empty: one click and a sign-in, and this browser's sparks go up without a question`, async () => {
    assert.equal(await driver.findElement(By.css(button)).getText(), `Sync with ${name}`)
    await start(button)
    assert.equal(inCloud(), 'Alpha,Beta,Gamma')
    assert.ok(!(await texts('#syncSection')).join().includes(EMAIL), 'the account is not shown')
    assert.deepEqual(await texts('#syncDeleteLabel'), [`Delete from ${name}`])
    assert.equal(await dialog(), '')
    assert.equal(await toasts(), '', 'in sight, so no notification')
    assert.deepEqual(backups(), [], 'nothing was replaced')
    assert.ok(cloud.log.includes(`sign-in ${host} asking`))
    assert.deepEqual(await signInShown(), ['Sync now', 'Stop sync', `Delete from ${name}`])
  })
}

test('the sign-in closed by the user: sync stays off, both buttons are still there', async () => {
  cloud.closesWindow = true
  const page = await driver.getWindowHandle()
  await real(GOOGLE)
  await until('the sign-in', async () => (await driver.getAllWindowHandles()).length === 2)
  for (const handle of await driver.getAllWindowHandles()) {
    if (handle === page) continue
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(page)
  assert.ok(await visible(GOOGLE))
  assert.ok(await visible(ONEDRIVE))
  assert.equal(inCloud(), '')
  cloud.closesWindow = false
  await start() // and works the next time
})

test('the first sync of many previews shows how far it is', async () => {
  const many: NonNullable<Seed['sparks']> = Array.from({ length: 12 }, (_, id) => [`Spark ${id}`, `page-${id}`])
  await seed({ sparks: many, previews: true })
  await edit()
  cloud.held = []
  await real(GOOGLE)
  await until('the card', () => visible('#syncCard'))
  await is('its text', () => texts('#syncCardText'), ['Syncing 0%'])
  assert.equal(await status(), 'Syncing…')
  await until('previews on their way', () => Promise.resolve((cloud.held?.length ?? 0) > 1))
  // One after the other: the card moves at most every 250 ms.
  await until('the card moving', async () => {
    cloud.held?.shift()?.()
    return /^Syncing [1-9]\d?%$/.test((await texts('#syncCardText')).join())
  })
  release()
  await synced()
  await until('the card gone', async () => !(await visible('#syncCard')))
  assert.equal(inSync().filter((file) => file.name.startsWith('thumb-')).length, 12)
})

// ---- Both sides have sparks ----

for (const { name, button } of [
  { name: 'Google Drive', button: GOOGLE },
  { name: 'OneDrive', button: ONEDRIVE }
]) {
  const ask = async (): Promise<void> => {
    await cloudHas(['Omega', 'Zeta'])
    await real(button)
    await is('the question', dialog, 'Which sparks to keep?')
  }

  test(`${name} and this browser have sparks: the question says where each side's come from and what goes`, async () => {
    await ask()
    assert.deepEqual(await texts('#syncModal .SyncOption b'), [`From ${name}`, 'From this browser'])
    assert.deepEqual(await texts('#syncModal .SyncOption small'), ['Chrome on macOS · 5 min ago · 2 sparks', '3 sparks'])
    assert.deepEqual(await texts('#syncOutcome'), ['Replaces the views, labels, settings and 3 sparks in this browser.'])
    await inDialog('[value=local]')
    assert.deepEqual(await texts('#syncOutcome'), [`Replaces the views, labels, settings and 2 sparks on ${name} and in your other browsers.`])
    assert.equal(inCloud(), 'Omega,Zeta', 'nothing happens before the answer')
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
  })

  test(`From ${name}: this browser's sparks go into a backup there, then the others come`, async () => {
    await ask()
    await inDialog('[type=submit]')
    await synced()
    await is('the sparks', tiles, ['Omega', 'Zeta'])
    assert.equal(inCloud(), 'Omega,Zeta')
    assert.deepEqual(
      backups().map((file) => titlesIn(file.content).join()),
      ['Alpha,Beta,Gamma']
    )
  })

  test(`From this browser: the sparks on ${name} go into a backup first, then these replace them`, async () => {
    await ask()
    await inDialog('[value=local]')
    await inDialog('[type=submit]')
    await synced()
    assert.equal(inCloud(), 'Alpha,Beta,Gamma')
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    assert.deepEqual(
      backups().map((file) => titlesIn(file.content).join()),
      ['Omega,Zeta']
    )
    const wrote = cloud.log.filter((each) => each.startsWith('backup') || each === 'sync state.json')
    assert.deepEqual(
      wrote.map((each) => each.split(' ')[0]),
      ['backup', 'sync']
    )
  })

  test(`the backup on ${name} fails: nothing is replaced, sync is off, a notification says so`, async () => {
    await ask()
    cloud.failsBackup = true
    await inDialog('[type=submit]')
    await told('Sync not started: the backup failed')
    await until('Sync is off', isOff)
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    assert.equal(inCloud(), 'Omega,Zeta')
  })
}

for (const { how, leave } of [
  { how: 'Cancel', leave: () => inDialog('.Modal__actions [data-close]') },
  { how: 'Esc', leave: () => press(Key.ESCAPE) }
]) {
  test(`the question left with ${how}: sync is off and both sides keep their sparks`, async () => {
    await cloudHas(['Omega', 'Zeta'])
    await real(GOOGLE)
    await is('the question', dialog, 'Which sparks to keep?')
    await leave()
    await is('sync', async () => (await stored<{ on: boolean }>('sync')).on, false)
    await until('Sync is off', isOff)
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    assert.equal(inCloud(), 'Omega,Zeta')
    assert.deepEqual(backups(), [])
  })
}

test('a browser without sparks takes those of the cloud without a question', async () => {
  await cloudHas(['Omega', 'Zeta'])
  await seed({ sparks: [] })
  await edit()
  await real(GOOGLE)
  await synced()
  await is('the sparks', tiles, ['Omega', 'Zeta'])
  assert.equal(await dialog(), '')
  assert.deepEqual(backups(), [])
})

// ---- While it's on ----

test('Sync now brings what another browser changed, as one step to undo', async () => {
  await start()
  await cloudHas(['Omega', 'Zeta'], { version: 9 })
  await real('[data-sync=now]')
  await is('the sparks', tiles, ['Omega', 'Zeta'])
  await synced()
  await undo()
  await is('undone', tiles, ['Alpha', 'Beta', 'Gamma'])
  await until('up again', () => Promise.resolve(inCloud() === 'Alpha,Beta,Gamma'))
})

test('the status says when it last synced', async () => {
  await start()
  for (const [passed, says] of [
    [5, 'Synced 5 min ago'],
    [3 * 60, 'Synced 3 h ago'],
    [2 * 24 * 60, 'Synced 2 d ago']
  ] satisfies [number, string][]) {
    await driver.executeAsyncScript(
      `const [passed, done] = arguments
      browser.storage.local.get('sync').then(({ sync }) => browser.storage.local.set({ sync: { ...sync, lastPull: Date.now() - passed * 60000 - 5000 } })).then(() => done())`,
      passed
    )
    await is(says, status, says)
  }
  await real('[data-sync=now]')
  await synced()
})

test('no connection: the status says so and that it tries again; Sync now works once it is back', async () => {
  await start()
  cloud.isDown = true
  await real('[data-sync=now]')
  await is('offline', status, 'Offline · retrying')
  assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
  cloud.isDown = false
  await real('[data-sync=now]')
  await synced()
})

const signOut = async (): Promise<void> => {
  cloud.signedIn = false
  cloud.token = 'none'
  await real('[data-sync=now]')
  await is('signed out', status, 'Paused · sign in again')
}
const dot = (): Promise<boolean> => js("return getComputedStyle(document.querySelector('#editToggle'), '::after').content === '\"\"'")

test('the sign-in ran out: a dot on Edit, also in words, and Sign in instead of Sync now', async () => {
  await start()
  assert.equal(await dot(), false)
  await signOut()
  assert.deepEqual(await signInShown(), ['Sign in', 'Stop sync', 'Delete from Google Drive'])
  await click('#editToggle')
  assert.equal(await dot(), true, 'in sight outside Edit too')
  assert.equal(await driver.findElement(By.id('editToggle')).getAttribute('aria-description'), 'Sync paused: sign in to Google Drive')
  await edit()
  cloud.log.length = 0
  await real('[data-sync=signin]')
  await synced()
  assert.equal(await dot(), false)
  assert.ok(cloud.log.includes(`sign-in accounts.google.com asking ${EMAIL}`), 'for the same account')
  assert.deepEqual(await signInShown(), ['Sync now', 'Stop sync', 'Delete from Google Drive'])
})

test('a token that ran out is renewed without the user', async () => {
  await start()
  cloud.token = 'none'
  cloud.log.length = 0
  await real('[data-sync=now]')
  await until('renewed', () => Promise.resolve(cloud.log.includes(`sign-in accounts.google.com silent ${EMAIL}`)))
  await synced()
  assert.equal(await dot(), false)
})

const deleteAll = async (): Promise<void> => {
  await real('[data-action=ask-delete-everything]')
  await is('the question', dialog, 'Delete all')
}

test('with sync on, Delete all saves a backup in the cloud too and says so', async () => {
  await start()
  await deleteAll()
  await inDialog('.Confirm input')
  await inDialog('.Button--primary')
  await told('Backup saved to Downloads and Google Drive')
  assert.deepEqual(
    backups().map((file) => titlesIn(file.content).join()),
    ['Alpha,Beta,Gamma']
  )
})

test('Delete all, the backup in the cloud fails: no notification says it is there', async () => {
  await start()
  cloud.failsBackup = true
  await deleteAll()
  await inDialog('.Confirm input')
  await inDialog('.Button--primary')
  await told('Backup not saved to Google Drive')
  await told('Backup saved to Downloads')
  assert.ok(!(await toasts()).includes('Backup saved to Downloads and Google Drive'), await toasts())
})

test('with sync on, the questions of Reset settings and Merge say that the other browsers follow', async () => {
  await seed({
    sparks: [
      ['Alpha', 'alpha'],
      ['Alpha', 'alpha']
    ]
  })
  await edit()
  await start()
  for (const [selector, question] of [
    ['[data-action=ask-reset-settings]', 'This will reset all settings to their defaults.'],
    ['[data-setting=duplicates] [data-value=merge]', 'Merge 2 sparks that share a URL into 1, and new ones as they come.']
  ] as const) {
    await real(selector)
    await is('the question', () => texts('dialog[open] .Modal__text'), [`${question} Your other synced browsers follow.`])
    await inDialog('[data-close].Button')
    await is('closed', dialog, '')
  }
})

// ---- Stopping and deleting ----

test('Stop sync: a plain question, and both sides keep their sparks', async () => {
  await start()
  await real('[data-sync=stop]')
  await is('the question', dialog, 'Stop sync')
  assert.equal(await visible('dialog[open] .Confirm'), false, 'easy to take back: no checkbox')
  assert.equal(await driver.findElement(By.css('dialog[open] .Button--primary')).getText(), 'Stop sync')
  await inDialog('[data-close].Button')
  await is('closed', dialog, '')
  assert.equal(await isOff(), false, 'cancelled: still on')
  await real('[data-sync=stop]')
  await inDialog('.Button--primary')
  await until('Sync is off', isOff)
  assert.ok((await visible(GOOGLE)) && (await visible(ONEDRIVE)))
  assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
  assert.equal(inCloud(), 'Alpha,Beta,Gamma')
  assert.equal(await toasts(), '', 'in sight, so no notification')
})

test("Stop sync's question leads to Delete from Google Drive", async () => {
  await start()
  await real('[data-sync=stop]')
  await is('the question', dialog, 'Stop sync')
  await inDialog('.Modal__text .TextLink')
  await is('the other question', dialog, 'Delete from Google Drive')
  assert.equal(inCloud(), 'Alpha,Beta,Gamma', 'only asked so far')
})

for (const { name, button, goes } of [
  { name: 'Google Drive', button: GOOGLE, goes: true },
  { name: 'OneDrive', button: ONEDRIVE, goes: false } // Microsoft lets only the user take the access back
]) {
  test(`Delete from ${name}: asked with a checkbox, then sync's files go; sparks and backups stay`, async () => {
    await start(button)
    save('firedial-backup.json', '{}', {}, 'backup')
    await real('[data-sync=delete]')
    await is('the question', dialog, `Delete from ${name}`)
    const yes = await driver.findElement(By.css('dialog[open] .Button--primary'))
    assert.equal(await yes.getText(), `Delete from ${name}`)
    assert.equal(await yes.isEnabled(), false, 'waits for the checkbox')
    await inDialog('.Confirm input')
    cloud.held = []
    await yes.click()
    await is('its progress', () => texts('#importDetail'), ['Deleting'])
    assert.equal(await dialog(), `Delete from ${name}`)
    assert.equal(await visible('#syncCard'), false, 'shown once, in the dialog')
    release()
    await is('closed', dialog, '')
    await until('Sync is off', isOff)
    assert.deepEqual(inSync(), [])
    assert.equal(backups().length, 1)
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    if (goes) await until("FireDial's access gone", () => Promise.resolve(cloud.log.includes('revoked')))
  })
}

test('Delete from Google Drive without a connection: the dialog closes, sync stays on and nothing is gone', async () => {
  await start()
  cloud.isDown = true
  await real('[data-sync=delete]')
  await inDialog('.Confirm input')
  await inDialog('.Button--primary')
  await is('offline', status, 'Offline · retrying')
  await is('closed', dialog, '')
  assert.equal(await isOff(), false)
  assert.equal(inCloud(), 'Alpha,Beta,Gamma')
})

// ---- What the section shows ----

test('the account is nowhere in the Sync section, in text or attribute: on, offline, signed out', async () => {
  const absent = async (when: string): Promise<void> => {
    const html = await js<string>("return document.querySelector('#syncSection').outerHTML")
    assert.ok(!html.toLowerCase().includes(EMAIL), `the account is in the section ${when}`)
  }
  await absent('while off')
  await start()
  await absent('while on')
  cloud.isDown = true
  await real('[data-sync=now]')
  await is('offline', status, 'Offline · retrying')
  await absent('while offline')
  cloud.isDown = false
  await signOut()
  await absent('while paused')
})

test('the status and the buttons are in one group', async () => {
  await start()
  const [inGroup, all] = await js<[number, number]>(
    "return [document.querySelector('#syncStatus').parentElement, document.querySelector('#syncSection #syncOn')].map((each) => each.querySelectorAll('button').length)"
  )
  assert.equal(inGroup, 4)
  assert.equal(all, 4)
})
