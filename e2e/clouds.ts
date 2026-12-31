// Google and Microsoft for the browser tests of sync and the phone page: a proxy on this computer
// plays both. The browser gets every address from it, so nothing leaves this computer.

import firefox from 'selenium-webdriver/firefox.js'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createSecure } from 'node:https'
import type { Server as SecureServer } from 'node:https'
import type { Duplex } from 'node:stream'
import { setTimeout } from 'node:timers/promises'

export const EMAIL = 'someone@example.com'

interface CloudFile {
  id: string
  name: string
  content: string
  props: Record<string, string>
  place: 'sync' | 'backup' // sync's own files, or the folder the user sees
  changed: number // ms of the last change
  version: number // the content's, from 1 on
  earlier: { version: number; content: string; changed: number }[] // the oldest first
}

interface Cloud {
  files: Map<string, CloudFile>
  nextId: number
  email: string // of the account signed in to
  token: string // the one that counts; another gets a 401
  signedIn: boolean // the account answers without asking the user
  noFrames: boolean // the browser keeps the account's cookies from a hidden frame
  neverWorks: boolean // no token counts
  slowFrames: number // ms a sign-in in a hidden frame takes
  slowTrips: number // ms one without a tap takes in the page itself
  isDown: boolean // no connection
  wait: number // ms until a download begins
  line: number // bytes a second for all downloads together; 0: no limit
  busy: number // so many downloads of previews get a 429
  failsBackup: boolean
  closesWindow: boolean // the sign-in page waits for the user
  held: (() => void)[] | null // answers to written previews and deletes wait here
  holdsAll: boolean // every other answer too
  keepsVersions: number // so many earlier versions of each file
  ignoresRange: boolean // every download is whole
  ranges: string[] // path and Range of each download that asked for a part
  log: string[]
  requests: string[] // method, host and path of each
}

export const cloud: Cloud = {
  files: new Map<string, CloudFile>(),
  nextId: 1,
  token: '',
  email: EMAIL,
  signedIn: true,
  noFrames: false,
  neverWorks: false,
  slowFrames: 0,
  slowTrips: 0,
  isDown: false,
  wait: 0,
  line: 0,
  busy: 0,
  failsBackup: false,
  closesWindow: false,
  held: null,
  holdsAll: false,
  keepsVersions: 30,
  ignoresRange: false,
  ranges: [],
  log: [],
  requests: []
}

export function resetCloud(): void {
  release()
  cloud.files.clear()
  cloud.log.length = 0
  cloud.requests.length = 0
  cloud.ranges.length = 0
  cloud.ignoresRange = false
  Object.assign(cloud, { token: '', email: cloud.email, signedIn: true, noFrames: false, neverWorks: false, slowFrames: 0, slowTrips: 0 })
  Object.assign(cloud, { isDown: false, wait: 0, line: 0, busy: 0, failsBackup: false, closesWindow: false, holdsAll: false, keepsVersions: 30 })
}
export function release(): void {
  const held = cloud.held ?? []
  cloud.held = null
  for (const go of held) go()
}
const pass = (): Promise<void> => {
  if (cloud.held) return new Promise((resolve) => cloud.held?.push(resolve))
  return Promise.resolve()
}

export const inSync = (): CloudFile[] => [...cloud.files.values()].filter((file) => file.place === 'sync')
export const backups = (): CloudFile[] => [...cloud.files.values()].filter((file) => file.place === 'backup')
export const titlesIn = (content = ''): string[] =>
  [...content.matchAll(/"title":"(Alpha|Beta|Gamma|Delta|Zeta|Omega)"/g)].map((match) => match[1] ?? '').toSorted()
export const inCloud = (): string => titlesIn(inSync().find((file) => file.name === 'state.json')?.content).join()

export function save(name: string, content: string, props: Record<string, string>, place: CloudFile['place']): CloudFile {
  const known = [...cloud.files.values()].find((file) => file.name === name && file.place === place)
  const earlier = known ? [...known.earlier, { version: known.version, content: known.content, changed: known.changed }] : []
  const file = {
    id: known?.id ?? `file-${cloud.nextId++}`,
    name,
    content,
    props: known && !Object.keys(props).length ? known.props : props,
    place,
    changed: Date.now(),
    version: (known?.version ?? 0) + 1,
    earlier: earlier.slice(Math.max(0, earlier.length - cloud.keepsVersions))
  }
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
    'access-control-allow-headers': 'authorization,content-type,x-upload-content-type,range',
    'access-control-allow-methods': '*',
    'access-control-expose-headers': 'location',
    ...headers
  })
  response.end(typeof body === 'string' ? body : JSON.stringify(body))
}

// The sign-in page: straight back with a token, as for an account that's signed in and has agreed.
async function signInPage(url: URL, response: ServerResponse, isFrame: boolean): Promise<void> {
  const isAsking = url.searchParams.get('prompt') !== 'none'
  cloud.log.push(`sign-in ${url.host} ${isAsking ? 'asking' : 'silent'} ${url.searchParams.get('login_hint') ?? ''}${isFrame ? ' in a frame' : ''}`.trim())
  if (isAsking && cloud.closesWindow) return answer(response, 200, '<!doctype html><title>Sign in</title>', { 'content-type': 'text/html' })
  const back = new URL(url.searchParams.get('redirect_uri') ?? '')
  if (!isAsking) await setTimeout(isFrame ? cloud.slowFrames : cloud.slowTrips)
  const hash = new URLSearchParams({ state: url.searchParams.get('state') ?? '' })
  if (isAsking || (cloud.signedIn && !(isFrame && cloud.noFrames))) {
    cloud.signedIn = true
    cloud.token = randomBytes(8).toString('hex')
    hash.set('access_token', cloud.token)
  } else hash.set('error', 'interaction_required')
  back.hash = hash.toString()
  return answer(response, 302, '', { location: back.href })
}

// A file's versions, the oldest first; the last is what it holds now.
const versionsOf = (file: CloudFile): CloudFile['earlier'] => [...file.earlier, { version: file.version, content: file.content, changed: file.changed }]

// A file's content after cloud.wait, over a line all downloads share: a piece of each in turn.
const LATE = 30 // ms a timer may come late, made up for by the next piece
let lineFree = 0 // when it has sent all it was given
async function download(response: ServerResponse, content: string): Promise<void> {
  await setTimeout(cloud.wait)
  const range = /^bytes=(\d+)-(\d+)$/.exec(response.req.headers.range ?? '')
  if (range) cloud.ranges.push(`${response.req.url ?? ''} ${range[0]}`)
  if (range && !cloud.ignoresRange)
    return answer(
      response,
      206,
      Buffer.from(content)
        .subarray(Number(range[1]), Number(range[2]) + 1)
        .toString('utf8')
    )
  if (!cloud.line) return answer(response, 200, content)
  response.writeHead(200, { 'access-control-allow-origin': '*' })
  const bytes = Buffer.from(content)
  for (let at = 0; at < bytes.length; at += 8192) {
    const piece = bytes.subarray(at, at + 8192)
    lineFree = Math.max(lineFree, performance.now() - LATE) + (piece.length / cloud.line) * 1000
    const ahead = lineFree - performance.now()
    if (ahead > 0) await setTimeout(ahead)
    response.write(piece)
  }
  response.end()
}

function isBusy(file: CloudFile | undefined): boolean {
  if (!cloud.busy || !/^(thumb|small|previews)-/.test(file?.name ?? '')) return false
  cloud.busy -= 1
  return true
}

async function googleRevisions(file: CloudFile | undefined, revision: string | undefined, response: ServerResponse): Promise<void> {
  if (!file) return answer(response, 404)
  const versions = versionsOf(file)
  if (revision === undefined) {
    const revisions = versions.map((each) => ({ id: `rev-${each.version}`, modifiedTime: new Date(each.changed).toISOString() }))
    return answer(response, 200, { revisions })
  }
  const found = versions.find((each) => `rev-${each.version}` === decodeURIComponent(revision))
  return found ? download(response, found.content) : answer(response, 404)
}

// OneDrive's times have whole seconds only.
const seconds = (time: number): string => new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z')

// The newest version comes first, and Graph refuses its content by its version URL.
async function oneDriveVersions(file: CloudFile, version: string | undefined, response: ServerResponse): Promise<void> {
  const versions = versionsOf(file)
  if (version === undefined) {
    const value = versions.toReversed().map((each) => ({ id: `${each.version}.0`, lastModifiedDateTime: seconds(each.changed) }))
    return answer(response, 200, { value })
  }
  if (version === `${file.version}.0`) return answer(response, 400, { error: { code: 'invalidRequest' } })
  const found = versions.find((each) => `${each.version}.0` === version)
  return found ? download(response, found.content) : answer(response, 404)
}

async function googleDrive(request: IncomingMessage, url: URL, body: string, response: ServerResponse): Promise<void> {
  const id = decodeURIComponent(/\/files\/([^/]+)$/.exec(url.pathname)?.[1] ?? '')
  const shown = (file: CloudFile): Json => ({ id: file.id, name: file.name, appProperties: file.props, modifiedTime: new Date(file.changed).toISOString() })
  if (url.pathname.endsWith('/about')) return answer(response, 200, { user: { emailAddress: cloud.email } })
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
    if (id && !cloud.files.has(id)) return answer(response, 404)
    const file = save(cloud.files.get(id)?.name ?? String(name), content, propsOf(appProperties), 'sync')
    if (file.name.startsWith('thumb-')) await pass()
    return answer(response, 200, shown(file))
  }
  const [, of = '', revision] = /\/files\/([^/]+)\/revisions(?:\/([^/]+))?$/.exec(url.pathname) ?? []
  if (of) return googleRevisions(cloud.files.get(decodeURIComponent(of)), revision, response)
  if (id) {
    const file = cloud.files.get(id)
    if (isBusy(file)) return answer(response, 429)
    if (!file) return answer(response, 404)
    return url.searchParams.get('alt') === 'media' ? download(response, file.content) : answer(response, 200, shown(file))
  }
  if (request.method === 'POST') return answer(response, 200, { id: 'folder', name: 'FireDial' })
  if (url.searchParams.get('spaces') === 'drive') return answer(response, 200, { files: [] })
  return answer(response, 200, { files: inSync().map(shown) })
}

async function oneDrive(request: IncomingMessage, url: URL, body: string, response: ServerResponse): Promise<void> {
  const path = decodeURIComponent(url.pathname)
  const shown = (file: CloudFile): Json => ({
    id: file.id,
    name: file.name,
    file: {},
    description: JSON.stringify(file.props).replaceAll('"', '&quot;'),
    lastModifiedDateTime: seconds(file.changed)
  })
  if (path.endsWith('/me')) return answer(response, 200, { mail: cloud.email })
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
  const [, versions, version] = /\/items\/[^/]+\/(versions)(?:\/([^/]+)\/content)?$/.exec(path) ?? []
  if (versions) return oneDriveVersions(file, version, response)
  if (request.method === 'GET') {
    if (!path.endsWith('/content')) return answer(response, 200, shown(file))
    return isBusy(file) ? answer(response, 429) : download(response, file.content)
  }
  if (request.method === 'PUT') return answer(response, 200, shown(save(file.name, body, {}, 'sync')))
  file.props = propsOf(parse(String(parse(body)['description'])))
  file.changed = Date.now()
  return answer(response, 200, shown(file))
}

// The phone page's own files, when a test gives them; true: answered.
let site: (url: URL, response: ServerResponse) => Promise<boolean> = () => Promise.resolve(false)

async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', `https://${request.headers.host ?? 'none'}`)
  const chunks: Uint8Array[] = []
  for await (const chunk of request) if (chunk instanceof Uint8Array) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString('utf8')
  cloud.requests.push(`${request.method ?? ''} ${url.host}${url.pathname}`)
  if (request.method === 'OPTIONS') return answer(response, 204, '')
  if (url.host === 'accounts.google.com' || url.host === 'login.microsoftonline.com')
    return signInPage(url, response, request.headers['sec-fetch-dest'] === 'iframe')
  if (url.host === 'oauth2.googleapis.com') {
    cloud.log.push('revoked')
    return answer(response, 200)
  }
  if (url.host === 'firedial.org' && (await site(url, response))) return
  const isGoogle = url.host === 'www.googleapis.com'
  if (!isGoogle && url.host !== 'graph.microsoft.com') return answer(response, 404) // Firefox's own errands
  if (cloud.holdsAll) await pass()
  if (cloud.isDown) return void request.socket.destroy()
  if (cloud.neverWorks || request.headers.authorization !== `Bearer ${cloud.token}`) return answer(response, 401)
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

// The proxy's port. files: answers what the browser asks of firedial.org.
export async function startClouds(files = site): Promise<number> {
  site = files
  await new Promise<void>((resolve) => {
    proxy.listen(0, '127.0.0.1', resolve)
  })
  const address = proxy.address()
  assert.ok(address !== null && typeof address === 'object')
  return address.port
}

// The test's Firefox reaches the clouds here: all of the web goes through this proxy.
export async function routeToClouds(driver: firefox.Driver, port: number): Promise<void> {
  await driver.setContext(firefox.Context.CHROME)
  await driver.executeScript(
    `const numbers = { 'network.proxy.http_port': arguments[0], 'network.proxy.ssl_port': arguments[0], 'security.cert_pinning.enforcement_level': 0, 'network.proxy.type': 1 }
    const flags = { 'network.proxy.failover_direct': false, 'network.stricttransportsecurity.preloadlist': false }
    for (const name of ['http', 'ssl']) Services.prefs.setStringPref('network.proxy.' + name, '127.0.0.1')
    for (const [name, value] of Object.entries(flags)) Services.prefs.setBoolPref(name, value)
    for (const [name, value] of Object.entries(numbers)) Services.prefs.setIntPref(name, value)
    Cc['@mozilla.org/security/certoverride;1'].getService(Ci.nsICertOverrideService).setDisableAllSecurityChecksAndLetAttackersInterceptMyData(true)`,
    port
  )
  await driver.setContext(firefox.Context.CONTENT)
}

export function stopClouds(): void {
  for (const socket of sockets) socket.destroy()
  proxy.close()
}
