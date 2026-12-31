import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as z from 'zod/mini'

import { OfflineError, SignInError } from './drive.ts'
import { LimitError } from './model.ts'
import { OneDrive, propsOf, unescapeHtml } from './onedrive.ts'

interface Call {
  method: string
  url: string
  headers: Record<string, string>
  body: unknown
}

// Microsoft Graph, as far as these calls go: answers in order, and what was asked.
function graph(answers: Response[]): { fetcher: typeof fetch; call: (index: number) => Call; count: () => number } {
  const calls: Call[] = []
  const fetcher: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ method: init?.method ?? 'GET', url, headers: Object.fromEntries(new Headers(init?.headers)), body: init?.body })
    return Promise.resolve(answers.shift() ?? new Response('', { status: 500 }))
  }
  return { fetcher, call: (index) => calls[index] ?? assert.fail(`no request ${index}`), count: () => calls.length }
}

const auth = { token: () => Promise.resolve('t'), renew: () => Promise.resolve('t2') }
const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200 })
const status = (code: number, text = ''): Response => new Response(text, { status: code })
const ME = 'https://graph.microsoft.com/v1.0/me'
const APP = `${ME}/drive/special/approot`

test('HTML escapes in a description come undone', () => {
  assert.equal(unescapeHtml('&#123;&quot;a&quot;&#58;&quot;b&quot;&#125;'), '{"a":"b"}')
  assert.equal(unescapeHtml('&#x7B;&AMP;&lt;&gt;&apos;'), "{&<>'")
  assert.equal(unescapeHtml('&nope; & plain'), '&nope; & plain')
})

test('props: a description of string values, else none', () => {
  assert.deepEqual(propsOf('&#123;&quot;version&quot;&#58;&quot;3&quot;&#125;'), { version: '3' })
  assert.deepEqual(propsOf('{"version":"3","device":"Firefox on Windows"}'), { version: '3', device: 'Firefox on Windows' })
  assert.deepEqual(propsOf(''), {})
  assert.deepEqual(propsOf('a note the user wrote'), {})
  assert.deepEqual(propsOf('{"version":3}'), {})
})

test('the list: files in the Sync folder, page by page, props from their description', async () => {
  const { fetcher, call, count } = graph([
    json({
      value: [
        {
          id: 'a',
          name: 'state.json',
          description: '&#123;&quot;version&quot;&#58;&quot;2&quot;&#125;',
          file: {},
          lastModifiedDateTime: '1970-01-01T00:00:03Z'
        },
        { id: 'd', name: 'a folder', folder: {} }
      ],
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next'
    }),
    json({ value: [{ id: 'b', name: 'thumb-1', description: null, file: {}, lastModifiedDateTime: 'soon' }] })
  ])
  const files = await new OneDrive(auth, fetcher).list()
  assert.deepEqual(files, [
    { id: 'a', name: 'state.json', props: { version: '2' }, changed: 3000 },
    { id: 'b', name: 'thumb-1', props: {}, changed: 0 }
  ])
  assert.equal(count(), 2)
  const first = new URL(call(0).url)
  assert.equal(`${first.origin}${first.pathname}`, `${APP}:/Sync:/children`)
  assert.equal(first.searchParams.get('$select'), 'id,name,description,file,lastModifiedDateTime')
  assert.equal(first.searchParams.get('$top'), '1000')
  assert.equal(call(0).headers['authorization'], 'Bearer t')
  assert.equal(call(1).url, 'https://graph.microsoft.com/v1.0/next')
})

test('no Sync folder yet: nothing synced', async () => {
  const { fetcher } = graph([status(404, '{"error":{"code":"itemNotFound"}}')])
  assert.deepEqual(await new OneDrive(auth, fetcher).list(), [])
})

test('reading a file: its content', async () => {
  const { fetcher, call } = graph([new Response('{"version":2}', { status: 200 })])
  assert.equal(await new OneDrive(auth, fetcher).read('a b'), '{"version":2}')
  assert.equal(call(0).url, `${ME}/drive/items/a%20b/content`)
  assert.equal(call(0).method, 'GET')
})

test('a new file goes into the Sync folder, its props into the description after it', async () => {
  const { fetcher, call, count } = graph([json({ id: 'n1', name: 'state.json', lastModifiedDateTime: '1970-01-01T00:00:07Z' }), json({ id: 'n1' })])
  const file = await new OneDrive(auth, fetcher).create('state.json', '{"version":1}', { version: '1' })
  assert.deepEqual(file, { id: 'n1', name: 'state.json', props: { version: '1' }, changed: 7000 })
  assert.equal(count(), 2)
  assert.equal(call(0).method, 'PUT')
  assert.equal(call(0).url, `${APP}:/Sync/state.json:/content`)
  assert.equal(call(0).body, '{"version":1}')
  assert.equal(call(0).headers['content-type'], 'text/plain')
  assert.equal(call(1).method, 'PATCH')
  assert.equal(call(1).url, `${ME}/drive/items/n1`)
  assert.equal(call(1).headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(String(call(1).body)), { description: '{"version":"1"}' })
})

test('a file without props is one request', async () => {
  const { fetcher, call, count } = graph([json({ id: 'p1', name: 'thumb-x' })])
  assert.deepEqual(await new OneDrive(auth, fetcher).create('thumb-x', 'data:'), { id: 'p1', name: 'thumb-x', props: {}, changed: 0 })
  assert.equal(count(), 1)
  assert.equal(call(0).url, `${APP}:/Sync/thumb-x:/content`)
})

test('an update replaces the content, then the props', async () => {
  const { fetcher, call, count } = graph([json({ id: 'u1' }), json({ id: 'u1' })])
  await new OneDrive(auth, fetcher).update('u1', 'new', { stamp: 's2' })
  assert.equal(count(), 2)
  assert.equal(call(0).method, 'PUT')
  assert.equal(call(0).url, `${ME}/drive/items/u1/content`)
  assert.equal(call(0).body, 'new')
  assert.deepEqual(JSON.parse(String(call(1).body)), { description: '{"stamp":"s2"}' })
  const bare = graph([json({ id: 'u1' })])
  await new OneDrive(auth, bare.fetcher).update('u1', 'new')
  assert.equal(bare.count(), 1)
})

test('deletes go twenty at a time, files gone already count as deleted', async () => {
  const ids = Array.from({ length: 21 }, (_, index) => `i${index}`)
  const answer = (count: number, code = 204): Response =>
    json({ responses: Array.from({ length: count }, (_, index) => ({ id: String(count - 1 - index), status: index === 0 ? 404 : code })) })
  const { fetcher, call, count } = graph([answer(20), answer(1)])
  await new OneDrive(auth, fetcher).remove(ids)
  assert.equal(count(), 2)
  assert.equal(call(0).url, 'https://graph.microsoft.com/v1.0/$batch')
  assert.equal(call(0).method, 'POST')
  assert.equal(call(0).headers['content-type'], 'application/json')
  const { requests } = z.object({ requests: z.array(z.unknown()) }).parse(JSON.parse(String(call(0).body)))
  assert.equal(requests.length, 20)
  assert.deepEqual(requests[1], { id: '1', method: 'DELETE', url: '/me/drive/items/i1' })
})

test('a delete refused fails, a busy one waits', async () => {
  const refused = graph([
    json({
      responses: [
        { id: '0', status: 204 },
        { id: '1', status: 403 }
      ]
    })
  ])
  await assert.rejects(new OneDrive(auth, refused.fetcher).remove(['a', 'b']), /OneDrive: 403 deleting files/)
  const busy = graph([json({ responses: [{ id: '0', status: 429 }] })])
  await assert.rejects(new OneDrive(auth, busy.fetcher).remove(['a']), OfflineError)
  const down = graph([json({ responses: [{ id: '0', status: 503 }] })])
  await assert.rejects(new OneDrive(auth, down.fetcher).remove(['a']), OfflineError)
  const unanswered = graph([json({ responses: [] })])
  await assert.rejects(new OneDrive(auth, unanswered.fetcher).remove(['a']), OfflineError)
  const none = graph([])
  await new OneDrive(auth, none.fetcher).remove([])
  assert.equal(none.count(), 0)
})

test('a backup goes next to the Sync folder, as it is', async () => {
  const { fetcher, call } = graph([json({ id: 'b1' })])
  const content = new Blob(['{}'], { type: 'application/json' })
  await new OneDrive(auth, fetcher).backup('FireDial 2026-12-04.json', content)
  assert.equal(call(0).method, 'PUT')
  assert.equal(call(0).url, `${APP}:/FireDial%202026-12-04.json:/content`)
  assert.equal(call(0).body, content)
  assert.equal(call(0).headers['content-type'], 'application/json')
  const untyped = graph([json({ id: 'b2' })])
  await new OneDrive(auth, untyped.fetcher).backup('x', new Blob(['x']))
  assert.equal(untyped.call(0).headers['content-type'], 'application/octet-stream')
})

test('a backup over 250 MB is not sent: OneDrive takes no more in one request', async () => {
  const { fetcher, count } = graph([json({ id: 'b1' })])
  const sized = (size: number): Blob => Object.defineProperty(new Blob(['x']), 'size', { value: size })
  await new OneDrive(auth, fetcher).backup('x', sized(250 * 1024 ** 2))
  assert.equal(count(), 1)
  await assert.rejects(new OneDrive(auth, fetcher).backup('x', sized(250 * 1024 ** 2 + 1)), new LimitError('The backup is too large for OneDrive'))
  assert.equal(count(), 1)
})

test('the email: mail, else the sign-in name', async () => {
  const { fetcher, call } = graph([
    json({ mail: 'a@example.com', userPrincipalName: 'b@example.com' }),
    json({ mail: null, userPrincipalName: 'b@example.com' })
  ])
  const drive = new OneDrive(auth, fetcher)
  assert.equal(await drive.email(), 'a@example.com')
  assert.equal(await drive.email(), 'b@example.com')
  assert.equal(call(0).url, `${ME}?$select=mail,userPrincipalName`)
})

test('a token run out is renewed once; still refused, sign-in is needed', async () => {
  const renewed = graph([status(401), json({ mail: 'a@example.com' })])
  assert.equal(await new OneDrive(auth, renewed.fetcher).email(), 'a@example.com')
  assert.equal(renewed.call(1).headers['authorization'], 'Bearer t2')
  const refused = graph([status(401), status(401)])
  await assert.rejects(new OneDrive(auth, refused.fetcher).email(), SignInError)
})

test('busy, down or offline passes; anything else is an error', async () => {
  await assert.rejects(new OneDrive(auth, graph([status(429)]).fetcher).read('a'), OfflineError)
  await assert.rejects(new OneDrive(auth, graph([status(503)]).fetcher).read('a'), OfflineError)
  await assert.rejects(new OneDrive(auth, graph([status(500)]).fetcher).read('a'), /OneDrive: 500/)
  await assert.rejects(new OneDrive(auth, graph([status(403, 'nope')]).fetcher).read('a'), (error: unknown) => {
    assert.ok(!(error instanceof OfflineError))
    assert.match(String(error), /OneDrive: 403 nope/)
    return true
  })
  await assert.rejects(new OneDrive(auth, graph([status(404)]).fetcher).read('a'), /OneDrive: 404/)
  const offline: typeof fetch = () => Promise.reject(new TypeError('Failed to fetch'))
  await assert.rejects(new OneDrive(auth, offline).read('a'), OfflineError)
})

test('a file listed without name or description, and an empty list', async () => {
  const { fetcher } = graph([json({ value: [{ id: 'c', file: {} }] })])
  assert.deepEqual(await new OneDrive(auth, fetcher).list(), [{ id: 'c', name: '', props: {}, changed: 0 }])
  assert.deepEqual(await new OneDrive(auth, graph([json({ value: [] })]).fetcher).list(), [])
  await assert.rejects(new OneDrive(auth, graph([status(403)]).fetcher).list(), /OneDrive: 403/)
})

test('the errors say what happened', async () => {
  const cause = new TypeError('Failed to fetch')
  await assert.rejects(
    new OneDrive(auth, () => Promise.reject(cause)).read('a'),
    (error: unknown) => error instanceof OfflineError && error.message === 'No connection to OneDrive' && error.cause === cause
  )
  await assert.rejects(
    new OneDrive(auth, graph([status(401), status(401)]).fetcher).read('a'),
    (error: unknown) => error instanceof SignInError && error.message === 'Microsoft sign-in ran out'
  )
  await assert.rejects(
    new OneDrive(auth, graph([status(500)]).fetcher).read('a'),
    (error: unknown) => error instanceof OfflineError && error.message === 'OneDrive: 500'
  )
  await assert.rejects(new OneDrive(auth, graph([status(499)]).fetcher).read('a'), (error: unknown) => !(error instanceof OfflineError))
})

test('an update sends its content as text', async () => {
  const { fetcher, call } = graph([json({ id: 'u1' })])
  await new OneDrive(auth, fetcher).update('u1', 'new')
  assert.equal(call(0).headers['content-type'], 'text/plain')
})

test('one busy delete among done ones waits; any other answer from 300 fails', async () => {
  const mixed = graph([
    json({
      responses: [
        { id: '0', status: 204 },
        { id: '1', status: 429 }
      ]
    })
  ])
  await assert.rejects(
    new OneDrive(auth, mixed.fetcher).remove(['a', 'b']),
    (error: unknown) => error instanceof OfflineError && error.message === 'OneDrive: busy'
  )
  const moved = graph([json({ responses: [{ id: '0', status: 300 }] })])
  await assert.rejects(new OneDrive(auth, moved.fetcher).remove(['a']), /OneDrive: 300 deleting files/)
  const empty = graph([json({})])
  await assert.rejects(new OneDrive(auth, empty.fetcher).remove(['a']), OfflineError)
})

test('an account without email shows none', async () => {
  assert.equal(await new OneDrive(auth, graph([json({ mail: '' })]).fetcher).email(), '')
})

const unreadable = (error: unknown): boolean => error instanceof OfflineError && error.message === 'OneDrive: unreadable answer'

test('an answer without the list in it is an error, not an empty list', async () => {
  // Made anew for each: an answer's body is read once.
  const noList = (): Response[] => [
    new Response('<html>Please log in to the hotel Wi-Fi</html>', { status: 200 }),
    json({}),
    json({ value: 'none' }),
    json({ value: [{ name: 'no id', file: {} }] })
  ]
  for (const answer of noList()) await assert.rejects(new OneDrive(auth, graph([answer]).fetcher).list(), unreadable)
  for (const answer of noList()) await assert.rejects(new OneDrive(auth, graph([answer]).fetcher).versions('a'), unreadable)
})

test('find: one file by its id; only a 404 means it is gone', async () => {
  const { fetcher, call } = graph([json({ id: 'a b', name: 'n', description: '{"v":"1"}', lastModifiedDateTime: '1970-01-01T00:00:01Z' }), status(404)])
  const drive = new OneDrive(auth, fetcher)
  assert.deepEqual(await drive.find('a b'), { id: 'a b', name: 'n', props: { v: '1' }, changed: 1000 })
  const asked = new URL(call(0).url)
  assert.equal(`${asked.origin}${asked.pathname}`, `${ME}/drive/items/a%20b`)
  assert.equal(asked.searchParams.get('$select'), 'id,name,description,file,lastModifiedDateTime')
  assert.equal(await drive.find('a'), null)
  await assert.rejects(new OneDrive(auth, graph([status(403, 'no')]).fetcher).find('a'), /OneDrive: 403 no/)
  await assert.rejects(new OneDrive(auth, graph([status(503)]).fetcher).find('a'), OfflineError)
  await assert.rejects(new OneDrive(auth, graph([json({})]).fetcher).find('a'), unreadable)
})

test('versions: all pages, the oldest first by their number', async () => {
  const at = (id: string, second: number): object => ({ id, lastModifiedDateTime: `1970-01-01T00:00:0${second}Z` })
  const { fetcher, call, count } = graph([
    json({ value: [at('10.0', 2), at('9.0', 2)], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next' }),
    json({ value: [{ id: '2.0' }] })
  ])
  assert.deepEqual(await new OneDrive(auth, fetcher).versions('a b'), [
    { id: '2.0', order: 2, changed: 0 },
    { id: '9.0', order: 9, changed: 2000 },
    { id: '10.0', order: 10, changed: 2000 }
  ])
  assert.equal(count(), 2)
  assert.equal(call(0).url, `${ME}/drive/items/a%20b/versions`)
  assert.equal(call(1).url, 'https://graph.microsoft.com/v1.0/next')
  assert.deepEqual(await new OneDrive(auth, graph([json({ value: [] })]).fetcher).versions('a'), [])
})

test('an earlier version by its number, the newest one as the file itself', async () => {
  const { fetcher, call } = graph([status(200, 'old'), status(200, 'new')])
  const drive = new OneDrive(auth, fetcher)
  assert.equal(await drive.readVersion('a b', '1/0', false), 'old')
  assert.equal(await drive.readVersion('a b', '2.0', true), 'new')
  assert.equal(call(0).url, `${ME}/drive/items/a%20b/versions/1%2F0/content`)
  assert.equal(call(1).url, `${ME}/drive/items/a%20b/content`)
})

test('nothing is answered from the browser’s cache', async () => {
  const caches: unknown[] = []
  const drive = new OneDrive(auth, (_, init) => {
    caches.push(init?.cache)
    return Promise.resolve(json({ value: [] }))
  })
  await drive.list()
  await drive.read('a')
  assert.deepEqual(caches, ['no-store', 'no-store'])
})

test('only the beginning of a version is asked for by its range; the part or everything will do', async () => {
  const { fetcher, call } = graph([status(206, 'beg'), status(200, 'everything'), status(200, 'whole'), status(200, 'whole again')])
  const drive = new OneDrive(auth, fetcher)
  assert.equal(await drive.readVersion('a', '1.0', false, true), 'beg')
  assert.equal(await drive.readVersion('a', '2.0', true, true), 'everything')
  assert.equal(await drive.readVersion('a', '1.0', false, false), 'whole')
  assert.equal(await drive.readVersion('a', '2.0', true), 'whole again')
  assert.deepEqual(
    [0, 1, 2, 3].map((at) => call(at).headers['range']),
    ['bytes=0-299', 'bytes=0-299', undefined, undefined]
  )
  // Through Graph's own content URLs, never a download URL it hands out.
  assert.deepEqual(
    [0, 1, 2, 3].map((at) => call(at).url),
    [`${ME}/drive/items/a/versions/1.0/content`, `${ME}/drive/items/a/content`, `${ME}/drive/items/a/versions/1.0/content`, `${ME}/drive/items/a/content`]
  )
  assert.equal(call(0).headers['authorization'], 'Bearer t')
})
