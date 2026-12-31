// Nothing FireDial keeps may be forgotten in a backup, in Drive and OneDrive, in undo or in the
// bookmarks. Every field is changed on its own and has to arrive, and every storage key is listed
// with where it goes. A new field or key fails here until it's carried, or left out on purpose.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

import { exportParts, parseBackup } from './backup.ts'
import { BookmarkSync } from './bookmarks.ts'
import type { TreeNode } from './bookmark-data.ts'
import type { BookmarkApi } from './bookmarks.ts'
import { firefoxBookmarks } from './browser/firefox.ts'
import { addIcons, readIcons } from './icons.ts'
import {
  allocSpark,
  allocView,
  canonicalize,
  defaultPrefs,
  emptyDoc,
  LabelName,
  SparkId,
  sparkSchema,
  SparkUrl,
  ThumbId,
  toLabel,
  viewSchema
} from './model.ts'
import type { Doc, Prefs, Spark, View } from './model.ts'
import { addChecks, readChecks } from './offline.ts'
import { docItems, Store } from './store.ts'
import type { KeyValue } from './store.ts'
import { FakeCloud } from './sync/fakecloud.ts'
import { Sync } from './sync.ts'

// What each field is changed to: anything but its value in base().
const VIEW: Required<Omit<View, 'id' | 'kind'>> = {
  title: LabelName.parse('Trip'),
  sort: 'date',
  order: [SparkId.parse(1), SparkId.parse(0)],
  rule: { all: true, include: [LabelName.parse('Work')], exclude: [LabelName.parse('Home')], words: ['rome'], order: ['text rome', 'label home', 'label work'] }
}
const SPARK: Required<Omit<Spark, 'id'>> = {
  title: toLabel('Changed'),
  url: SparkUrl.parse('https://changed.example/'),
  thumb: ThumbId.parse('00000000-0000-4000-8000-000000000001'),
  labels: [LabelName.parse('Work')]
}
const PREFS: Required<Prefs> = {
  columns: 3,
  density: 1,
  groupWidth: 400,
  theme: 'dark',
  color: 'teal',
  customColor: '#12ab3f',
  showTitle: false,
  showIcons: true,
  showCounts: false,
  layout: 'list',
  showLabels: false,
  showAll: false,
  showDuplicates: false,
  showEmpty: false,
  showOffline: false,
  showUnlabeled: false,
  subtleAccent: true,
  builtInIcons: true,
  viewSort: 'date',
  labelListSort: 'date',
  labelSort: 'address',
  labelColor: 'solid',
  mergeDuplicates: false
}
// The doc's own fields. null: covered above, or a next id, which never goes back.
const DOC: Readonly<Record<keyof Doc, unknown>> = {
  views: null,
  sparks: null,
  labels: [LabelName.parse('Kept')],
  arranged: [LabelName.parse('Kept')],
  prefs: null,
  nextViewId: null,
  nextSparkId: null
}

// Fields that can't change on their own.
const FIXED = { view: ['id', 'kind'], spark: ['id'] }

// What the bookmarks leave out, and why.
const NOT_IN_BOOKMARKS: Readonly<Record<string, string>> = {
  'spark thumb': 'an image is too big for a bookmark',
  ...Object.fromEntries(Object.keys(PREFS).map((name) => [`setting ${name}`, 'each browser has its own settings']))
}

type Place = 'backup' | 'cloud' | 'bookmarks'

// Every key in the browser's storage: those carried elsewhere …
const CARRIED: Readonly<Record<string, readonly Place[]>> = {
  views: ['backup', 'cloud', 'bookmarks'],
  sparks: ['backup', 'cloud', 'bookmarks'],
  labels: ['backup', 'cloud', 'bookmarks'],
  arranged: ['backup', 'cloud', 'bookmarks'],
  prefs: ['backup', 'cloud'],
  nextIds: ['cloud'],
  'thumb:*': ['backup', 'cloud'],
  'icon:*': ['backup', 'cloud'],
  'check:*': ['backup', 'cloud']
}
// … and those that stay in this browser, and why.
const HERE_ONLY: Readonly<Record<string, string>> = {
  schema: 'how the storage is laid out',
  rev: 'counts the changes made here',
  history: 'undo goes back over what happened here',
  'step:*': 'undo goes back over what happened here',
  thumbIndex: 'lists the thumb keys',
  thumbFills: 'worked out from the previews',
  activeView: 'the view last shown here',
  side: 'which list the sidebar shows here',
  listScroll: 'how far its lists are scrolled here',
  reveal: 'the spark to point out once',
  cleanedAt: 'when unused previews were last removed',
  nudged: 'the lists scrolled here, which need no hint any more',
  bookmarkMap: "this browser's bookmark ids",
  syncedRev: 'how far the bookmarks are',
  bookmarkBase: 'how far the bookmarks are',
  sync: 'whether and how this browser syncs',
  syncBase: 'how far the sync is',
  syncEdits: 'what changed here since the last sync',
  syncLink: 'how far the sync is',
  syncAll: 'how far the sync is',
  syncNew: 'how far the sync is',
  syncVersions: 'who wrote the earlier versions of state.json',
  syncServed: 'how far state.json is',
  syncKept: 'whether the backup before the new sync was made',
  syncIcons: 'how far the sync is',
  syncChecks: 'how far the sync is',
  syncProgress: 'only while syncing',
  syncToken: 'the sign-in',
  firedialTheme: 'a copy of the settings for the first paint',
  firedialFrame: 'a copy of the settings for the first paint',
  'firedial:tour': 'what the tour leaves to the page after it, in the tab alone'
}

const IMAGE = 'data:image/png;base64,AAAA'

type Storage = KeyValue & { data: Map<string, unknown> }

function memory(): Storage {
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
    onChanged() {
      // one tab only
    }
  }
}

// Bookmarks as Firefox Sync has them in every browser.
class MemoryBookmarks implements BookmarkApi {
  private readonly nodes = new Map<string, TreeNode & { children: TreeNode[] }>()
  private readonly top = this.add('root________', { title: '' })

  constructor() {
    this.top.children.push(this.add('unfiled_____', { title: 'Other Bookmarks' }))
  }

  private add(id: string, details: { title: string; url?: string }): TreeNode & { children: TreeNode[] } {
    const node = { ...details, id, type: details.url === undefined ? 'folder' : 'bookmark', children: [] }
    this.nodes.set(id, node)
    return node
  }
  private node(id: string): TreeNode & { children: TreeNode[] } {
    return this.nodes.get(id) ?? assert.fail(`no bookmark ${id}`)
  }
  private detach(id: string): void {
    for (const parent of this.nodes.values()) parent.children = parent.children.filter((child) => child.id !== id)
  }

  getTree(): Promise<TreeNode[]> {
    return Promise.resolve([structuredClone(this.top)])
  }
  getChildren(id: string): Promise<TreeNode[]> {
    return Promise.resolve(structuredClone(this.node(id).children))
  }
  getSubTree(id: string): Promise<TreeNode[]> {
    return Promise.resolve([structuredClone(this.node(id))])
  }
  create({ parentId, ...details }: { parentId: string; title: string; url?: string }): Promise<{ id: string }> {
    const node = this.add(`b${this.nodes.size}`, details)
    this.node(parentId).children.push(node)
    return Promise.resolve({ id: node.id })
  }
  update(id: string, changes: { title?: string; url?: string }): Promise<unknown> {
    return Promise.resolve(Object.assign(this.node(id), changes))
  }
  move(id: string, { parentId, index }: { parentId: string; index: number }): Promise<unknown> {
    this.detach(id)
    return Promise.resolve(this.node(parentId).children.splice(index, 0, this.node(id)))
  }
  remove(id: string): Promise<void> {
    this.detach(id)
    return Promise.resolve()
  }
  removeTree(id: string): Promise<void> {
    return this.remove(id)
  }
}

interface Device {
  kv: Storage
  store: Store
}

// The store as a new tab reads it.
async function open(kv: Storage): Promise<Device> {
  const store = new Store(
    kv,
    (task) => task(),
    () => Promise.resolve(1)
  )
  await store.load()
  return { kv, store }
}

async function become(store: Store, doc: Doc): Promise<void> {
  const thumbs = Object.fromEntries(doc.sparks.flatMap((spark) => (spark.thumb ? [[spark.thumb, IMAGE]] : [])))
  await store.commit(
    (current) => {
      Object.assign(current, structuredClone(doc))
      return undefined
    },
    { thumbs }
  )
}

async function device(doc: Doc): Promise<Device> {
  const made = await open(memory())
  await become(made.store, doc)
  return made
}

function base(): Doc {
  const doc = emptyDoc()
  allocView(doc, LabelName.parse('Plain'))
  for (const name of ['a', 'b'])
    allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: null, labels: [LabelName.parse('Plain')] })
  canonicalize(doc)
  return doc
}

const viewIn = (doc: Doc): View => doc.views.find((view) => view.kind === 'normal') ?? assert.fail('no view')
const sparkIn = (doc: Doc): Spark => doc.sparks[0] ?? assert.fail('no spark')

interface Change {
  what: string
  before: Doc
  after: Doc
  value: (device: Device) => Promise<unknown> // the field there, without ids: they may differ
}

function change(kind: string, field: string, value: unknown, target: (doc: Doc) => object): Change {
  const after = base()
  Object.assign(target(after), { [field]: structuredClone(value) })
  canonicalize(after)
  return {
    what: `${kind} ${field}`,
    before: base(),
    after,
    async value({ store }) {
      const { doc } = store
      if (kind === 'view' && field === 'order') return viewIn(doc).order.map((id) => doc.sparks.findIndex((spark) => spark.id === id))
      const { thumb } = sparkIn(doc)
      if (kind === 'spark' && field === 'thumb') return thumb && (await store.thumbs([thumb])).get(thumb)
      return Object.entries<unknown>({ ...target(doc) }).find(([name]) => name === field)?.[1]
    }
  }
}

const CHANGES: readonly Change[] = [
  ...Object.entries(VIEW).map(([field, value]) => change('view', field, value, viewIn)),
  ...Object.entries(SPARK).map(([field, value]) => change('spark', field, value, sparkIn)),
  ...Object.entries(PREFS).map(([field, value]) => change('setting', field, value, (doc) => doc.prefs)),
  ...Object.entries(DOC).flatMap(([field, value]) => (value === null ? [] : change('doc', field, value, (doc) => doc)))
]

async function restore(from: Device, to: Device): Promise<void> {
  const { doc } = from.store
  const [icons, checks] = [await readIcons(from.kv, ['https://a.example']), await readChecks(from.kv, ['https://a.example/'])]
  const images = await from.store.thumbs(doc.sparks.flatMap((spark) => spark.thumb ?? []))
  const backup = parseBackup(JSON.parse(exportParts(doc, images, icons, checks).join('')))
  await to.store.replaceAll(backup)
  await addIcons(to.kv, backup.icons)
  await addChecks(to.kv, backup.checks)
}

// Two browsers with the same sparks, in sync through one Drive.
async function pair(doc: Doc): Promise<{ here: Device; there: Device; syncHere: Sync; syncThere: Sync }> {
  const drive = new FakeCloud({ now: Date.now })
  const [here, there] = [await device(doc), await open(memory())]
  const [syncHere, syncThere] = [new Sync(here.store, here.kv, drive), new Sync(there.store, there.kv, drive)]
  await syncHere.start('Here')
  await syncThere.start('There')
  return { here, there, syncHere, syncThere }
}

// The doc with the ids this browser's sparks and views have, by place: sync gave them new ones when it started.
function withIdsOf(doc: Doc, here: Doc): Doc {
  const copy = structuredClone(doc)
  const sparks = new Map(copy.sparks.map(({ id }, at) => [id, here.sparks[at]?.id ?? id]))
  const views = new Map(copy.views.map(({ id }, at) => [id, here.views[at]?.id ?? id]))
  copy.sparks = copy.sparks.map((spark) => ({ ...spark, id: sparks.get(spark.id) ?? spark.id }))
  copy.views = copy.views.map((view) => ({ ...view, id: views.get(view.id) ?? view.id, order: view.order.map((id) => sparks.get(id) ?? id) }))
  return { ...copy, nextSparkId: here.nextSparkId, nextViewId: here.nextViewId }
}

// Each way a change takes: the browser where it has to arrive.
const WAYS: Readonly<Record<string, (change: Change) => Promise<Device>>> = {
  async 'a backup'({ before, after }) {
    const to = await device(before)
    await restore(await device(after), to)
    return to
  },

  async 'Drive and OneDrive'({ before, after }) {
    const { here, there, syncHere, syncThere } = await pair(before)
    await become(here.store, withIdsOf(after, here.store.doc))
    await syncHere.run(false)
    await syncThere.run(true)
    return there
  },

  async 'Drive and OneDrive, changed by both browsers'({ before, after }) {
    const { here, there, syncHere, syncThere } = await pair(before)
    await there.store.commit((doc) => {
      Object.assign(doc.sparks[1] ?? assert.fail(), { title: 'Theirs' })
      return undefined
    })
    await syncThere.run(false)
    await become(here.store, withIdsOf(after, here.store.doc))
    await syncHere.run(true)
    assert.equal(here.store.doc.sparks[1]?.title, 'Theirs')
    await syncThere.run(true)
    return there
  },

  async 'undo and redo'({ before, after, value }) {
    const { kv, store } = await device(before)
    const old = await value({ kv, store })
    await become(store, after)
    const next = await open(kv)
    await next.store.undo()
    assert.deepEqual(await value(await open(kv)), old, 'undone')
    await next.store.redo()
    return next
  }
}

async function throughBookmarks({ before, after }: Change): Promise<Device> {
  const api = new MemoryBookmarks()
  const [here, there] = [await device(before), await open(memory())]
  const syncs = [here, there].map(({ store, kv }) => new BookmarkSync(store, kv, api, firefoxBookmarks()))
  for (const sync of syncs) await sync.start()
  await become(here.store, after)
  for (const sync of syncs) await sync.start()
  return there
}

// The fields that don't arrive as wanted: changed, or as they were.
async function lost(way: (change: Change) => Promise<Device>, stays: (what: string) => boolean = () => false): Promise<string[]> {
  const result: string[] = []
  for (const each of CHANGES) {
    const wanted = await each.value(await device(stays(each.what) ? each.before : each.after))
    try {
      assert.deepEqual(await each.value(await open((await way(each)).kv)), wanted)
    } catch {
      result.push(each.what)
    }
  }
  return result
}

test('every field is listed here', () => {
  const sorted = (names: readonly string[]): string[] => names.toSorted()
  assert.deepEqual(sorted([...FIXED.view, ...Object.keys(VIEW)]), sorted(Object.keys(viewSchema().shape)))
  assert.deepEqual(sorted([...FIXED.spark, ...Object.keys(SPARK)]), sorted(Object.keys(sparkSchema().shape)))
  assert.deepEqual(sorted(Object.keys(PREFS)), sorted(Object.keys(defaultPrefs())))
  assert.deepEqual(
    Object.keys(emptyDoc()).filter((name) => !(name in DOC)),
    []
  )
})

test('every change is one', async () => {
  for (const { what, before, after, value } of CHANGES) assert.notDeepEqual(await value(await device(after)), await value(await device(before)), what)
})

for (const [name, way] of Object.entries(WAYS)) {
  test(`every field goes through ${name}`, async () => {
    assert.deepEqual(await lost(way), [])
  })
}

test('every field goes through the bookmarks, but for those left out on purpose', async () => {
  assert.deepEqual(await lost(throughBookmarks, (what) => what in NOT_IN_BOOKMARKS), [])
})

// The keys the source writes, read from its text. A key it can't tell comes back as the code that
// makes it, so it fails too.
function keysWritten(): string[] {
  const dir = import.meta.dirname
  const sources = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .filter((file) => !/(fakecloud|testing|olderfiredial)\.ts$/.test(file)) // only the tests use these
    .filter((file) => !file.startsWith('mobile')) // the phone page keeps its own copy, on the phone
    .map((file) => readFileSync(join(dir, file), 'utf8').replace(/(^|\s)\/\/.*$/gm, ''))
  const all = sources.join('\n')
  const stores = [...new Set([...all.matchAll(/(\w+)\??: KeyValue\b/g)].map(([, name]) => name)), 'localStorage', 'sessionStorage', 'local', 'session']
  const write = new RegExp(`\\b(?:${stores.join('|')})\\.(?:set|setItem)\\(`, 'g')
  return [
    ...new Set(sources.flatMap((text) => [...text.matchAll(write)].flatMap((found) => keysOf(first(text.slice(found.index + found[0].length)), text, all))))
  ]
}

// The text up to the first separator outside brackets and quotes, or to the bracket that closes it.
function first(text: string, separator = ','): string {
  let depth = 0
  let quote = ''
  for (let at = 0; at < text.length; at++) {
    const char = text.charAt(at)
    if (quote) {
      if (char === '\\') at++
      else if (char === quote) quote = ''
    } else if (!depth && text.startsWith(separator, at)) return text.slice(0, at).trim()
    else if (/['"`]/.test(char)) quote = char
    else if (/[([{]/.test(char)) depth++
    else if (/[)\]}]/.test(char) && --depth < 0) return text.slice(0, at).trim()
  }
  return text.trim()
}

function split(text: string): string[] {
  const parts: string[] = []
  for (let rest = text; rest.trim(); rest = rest.slice(rest.indexOf(parts.at(-1) ?? '') + (parts.at(-1) ?? '').length).replace(/^\s*,/, ''))
    parts.push(first(rest))
  return parts.filter(Boolean)
}

// The keys an expression stands for: file is the text around it, all that of every file.
function keysOf(code: string, file: string, all: string): string[] {
  const again = (part: string): string[] => keysOf(part, file, all)
  const lookUp = (pattern: string): string | undefined => (new RegExp(pattern).exec(file) ?? new RegExp(pattern).exec(all))?.[1]
  if (/^'[^']*'$/.test(code)) return [code.slice(1, -1)]
  if (code.startsWith('`')) {
    // Up to the first part that differs from key to key; a prefix() is always the same.
    const text = code.slice(1, -1).replace(/\$\{(\w+)\(\)\}/g, (_, name: string) => lookUp(`function ${name}\\(\\)[^{]*\\{\\s*return '([^']*)'`) ?? '')
    return [text.replace(/\$\{.*$/s, '*')]
  }
  if (code.startsWith('(') && code.endsWith(')')) return again(code.slice(1, -1))
  const both = first(code, ' && ')
  if (both !== code) return again(code.slice(both.length + 4))
  // What a commit of sync brings along: whatever its callers hand over.
  if (code === 'fromSync') return [...all.matchAll(/fromSync: (?=\w+\()/g)].flatMap((found) => again(first(all.slice(found.index + found[0].length))))
  const condition = first(code, ' ? ')
  if (condition !== code) {
    const yes = first(code.slice(condition.length + 3), ' : ')
    return [yes, code.slice(code.indexOf(yes, condition.length) + yes.length + 3)].flatMap(again)
  }
  if (code.startsWith('{')) {
    return split(code.slice(1, -1)).flatMap((entry) => {
      if (entry.startsWith('...')) return again(entry.slice(3))
      if (entry.startsWith('[')) return again(first(entry.slice(1), ']'))
      return [first(entry, ':')]
    })
  }
  if (/^(docItems|changedItems)\(/.test(code)) return Object.keys(docItems(emptyDoc()))
  if (code.startsWith('Object.fromEntries(known.map(')) return again('stepKey(at)') // the undo steps, under their own keys
  const paired = /^Object\.fromEntries\(.*=> \[(.*)/s.exec(code)?.[1]
  if (paired) return again(first(paired))
  const called = /^(\w+)\(/.exec(code)?.[1]
  const made = called && lookUp(`function ${called}\\([^)]*\\)[^{]*\\{\\s*return (\`[^\`]*\`|'[^']*')\\s*\\}`)
  if (made) return again(made)
  const returned = called && lookUp(`function ${called}\\([^)]*\\)[^{]*\\{\\s*return (.*)`)
  if (returned) return again(returned.trim())
  if (/^\w+$/.test(code)) {
    const constant = lookUp(`const ${code} = ('[^']*')`)
    if (constant) return again(constant)
    const pairs = lookUp(`const ${code} = (Object\\.fromEntries\\(.*)`)
    if (pairs) return again(pairs.trim())
    // An object filled step by step.
    const start = [...file.matchAll(new RegExp(`const ${code}\\b[^=\\n]*= (?=\\{)`, 'g'))].map((found) =>
      first(file.slice(found.index + found[0].length), '\n')
    )
    const added = [...file.matchAll(new RegExp(`\\b${code}\\[(?=.*\\] = )`, 'g'))].map((found) => first(file.slice(found.index + found[0].length)))
    const keys = [...start, ...added].flatMap(again)
    if (keys.length) return keys
  }
  return [code]
}

// Not on the code Stryker has rewritten.
test.skipIf(process.env['STRYKER_MUTATOR_WORKER'] !== undefined)('every storage key is listed with where it goes', () => {
  assert.deepEqual(keysWritten().toSorted(), [...Object.keys(CARRIED), ...Object.keys(HERE_ONLY)].toSorted())
})

test('what a backup and Drive carry arrives in the storage', async () => {
  const from = await device({ ...base(), sparks: [{ ...sparkIn(base()), thumb: SPARK.thumb }] })
  await from.kv.set({ 'icon:https://a.example': { src: IMAGE, at: 1 }, 'check:https://a.example/': { at: 1, offline: true } })
  const missing = ({ kv }: Device, place: Place): string[] =>
    Object.keys(CARRIED).filter(
      (key) => CARRIED[key]?.includes(place) && ![...kv.data.keys()].some((name) => name === key || (key.endsWith('*') && name.startsWith(key.slice(0, -1))))
    )

  const restored = await open(memory())
  await restore(from, restored)
  assert.deepEqual(missing(restored, 'backup'), [], 'backup')

  const drive = new FakeCloud({ now: Date.now })
  const synced = await open(memory())
  await new Sync(from.store, from.kv, drive).start('Here')
  await new Sync(synced.store, synced.kv, drive).start('There')
  assert.deepEqual(missing(synced, 'cloud'), [], 'Drive')
})
