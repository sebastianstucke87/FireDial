import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as z from 'zod/mini'

import { OfflineError, SignInError } from './drive.ts'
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
        { id: 'a', name: 'state.json', description: '&#123;&quot;version&quot;&#58;&quot;2&quot;&#125;', file: {} },
        { id: 'd', name: 'a folder', folder: {} }
      ],
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next'
    }),
    json({ value: [{ id: 'b', name: 'thumb-1', description: null, file: {} }] })
  ])
  const files = await new OneDrive(auth, fetcher).list()
  assert.deepEqual(files, [
    { id: 'a', name: 'state.json', props: { version: '2' } },
    { id: 'b', name: 'thumb-1', props: {} }
  ])
  assert.equal(count(), 2)
  const first = new URL(call(0).url)
  assert.equal(`${first.origin}${first.pathname}`, `${APP}:/Sync:/children`)
  assert.equal(first.searchParams.get('$select'), 'id,name,description,file')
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
  const { fetcher, call, count } = graph([json({ id: 'n1', name: 'state.json' }), json({ id: 'n1' })])
  const file = await new OneDrive(auth, fetcher).create('state.json', '{"version":1}', { version: '1' })
  assert.deepEqual(file, { id: 'n1', name: 'state.json', props: { version: '1' } })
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
  assert.deepEqual(await new OneDrive(auth, fetcher).create('thumb-x', 'data:'), { id: 'p1', name: 'thumb-x', props: {} })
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

test('a file listed without name or description, and a page without files', async () => {
  const { fetcher } = graph([json({ value: [{ id: 'c', file: {} }] })])
  assert.deepEqual(await new OneDrive(auth, fetcher).list(), [{ id: 'c', name: '', props: {} }])
  assert.deepEqual(await new OneDrive(auth, graph([json({})]).fetcher).list(), [])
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

const LINK = '@microsoft.graph.downloadUrl'

test('the phone page reads a listed file from its own URL, without the token', async () => {
  const { fetcher, call, count } = graph([json({ value: [{ id: 'a', name: 'thumb-1', file: {}, [LINK]: 'https://dl.example/a' }] }), new Response('one')])
  const drive = new OneDrive(auth, fetcher, true)
  assert.deepEqual(await drive.list(), [{ id: 'a', name: 'thumb-1', props: {} }])
  assert.equal(new URL(call(0).url).searchParams.get('$select'), `id,name,description,file,${LINK}`)
  assert.equal(await drive.read('a'), 'one')
  assert.equal(call(1).url, 'https://dl.example/a')
  assert.deepEqual(call(1).headers, {})
  assert.equal(count(), 2)
})

test('a URL that ran out, or none listed: the item has a fresh one', async () => {
  const { fetcher, call, count } = graph([
    json({ value: [{ id: 'a', name: 'x', file: {}, [LINK]: 'https://dl.example/old' }] }),
    status(401),
    json({ id: 'a', [LINK]: 'https://dl.example/new' }),
    new Response('one'),
    json({ id: 'b', [LINK]: 'https://dl.example/b' }),
    new Response('two')
  ])
  const drive = new OneDrive(auth, fetcher, true)
  await drive.list()
  assert.equal(await drive.read('a'), 'one')
  assert.equal(call(2).url, `${ME}/drive/items/a?$select=id,${LINK}`)
  assert.equal(call(3).url, 'https://dl.example/new')
  assert.equal(await drive.read('b'), 'two')
  assert.equal(count(), 6)
  await assert.rejects(drive.read('a')) // the old URL is forgotten: the item is asked at once
  assert.equal(call(6).url, `${ME}/drive/items/a?$select=id,${LINK}`)
})

test('an item without a URL: its content; a fresh URL that fails too is an error', async () => {
  const bare = graph([json({ id: 'a' }), new Response('one')])
  assert.equal(await new OneDrive(auth, bare.fetcher, true).read('a'), 'one')
  assert.equal(bare.call(1).url, `${ME}/drive/items/a/content`)
  const broken = graph([json({ id: 'a', [LINK]: 'https://dl.example/a' }), status(404)])
  await assert.rejects(new OneDrive(auth, broken.fetcher, true).read('a'), /does not work/)
})

test('too many requests or no connection at the file URL passes', async () => {
  for (const code of [429, 500, 503]) {
    const { fetcher, count } = graph([json({ value: [{ id: 'a', name: 'x', file: {}, [LINK]: 'https://dl.example/a' }] }), status(code), new Response('one')])
    const drive = new OneDrive(auth, fetcher, true)
    await drive.list()
    await assert.rejects(drive.read('a'), new RegExp(`OneDrive: ${code}`))
    assert.equal(await drive.read('a'), 'one') // the same URL again
    assert.equal(count(), 3)
  }
  let calls = 0
  const gone: typeof fetch = () => {
    calls += 1
    if (calls === 1) return Promise.resolve(json({ value: [{ id: 'a', name: 'x', file: {}, [LINK]: 'https://dl.example/a' }] }))
    if (calls === 3) return Promise.resolve(json({ id: 'a', [LINK]: 'https://dl.example/new' }))
    if (calls === 4) return Promise.resolve(new Response('one'))
    return Promise.reject(new TypeError('failed'))
  }
  const drive = new OneDrive(auth, gone, true)
  await drive.list()
  await assert.rejects(
    drive.read('a'),
    (error) => error instanceof OfflineError && error.message === 'No connection to OneDrive' && error.cause instanceof TypeError
  )
  assert.equal(await drive.read('a'), 'one')
})

test('a file listed without a URL: the item is asked', async () => {
  const { fetcher, call } = graph([json({ value: [{ id: 'a', name: 'x', file: {} }] }), json({ id: 'a', [LINK]: 'https://dl.example/a' }), new Response('one')])
  const drive = new OneDrive(auth, fetcher, true)
  await drive.list()
  assert.equal(await drive.read('a'), 'one')
  assert.equal(call(1).url, `${ME}/drive/items/a?$select=id,${LINK}`)
})
