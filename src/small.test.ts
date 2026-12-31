import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as z from 'zod/mini'

import type { Drive, DriveFile } from './drive.ts'
import { OfflineError, SignInError } from './drive.ts'
import { allocSpark, newThumbId, SparkId, SparkUrl, ThumbId, toLabel } from './model.ts'
import type { Doc, Spark } from './model.ts'
import { outdated, previewGroups } from './small.ts'
import type { Shrink } from './small.ts'
import { Store, thumbKey } from './store.ts'
import type { KeyValue, Lock } from './store.ts'
import { Sync } from './sync.ts'

function memory(): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get: (keys) => Promise.resolve(Object.fromEntries([keys].flat().flatMap((key) => (data.has(key) ? [[key, structuredClone(data.get(key))]] : [])))),
    set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove(keys) {
      for (const key of [keys].flat()) data.delete(key)
      return Promise.resolve()
    },
    onChanged() {}
  }
}

function queue(): Lock {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
}

// A cloud that remembers each request. before: what happens ahead of one, e.g. trouble.
class FakeDrive implements Drive {
  files: DriveFile[] = []
  contents = new Map<string, string>()
  log: string[] = []
  before: (request: string) => void | Promise<void> = () => undefined
  private next = 0

  private async request(what: string): Promise<void> {
    await this.before(what)
    this.log.push(what)
  }
  private nameOf(id: string): string {
    return this.files.find((file) => file.id === id)?.name ?? '?'
  }

  async list(): Promise<DriveFile[]> {
    await this.request('list')
    return structuredClone(this.files)
  }
  async read(id: string): Promise<string> {
    await this.request(`read ${this.nameOf(id)}`)
    return this.contents.get(id) ?? ''
  }
  find(): Promise<DriveFile | null> {
    return Promise.reject(new Error('not used'))
  }
  versions(): Promise<never> {
    return Promise.reject(new Error('not used'))
  }
  readVersion(): Promise<never> {
    return Promise.reject(new Error('not used'))
  }
  async create(name: string, content: string, props: Record<string, string> = {}): Promise<DriveFile> {
    await this.request(`create ${name}`)
    const file = { id: `f${this.next++}`, name, props, changed: 0 }
    this.files.push(file)
    this.contents.set(file.id, content)
    return file
  }
  async update(id: string, content: string, props: Record<string, string> = {}): Promise<void> {
    await this.request(`update ${this.nameOf(id)}`)
    const file = this.files.find((each) => each.id === id)
    if (!file) throw new Error('404')
    file.props = props
    this.contents.set(id, content)
  }
  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length) await this.request(`remove ${ids.map((id) => this.nameOf(id)).join()}`)
    this.files = this.files.filter((file) => !ids.includes(file.id))
  }
  email(): Promise<string> {
    return Promise.resolve('me@example.com')
  }
  backup(): Promise<void> {
    return Promise.resolve()
  }

  // What the small files hold, by name; each name's first file.
  small(): Record<string, Record<string, string>> {
    const files = this.files.filter((file) => file.name.startsWith('previews-')).toReversed()
    return Object.fromEntries(files.map((file) => [file.name, z.record(z.string(), z.string()).parse(JSON.parse(this.contents.get(file.id) ?? ''))]))
  }
  // The requests for small files since the last look.
  smallRequests(): string[] {
    return this.log.splice(0).filter((each) => each.includes('previews-'))
  }
}

interface Browser {
  kv: ReturnType<typeof memory>
  store: Store
  sync: Sync
}

const image = (name: string): string => `data:image/png;base64,${btoa(name)}`
const smallOf = (name: string): string => `${image(name)} small`
const shrinkFake: Shrink = (src) => Promise.resolve(src.startsWith('data:image/svg') ? '' : `${src} small`)

async function browserWith(drive: Drive, shrink: Shrink | null = shrinkFake): Promise<Browser> {
  const kv = memory()
  const store = new Store(kv, queue())
  await store.load()
  return { kv, store, sync: new Sync(store, kv, drive, () => 1000, undefined, shrink ?? undefined) }
}

// Sparks of these names, as one change, each with a preview named like it.
async function add({ store }: Browser, names: readonly string[], src = image): Promise<ThumbId[]> {
  const thumbs = names.map(() => newThumbId())
  await store.commit(
    (doc) => {
      names.forEach((name, index) => {
        allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: thumbs[index] ?? null })
      })
      return undefined
    },
    { thumbs: Object.fromEntries(thumbs.map((thumb, index) => [thumb, src(names[index] ?? '')])) }
  )
  return thumbs
}
const change = ({ store }: Browser, edit: (doc: Doc) => void, thumbs: Record<string, string> = {}): Promise<boolean> =>
  store.commit(
    (doc) => {
      edit(doc)
      return undefined
    },
    { thumbs }
  )
const named = (count: number, prefix = 's'): string[] => Array.from({ length: count }, (_, index) => `${prefix}${index}`)
const firstId = ({ store }: Browser): number => store.doc.sparks[0]?.id ?? 0

// A browser with sparks enough for three files, synced.
async function threeFiles(drive: FakeDrive): Promise<Browser> {
  const browser = await browserWith(drive)
  await add(browser, named(30))
  await browser.sync.start('Firefox on Windows')
  return browser
}
// What was warned of, instead of on the console.
function quiet(): unknown[][] {
  const warned: unknown[][] = []
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args))
  return warned
}
const statusOf = async ({ sync }: Browser): Promise<string> => (await sync.state()).status

// ---- which files are out of date

const spark = (id: number, thumb: string | null): Spark => {
  const doc = new Store(memory(), queue()).doc
  doc.nextSparkId = id
  return allocSpark(doc, { title: toLabel('a'), url: SparkUrl.parse('https://a.example/'), thumb: thumb === null ? null : ThumbId.parse(thumb) })
}

// Sparks with these ids, the previews by id; the others have none.
const sparksOf = (ids: readonly number[], thumbs: Readonly<Record<number, string>> = {}): Spark[] => {
  const one = spark(0, null)
  return ids.map((id) => ({ ...one, id: SparkId.parse(id), thumb: thumbs[id] === undefined ? null : ThumbId.parse(thumbs[id]) }))
}
const range = (from: number, count: number): number[] => Array.from({ length: count }, (_, index) => from + index)
// Each group's name and how many sparks are in it.
const sizes = (ids: readonly number[]): [string, number][] => previewGroups(sparksOf(ids)).map(({ name, sparks }) => [name, sparks.length])
// The files to write for these sparks once those for the others are there, and how many go.
const changed = (before: readonly Spark[], after: readonly Spark[]): { written: string[]; removed: number } => {
  const keyOf = ({ name, sparks }: { name: string; sparks: Spark[] }): string => `${name} ${sparks.map(({ id }) => id).join()}`
  const known = previewGroups(before)
  const next = previewGroups(after)
  const [keys, names] = [new Set(known.map(keyOf)), new Set(next.map(({ name }) => name))]
  return { written: next.filter((group) => !keys.has(keyOf(group))).map(({ name }) => name), removed: known.filter(({ name }) => !names.has(name)).length }
}
// 300 ids far apart, as browsers give them out: always the same ones.
const farApart = (): number[] => {
  let id = 2 ** 50
  let state = 1
  return range(0, 300).map(() => {
    state = (state * 1103515245 + 12345) % 2147483648
    id += state * 5000 + 1
    return id
  })
}

test('the sparks say themselves where a group ends, and its first one gives the name', () => {
  assert.deepEqual(sizes([]), [])
  assert.deepEqual(sizes([7]), [['previews-7.json', 1]])
  assert.deepEqual(sizes(range(0, 60)), [
    ['previews-0.json', 14],
    ['previews-14.json', 9],
    ['previews-23.json', 10],
    ['previews-33.json', 16],
    ['previews-49.json', 11]
  ])
  assert.deepEqual(sizes(range(163, 9)), [
    ['previews-163.json', 8],
    ['previews-171.json', 1]
  ])
  // Far apart, so that only the upper half of the id differs.
  assert.deepEqual(sizes(range(0, 100).map((at) => at * 2 ** 32)), [
    ['previews-0.json', 16],
    ['previews-68719476736.json', 19],
    ['previews-150323855360.json', 15],
    ['previews-214748364800.json', 24],
    ['previews-317827579904.json', 26]
  ])
})

test('up to the largest ids, a group has 8 to 40 sparks, only the last one fewer', () => {
  assert.deepEqual(sizes(range(2 ** 53 - 120, 120)), [
    ['previews-9007199254740872.json', 40],
    ['previews-9007199254740912.json', 18],
    ['previews-9007199254740930.json', 16],
    ['previews-9007199254740946.json', 20],
    ['previews-9007199254740966.json', 10],
    ['previews-9007199254740976.json', 12],
    ['previews-9007199254740988.json', 4]
  ])
  for (const ids of [range(0, 3000), farApart()]) {
    const counts = sizes(ids).map(([, count]) => count)
    assert.equal(
      counts.reduce((sum, count) => sum + count, 0),
      ids.length
    )
    assert.ok(counts.slice(0, -1).every((count) => count >= 8 && count <= 40))
    assert.ok(Math.abs(ids.length / counts.length - 20) < 4, `${ids.length / counts.length} on average`)
  }
})

test('the order the sparks come in does not matter, and they stay as they are', () => {
  const ids = farApart()
  const mixed = [...ids.filter((_, at) => at % 3 === 1), ...ids.filter((_, at) => at % 3 !== 1).toReversed()]
  const sparks = sparksOf(mixed)
  assert.deepEqual(previewGroups(sparks), previewGroups(sparksOf(ids)))
  assert.deepEqual(
    sparks.map(({ id }) => id),
    mixed
  )
})

test('a new spark changes only the last file, or starts one', () => {
  for (const sparks of [sparksOf(range(0, 301)), sparksOf([...farApart(), 2 ** 53 - 1])])
    for (let count = 1; count < sparks.length; count++) {
      const after = sparks.slice(0, count + 1)
      assert.deepEqual(changed(sparks.slice(0, count), after), { written: [previewGroups(after).at(-1)?.name], removed: 0 })
    }
})

test('a deleted spark changes its own file and at most two after it', () => {
  for (const sparks of [sparksOf(range(0, 300)), sparksOf(farApart())])
    for (const gone of sparks) {
      const { written } = changed(
        sparks,
        sparks.filter((each) => each !== gone)
      )
      assert.ok(written.length <= 3, `${written.length} for ${gone.id}`)
    }
})

test('which previews belong in which file, and a stamp that depends on nothing but them', async () => {
  const { write, remove } = await outdated(sparksOf([80, ...range(25, 8), ...range(3, 11)], { 3: 'b', 4: 'a', 5: 'a', 25: 'c' }), [])
  assert.deepEqual(remove, [])
  assert.deepEqual(
    write.map(({ id, name, thumbs }) => ({ id, name, thumbs })),
    [
      { id: undefined, name: 'previews-3.json', thumbs: ['a', 'b'] },
      { id: undefined, name: 'previews-25.json', thumbs: ['c'] }
    ]
  )
  assert.equal(write[0]?.stamp, '0473ef2dc0d324ab659d3580c1134e9d812035905c4781fdd6d529b0c6860e13')
})

test('a file is up to date by its stamp; an old, a missing and a foreign one are not', async () => {
  const sparks = sparksOf(range(0, 30), { 0: 'a', 14: 'b', 29: 'c' })
  const [first, second, third] = (await outdated(sparks, [])).write
  assert.ok(first && second && third)
  const files = [
    { id: '1', name: first.name, props: { stamp: first.stamp }, changed: 0 },
    { id: '2', name: second.name, props: { stamp: first.stamp }, changed: 0 },
    { id: '3', name: third.name, props: {}, changed: 0 },
    { id: '4', name: 'thumb-a', props: {}, changed: 0 },
    { id: '5', name: 'state.json', props: {}, changed: 0 },
    { id: '6', name: 'small-0.json', props: {}, changed: 0 } // an older FireDial's: that one takes care of it
  ]
  const { write, remove } = await outdated(sparks, files)
  assert.deepEqual(write, [
    { ...second, id: '2' },
    { ...third, id: '3' }
  ])
  assert.deepEqual(remove, [])
})

test('of two files with one name the first counts and the other goes; so do all without a preview left', async () => {
  const sparks = [spark(1, 'a')]
  const [file] = (await outdated(sparks, [])).write
  assert.ok(file)
  const props = { stamp: file.stamp }
  const { write, remove } = await outdated(sparks, [
    { id: '1', name: file.name, props, changed: 0 },
    { id: '2', name: file.name, props: {}, changed: 0 },
    { id: '3', name: 'previews-7.json', props, changed: 0 },
    { id: '4', name: 'previews-7.json', props, changed: 0 }
  ])
  assert.deepEqual(write, [])
  assert.deepEqual(remove, ['2', '3', '4'])
})

// ---- sync

test('the first sync writes the small previews, a group of sparks to a file, one file after the other', async () => {
  const drive = new FakeDrive()
  let running = 0
  drive.before = async (request) => {
    if (!request.includes('previews-')) return
    assert.equal(running, 0)
    running += 1
    await Promise.resolve()
    running -= 1
  }
  const a = await threeFiles(drive)
  assert.deepEqual(drive.smallRequests(), ['create previews-0.json', 'create previews-14.json', 'create previews-23.json'])
  const files = drive.small()
  const fileOf = (id: number): string => (id < 14 ? 'previews-0.json' : id < 23 ? 'previews-14.json' : 'previews-23.json')
  const { sparks } = a.store.doc
  for (const [index, { id, thumb }] of sparks.entries()) assert.equal(files[fileOf(id)]?.[thumb ?? ''], smallOf(`s${index}`))
  assert.equal(Object.values(files).flatMap((file) => Object.keys(file)).length, 30)
})

test('nothing to do is no trouble: sync off, and after a stop', async () => {
  const warned = quiet()
  const drive = new FakeDrive()
  const off = await browserWith(drive)
  await off.sync.run(true)
  const a = await threeFiles(drive)
  await a.sync.stop()
  await a.sync.run(true)
  assert.deepEqual(warned, [])
})

test('without a way to shrink there are none', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive, null)
  await add(a, ['a'])
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(drive.small(), {})
  assert.equal(await statusOf(a), 'ok')
})

test('nothing out of date: no request but the one for the list, in every browser', async () => {
  const drive = new FakeDrive()
  const a = await threeFiles(drive)
  const b = await browserWith(drive)
  drive.log = []
  await b.sync.start('Chrome on Windows')
  assert.deepEqual(drive.smallRequests(), [])
  for (const browser of [a, b]) {
    drive.log = []
    await browser.sync.run(true)
    assert.deepEqual(drive.log, ['list'])
  }
})

test('a new spark, a new preview, a deleted spark and undo each write only their own file', async () => {
  const drive = new FakeDrive()
  const a = await threeFiles(drive)
  const [, first] = a.store.doc.sparks
  assert.ok(first?.thumb)
  const old = first.thumb
  drive.log = []
  const [added] = await add(a, ['new'])
  await a.sync.run(false)
  assert.deepEqual(drive.smallRequests(), ['update previews-23.json'])
  assert.equal(drive.small()['previews-23.json']?.[added ?? ''], smallOf('new'))

  const fresh = newThumbId()
  await change(a, (doc) => doc.sparks.forEach((each) => (each.id === first.id ? (each.thumb = fresh) : undefined)), { [fresh]: image('fresh') })
  await a.sync.run(false)
  assert.deepEqual(drive.smallRequests(), ['update previews-0.json'])
  assert.equal(drive.small()['previews-0.json']?.[fresh], smallOf('fresh'))
  assert.equal(drive.small()['previews-0.json']?.[old], undefined)

  await a.store.undo()
  await a.sync.run(false)
  assert.deepEqual(drive.smallRequests(), ['update previews-0.json'])
  assert.equal(drive.small()['previews-0.json']?.[old], smallOf('s1'))

  await change(a, (doc) => (doc.sparks = doc.sparks.filter((each) => each.id !== first.id)))
  await a.sync.run(false)
  assert.deepEqual(drive.smallRequests(), ['update previews-0.json'])
  assert.equal(drive.small()['previews-0.json']?.[old], undefined)
})

test('a change without a preview writes none, and a file without a preview left goes', async () => {
  const drive = new FakeDrive()
  const a = await threeFiles(drive)
  drive.log = []
  await change(a, (doc) => doc.sparks.forEach((each) => (each.title = toLabel(`${each.title} x`))))
  await a.sync.run(false)
  assert.deepEqual(drive.smallRequests(), [])
  await change(a, (doc) => (doc.sparks = doc.sparks.filter((each) => each.id < 23)))
  await a.sync.run(false)
  assert.deepEqual(drive.smallRequests(), ['remove previews-23.json'])
  assert.deepEqual(Object.keys(drive.small()).toSorted(), ['previews-0.json', 'previews-14.json'])
})

test('a cloud from before gets them with the next sync, also one without news', async () => {
  const drive = new FakeDrive()
  const old = await browserWith(drive, null)
  await add(old, named(30))
  await old.sync.start('Firefox on Windows')
  const updated = new Sync(old.store, old.kv, drive, () => 1000, undefined, shrinkFake)
  drive.log = []
  await updated.run(true)
  assert.deepEqual(drive.log, ['list', 'create previews-0.json', 'create previews-14.json', 'create previews-23.json'])
})

test('an older FireDial adds a spark: the next browser to sync puts its preview in, after a new look at the files', async () => {
  const drive = new FakeDrive()
  const a = await threeFiles(drive)
  const older = await browserWith(drive, null)
  await older.sync.start('Chrome on Windows')
  const [thumb] = await add(older, ['theirs'])
  await older.sync.run(false)
  assert.equal(drive.small()['previews-23.json']?.[thumb ?? ''], undefined)
  drive.log = []
  await a.sync.run(true)
  assert.equal(drive.small()['previews-23.json']?.[thumb ?? ''], smallOf('theirs'))
  assert.deepEqual(drive.log.slice(-2), ['list', 'update previews-23.json'])
  assert.deepEqual(drive.smallRequests(), ['update previews-23.json'])
})

test('files another browser wrote while this one was taking its sparks are not written again', async () => {
  const drive = new FakeDrive()
  const a = await threeFiles(drive)
  const files = drive.files.filter((file) => file.name.startsWith('previews-'))
  drive.files = drive.files.filter((file) => !file.name.startsWith('previews-'))
  const b = await browserWith(drive)
  drive.before = (request) => {
    if (request.startsWith('read thumb-') && !drive.files.some((file) => file.name.startsWith('previews-'))) drive.files.push(...files)
  }
  drive.log = []
  await b.sync.start('Chrome on Windows')
  assert.equal(b.store.doc.sparks.length, a.store.doc.sparks.length)
  assert.deepEqual(drive.smallRequests(), [])
})

test('two browsers at once: of two files with one name one is left, and then nobody writes', async () => {
  const drive = new FakeDrive()
  const a = await threeFiles(drive)
  const b = await browserWith(drive)
  await b.sync.start('Chrome on Windows')
  drive.files = drive.files.filter((file) => !file.name.startsWith('previews-'))
  await Promise.all([a.sync.run(true), b.sync.run(true)])
  await a.sync.run(true)
  drive.log = []
  await Promise.all([a.sync.run(true), b.sync.run(true)])
  assert.deepEqual(drive.log, ['list', 'list'])
  assert.deepEqual(
    drive.files
      .map((file) => file.name)
      .filter((name) => name.startsWith('previews-'))
      .toSorted(),
    ['previews-0.json', 'previews-14.json', 'previews-23.json']
  )
})

test('interrupted halfway: the next sync writes only what is missing', async () => {
  const drive = new FakeDrive()
  const warned = quiet()
  let isOff = false
  drive.before = (request) => {
    if (request.endsWith('previews-14.json')) isOff = true
    if (isOff) throw new OfflineError('no')
  }
  const a = await threeFiles(drive)
  assert.deepEqual(drive.smallRequests(), ['create previews-0.json'], 'and no try of the third')
  assert.equal(warned.length, 1)
  const [text, error] = warned[0] ?? []
  assert.equal(text, 'FireDial sync: small previews')
  assert.ok(error instanceof OfflineError)
  drive.before = () => undefined
  await a.sync.run(true)
  assert.deepEqual(drive.smallRequests(), ['create previews-14.json', 'create previews-23.json'])
})

test('trouble with them shows nowhere: the sync is done, and the next one repairs', async () => {
  for (const [failure, tries] of [
    [new OfflineError('no'), 1],
    [new SignInError('ran out'), 1],
    [new Error('403'), 3] // of that file alone, perhaps: the others are tried
  ] as const) {
    const drive = new FakeDrive()
    const warned = quiet()
    drive.before = (request) => {
      if (request.includes('previews-')) throw failure
    }
    const a = await threeFiles(drive)
    const state = await a.sync.state()
    assert.equal(state.status, 'ok')
    assert.equal(state.version, 1)
    assert.equal(state.problem, '')
    assert.equal(warned.length, tries)
    await a.sync.run(false)
    assert.equal(warned.length, tries, 'not before the next sync')
    drive.before = () => undefined
    await a.sync.run(true)
    assert.equal(Object.keys(drive.small()).length, 3)
  }
})

test('the sync is done before the first small file, and shows no progress for them', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a, named(3))
  const seen: unknown[] = []
  drive.before = (request) => {
    if (request.includes('previews-')) seen.push(a.kv.data.get('sync'), a.kv.data.has('syncProgress'))
  }
  await a.sync.start('Firefox on Windows')
  assert.equal(seen.length, 2)
  assert.equal(z.object({ status: z.string() }).parse(seen[0]).status, 'ok')
  assert.equal(seen[1], false)
})

test('an image that cannot be shrunk, is none or is missing here is left out, and not tried again', async () => {
  const drive = new FakeDrive()
  const asked: string[] = []
  const a = await browserWith(drive, (src) => {
    asked.push(src)
    return shrinkFake(src)
  })
  const sources = [image('good'), 'data:image/svg+xml,<svg/>', 'data:text/html,<p>', '']
  const thumbs = await add(a, named(4), (name) => sources[Number(name.slice(1))] ?? '')
  a.kv.data.delete(thumbKey(thumbs[3] ?? ThumbId.parse('?')))
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(drive.small(), { 'previews-0.json': { [thumbs[0] ?? '']: smallOf('good') } })
  assert.deepEqual(asked.toSorted(), sources.slice(0, 2).toSorted(), 'only images are looked at')
  drive.log = []
  await a.sync.run(true)
  assert.deepEqual(drive.log, ['list'])
})

test('nothing but images that cannot be shrunk: an empty file says so', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a, ['a'], () => 'data:image/svg+xml,<svg/>')
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(drive.small(), { 'previews-0.json': {} })
})

test('a sync asked for meanwhile goes first; what is left follows it', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a, named(30))
  let next: Promise<void> | undefined
  drive.before = (request) => {
    if (request === 'create previews-0.json') next = a.sync.run(true)
  }
  await a.sync.start('Firefox on Windows')
  assert.deepEqual(drive.smallRequests(), ['create previews-0.json'])
  await next
  assert.deepEqual(drive.log, ['list', 'create previews-14.json', 'create previews-23.json'])
})

test('a push with nothing to push in between: what is left is written all the same, without a list', async () => {
  const drive = new FakeDrive()
  const a = await browserWith(drive)
  await add(a, named(30))
  let next: Promise<void> | undefined
  drive.before = (request) => {
    if (request === 'create previews-0.json') next = a.sync.run(false)
  }
  await a.sync.start('Firefox on Windows')
  drive.log = []
  await next
  assert.deepEqual(drive.log, ['create previews-14.json', 'create previews-23.json'])
})

test('a sync in between that fails leaves the rest to the next one', async () => {
  const drive = new FakeDrive()
  quiet()
  const a = await browserWith(drive)
  await add(a, named(30))
  let next: Promise<void> | undefined
  drive.before = (request) => {
    if (request === 'create previews-0.json') next = a.sync.run(true)
    else if (request === 'list' && next) throw new OfflineError('no')
  }
  await a.sync.start('Firefox on Windows')
  await next
  assert.equal(await statusOf(a), 'offline')
  drive.log = []
  await a.sync.run(false)
  assert.deepEqual(drive.log, [])
  drive.before = () => undefined
  await a.sync.run(true)
  assert.deepEqual(drive.log, ['list', 'create previews-14.json', 'create previews-23.json'])
})

test('Delete from the cloud and Stop sync halfway: nothing is written any more', async () => {
  for (const end of ['delete', 'stop'] as const) {
    const drive = new FakeDrive()
    const a = await browserWith(drive)
    await add(a, named(30))
    let ended: Promise<void> | undefined
    drive.before = (request) => {
      if (request === 'create previews-0.json') ended = end === 'delete' ? a.sync.deleteFromDrive() : a.sync.stop()
    }
    await a.sync.start('Firefox on Windows')
    drive.log = []
    await ended
    await a.sync.run(true)
    await a.sync.run(false)
    assert.deepEqual(
      drive.log.filter((each) => !each.startsWith('remove') && each !== 'list'),
      [],
      end
    )
    assert.equal(drive.files.length === 0, end === 'delete')
    assert.equal(await statusOf(a), 'off')
  }
})

test('the first sync asks which sparks to keep: no small files before the answer, then those of the side kept', async () => {
  for (const side of ['drive', 'local'] as const) {
    const drive = new FakeDrive()
    const older = await browserWith(drive, null)
    const [theirs] = await add(older, ['theirs'])
    await older.sync.start('Firefox on Windows')
    const b = await browserWith(drive)
    const [mine] = await add(b, ['mine'])
    await b.sync.start('Chrome on Windows')
    assert.equal(await statusOf(b), 'choose')
    await b.sync.run(true)
    assert.deepEqual(drive.small(), {})
    await b.sync.choose(side)
    assert.equal(await statusOf(b), 'ok')
    const [thumb, name] = side === 'drive' ? [theirs, 'theirs'] : [mine, 'mine']
    assert.deepEqual(drive.small(), { [`previews-${firstId(b)}.json`]: { [thumb ?? '']: smallOf(name) } })
  }
})
