// Everything the user sees is kept: in the storage, a backup, sync, the bookmarks, undo and redo.
// The fields come from the schemas and the defaults, so a new one fails here until full() uses it.
// Each round trip compares a picture of all there is, field by field, with no list of what to look at.
// FIREDIAL_RUNS=5000 looks for longer, FIREDIAL_FROM=880 FIREDIAL_RUNS=881 repeats one that failed.

import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as z from 'zod/mini'

import { exportParts, parseBackup } from './backup.ts'
import { readLabelData, readViewData } from './bookmark-data.ts'
import type { TreeNode } from './bookmark-data.ts'
import { BookmarkSync } from './bookmarks.ts'
import type { BookmarkApi } from './bookmarks.ts'
import { firefoxBookmarks } from './browser/firefox.ts'
import { addIcons, readIcons, sitesOf } from './icons.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  canonicalize,
  chipOrder,
  defaultPrefs,
  deleteLabels,
  deleteView,
  emptyDoc,
  joinLabels,
  joinViews,
  keepingLabels,
  LabelName,
  mergeSparks,
  moveInView,
  moveViews,
  newThumbId,
  normalizePrefs,
  removeLabels,
  renameLabel,
  renameView,
  filterFor,
  shows,
  SparkId,
  sparkSchema,
  SparkUrl,
  toLabel,
  viewSchema
} from './model.ts'
import type { Doc, LabelSort, Prefs, Filter, Sort, Spark, ThumbId, View, ViewSort } from './model.ts'
import { addChecks, readChecks } from './offline.ts'
import type { Check } from './offline.ts'
import { docItems, Store } from './store.ts'
import type { KeyValue } from './store.ts'
import { FakeCloud } from './sync/fakecloud.ts'
import { Sync } from './sync.ts'

const RUNS = Number(process.env['FIREDIAL_RUNS'] ?? 300)
const FROM = Number(process.env['FIREDIAL_FROM'] ?? 0)
const SYNC_STEP = 4 // a sync takes the longest: every fourth document

const name = (text: string): LabelName => LabelName.parse(text)
const names = (...texts: string[]): LabelName[] => texts.map(name)
const image = (text: string): string => `data:image/png;base64,${text}`

// ---- The fields, as the schemas have them

function shapeOf(schema: z.core.$ZodType): Readonly<Record<string, z.core.$ZodType>> | null {
  if (schema instanceof z.ZodMiniObject) return schema.shape
  if (schema instanceof z.ZodMiniCatch || schema instanceof z.ZodMiniOptional || schema instanceof z.ZodMiniNullable) return shapeOf(schema.def.innerType)
  if (schema instanceof z.ZodMiniPipe) return shapeOf(schema.def.in) ?? shapeOf(schema.def.out)
  return null
}

function fieldsOf(schema: z.core.$ZodType, path: string): string[] {
  const shape = shapeOf(schema)
  return shape ? Object.entries(shape).flatMap(([key, each]) => fieldsOf(each, `${path}.${key}`)) : [path]
}

const VIEW_FIELDS = fieldsOf(viewSchema(), 'view')
const SPARK_FIELDS = fieldsOf(sparkSchema(), 'spark')
const SETTINGS = Object.keys(defaultPrefs()).map((key) => `setting.${key}`)
const LISTS = Object.keys(emptyDoc()).filter((key) => !['views', 'sparks', 'prefs', 'nextViewId', 'nextSparkId'].includes(key)) // the rest of the doc

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const valueOf = (item: object, key: string): unknown => Object.entries<unknown>({ ...item }).find(([each]) => each === key)?.[1]

// { filter: { all } } as filter.all
function flat(value: unknown, path: string): [string, unknown][] {
  return isRecord(value) ? Object.entries(value).flatMap(([key, each]) => flat(each, `${path}.${key}`)) : [[path, value]]
}

// ---- A document with everything

const PREFS: Required<Prefs> = {
  columns: 7,
  density: 5,
  groupWidth: 333,
  theme: 'dark',
  color: 'custom',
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
  viewSort: 'date',
  labelListSort: 'date',
  labelSort: 'address',
  labelColor: 'colorful',
  mergeDuplicates: false
}

interface Sample {
  doc: Doc
  images: Map<ThumbId, string>
  icons: Map<string, string>
  checks: Map<string, Check>
}

// merge: the one setting that differs from its default for some, and from what a file without it
// means for others. With it there are no two sparks of one address.
function full(merge: boolean): Sample {
  const doc = emptyDoc()
  const images = new Map<ThumbId, string>()
  const spark = (title: string, url: string, src: string, ...labels: string[]): Spark => {
    const thumb = src ? newThumbId() : null
    if (thumb) images.set(thumb, image(src))
    return allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(url), thumb, labels: names(...labels) })
  }
  const [a, b, c, d] = [
    spark('Rome', 'https://a.example/', 'AAAA', 'Work', '+'),
    spark('', 'https://b.example/x?y=1#z', 'BBBB', '-', 'a;b'),
    spark('Rome', merge ? 'https://c.example/' : 'https://a.example/', 'AAAA', '🔥'), // the same image twice
    spark('Copied', 'about:config', '')
  ]
  doc.sparks = [c, a, d, b]
  const view = (title: string, sort: Sort, rule: Partial<Filter>, order: readonly Spark[]): View => {
    const made = allocView(doc, title)
    made.rule = { all: false, include: [], exclude: [], words: [], order: [], ...rule }
    return Object.assign(made, { sort, order: order.map(({ id }) => id) })
  }
  const work = view(
    'Work',
    'manual',
    { all: true, include: names('Work', '+'), exclude: names('-'), words: ['rome'], order: ['text rome', 'label -', 'label +', 'label work'], strict: true },
    [a]
  )
  const twice = view('Work', 'date', { include: names('🔥'), words: ['example'], strict: true }, [b, a, c]) // called the same
  const loose = view('+', 'address', { all: true, include: names('Work', '🔥') }, [a]) // a filter from before strict
  const none = view('Nothing', 'name', { strict: true }, []) // no filter
  doc.views = [none, twice, ...doc.views.filter(({ kind }) => kind === 'all'), loose, work]
  const all = doc.views.find(({ kind }) => kind === 'all') ?? assert.fail()
  all.sort = 'manual'
  doc.labels = names('Kept', '日本', 'a "b"')
  doc.arranged = names('a "b"', 'Kept')
  doc.prefs = { ...PREFS, mergeDuplicates: merge }
  canonicalize(doc)
  const icons = new Map([['https://a.example', image('ICON')]])
  const checks = new Map([
    ['https://a.example/', { at: 5, offline: true }],
    ['https://b.example/x?y=1#z', { at: 7, offline: false }]
  ])
  return { doc, images, icons, checks }
}

test('the document has every field, with a value of its own', () => {
  const docs = [full(false).doc, full(true).doc]
  const bare = { view: viewSchema().parse({ id: 0 }), spark: sparkSchema().parse({ id: 0, url: 'https://bare.example/' }) }
  const differs = (path: string, values: readonly unknown[], fallback: unknown): string[] =>
    values.some((value) => value !== undefined && JSON.stringify(value) !== JSON.stringify(fallback)) ? [] : [path]
  const valueIn = (item: unknown, kind: string, path: string): unknown => new Map(flat(item, kind)).get(path)
  const missing = [
    ...VIEW_FIELDS.flatMap((path) =>
      differs(
        path,
        docs.flatMap(({ views }) => views.map((view) => valueIn(view, 'view', path))),
        valueIn(bare.view, 'view', path)
      )
    ),
    ...SPARK_FIELDS.flatMap((path) =>
      differs(
        path,
        docs.flatMap(({ sparks }) => sparks.map((spark) => valueIn(spark, 'spark', path))),
        valueIn(bare.spark, 'spark', path)
      )
    ),
    // A setting that gets lost becomes the default, or what one missing in a file means.
    ...[defaultPrefs(), normalizePrefs({})].flatMap((fallback) =>
      SETTINGS.flatMap((path) =>
        differs(
          path,
          docs.map(({ prefs }) => valueIn(prefs, 'setting', path)),
          valueIn(fallback, 'setting', path)
        )
      )
    ),
    ...LISTS.flatMap((key) =>
      differs(
        key,
        docs.map((doc) => valueOf(doc, key)),
        valueOf(emptyDoc(), key)
      )
    )
  ]
  assert.deepEqual(missing, [])
  assert.ok(VIEW_FIELDS.includes('view.rule.strict'), 'the fields of a rule are found')
})

// ---- A picture of all there is

type Picture = Map<string, unknown>

// Ids may differ from browser to browser, but not which is older: they are places by age here.
function pictureOf({ doc, images, icons, checks }: Sample): Picture {
  const places = (items: readonly { id: number }[]): Map<number, number> =>
    new Map(
      items
        .map(({ id }) => id)
        .sort((a, b) => a - b)
        .map((id, at) => [id, at])
    )
  const [sparks, views] = [places(doc.sparks), places(doc.views)]
  const { views: _views, sparks: _sparks, prefs, nextViewId: _view, nextSparkId: _spark, ...lists } = doc
  return new Map<string, unknown>([
    ['how many', [doc.views.length, doc.sparks.length]],
    ...doc.sparks.flatMap((spark, at) =>
      flat({ ...spark, id: sparks.get(spark.id), thumb: spark.thumb && (images.get(spark.thumb) ?? 'no image') }, `spark ${at}`)
    ),
    ...doc.views.flatMap((view, at) => flat({ ...view, id: views.get(view.id), order: view.order.map((id) => sparks.get(id)) }, `view ${at}`)),
    ...doc.views.map((view, at): [string, unknown] => [`view ${at} chips`, chipOrder(view.rule)]),
    ...flat(prefs, 'setting'),
    ...Object.entries(lists),
    ...[...icons].map(([site, src]): [string, unknown] => [`icon ${site}`, src]),
    ...[...checks].map(([url, check]): [string, unknown] => [`check ${url}`, check])
  ])
}

function changes(before: Picture, after: Picture, isLeftOut: (key: string) => boolean = () => false): string[] {
  const show = (value: unknown): string => (value === undefined ? 'nothing' : JSON.stringify(value))
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((key) => !isLeftOut(key) && show(before.get(key)) !== show(after.get(key)))
    .map((key) => `${key}: ${show(before.get(key))} -> ${show(after.get(key))}`)
}

function assertKept(after: Picture, before: Picture, where: string, isLeftOut?: (key: string) => boolean): void {
  assert.deepEqual(changes(before, after, isLeftOut), [], where)
}

// Through sync the labels of a spark and the lists of a filter come in an order of their own: they show sorted, and a
// filter's chips in the order the picture holds as `chips`, so rule.order may say it through the lists instead.
function assertSynced(after: Picture, before: Picture, where: string): void {
  const sorted = (picture: Picture): Picture =>
    new Map(
      [...picture].map(([key, value]) => [
        key,
        /^(spark \d+\.labels|view \d+\.rule\.(include|exclude|words))$/.test(key) && Array.isArray(value) ? value.map(String).toSorted() : value
      ])
    )
  assertKept(sorted(after), sorted(before), where, (key) => /^view \d+\.rule\.order$/.test(key))
}

// ---- Browsers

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

interface Device {
  kv: Storage
  store: Store
}

// The store as a new tab reads it.
async function open(kv?: Storage): Promise<Device> {
  const old = kv ? undefined : spare.pop()
  old?.kv.data.clear()
  const device = old ?? deviceOn(kv ?? memory())
  if (!kv) used.push(device)
  await device.store.load()
  return device
}

function deviceOn(kv: Storage): Device {
  const store = new Store(
    kv,
    (task) => task(),
    () => Promise.resolve(1)
  )
  return { kv, store }
}

// Making a store takes much longer than using one: random documents take turns on a few, emptied.
const used: Device[] = []
const spare: Device[] = []

const edit = (store: Store, change: (doc: Doc) => unknown, thumbs: Readonly<Record<ThumbId, string>> = {}): Promise<boolean> =>
  store.commit(
    (doc) => {
      change(doc)
      return undefined
    },
    { thumbs }
  )

async function become({ kv, store }: Device, { doc, images, icons, checks }: Sample): Promise<void> {
  await edit(store, (current) => Object.assign(current, structuredClone(doc)), Object.fromEntries(images))
  await addIcons(kv, icons)
  await addChecks(kv, checks)
}

async function deviceWith(sample: Sample): Promise<Device> {
  const device = await open()
  await become(device, sample)
  return device
}

// All that's in the storage, read anew by a store of its own.
let shown: KeyValue = memory()
const { store: reader } = deviceOn({ ...memory(), get: (keys) => shown.get(keys) })
async function read({ kv }: Device): Promise<Sample> {
  shown = kv
  await reader.load()
  const { doc } = reader
  const urls = doc.sparks.map((spark) => spark.url)
  const stored = await reader.thumbs(doc.sparks.flatMap((spark) => spark.thumb ?? []))
  const images = new Map([...stored].filter(([, src]) => src))
  return { doc, images, icons: await readIcons(kv, sitesOf(urls)), checks: await readChecks(kv, urls) }
}
const pictureIn = async (device: Device): Promise<Picture> => pictureOf(await read(device))

async function restore(from: Device, to: Device): Promise<void> {
  const { doc, images, icons, checks } = await read(from)
  const backup = parseBackup(JSON.parse(exportParts(doc, images, icons, checks).join('')))
  await to.store.replaceAll(backup)
  await addIcons(to.kv, backup.icons)
  await addChecks(to.kv, backup.checks)
}

// The cloud as these tests use it.
const newCloud = (): FakeCloud => new FakeCloud({ now: () => 1000 })

// The doc in state.json as another FireDial writes it.
async function rewrite(cloud: FakeCloud, change: (doc: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  const file = (await cloud.list()).find((each) => each.name === 'state.json') ?? assert.fail('no state.json')
  const read = z.looseObject({ version: z.number(), doc: z.record(z.string(), z.unknown()) }).parse(JSON.parse(await cloud.read(file.id)))
  const { version, doc, mark: _newer, ...rest } = read // an older one puts no mark of a newer FireDial in
  await cloud.update(file.id, JSON.stringify({ ...rest, version: version + 1, doc: change(doc) }), { version: String(version + 1) })
}

interface Synced extends Device {
  sync: Sync
}

async function join(device: Device, drive: FakeCloud): Promise<Synced> {
  const sync = new Sync(device.store, device.kv, drive, () => 1000)
  await sync.start('Firefox')
  assert.equal((await sync.state()).status, 'ok')
  return { ...device, sync }
}

// Two browsers in sync, the second one new.
async function pair(sample: Sample): Promise<{ drive: FakeCloud; here: Synced; there: Synced }> {
  const drive = newCloud()
  const here = await join(await deviceWith(sample), drive)
  return { drive, here, there: await join(await open(), drive) }
}

interface Node extends TreeNode {
  children: Node[]
}

// Bookmarks as Firefox Sync has them in every browser, addresses as Firefox stores them.
class MemoryBookmarks implements BookmarkApi {
  private readonly nodes = new Map<string, Node>()
  private readonly top = this.add('root________', { title: '' })

  constructor() {
    this.top.children.push(this.add('unfiled_____', { title: 'Other Bookmarks' }))
  }

  private add(id: string, { title, url }: { title: string; url?: string }): Node {
    const node = { title, id, ...(url === undefined ? { type: 'folder' } : { type: 'bookmark', url: URL.parse(url)?.href ?? url }), children: [] }
    this.nodes.set(id, node)
    return node
  }
  private node(id: string): Node {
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
  update(id: string, details: { title?: string; url?: string }): Promise<unknown> {
    return Promise.resolve(Object.assign(this.node(id), details))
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

  data(prefix: string): Node[] {
    return [...this.nodes.values()].flatMap(({ children }) => children).filter(({ url }) => url?.startsWith(`https://firedial.invalid/${prefix}/`))
  }
}

const bookmarkSync = ({ store, kv }: Device, api: BookmarkApi): BookmarkSync => new BookmarkSync(store, kv, api, firefoxBookmarks())

// Decided: images aren't synced through bookmarks, and each browser has its own settings there.
// Icons and checks are no part of a bookmark either.
const notInBookmarks = (key: string): boolean => /^(setting|icon|check)\b|^spark \d+\.thumb$/.test(key)

// Another browser gets the bookmarks. It keeps duplicates as this one does: that's a setting.
async function throughBookmarks(here: Device): Promise<{ api: MemoryBookmarks; there: Device }> {
  const api = new MemoryBookmarks()
  const there = await open()
  await edit(there.store, (doc) => (doc.prefs.mergeDuplicates = here.store.doc.prefs.mergeDuplicates))
  for (const device of [here, there, here]) await bookmarkSync(device, api).start()
  return { api, there }
}

// ---- Each way, with everything

for (const merge of [false, true]) {
  const state = merge ? 'duplicates merged' : 'duplicates kept'

  test(`all of it is stored and read (${state})`, async () => {
    const sample = full(merge)
    assertKept(await pictureIn(await deviceWith(sample)), pictureOf(sample), 'stored')
  })

  test(`all of it is in a backup, whatever is there before (${state})`, async () => {
    const sample = full(merge)
    const from = await deviceWith(sample)
    const used = await deviceWith(full(!merge))
    for (const [where, to] of Object.entries({ 'a new browser': await open(), 'a used one': used, itself: from })) {
      await restore(from, to)
      assertKept(await pictureIn(to), pictureOf(sample), where)
    }
  })

  test(`all of it syncs, and is still there after a change in the other browser (${state})`, async () => {
    const sample = full(merge)
    const { here, there } = await pair(sample)
    assertSynced(await pictureIn(there), pictureOf(sample), 'there')
    await edit(there.store, (doc) => (doc.sparks[0] ?? assert.fail()).labels.push(name('New')))
    await there.sync.run(false)
    await here.sync.run(true)
    const changed = structuredClone(sample)
    changed.doc.sparks[0]?.labels.push(name('New'))
    assertSynced(await pictureIn(here), pictureOf(changed), 'here')
    // What sync brought is no undo step: it's taken back where it was done.
    await there.store.undo()
    assertSynced(await pictureIn(there), pictureOf(sample), 'undone there')
  })

  test(`all of it stays when both browsers change something (${state})`, async () => {
    const sample = full(merge)
    const { here, there } = await pair(sample)
    await edit(there.store, (doc) => Object.assign(doc.sparks[0] ?? assert.fail(), { title: 'Rome, theirs' }))
    await there.sync.run(false)
    await edit(here.store, (doc) => Object.assign(doc.sparks[1] ?? assert.fail(), { title: 'Rome, mine' }))
    await here.sync.run(false)
    await there.sync.run(true)
    const changed = structuredClone(sample)
    Object.assign(changed.doc.sparks[0] ?? assert.fail(), { title: 'Rome, theirs' })
    Object.assign(changed.doc.sparks[1] ?? assert.fail(), { title: 'Rome, mine' })
    for (const device of [here, there]) assertSynced(await pictureIn(device), pictureOf(changed), device === here ? 'here' : 'there')
  })

  test(`the bookmarks carry all but images and settings, and take nothing away here (${state})`, async () => {
    const sample = full(merge)
    const here = await deviceWith(sample)
    const { there } = await throughBookmarks(here)
    assertKept(await pictureIn(there), pictureOf(sample), 'there', notInBookmarks)
    assertKept(await pictureIn(here), pictureOf(sample), 'here')
  })
}

test('a setting changed here and another one changed there are both kept', async () => {
  const { here, there } = await pair(full(false))
  await edit(there.store, (doc) => (doc.prefs.columns = 4))
  await there.sync.run(false)
  await edit(here.store, (doc) => (doc.prefs.theme = 'light'))
  await here.sync.run(false)
  const { columns, theme } = here.store.doc.prefs
  assert.deepEqual({ columns, theme }, { columns: 4, theme: 'light' })
})

// Only chance keeps their ids apart, over a day's seconds: here one shows 5, the other one 6.
test('a view made in each of two browsers at the same time stays two', async () => {
  const { here, there } = await pair(full(false))
  let shown = 4
  const dice = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    if (array instanceof Uint32Array) array[0] = ++shown
    return array
  })
  try {
    await edit(there.store, (doc) => allocView(doc, 'Theirs'))
    await edit(here.store, (doc) => allocView(doc, 'Mine'))
  } finally {
    dice.mockRestore()
  }
  for (const { sync } of [there, here, there]) await sync.run(true)
  const titles = here.store.doc.views.map((view) => view.title)
  assert.deepEqual(
    ['Mine', 'Theirs'].filter((title) => titles.includes(name(title))),
    ['Mine', 'Theirs']
  )
})

// The backup made before Start over may be one of these.
test('a backup of views, labels and settings without a spark can be restored', async () => {
  const from = await open()
  await edit(from.store, (doc) => {
    allocView(doc, 'Trip')
    doc.labels = names('Kept')
    doc.prefs.theme = 'dark'
  })
  const to = await open()
  await restore(from, to)
  assertKept(await pictureIn(to), await pictureIn(from), 'restored')
})

// ---- An older FireDial in the other browser: the last release, v2026.12.13.2154

// What it knew. A fact of the past: nothing to add here when a field comes.
const OLD_SETTINGS = [
  ...['columns', 'density', 'groupWidth', 'theme', 'color', 'customColor', 'showTitle', 'showIcons', 'showCounts', 'layout'],
  ...['showLabels', 'showAll', 'showUnlabeled', 'showOffline', 'labelColor', 'mergeDuplicates']
]
const OLD_LAYOUTS = ['wide', 'tiles', 'square', 'list']
const Loose = z.record(z.string(), z.unknown())
const only = (value: unknown, known: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(Loose.parse(value)).filter(([key]) => known.includes(key)))
// Without words in the filter it shows fewer sparks, and an order holds only those shown.
function oldView(view: Record<string, unknown>, labels: ReadonlyMap<unknown, readonly LabelName[]>): Record<string, unknown> {
  const rule = only(view['rule'], ['all', 'include', 'exclude'])
  const known = viewSchema().parse({ ...view, id: 0, order: [], rule })
  const isShown = (id: unknown): boolean => shows(known, { id: SparkId.parse(0), title: '', url: '', labels: [...(labels.get(id) ?? [])] })
  return { ...only(view, ['id', 'kind', 'title', 'sort']), rule, order: z.array(z.unknown()).parse(view['order']).filter(isShown) }
}

// It reads the doc, renames the first spark and writes what it knows.
function writtenByOld(doc: Record<string, unknown>): Record<string, unknown> {
  const prefs = only(doc['prefs'], OLD_SETTINGS)
  if (!OLD_LAYOUTS.some((layout) => layout === prefs['layout'])) prefs['layout'] = 'wide'
  const [first, ...others] = z.array(Loose).parse(doc['sparks'])
  const labels = new Map(
    z
      .array(sparkSchema())
      .parse(doc['sparks'])
      .map((spark) => [spark.id, spark.labels])
  )
  const { view, spark } = z.object({ view: z.number(), spark: z.number() }).parse(doc['nextIds'])
  const gone = ['unlabeled', 'offline'].map((kind, at) => ({ id: view + at, kind, title: kind, sort: 'name', order: [], rule: {} }))
  return {
    views: [
      ...z
        .array(Loose)
        .parse(doc['views'])
        .map((each) => oldView(each, labels)),
      ...gone
    ],
    sparks: [{ ...first, title: 'Theirs' }, ...others],
    prefs,
    nextIds: { view: view + 2, spark }
  }
}

const renamed = (sample: Sample): Sample => {
  const copy = structuredClone(sample)
  Object.assign(copy.doc.sparks[0] ?? assert.fail(), { title: 'Theirs' })
  return copy
}

test('an older FireDial on another device takes nothing away through sync', async () => {
  const sample = full(false)
  const { drive, here } = await pair(sample)
  await rewrite(drive, writtenByOld)
  await here.sync.run(true)
  assertSynced(await pictureIn(here), pictureOf(renamed(sample)), 'here')
})

test('the order of a view that searches for a text stays when an older FireDial wrote', async () => {
  const sample: Sample = { doc: emptyDoc(), images: new Map(), icons: new Map(), checks: new Map() }
  const [a, b] = ['a', 'b'].map((title) => allocSpark(sample.doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null }))
  assert.ok(a && b)
  const view = allocView(sample.doc, 'Trip')
  Object.assign(view, { sort: 'manual', order: [b.id, a.id], rule: { ...view.rule, words: ['example'] } })
  canonicalize(sample.doc)
  const { drive, here } = await pair(sample)
  await rewrite(drive, writtenByOld)
  await here.sync.run(true)
  const { sparks } = here.store.doc // with new ids since sync started
  const titles = viewCalled(here.store.doc, 'Trip').order.map((id) => sparks.find((spark) => spark.id === id)?.title)
  assert.deepEqual(titles, ['b', 'Theirs']) // the older one renamed a
})

test('a layout an older FireDial does not know is still there after it wrote', async () => {
  const sample = full(false)
  sample.doc.prefs.layout = 'rows'
  const { drive, here } = await pair(sample)
  await rewrite(drive, writtenByOld)
  await here.sync.run(true)
  assert.equal(here.store.doc.prefs.layout, 'rows')
})

test('an older FireDial on another device takes nothing away through the bookmarks', async () => {
  const sample = full(false)
  const here = await deviceWith(sample)
  const { api } = await throughBookmarks(here)
  const write = async (prefix: string, value: unknown): Promise<void> => {
    const [node, ...more] = api.data(prefix)
    assert.ok(node && !more.length, 'one bookmark holds it')
    await api.update(node.id, { url: `https://firedial.invalid/${prefix}/1-1#${encodeURIComponent(JSON.stringify(value))}` })
  }
  const labels = readLabelData(api.data('labels')) ?? assert.fail()
  const views = readViewData(api.data('views')) ?? assert.fail()
  await write('labels', Object.fromEntries([...labels].filter(([id]) => id)))
  await write(
    'views',
    views.map((view) => oldView({ ...view }, labels))
  )
  await bookmarkSync(here, api).start()
  assertKept(await pictureIn(here), pictureOf(sample), 'here')
})

// ---- Undo and redo

const sparkAt = (doc: Doc, at: number): Spark => doc.sparks[at] ?? assert.fail(`no spark ${at}`)
const viewCalled = (doc: Doc, title: string): View => doc.views.find((view) => view.title === title) ?? assert.fail(`no view ${title}`)
const NEW_IMAGE = newThumbId()

const CHANGES: Readonly<Record<string, (doc: Doc) => unknown>> = {
  'add a spark': (doc) => allocSpark(doc, { title: toLabel('New'), url: SparkUrl.parse('https://new.example/'), thumb: NEW_IMAGE, labels: names('+') }),
  'edit a spark': (doc) => Object.assign(sparkAt(doc, 1), { title: 'Edited', url: 'https://edited.example/', thumb: NEW_IMAGE, labels: names('-') }),
  'clear a preview': (doc) => Object.assign(sparkAt(doc, 0), { thumb: null }),
  'delete a spark': (doc) => (doc.sparks = doc.sparks.slice(1)),
  'delete all sparks': (doc) => (doc.sparks = []),
  'merge sparks': (doc) => {
    mergeSparks(
      doc,
      doc.sparks.slice(0, 3).map(({ id }) => id)
    )
  },
  'drag a spark in All': (doc) => {
    moveInView(doc, viewCalled(doc, 'All'), [sparkAt(doc, 3).id], sparkAt(doc, 0).id, false)
  },
  'drag a spark in a sorted view': (doc) => {
    const view = doc.views.find(({ sort, order }) => sort === 'date' && order.length > 1) ?? assert.fail()
    moveInView(doc, view, view.order.slice(0, 1), null, true)
  },
  'add labels': (doc) => addLabels(doc.sparks, names('New')),
  'remove labels': (doc) => removeLabels(doc.sparks, names('Work', '🔥')),
  'rename a label': (doc) => renameLabel(doc, 'Work', 'Job'),
  'merge labels': (doc) => {
    joinLabels(doc, ['Work', 'Kept'], name('+'))
  },
  'delete labels': (doc) => {
    deleteLabels(doc, ['Work', 'Kept'])
  },
  'add a view': (doc) => allocView(doc, 'Work'),
  'add a view from a search': (doc) => {
    const view = allocView(doc, 'Found')
    view.rule = filterFor(view.title, {
      all: true,
      include: names('+'),
      exclude: names('-'),
      words: ['b', 'a'],
      order: ['text a', 'text b', 'label +', 'label -']
    })
  },
  'add to a view': (doc) => addTo(doc.sparks, viewCalled(doc, 'Nothing')),
  "edit a view's filter": (doc) =>
    (viewCalled(doc, '+').rule = { all: false, include: names('a;b'), exclude: [], words: ['x'], order: ['text x'], strict: true }),
  'sort a view': (doc) => (viewCalled(doc, 'Work').sort = 'address'),
  'rename a view': (doc) => {
    renameView(doc, viewCalled(doc, '+'), 'Plus')
  },
  'merge views': (doc) => {
    joinViews(doc, [viewCalled(doc, 'Nothing'), viewCalled(doc, 'Work')])
  },
  'delete a view': (doc) => {
    deleteView(doc, viewCalled(doc, 'Work'), false)
  },
  'delete a view and its sparks': (doc) => {
    deleteView(doc, viewCalled(doc, 'Work'), true)
  },
  'drag a view': (doc) => {
    moveViews(
      doc,
      doc.views.slice(-1).map(({ id }) => id),
      viewCalled(doc, 'Nothing').id,
      false
    )
  },
  'merge duplicates from now on': (doc) => (doc.prefs.mergeDuplicates = true),
  ...Object.fromEntries(
    Object.entries<unknown>({ ...defaultPrefs() }).map(([key, value]) => [
      `setting ${key}`,
      (doc: Doc): unknown => (doc.prefs = normalizePrefs({ ...doc.prefs, [key]: value }))
    ])
  )
}

const fieldOf = (change: string): string =>
  /^(\w+)( \d+)?([.\w]*)/
    .exec(change)
    ?.slice(1)
    .filter((part) => part && !part.startsWith(' '))
    .join('') ?? change

const apply = (store: Store, change: (doc: Doc) => unknown): Promise<boolean> =>
  edit(store, (doc) => keepingLabels(doc, names('Work', 'Kept'), () => change(doc)), { [NEW_IMAGE]: image('NEWW') })

test('each kind of change is undone and redone with all of it', async () => {
  const changed = new Set<string>()
  for (const [what, change] of Object.entries(CHANGES)) {
    const { kv, store } = await deviceWith(full(false))
    const before = await pictureIn({ kv, store })
    await apply(store, change)
    const after = await pictureIn({ kv, store })
    assert.notDeepEqual(changes(before, after), [], `${what} changes something`)
    for (const each of changes(before, after)) changed.add(fieldOf(each))
    for (let round = 0; round < 2; round++) {
      const tab = await open(kv) // the browser was closed meanwhile
      await tab.store.collectGarbage()
      await tab.store.undo()
      assertKept(await pictureIn(tab), before, `${what}, undone`)
      await tab.store.collectGarbage()
      await tab.store.redo()
      assertKept(await pictureIn(tab), after, `${what}, redone`)
    }
  }
  const fixed = ['view.kind'] // a view never becomes another kind
  assert.deepEqual(
    [...VIEW_FIELDS, ...SPARK_FIELDS, ...SETTINGS, ...LISTS].filter((field) => !changed.has(field) && !fixed.includes(field)),
    [],
    'every field was changed by one of them'
  )
})

test('many changes are undone one by one, and redone', async () => {
  const device = await deviceWith(full(false))
  const pictures = [await pictureIn(device)]
  for (const [what, change] of Object.entries(CHANGES)) {
    if (/delete|merge/.test(what)) continue // the others need what's there
    const { revision } = device.store
    await apply(device.store, change)
    if (device.store.revision !== revision) pictures.push(await pictureIn(device))
  }
  for (const picture of pictures.toReversed().slice(1)) {
    await device.store.undo()
    assertKept(await pictureIn(device), picture, 'undone')
  }
  for (const picture of pictures.slice(1)) {
    await device.store.redo()
    assertKept(await pictureIn(device), picture, 'redone')
  }
})

// ---- Random documents, the same in every run

const LABELS = ['+', '-', 'a;b', '🔥', '👩‍👩‍👧', 'Work', 'ä ö', '"x"', '日本', '#1', '+a -b', '1', '__proto__', 'constructor']
const TITLES = ['', '+', '-', 'a;b', '🔥', '<b>&amp;', 'All', '%20', '"', '\\', 'x\u00a0y', '\u200f‮x']
const URLS = [
  'https://a.example/',
  'https://b.example/?q=%F0%9F%94%A5#x',
  'http://www.a.example/',
  'about:config',
  'javascript:alert(1)',
  'https://c.example:8080/a;b'
]
// Every value of these settings: a new one doesn't compile until it's here.
const every = <Value extends string>(values: Readonly<Record<Value, true>>): string[] => Object.keys(values)
const CHOICES: Readonly<Record<string, readonly unknown[]>> = {
  theme: every<Prefs['theme']>({ light: true, dark: true, system: true }),
  color: every<Prefs['color']>({ firedial: true, rose: true, berry: true, violet: true, ocean: true, teal: true, forest: true, custom: true }),
  layout: every<Prefs['layout']>({ wide: true, tiles: true, square: true, list: true, rows: true }),
  labelColor: every<Prefs['labelColor']>({ monochrome: true, solid: true, colorful: true }),
  viewSort: every<ViewSort>({ manual: true, name: true, date: true }),
  labelListSort: every<ViewSort>({ manual: true, name: true, date: true }),
  labelSort: every<LabelSort>({ name: true, address: true, date: true })
}
const SORTS: readonly Sort[] = ['manual', 'name', 'address', 'date']

class Dice {
  private state: number
  constructor(seed: number) {
    this.state = seed + 1
  }
  below(limit: number): number {
    this.state = (this.state * 48271) % 2147483647
    return this.state % limit
  }
  one<T>(items: readonly T[]): T {
    return items[this.below(items.length)] ?? assert.fail('nothing to pick from')
  }
  some<T>(items: readonly T[], max: number): T[] {
    return items
      .map((item) => ({ item, rank: this.below(1_000_000) }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ item }) => item)
      .slice(0, this.below(max + 1))
  }
}

function randomSample(seed: number): Sample {
  const dice = new Dice(seed)
  const doc = emptyDoc()
  const images = new Map<ThumbId, string>()
  const mergeDuplicates = dice.below(2) === 0
  const urls = mergeDuplicates ? dice.some(URLS, URLS.length) : Array.from({ length: dice.below(8) }, () => dice.one(URLS))
  for (const url of urls.length ? urls : ['https://a.example/']) {
    const thumb = dice.below(2) ? newThumbId() : null
    if (thumb) images.set(thumb, image(dice.one(['AAAA', 'BBBB'])))
    doc.nextSparkId += dice.below(3)
    allocSpark(doc, { title: toLabel(dice.one(TITLES)), url: SparkUrl.parse(url), thumb, labels: names(...dice.some(LABELS, 3)) })
  }
  for (let count = dice.below(6); count > 0; count--) {
    const view = allocView(doc, dice.one(LABELS.slice(0, 6))) // often two of the same name
    const [chosen, words] = [names(...dice.some(LABELS, 4)), dice.some(['+', '-', 'a;b', '🔥', 'example'], 2)]
    const cut = dice.below(chosen.length + 1)
    const rule: Filter = { all: dice.below(2) === 0, include: chosen.slice(cut), exclude: chosen.slice(0, cut), words, order: [] }
    if (dice.below(5) === 0) Object.assign(rule, { include: [], exclude: [], words: [] })
    if (dice.below(3)) rule.strict = true
    rule.order = dice.below(2) ? chipOrder(rule).toReversed() : []
    Object.assign(view, { rule, sort: dice.one(SORTS), order: dice.some(doc.sparks, doc.sparks.length).map(({ id }) => id) })
  }
  doc.sparks.sort((a, b) => ((a.id * 7 + seed) % 5) - ((b.id * 7 + seed) % 5))
  doc.views.sort((a, b) => ((a.id * 3 + seed) % 7) - ((b.id * 3 + seed) % 7))
  doc.labels = names(...dice.some(LABELS, 5))
  doc.arranged = names(...dice.some(LABELS, 5))
  const prefs = Object.entries(defaultPrefs()).map(([key, value]): [string, unknown] => {
    const choices = CHOICES[key]
    if (choices) return [key, dice.one(choices)]
    return [key, typeof value === 'boolean' ? dice.below(2) === 0 : typeof value === 'number' ? value + dice.below(3) : '#0a0b0c']
  })
  doc.prefs = normalizePrefs({ ...Object.fromEntries(prefs), mergeDuplicates })
  canonicalize(doc)
  const known = [...new Set(doc.sparks.map(({ url }) => url))]
  const icons = new Map([...sitesOf(dice.some(known, 3))].map((site) => [site, image('ICON')]))
  const checks = new Map(dice.some(known, 3).map((url) => [url, { at: dice.below(1000), offline: dice.below(2) === 0 }]))
  return { doc, images, icons, checks }
}

// The two views made last, by name: made in two browsers at once, either may come first.
function lastTwoByName(sample: Sample): Sample {
  const copy = structuredClone(sample)
  const { views } = copy.doc
  const last = views.toSorted((a, b) => b.id - a.id).slice(0, 2)
  const places = last.map((view) => views.indexOf(view)).toSorted((a, b) => a - b)
  const ids = last.map((view) => view.id).toSorted((a, b) => a - b)
  last
    .toSorted((a, b) => a.title.localeCompare(b.title))
    .forEach((view, at) => (views[places[at] ?? assert.fail()] = { ...view, id: ids[at] ?? assert.fail() }))
  return copy
}

const WAYS: Readonly<Record<string, (sample: Sample, seed: number) => Promise<void>>> = {
  async 'storage and backup'(sample) {
    const [from, to, wanted] = [await deviceWith(sample), await open(), pictureOf(sample)]
    assertKept(await pictureIn(from), wanted, 'stored')
    await restore(from, to)
    assertKept(await pictureIn(to), wanted, 'restored')
  },

  async sync(sample) {
    const { here, there } = await pair(sample)
    assertSynced(await pictureIn(there), pictureOf(sample), 'there')
    await edit(there.store, (doc) => allocView(doc, '+'))
    await edit(here.store, (doc) => allocView(doc, '-'))
    for (const { sync } of [there, here, there]) await sync.run(true)
    assertSynced(await pictureIn(there), await pictureIn(here), 'both the same')
    const added = structuredClone(sample)
    for (const title of ['+', '-']) allocView(added.doc, title)
    canonicalize(added.doc)
    assertSynced(pictureOf(lastTwoByName(await read(here))), pictureOf(lastTwoByName(added)), 'with a view of each')
  },

  async bookmarks(sample) {
    const here = await deviceWith(sample)
    const { there } = await throughBookmarks(here)
    assertKept(await pictureIn(there), pictureOf(sample), 'there', notInBookmarks)
    assertKept(await pictureIn(here), pictureOf(sample), 'here')
  },

  async 'undo and redo'(sample, seed) {
    const device = await deviceWith(sample)
    const other = randomSample(seed + 100_000)
    // Another document as a sync brings it: ids go on, some are the same.
    await edit(device.store, (doc) => Object.assign(doc, structuredClone(other.doc)), Object.fromEntries(other.images))
    const { store } = device
    const after = await pictureIn(device)
    await store.undo()
    assertKept(await pictureIn(device), pictureOf(sample), 'undone', (key) => key.startsWith('icon') || key.startsWith('check')) // no part of an undo step
    await store.redo()
    assertKept(await pictureIn(device), after, 'redone')
  }
}

for (const [way, go] of Object.entries(WAYS)) {
  test(`random documents: ${way}`, async () => {
    for (let seed = FROM; seed < RUNS; seed += way === 'sync' ? SYNC_STEP : 1) {
      try {
        await go(randomSample(seed), seed)
        spare.push(...used.splice(0))
      } catch (error) {
        if (error instanceof Error) error.message = `document ${seed}: ${error.message}`
        throw error
      }
    }
  }, 120_000)
}

test('what is stored has no field the document is not checked for', () => {
  assert.deepEqual(Object.keys(docItems(emptyDoc())).toSorted(), ['views', 'sparks', 'prefs', 'nextIds', ...LISTS].toSorted())
})
