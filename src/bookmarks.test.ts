import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { beforeEach, onTestFinished, test, vi } from 'vitest'
import * as z from 'zod/mini'

import { labelDataUrls, readLabelData, readViewData, viewDataUrls } from './bookmark-data.ts'
import type { TreeNode } from './bookmark-data.ts'
import { BookmarkSync, hasBookmarkFolder, parseMap, samePage } from './bookmarks.ts'
import type { BookmarkApi } from './bookmarks.ts'
import { chromeBookmarks } from './browser/chrome.ts'
import { firefoxBookmarks } from './browser/firefox.ts'
import type { BookmarkTree } from './browser/index.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  arrange,
  defaultPrefs,
  deleteLabels,
  joinLabels,
  keepingLabels,
  knownLabels,
  LabelName,
  LIMITS,
  moveInView,
  removeLabels,
  SparkId,
  SparkUrl,
  toLabel
} from './model.ts'
import type { Doc, Spark, View } from './model.ts'
import { Store } from './store.ts'
import type { KeyValue, Lock } from './store.ts'

// Small limits: the limit tests then build 1,000 sparks, not 100,000, which matters for mutation testing.
Object.assign(LIMITS, { views: 20, sparks: 1000 })

// The same hash, but not on another thread: on a busy computer that took longer than the turns some tests wait.
beforeEach(() => {
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((_, data) => {
    const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
    return Promise.resolve(new Uint8Array(createHash('sha256').update(bytes).digest()).buffer)
  })
})

const firefoxAreas = (): TreeNode[] => [
  { id: 'toolbar_____', title: 'Bookmarks Toolbar', type: 'folder', children: [] },
  { id: 'unfiled_____', title: 'Other Bookmarks', type: 'folder', children: [] }
]

// Chrome signed in to an account: Bookmarks bar and Other bookmarks on this device and in the account.
const chromeAreas = (): TreeNode[] => [
  { id: '1', title: 'Bookmarks bar', folderType: 'bookmarks-bar', syncing: false, children: [] },
  { id: '2', title: 'Other bookmarks', folderType: 'other', syncing: false, children: [] },
  { id: '7', title: 'Bookmarks bar', folderType: 'bookmarks-bar', syncing: true, children: [] },
  { id: '8', title: 'Other bookmarks', folderType: 'other', syncing: true, children: [] }
]

// The browser's bookmarks as far as FireDial cares: normalized URLs, stable ids, failures on bad
// URLs. Firefox's nodes have a type; Chrome's have none.
class FakeBookmarks implements BookmarkApi {
  private nextId = 1
  writes = 0
  readonly tree: TreeNode
  readonly root: TreeNode // where FireDial's folder belongs
  private readonly typed: boolean
  readonly browserTree: BookmarkTree // how the browser these areas come from reads them

  constructor(areas: TreeNode[] = firefoxAreas(), other = 'unfiled_____') {
    this.tree = { id: 'root________', title: '', children: areas }
    const root = areas.find((area) => area.id === other)
    assert.ok(root)
    this.root = root
    this.typed = areas.some((area) => area.type !== undefined)
    this.browserTree = this.typed ? firefoxBookmarks() : chromeBookmarks()
  }

  getTree(): Promise<TreeNode[]> {
    return Promise.resolve([structuredClone(this.tree)])
  }

  private find(id: string, node: TreeNode = this.tree): TreeNode | null {
    if (node.id === id) return node
    for (const child of node.children ?? []) {
      const found = this.find(id, child)
      if (found) return found
    }
    return null
  }

  private parentOf(id: string, node: TreeNode = this.tree): TreeNode | null {
    if (node.children?.some((child) => child.id === id)) return node
    for (const child of node.children ?? []) {
      const found = this.parentOf(id, child)
      if (found) return found
    }
    return null
  }

  private detach(id: string): TreeNode {
    const parent = this.parentOf(id)
    const index = parent?.children?.findIndex((child) => child.id === id) ?? -1
    const removed = parent?.children?.splice(index, 1)[0]
    if (!removed) throw new Error(`No bookmark ${id}`)
    return removed
  }

  getChildren(id: string): Promise<TreeNode[]> {
    return Promise.resolve(structuredClone(this.find(id)?.children ?? []))
  }

  getSubTree(id: string): Promise<TreeNode[]> {
    const node = this.find(id)
    if (!node) return Promise.reject(new Error('node is null'))
    return Promise.resolve([structuredClone(node)])
  }

  create(details: { parentId: string; title: string; url?: string }): Promise<{ id: string }> {
    this.writes += 1
    if (details.url === 'bad' || details.title === 'refused') return Promise.reject(new Error('Invalid bookmark'))
    const node: TreeNode =
      details.url === undefined
        ? { id: `b${this.nextId++}`, title: details.title, ...(this.typed ? { type: 'folder' } : {}), children: [] }
        : { id: `b${this.nextId++}`, title: details.title, ...(this.typed ? { type: 'bookmark' } : {}), url: new URL(details.url).href }
    this.find(details.parentId)?.children?.push(node)
    return Promise.resolve({ id: node.id })
  }

  update(id: string, changes: { title?: string; url?: string }): Promise<unknown> {
    this.writes += 1
    const node = this.find(id)
    if (!node) return Promise.reject(new Error('gone'))
    if (changes.title !== undefined) node.title = changes.title
    if (changes.url !== undefined) node.url = new URL(changes.url).href
    return Promise.resolve(null)
  }

  move(id: string, destination: { parentId: string; index: number }): Promise<unknown> {
    this.writes += 1
    const node = this.detach(id)
    this.find(destination.parentId)?.children?.splice(destination.index, 0, node)
    return Promise.resolve(null)
  }

  remove(id: string): Promise<void> {
    this.writes += 1
    this.detach(id)
    return Promise.resolve()
  }

  removeTree(id: string): Promise<void> {
    return this.remove(id)
  }

  // Edits made in Firefox, without going through FireDial's own counter.
  folder(): TreeNode {
    const folder = this.root.children?.find((node) => node.title === 'FireDial')
    assert.ok(folder)
    return folder
  }

  child(title: string, node: TreeNode = this.folder()): TreeNode {
    const found = node.children?.find((item) => item.title === title)
    assert.ok(found, `no ${title}`)
    return found
  }

  shape(): string[] {
    return (this.folder().children ?? []).map((node) => node.title)
  }
}

function memory(): KeyValue & { data: Map<string, unknown>; sets: string[][] } {
  const data = new Map<string, unknown>()
  const sets: string[][] = []
  return {
    data,
    sets,
    get(keys) {
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items) {
      sets.push(Object.keys(items).sort())
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove(keys) {
      for (const key of [keys].flat()) data.delete(key)
      return Promise.resolve()
    },
    onChanged() {
      // the tests run sync jobs themselves
    }
  }
}

const noLock: Lock = (task) => task()

interface Setup {
  kv: ReturnType<typeof memory>
  store: Store
  api: FakeBookmarks
  sync: BookmarkSync
  // Two sync rounds with everything settled: the first lets a pull see the push's result.
  settle: () => Promise<void>
}

// merge: whether duplicates are merged; unset, as a new install has it.
async function setup(api = new FakeBookmarks(), merge?: boolean): Promise<Setup> {
  const kv = memory()
  const store = new Store(kv, noLock)
  const sync = new BookmarkSync(store, kv, api, api.browserTree)
  await store.load()
  if (merge !== undefined) {
    kv.data.set('prefs', { ...defaultPrefs(), mergeDuplicates: merge })
    await store.load()
  }
  return { kv, store, api, sync, settle: () => sync.start() }
}

const STATES = [false, true] as const
const state = (merge: boolean): string => (merge ? 'duplicates merged' : 'duplicates kept')

const viewOf = (doc: Doc, title: string): View => {
  const view = doc.views.find((each) => each.title === title)
  if (!view) throw new Error(`no view ${title}`)
  return view
}

function spark(doc: Doc, title: string, view?: string): Spark {
  const made = allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example`), thumb: null })
  if (view) addTo([made], viewOf(doc, view))
  return made
}

const DATA = ['FireDial labels', 'FireDial views']

// Home has a and b, Linux has c.
async function seeded(merge?: boolean): Promise<Setup> {
  const context = await setup(undefined, merge)
  await context.store.commit((doc) => {
    allocView(doc, 'Home')
    allocView(doc, 'Linux')
    spark(doc, 'a', 'Home')
    spark(doc, 'b', 'Home')
    spark(doc, 'c', 'Linux')
    return undefined
  })
  await context.settle()
  return context
}

const titles = (store: Store): string[] => store.doc.sparks.map((item) => item.title)
const labelsOf = (store: Store): string[][] => store.doc.sparks.map((item) => item.labels)

// What a view shows on this device, in its order.
const shownIn = (store: Store, title: string): string[] => arrange(store.doc, viewOf(store.doc, title)).map((item) => item.title)

// Another device: its own storage, the same bookmarks through Firefox Sync.
async function secondDevice(api: FakeBookmarks): Promise<Setup> {
  const kv = memory()
  const store = new Store(kv, noLock)
  await store.load()
  const sync = new BookmarkSync(store, kv, api, api.browserTree)
  await sync.start()
  return { kv, store, api, sync, settle: () => sync.start() }
}

test("FireDial's folder counts only as a folder named FireDial in Other Bookmarks", async () => {
  const api = new FakeBookmarks()
  assert.equal(await hasBookmarkFolder(api, api.browserTree), false)
  await api.create({ parentId: 'unfiled_____', title: 'FireDial', url: 'https://example.com/' })
  await api.create({ parentId: 'unfiled_____', title: 'Other' })
  assert.equal(await hasBookmarkFolder(api, api.browserTree), false)
  await api.create({ parentId: 'unfiled_____', title: 'FireDial' })
  assert.equal(await hasBookmarkFolder(api, api.browserTree), true)
})

const kinds =
  (tree: BookmarkTree) =>
  (node: Pick<TreeNode, 'type' | 'url'>): [boolean, boolean] => [tree.isFolder(node), tree.isBookmark(node)]

test("folders and bookmarks by Firefox's type, or by the address in nodes from older Firefox", () => {
  const firefox = kinds(firefoxBookmarks())
  assert.deepEqual(firefox({ type: 'folder' }), [true, false])
  assert.deepEqual(firefox({ type: 'bookmark', url: 'https://a.example/' }), [false, true])
  assert.deepEqual(firefox({ type: 'separator', url: 'data:' }), [false, false])
  assert.deepEqual(firefox({ type: 'separator' }), [false, false])
  assert.deepEqual(firefox({}), [true, false])
  assert.deepEqual(firefox({ url: 'https://a.example/' }), [false, true])
})

test('in Chrome, folders and bookmarks by the address', () => {
  const chrome = kinds(chromeBookmarks())
  assert.deepEqual(chrome({}), [true, false])
  assert.deepEqual(chrome({ url: null }), [true, false])
  assert.deepEqual(chrome({ url: 'https://a.example/' }), [false, true])
})

test('Other Bookmarks: by id in Firefox, by folder type in Chrome, preferring the synced one', () => {
  const firefox = [{ id: 'toolbar_____' }, { id: 'unfiled_____' }]
  assert.equal(firefoxBookmarks().otherBookmarks(firefox)?.id, 'unfiled_____')
  assert.equal(firefoxBookmarks().isOtherBookmarks({ id: 'unfiled_____' }), true)
  assert.equal(firefoxBookmarks().isOtherBookmarks({ id: '2', folderType: 'other' }), false)
  assert.equal(chromeBookmarks().otherBookmarks(chromeAreas())?.id, '8')
  assert.equal(chromeBookmarks().otherBookmarks(chromeAreas().slice(0, 2))?.id, '2')
  assert.equal(chromeBookmarks().otherBookmarks([]), undefined)
  assert.equal(chromeBookmarks().isOtherBookmarks({ id: '2', folderType: 'other' }), true)
  assert.equal(chromeBookmarks().isOtherBookmarks({ id: 'unfiled_____' }), false)
})

test('a FireDial folder elsewhere, e.g. in the toolbar, is not the one', async () => {
  const api = new FakeBookmarks()
  await api.create({ parentId: 'toolbar_____', title: 'FireDial' })
  assert.equal(await hasBookmarkFolder(api, api.browserTree), false)
})

test("in Chrome, FireDial's folder goes to the Other bookmarks that sync to the account", async () => {
  const api = new FakeBookmarks(chromeAreas(), '8')
  assert.equal(await hasBookmarkFolder(api, api.browserTree), false)
  await api.create({ parentId: '2', title: 'FireDial' }) // on this device only
  assert.equal(await hasBookmarkFolder(api, api.browserTree), false)
  const { store, settle } = await setup(api)
  await store.commit((doc) => {
    spark(doc, 'a')
    return undefined
  })
  await settle()
  assert.equal(await hasBookmarkFolder(api, api.browserTree), true)
  assert.deepEqual(api.shape(), ['a', 'FireDial views'])
  assert.equal(api.child('a').type, undefined)
})

test('in Chrome without an account, the folder goes to Other bookmarks on the device', async () => {
  const api = new FakeBookmarks(chromeAreas().slice(0, 2), '2')
  const { store, settle } = await setup(api)
  await store.commit((doc) => {
    spark(doc, 'a')
    return undefined
  })
  await settle()
  assert.deepEqual(api.shape(), ['a', 'FireDial views'])
})

test('in Chrome, bookmark edits come back as edits of the sparks', async () => {
  const api = new FakeBookmarks(chromeAreas(), '8')
  const { store, settle } = await setup(api)
  await store.commit((doc) => {
    spark(doc, 'a')
    spark(doc, 'b')
    return undefined
  })
  await settle()
  await api.update(api.child('a').id, { title: 'renamed' })
  await api.remove(api.child('b').id)
  await settle()
  assert.deepEqual(titles(store), ['renamed'])
})

test('without Other Bookmarks there is no place for the folder', async () => {
  const api = new FakeBookmarks()
  api.tree.children = []
  await assert.rejects(hasBookmarkFolder(api, api.browserTree), /No Other Bookmarks/)
  vi.spyOn(api, 'getTree').mockResolvedValue([])
  await assert.rejects(hasBookmarkFolder(api, api.browserTree), /No Other Bookmarks/, 'not even a tree')
})

test("first push puts every spark in FireDial's folder, in All's order, then the data", async () => {
  const { api } = await seeded()
  assert.deepEqual(api.shape(), ['a', 'b', 'c', ...DATA])
})

test('a synced state causes no writes, even with normalized URLs', async () => {
  const { store, api, settle } = await seeded()
  const steps = store.canUndo
  const writes = api.writes
  await settle()
  await settle()
  assert.equal(api.writes, writes)
  assert.equal(store.canUndo, steps)
  await store.undo() // only the seeding step exists: first sync added none
  assert.equal(store.canUndo, false)
})

test('changes in FireDial reach the bookmarks', async () => {
  const { store, api, settle } = await seeded()
  await store.commit((doc) => {
    spark(doc, 'd', 'Linux')
    const [first] = doc.sparks
    if (first) first.title = toLabel('renamed')
    doc.sparks = doc.sparks.filter((item) => item.title !== 'b')
    return undefined
  })
  await settle()
  assert.deepEqual(api.shape(), ['renamed', 'c', 'd', ...DATA])
})

test('reordering All in FireDial reaches the bookmarks, other orders stay in the data', async () => {
  const { store, api, settle } = await seeded()
  await store.commit((doc) => {
    const all = viewOf(doc, 'All')
    moveInView(doc, all, [SparkId.parse(2)], SparkId.parse(0), false)
    const home = viewOf(doc, 'Home')
    moveInView(doc, home, [SparkId.parse(1)], SparkId.parse(0), false)
    return undefined
  })
  await settle()
  assert.deepEqual(api.shape(), ['c', 'a', 'b', ...DATA])
  const second = await secondDevice(api)
  assert.deepEqual(titles(second.store), ['c', 'a', 'b'])
  assert.deepEqual(shownIn(second.store, 'Home'), ['b', 'a'])
})

test('edits in Firefox reach FireDial', async () => {
  const { store, api, settle } = await seeded()
  const ids = store.doc.sparks.map((item) => item.id)
  api.child('a').title = 'edited'
  api.child('b').url = 'https://moved.example/'
  await settle()
  assert.deepEqual(titles(store), ['edited', 'b', 'c'])
  assert.deepEqual(
    store.doc.sparks.map((item) => item.id),
    ids,
    'the same sparks, edited'
  )
  assert.equal(store.doc.sparks[1]?.url, 'https://moved.example/')
})

test('a new bookmark in Firefox becomes a spark without a label', async () => {
  const { store, api, settle } = await seeded()
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'new'])
  assert.deepEqual(labelsOf(store).at(-1), [])
  assert.equal(store.doc.sparks[3]?.thumb, null)
})

test('a reorder in Firefox is the new order of All', async () => {
  const { store, api, settle } = await seeded()
  await api.move(api.child('c').id, { parentId: api.folder().id, index: 0 })
  await settle()
  assert.deepEqual(titles(store), ['c', 'a', 'b'])
  assert.deepEqual(shownIn(store, 'Home'), ['a', 'b'], 'a view keeps its own order')
})

test('a deletion in Firefox can be undone, and the bookmark comes back', async () => {
  const { store, api, kv, settle } = await seeded()
  await api.remove(api.child('b').id)
  await settle()
  assert.deepEqual(titles(store), ['a', 'c'])
  assert.equal(parseMap(kv.data.get('bookmarkMap')).sparks.size, 2, 'the map forgets it')
  await store.undo()
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
  assert.deepEqual(api.shape(), ['a', 'b', 'c', ...DATA])
  assert.deepEqual(shownIn(store, 'Home'), ['a', 'b'])
})

test('deleting the whole FireDial folder wipes nothing: it comes back', async () => {
  const { store, api, settle } = await seeded()
  await api.remove(api.folder().id)
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
  assert.deepEqual(api.shape(), ['a', 'b', 'c', ...DATA])
})

test('a spark the bookmark API refuses stays in FireDial, the rest syncs', async () => {
  const context = await setup()
  await context.store.commit((doc) => {
    spark(doc, 'a')
    allocSpark(doc, { title: toLabel('refused'), url: SparkUrl.parse('https://r.example'), thumb: null })
    spark(doc, 'b')
    return undefined
  })
  await context.settle()
  assert.deepEqual(titles(context.store), ['a', 'refused', 'b'])
  assert.deepEqual(context.api.shape(), ['a', 'b', 'FireDial views'])
})

test('an interrupted first sync adopts what it made instead of doubling it', async () => {
  const { store, api, kv, settle } = await seeded()
  kv.data.delete('bookmarkMap')
  kv.data.delete('syncedRev')
  await settle()
  assert.deepEqual(api.shape(), ['a', 'b', 'c', ...DATA])
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
})

test('a fresh install picks up an existing FireDial folder: sparks, labels, views, rules and orders', async () => {
  const first = await seeded()
  await first.store.commit((doc) => {
    const home = viewOf(doc, 'Home')
    home.sort = 'name'
    moveInView(doc, viewOf(doc, 'Linux'), [], null, false)
    const morning = allocView(doc, 'Morning')
    morning.rule = { all: false, include: [LabelName.parse('linux')], exclude: [LabelName.parse('Home')], words: [], order: [] }
    addLabels(doc.sparks.slice(0, 1), [LabelName.parse('Trip to Rome')])
    return undefined
  })
  await first.settle()
  const second = await secondDevice(first.api)
  const shape = (store: Store): unknown => store.doc.views.map(({ kind, title, sort, rule }) => [kind, title, sort, rule])
  assert.deepEqual(shape(second.store), shape(first.store))
  assert.deepEqual(titles(second.store), ['a', 'b', 'c'])
  assert.deepEqual(labelsOf(second.store), labelsOf(first.store))
  assert.deepEqual(shownIn(second.store, 'Morning'), ['c'])
})

test('views changed on one device reach the other, keeping their ids where they match', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const linux = viewOf(second.store.doc, 'Linux').id
  await first.store.commit((doc) => {
    allocView(doc, 'Fresh')
    doc.views = doc.views.filter((view) => view.title !== 'Home')
    viewOf(doc, 'Linux').sort = 'date'
    return undefined
  })
  await first.settle()
  await second.settle()
  assert.deepEqual(
    second.store.doc.views.map((view) => view.title),
    ['All', 'Linux', 'Fresh']
  )
  assert.equal(viewOf(second.store.doc, 'Linux').id, linux)
  assert.equal(viewOf(second.store.doc, 'Linux').sort, 'date')
  const ids = second.store.doc.views.map((view) => view.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(
    ids.every((id) => id < second.store.doc.nextViewId),
    'a new view takes a new id'
  )
  assert.deepEqual(labelsOf(second.store), [['Home'], ['Home'], ['Linux']], 'labels stay with a deleted view')
})

test('views that come from the bookmarks leave out the ids an older FireDial gives its Unlabeled and Offline', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const { nextViewId } = second.store.doc
  await first.store.commit((doc) => {
    allocView(doc, 'One')
    allocView(doc, 'Two')
    return undefined
  })
  await first.settle()
  await second.settle()
  const { doc } = second.store
  assert.deepEqual([viewOf(doc, 'One').id, viewOf(doc, 'Two').id, doc.nextViewId], [nextViewId + 2, nextViewId + 5, nextViewId + 6])
})

// Date added, the oldest first: a view shows the newest first.
const sparksByAge = (store: Store): string[] => store.doc.sparks.toSorted((a, b) => a.id - b.id).map((item) => item.title)
const viewsByAge = (store: Store): string[] =>
  store.doc.views
    .filter((view) => view.kind === 'normal')
    .sort((a, b) => a.id - b.id)
    .map((view) => view.title)

// The view data as another browser might have left it.
function rewriteViews(api: FakeBookmarks, change: (view: Record<string, unknown>) => Record<string, unknown>): void {
  const node = api.child('FireDial views')
  const [head, text] = (node.url ?? '').split('#')
  const views = z.array(z.record(z.string(), z.unknown())).parse(JSON.parse(decodeURIComponent(text ?? '')))
  node.url = `${head}#${encodeURIComponent(JSON.stringify(views.map(change)))}`
}

// a, b, c and Home, Linux, then the views' and All's order turned around.
async function dragged(merge?: boolean): Promise<Setup> {
  const context = await seeded(merge)
  await context.store.commit((doc) => {
    doc.views.reverse()
    moveInView(doc, viewOf(doc, 'All'), [SparkId.parse(2)], SparkId.parse(0), false)
    moveInView(doc, viewOf(doc, 'All'), [SparkId.parse(1)], SparkId.parse(0), false)
    return undefined
  })
  await context.settle()
  return context
}

for (const merge of STATES) {
  test(`another device has the sparks and views in the same order by date, though they were dragged (${state(merge)})`, async () => {
    const first = await dragged(merge)
    const second = await secondDevice(first.api)
    assert.deepEqual(titles(second.store), ['c', 'b', 'a'], 'All as dragged')
    assert.deepEqual(sparksByAge(second.store), ['a', 'b', 'c'])
    assert.deepEqual(second.store.doc.views.map((view) => view.title).slice(0, 2), ['Linux', 'Home'])
    assert.deepEqual(viewsByAge(second.store), ['Home', 'Linux'])

    // What comes later is newer, wherever it's put.
    await first.store.commit((doc) => {
      for (const title of ['d', 'e']) spark(doc, title)
      for (const title of ['Fresh', 'New']) allocView(doc, title)
      doc.sparks.reverse()
      doc.views.reverse()
      return undefined
    })
    await first.settle()
    await second.settle()
    assert.deepEqual(titles(second.store), ['e', 'd', 'a', 'b', 'c'])
    assert.deepEqual(sparksByAge(second.store), ['a', 'b', 'c', 'd', 'e'])
    assert.deepEqual(viewsByAge(second.store), ['Home', 'Linux', 'Fresh', 'New'])
  })
}

test('view data without the age, or with a broken one, brings new sparks and views in their shown order', async () => {
  for (const [what, change] of [
    ['none', ({ age: _age, sparksByAge: _sparks, ...view }) => view],
    ['broken', (view) => ({ ...view, age: 'old', sparksByAge: 7 })],
    ['naming nothing here', (view) => ({ ...view, sparksByAge: ['gone', 3, null] })]
  ] as const satisfies [string, (view: Record<string, unknown>) => Record<string, unknown>][]) {
    const first = await dragged()
    rewriteViews(first.api, change)
    const second = await secondDevice(first.api)
    assert.deepEqual(sparksByAge(second.store), ['c', 'b', 'a'], what)
    assert.deepEqual(viewsByAge(second.store), what === 'naming nothing here' ? ['Home', 'Linux'] : ['Linux', 'Home'], what)
    assert.deepEqual(shownIn(second.store, 'Home'), ['a', 'b'], `${what}: the rest of the data counts`)
  }
})

test('sparks the age data leaves out are the newest', async () => {
  const first = await dragged()
  const gone = first.api.child('a').id
  rewriteViews(first.api, (view) => (Array.isArray(view['sparksByAge']) ? { ...view, sparksByAge: view['sparksByAge'].filter((id) => id !== gone) } : view))
  const second = await secondDevice(first.api)
  assert.deepEqual(sparksByAge(second.store), ['b', 'c', 'a'])
})

test('devices that disagree about the age leave the data as the first one wrote it, and add to it', async () => {
  const first = await dragged()
  const data = first.api.child('FireDial views').url ?? ''
  rewriteViews(first.api, ({ age: _age, sparksByAge: _sparks, ...view }) => view)
  const second = await secondDevice(first.api)
  assert.deepEqual(sparksByAge(second.store), ['c', 'b', 'a'], 'they disagree')
  first.api.child('FireDial views').url = data

  const rename = async (device: Setup, title: string): Promise<number> => {
    const { writes } = first.api
    await device.store.commit((doc) => {
      const [top] = doc.sparks
      if (top) top.title = toLabel(title)
      return undefined
    })
    await device.settle()
    return first.api.writes - writes
  }
  for (const [device, title] of [
    [second, 'one'],
    [first, 'two'],
    [second, 'three']
  ] as const) {
    assert.equal(await rename(device, title), 1, 'only the title')
    assert.equal(first.api.child('FireDial views').url, data)
    await first.settle()
    await second.settle()
  }
  const { writes } = first.api
  for (const device of [first, second, first, second]) await device.settle()
  assert.equal(first.api.writes, writes)

  await second.store.commit((doc) => {
    spark(doc, 'd')
    allocView(doc, 'Fresh')
    return undefined
  })
  await second.settle()
  const third = await secondDevice(first.api)
  assert.deepEqual(sparksByAge(third.store), ['a', 'b', 'three', 'd'])
  assert.deepEqual(viewsByAge(third.store), ['Home', 'Linux', 'Fresh'])
})

test('a spark or view brought back by undo has its old place by date again', async () => {
  const first = await dragged()
  await first.store.commit((doc) => {
    doc.sparks = doc.sparks.filter((item) => item.title !== 'b')
    doc.views = doc.views.filter((view) => view.title !== 'Home')
    return undefined
  })
  await first.settle()
  assert.ok(!decodeURIComponent(first.api.child('FireDial views').url ?? '').includes('Home'), 'a view that went leaves no age')
  await first.store.undo()
  await first.settle()
  const second = await secondDevice(first.api)
  assert.deepEqual(sparksByAge(second.store), ['a', 'b', 'c'])
  assert.deepEqual(viewsByAge(second.store), ['Home', 'Linux'])
})

test('the age data drops bookmarks that went, and keeps those a push has not pulled yet', async () => {
  const first = await dragged()
  const { data } = first.kv
  const old = structuredClone([data.get('bookmarkMap'), data.get('syncedRev')])
  const second = await secondDevice(first.api)
  await second.store.commit((doc) => {
    spark(doc, 'late')
    return undefined
  })
  await second.settle()
  assert.deepEqual([data.get('bookmarkMap'), data.get('syncedRev')], old, 'the first device has not pulled')
  const late = first.api.child('late').id
  const gone = first.api.child('b').id
  await first.store.commit((doc) => {
    doc.sparks = doc.sparks.filter((item) => item.title !== 'b')
    return undefined
  })
  await first.sync.requestPush()
  const listed = readViewData([first.api.child('FireDial views')])?.find((view) => view.kind === 'all')?.sparksByAge
  assert.deepEqual(listed, [first.api.child('a').id, first.api.child('c').id, late])
  assert.ok(!listed.includes(gone))
})

test('folders and other items in the FireDial folder are left alone', async () => {
  const { store, api, settle } = await seeded()
  await api.create({ parentId: api.folder().id, title: 'Old group' })
  await api.create({ parentId: api.child('Old group').id, title: 'inside', url: 'https://inside.example/' })
  api.folder().children?.push({ id: 'sep', title: '', type: 'separator' })
  await store.commit((doc) => {
    spark(doc, 'd')
    return undefined
  })
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'd'])
  assert.ok(api.folder().children?.some((node) => node.id === 'sep'))
  assert.deepEqual(
    api.child('Old group').children?.map((node) => node.title),
    ['inside']
  )
})

test('the map survives storage, and a broken one reads as empty', () => {
  const map = parseMap({
    root: 'r',
    sparks: [
      [2, 's'],
      ['bad', 's']
    ]
  })
  assert.equal(map.root, 'r')
  assert.equal(map.sparks.size, 1)
  assert.equal(parseMap(null).root, null)
  const broken = parseMap({ root: 'r', sparks: 'x' })
  assert.equal(broken.root, 'r')
  assert.equal(broken.sparks.size, 0)
})

test('a page counts as the same one after a redirect to www or https', () => {
  assert.equal(samePage('http://example.com/a?b=1', 'https://www.example.com/a?b=1'), true)
  assert.equal(samePage('https://www.example.com/', 'https://example.com'), true)
  assert.equal(samePage('https://example.com/a', 'https://example.com/b'), false)
  assert.equal(samePage('https://example.com:8080/', 'https://example.com/'), false)
  assert.equal(samePage('https://sub.example.com/', 'https://example.com/'), false)
  assert.equal(samePage('ftp://example.com/', 'https://example.com/'), false)
})

test('a page is only the same one after a redirect, not with any www or http in it', () => {
  assert.equal(samePage('https://a.www.example.com/', 'https://a.example.com/'), false)
  assert.equal(samePage('git+https://example.com/', 'https://example.com/'), false)
  assert.equal(samePage('https+x://example.com/', 'https://example.com/'), false)
  assert.equal(samePage('not a url', 'not a url'), true)
  assert.equal(samePage('not a url', 'other'), false)
})

const editCount = async (context: Setup, edit: (doc: Doc) => void): Promise<number> => {
  const writes = context.api.writes
  await context.store.commit((doc) => {
    edit(doc)
    return undefined
  })
  await context.settle()
  return context.api.writes - writes
}

test('a push writes only what changed', async () => {
  const context = await seeded()
  assert.equal(
    await editCount(context, (doc) => {
      const [first] = doc.sparks
      if (first) first.title = toLabel('renamed')
    }),
    1
  )
  assert.equal(
    await editCount(context, (doc) => {
      viewOf(doc, 'Home').sort = 'date'
    }),
    1,
    'the views bookmark only'
  )
  assert.equal(
    await editCount(context, (doc) => {
      doc.prefs.columns = 7
    }),
    0
  )
})

test('reordering sparks in FireDial moves as few bookmarks as it takes', async () => {
  const context = await seeded()
  const moves = await editCount(context, (doc) => {
    moveInView(doc, viewOf(doc, 'All'), [SparkId.parse(2)], SparkId.parse(0), false)
  })
  assert.equal(moves, 1 + 1, 'one move, and the views bookmark')
  assert.deepEqual(context.api.shape(), ['c', 'a', 'b', ...DATA])
})

test('a removal that Firefox already made is not made again', async () => {
  const { store, api, kv, settle } = await seeded()
  await api.remove(api.child('b').id)
  await store.commit((doc) => {
    doc.sparks = doc.sparks.filter((item) => item.title !== 'b')
    return undefined
  })
  const writes = api.writes
  await settle()
  assert.equal(api.writes - writes, 2, 'the label and views bookmarks only')
  const map = parseMap(kv.data.get('bookmarkMap'))
  assert.equal(map.sparks.size, 2)
  assert.equal(kv.data.get('syncedRev'), store.revision)
})

test('the map is saved along the way of a long push', async () => {
  const context = await setup()
  await context.store.commit((doc) => {
    for (let index = 0; index < 120; index++) spark(doc, `s${index}`)
    return undefined
  })
  context.kv.sets.length = 0
  await context.settle()
  assert.equal(context.kv.sets.filter((keys) => keys.join() === 'bookmarkMap').length, 2)
})

for (const merge of STATES) {
  test(`a pull takes everything from Firefox, even over the limits; duplicates become one bookmark (${state(merge)})`, async () => {
    const { store, api, settle } = await seeded(merge)
    const folder = api.folder()
    for (let index = 0; index < LIMITS.sparks; index++) folder.children?.push({ id: `many${index}`, title: 'm', type: 'bookmark', url: 'https://m.example/' })
    await settle()
    assert.equal(store.doc.sparks.length, merge ? 1 + 3 : LIMITS.sparks + 3)
    assert.equal(api.shape().filter((title) => title === 'm').length, merge ? 1 : LIMITS.sparks)
  })
}

test('jobs asked for at once run one after the other', async () => {
  const context = await setup()
  await context.store.commit((doc) => {
    spark(doc, 'a')
    return undefined
  })
  await Promise.all([context.sync.requestPush(), context.sync.requestPush(), context.sync.start()])
  assert.deepEqual(context.api.shape(), ['a', 'FireDial views'])
  assert.equal(context.api.root.children?.filter((node) => node.title === 'FireDial').length, 1, 'one folder')
})

test('a failed job is logged and the next one runs', async () => {
  const context = await seeded()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const getChildren = vi.spyOn(context.api, 'getChildren').mockImplementation(() => Promise.reject(new Error('down')))
  context.kv.data.delete('bookmarkMap')
  await context.settle()
  assert.equal(errors.mock.calls.length, 1)
  assert.equal(errors.mock.calls[0]?.[0], 'FireDial bookmark sync:')
  getChildren.mockRestore()
  await context.settle()
  assert.deepEqual(context.api.shape(), ['a', 'b', 'c', ...DATA])
})

test('a folder that can not be read once made is logged', async () => {
  const context = await setup()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => errors.mockRestore())
  vi.spyOn(context.api, 'getSubTree').mockRejectedValue(new Error('down'))
  await context.settle()
  assert.deepEqual(errors.mock.calls, [['FireDial bookmark sync:', new Error('Bookmark folder vanished')]])
})

test('a push alone leaves edits in Firefox for the pull', async () => {
  const { store, kv, api } = await seeded()
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  await new BookmarkSync(store, kv, api, api.browserTree).requestPush()
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
})

test('a pull waits for Firefox to calm down, and pushes what FireDial changed first', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { store, api, sync } = await seeded()
  const settled = async (): Promise<void> => {
    for (let turn = 0; turn < 50; turn++) await new Promise(setImmediate)
  }
  await store.commit((doc) => {
    spark(doc, 'd')
    return undefined
  })
  await sync.requestPush()
  assert.deepEqual(api.shape(), ['a', 'b', 'c', 'd', ...DATA])
  api.child('c').title = 'renamed'
  sync.requestPull()
  vi.advanceTimersByTime(299)
  sync.requestPull()
  vi.advanceTimersByTime(299)
  await settled()
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'd'])
  vi.advanceTimersByTime(1)
  await settled()
  assert.deepEqual(titles(store), ['a', 'b', 'renamed', 'd'])
  await store.commit((doc) => {
    spark(doc, 'e')
    return undefined
  })
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  sync.requestPull()
  vi.advanceTimersByTime(300)
  await settled()
  assert.deepEqual(titles(store), ['a', 'b', 'renamed', 'd', 'e', 'new'])
})

const labelSparks = (titlesToLabel: readonly string[], label: string) => (doc: Doc) => {
  addLabels(
    doc.sparks.filter((item) => titlesToLabel.includes(item.title)),
    [LabelName.parse(label)]
  )
  return undefined
}

test('without labels there is no label bookmark', async () => {
  const context = await setup()
  await context.store.commit((doc) => {
    spark(doc, 'a')
    return undefined
  })
  await context.settle()
  assert.deepEqual(context.api.shape(), ['a', 'FireDial views'])
})

test('a label change on one device reaches the other, removals too', async () => {
  const first = await seeded()
  await first.store.commit(labelSparks(['a'], 'web'))
  await first.settle()
  const second = await secondDevice(first.api)
  assert.deepEqual(labelsOf(second.store), [['Home', 'web'], ['Home'], ['Linux']])
  await second.store.commit((doc) => {
    removeLabels(doc.sparks, ['web'])
    return labelSparks(['b'], 'news')(doc)
  })
  await second.settle()
  await first.settle()
  assert.deepEqual(labelsOf(first.store), [['Home'], ['Home', 'news'], ['Linux']])
  await first.store.commit((doc) => {
    removeLabels(doc.sparks, ['news', 'home', 'linux'])
    return undefined
  })
  await first.settle()
  await second.settle()
  assert.deepEqual(labelsOf(second.store), [[], [], []], 'the last label gone is gone there too')
})

test('a synced state with labels and views causes no writes', async () => {
  const { store, api, settle } = await seeded()
  await store.commit(labelSparks(['a', 'b'], 'docs'))
  await settle()
  const writes = api.writes
  await settle()
  await settle()
  assert.equal(api.writes, writes)
})

test('broken data bookmarks leave labels and views alone', async () => {
  const { store, api, settle } = await seeded()
  api.child('FireDial labels').url = 'https://firedial.invalid/labels/1-2#%7B%7D'
  api.child('FireDial views').url = 'https://firedial.invalid/views/1-1#%7Bbroken'
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  await settle()
  assert.deepEqual(labelsOf(store), [['Home'], ['Home'], ['Linux'], []])
  assert.deepEqual(
    store.doc.views.map((view) => view.title),
    ['All', 'Home', 'Linux']
  )
})

test('label data longer than one address is split and joined again', () => {
  const labels: Record<string, LabelName[]> = {}
  for (let index = 0; index < 3000; index += 1) labels[`bookmark-${index}`] = [LabelName.parse(`Label number ${index}`)]
  const urls = labelDataUrls(labels)
  assert.ok(urls.length > 1)
  for (const url of urls) assert.ok(url.length < 65_000, String(url.length))
  const nodes: TreeNode[] = urls.map((url, index) => ({ id: `n${index}`, title: 'FireDial labels', type: 'bookmark', url }))
  assert.deepEqual(readLabelData([...nodes].reverse()), new Map(Object.entries(labels)), 'in any order')
  assert.equal(readLabelData(nodes.slice(1)), null, 'a part missing')
  assert.equal(readLabelData([]), null)
  assert.equal(readLabelData([{ id: 'x', title: '', type: 'bookmark', url: 'https://firedial.invalid/labels/1-1#%7Bbroken' }]), null)
})

test('label data keeps only valid labels, each once', () => {
  const [url] = labelDataUrls({ b1: ['docs', 'Docs', 'Two Words', '', 'a,b'].map((text) => LabelName.parse(text)) })
  assert.ok(url)
  assert.deepEqual(readLabelData([{ id: 'x', title: '', type: 'bookmark', url }]), new Map([['b1', ['docs', 'Two Words', 'a,b']]]))
})

test('view data reads back, and broken views are left out', () => {
  const rule = { all: false, include: [LabelName.parse('a')], exclude: [], words: [], order: [] }
  const urls = viewDataUrls([{ kind: 'normal', title: LabelName.parse('Work'), sort: 'name', rule, order: ['b1', 'b2'] }])
  const nodes: TreeNode[] = urls.map((url, index) => ({ id: `v${index}`, title: 'FireDial views', type: 'bookmark', url }))
  assert.deepEqual(readViewData(nodes), [{ kind: 'normal', title: 'Work', sort: 'name', rule, order: ['b1', 'b2'] }])
  assert.equal(readViewData([]), null)
})

test('data bookmarks: ten parts and more read back; a stray, mixed or unreadable part spoils them', () => {
  const labels: Record<string, LabelName[]> = {}
  for (let index = 0; index < 16_000; index += 1) labels[`bookmark-${index}`] = [LabelName.parse(`Label number ${index}`)]
  const urls = labelDataUrls(labels)
  assert.ok(urls.length >= 10, String(urls.length))
  const node = (url: string, index = 0): TreeNode => ({ id: `n${index}`, title: 'FireDial labels', type: 'bookmark', url })
  const nodes = urls.map(node)
  assert.equal(readLabelData(nodes)?.size, 16_000)
  const prefix = 'https://firedial.invalid/labels/'
  assert.equal(readLabelData([...nodes, node(`${prefix}x1-1#%7B%7D`)]), null, 'a part with junk before its number')
  assert.equal(readLabelData([node(`${prefix}1-1#%7B%7D`), node(`${prefix}2-2#`)]), null, 'parts that disagree on how many there are')
  assert.equal(readLabelData([node(`${prefix}1-1#%E0%A4%A`)]), null, 'text that does not decode')
  assert.deepEqual(
    readLabelData([node(`${prefix}1-1#${encodeURIComponent(JSON.stringify({ b1: 'docs', b2: ['Docs'] }))}`)]),
    new Map([
      ['b1', []],
      ['b2', ['Docs']]
    ]),
    'labels that are no list count as none'
  )
  const [view] = viewDataUrls([])
  assert.ok(view)
  assert.deepEqual(
    readViewData([
      {
        id: 'v',
        title: '',
        type: 'bookmark',
        url: view.replace(/#.*/, `#${encodeURIComponent(JSON.stringify([{ kind: 'normal', title: 'W', order: 'b1' }]))}`)
      }
    ])?.[0]?.order,
    [],
    'an order that is no list is empty'
  )
})

test('data bookmarks with parts out of place are broken', () => {
  const data = (...parts: string[]): TreeNode[] =>
    parts.map((part, index) => ({ id: `n${index}`, title: '', type: 'bookmark', url: `https://firedial.invalid/labels/${part}` }))
  assert.deepEqual(readLabelData(data('1-1#%7B%7D')), new Map(), 'whole')
  assert.equal(readLabelData(data('1-2#%7B%7D', '3-2#x')), null, 'a part past the last')
  assert.equal(readLabelData(data('0-1#%7B%7D')), null, 'a part before the first')
  assert.equal(readLabelData(data('0-2#x', '1-2#%7B%7D')), null, 'a part before the first, among the others')
  assert.equal(readLabelData(data('1-2#%7B', '2-3#%7D')), null, 'parts of different counts')
  assert.equal(readLabelData(data('x1-1#%7B%7D')), null, 'not at the start')
  assert.equal(readLabelData(data('1-0#')), null, 'no parts')
})

test("a bookmark whose address FireDial can't take leaves its spark as it was, and makes none", async () => {
  const { store, api, settle } = await seeded()
  const long = `https://long.example/${'x'.repeat(LIMITS.url)}`
  api.child('a').url = long
  api.child('a').title = 'edited'
  await api.create({ parentId: api.folder().id, title: 'new', url: long })
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
  assert.equal(store.doc.sparks[0]?.url, 'https://a.example')
})

test('a removal in FireDial leaves the map and the bookmarks at once', async () => {
  const { store, api, kv, sync } = await seeded()
  await store.commit((doc) => {
    doc.sparks = doc.sparks.filter((item) => item.title !== 'b')
    return undefined
  })
  await sync.requestPush()
  assert.deepEqual(api.shape(), ['a', 'c', ...DATA])
  assert.equal(parseMap(kv.data.get('bookmarkMap')).sparks.size, 2)
})

for (const merge of STATES) {
  test(`two sparks of the same address keep a bookmark each, also when adopted again; merged, one (${state(merge)})`, async () => {
    const context = await setup(undefined, merge)
    await context.store.commit((doc) => {
      for (const title of ['one', 'two']) allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse('https://same.example/'), thumb: null })
      return undefined
    })
    await context.settle()
    context.kv.data.delete('bookmarkMap')
    context.kv.data.delete('syncedRev')
    await context.settle()
    assert.deepEqual(context.api.shape(), [...(merge ? ['two'] : ['one', 'two']), 'FireDial views'])
    assert.deepEqual(titles(context.store), merge ? ['two'] : ['one', 'two'])
  })
}

test('swapping two neighbors moves one bookmark', async () => {
  const context = await seeded()
  const moves = await editCount(context, (doc) => {
    moveInView(doc, viewOf(doc, 'All'), [SparkId.parse(1)], SparkId.parse(0), false)
  })
  assert.equal(moves, 1 + 1, 'one move, and the views bookmark')
  assert.deepEqual(context.api.shape(), ['b', 'a', 'c', ...DATA])
})

test('the last spark gone takes the label bookmark with it', async () => {
  const { store, api, settle } = await seeded()
  await store.commit((doc) => {
    doc.sparks = []
    return undefined
  })
  await settle()
  assert.deepEqual(api.shape(), ['FireDial views'])
})

test('a spark without a bookmark is logged, and puts nothing about itself in the data', async () => {
  const context = await setup()
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await context.store.commit((doc) => {
    allocView(doc, 'Work')
    spark(doc, 'a', 'Work')
    const refused = allocSpark(doc, { title: toLabel('refused'), url: SparkUrl.parse('https://r.example'), thumb: null })
    addTo([refused], viewOf(doc, 'Work'))
    moveInView(doc, viewOf(doc, 'Work'), [refused.id], null, false)
    return undefined
  })
  await context.settle()
  assert.equal(warnings.mock.calls[0]?.[0], 'FireDial bookmark sync:')
  const folder = context.api.folder().children ?? []
  const a = context.api.child('a').id
  assert.deepEqual(
    [...(readLabelData(folder.filter((node) => node.title === 'FireDial labels')) ?? [])],
    [
      [',', []],
      [a, ['Work']]
    ]
  )
  const work = readViewData(folder.filter((node) => node.title === 'FireDial views'))?.find((view) => view.title === 'Work')
  assert.deepEqual(work?.order, [a])
})

const keepLabels = async (device: Setup, ...labels: string[]): Promise<void> => {
  await device.store.commit((doc) => {
    doc.labels = labels.map((text) => LabelName.parse(text))
    return undefined
  })
  await device.settle()
}

// No more writes and no more changes, however often both devices look.
async function settled(...devices: Setup[]): Promise<void> {
  const look = (): unknown[] => devices.map(({ api, store }) => [api.writes, store.revision])
  const before = look()
  for (const device of [...devices, ...devices]) await device.settle()
  assert.deepEqual(look(), before, 'settled')
}

// The label data as another browser might have left it.
function rewriteLabels(api: FakeBookmarks, change: (labels: Record<string, unknown>) => Record<string, unknown>): void {
  const node = api.child('FireDial labels')
  const [head, text] = (node.url ?? '').split('#')
  const labels = z.record(z.string(), z.unknown()).parse(JSON.parse(decodeURIComponent(text ?? '')))
  node.url = `${head}#${encodeURIComponent(JSON.stringify(change(labels)))}`
}

test('labels kept without a spark reach the other device, more than a spark holds, and the last one gone is gone there too', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const many = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => `l${index}`)
  await keepLabels(first, ...many)
  await second.settle()
  assert.deepEqual(second.store.doc.labels, many)
  await settled(first, second)
  await keepLabels(second, 'one')
  await first.settle()
  assert.deepEqual(first.store.doc.labels, ['one'])
  await keepLabels(first)
  await second.settle()
  assert.deepEqual(second.store.doc.labels, [])
  assert.deepEqual(labelsOf(second.store), [['Home'], ['Home'], ['Linux']], 'the labels on sparks stay')
  await settled(first, second)
})

test('kept labels are in the data under no bookmark, only All has the sparks by age, and a spark gets what it can hold', async () => {
  const context = await seeded()
  await keepLabels(context, 'kept')
  const seen: unknown[] = []
  rewriteLabels(context.api, (labels) => {
    seen.push(labels[''])
    return labels
  })
  assert.deepEqual(seen, [['kept']])
  assert.deepEqual(
    readViewData([context.api.child('FireDial views')])?.map((view) => view.sparksByAge?.length),
    [3, undefined, undefined]
  )
  const many = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => LabelName.parse(`l${index}`))
  const nodes = labelDataUrls({ '': many, b1: many }).map((url, index) => ({ id: `n${index}`, title: '', type: 'bookmark', url }))
  const read = readLabelData(nodes)
  assert.deepEqual([read?.get('')?.length, read?.get('b1')?.length], [many.length, LIMITS.labelsPerSpark])
})

test('views moved on one device are moved on the other', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  await first.store.commit((doc) => {
    doc.views.reverse()
    return undefined
  })
  await first.settle()
  await second.settle()
  const titlesOfViews = (store: Store): string[] => store.doc.views.map((view) => view.title)
  assert.deepEqual(titlesOfViews(second.store), ['Linux', 'Home', 'All'])
  await settled(first, second)
})

test('labels kept without a spark travel without any on a spark, and without any spark', async () => {
  const context = await setup()
  await keepLabels(context, 'kept')
  assert.deepEqual(context.api.shape(), ['FireDial labels', 'FireDial views'])
  const second = await secondDevice(context.api)
  assert.deepEqual(second.store.doc.labels, ['kept'])
  await keepLabels(second)
  await context.settle()
  assert.deepEqual(context.store.doc.labels, [])
  await settled(context, second)
})

test('the own order of the labels reaches the other device, and one that starts syncing adds its own behind', async () => {
  const arrange = async (device: Setup, ...labels: string[]): Promise<void> => {
    await device.store.commit((doc) => {
      doc.arranged = labels.map((text) => LabelName.parse(text))
      return undefined
    })
    await device.settle()
  }
  const first = await seeded()
  await arrange(first, 'Linux', 'Home')
  const second = await setup(first.api)
  await arrange(second, 'home', 'Mine')
  assert.deepEqual(second.store.doc.arranged, ['Linux', 'Home', 'Mine'])
  assert.ok(!second.store.doc.labels.includes(LabelName.parse('Mine')), 'an order makes no labels')
  await first.settle()
  assert.deepEqual(first.store.doc.arranged, ['Linux', 'Home', 'Mine'])
  await arrange(first)
  await second.settle()
  assert.deepEqual(second.store.doc.arranged, [])
  await settled(first, second)
})

test('a device that starts syncing adds its kept labels to those it finds', async () => {
  const first = await seeded()
  await keepLabels(first, 'theirs', 'Both')
  const second = await setup(first.api)
  await keepLabels(second, 'both', 'mine')
  assert.deepEqual(second.store.doc.labels, ['theirs', 'Both', 'mine'])
  await first.settle()
  assert.deepEqual(first.store.doc.labels, ['theirs', 'Both', 'mine'])
  await settled(first, second)
})

test('kept labels a device has while the bookmarks say none are left alone, until it changes them', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  await keepLabels(first, 'kept')
  await second.settle()
  // An older FireDial writes the label data: it drops what it doesn't know.
  rewriteLabels(first.api, ({ '': _kept, ...labels }) => labels)
  await settled(first, second)
  for (const { store } of [first, second]) assert.deepEqual(store.doc.labels, ['kept'])
  await keepLabels(first, 'kept', 'more')
  await second.settle()
  assert.deepEqual(second.store.doc.labels, ['kept', 'more'])
  await settled(first, second)
})

// The view data as an older FireDial writes it, with the views gone.
const OLD_VIEWS = ['unlabeled', 'offline', 'unsorted', 'organize'].map((kind) => ({ kind, title: kind, sort: 'name', order: [], rule: {}, age: 0 }))
function olderViews(api: FakeBookmarks, change: (view: Record<string, unknown>) => Record<string, unknown>[]): void {
  const node = api.child('FireDial views')
  const [head, text] = (node.url ?? '').split('#')
  const views = z.array(z.record(z.string(), z.unknown())).parse(JSON.parse(decodeURIComponent(text ?? '')))
  node.url = `${head}#${encodeURIComponent(JSON.stringify([...OLD_VIEWS, ...views.flatMap(change)]))}`
}

test('view data from an older FireDial: the views gone stay out, and nothing is written back', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const views = structuredClone(first.store.doc.views)
  olderViews(first.api, (view) => [view])
  await settled(first, second)
  assert.deepEqual(first.store.doc.views, views)
  // Its next change writes the data anew, once.
  const { writes } = first.api
  await first.store.commit((doc) => {
    viewOf(doc, 'Home').sort = 'date'
    return undefined
  })
  await first.settle()
  assert.equal(first.api.writes, writes + 1)
  await second.settle()
  assert.equal(viewOf(second.store.doc, 'Home').sort, 'date')
  await settled(first, second)
  const listed = readViewData([first.api.child('FireDial views')])?.map((view) => view.kind)
  assert.deepEqual(listed, ['all', 'normal', 'normal'])
})

// The data as a FireDial writes it that knows no name with a comma: such a label is gone, of the views
// called so the first is there, as View. It lists no labels either.
function withoutCommas(api: FakeBookmarks, change: (view: Record<string, unknown>) => Record<string, unknown>[] = (view) => [view]): void {
  const known = (labels: unknown): unknown[] =>
    z
      .array(z.string())
      .parse(labels)
      .filter((label) => !label.includes(','))
  rewriteLabels(api, ({ '': _listed, '#': _arranged, ',': _commas, ...labels }) =>
    Object.fromEntries(Object.entries(labels).map(([id, each]) => [id, known(each)]))
  )
  let isThere = false
  olderViews(api, ({ kind, title, sort, order, rule }) => {
    const { all, include, exclude } = z.object({ all: z.boolean(), include: z.unknown(), exclude: z.unknown() }).parse(rule)
    const isUnread = String(title).includes(',')
    if (isUnread && isThere) return []
    isThere ||= isUnread
    return change({ kind, title: isUnread ? 'View' : title, sort, order, rule: { all, include: known(include), exclude: known(exclude) } })
  })
}

async function withCommas(): Promise<Setup> {
  const context = await seeded()
  await context.store.commit((doc) => {
    keepingLabels(doc, [], () => {
      for (const title of ['one, two', 'three, four']) allocView(doc, title)
      spark(doc, 'd', 'three, four')
      addLabels(doc.sparks.slice(0, 2), [LabelName.parse('red, blue')])
      viewOf(doc, 'Home').rule.exclude = [LabelName.parse('no, never')]
    })
    return undefined
  })
  await context.settle()
  return context
}

test('an older FireDial costs no label and no view name with a comma, and the bookmarks have them again', async () => {
  const first = await withCommas()
  const second = await secondDevice(first.api)
  const { views } = structuredClone(first.store.doc)
  const labels = labelsOf(first.store)
  withoutCommas(first.api)
  for (const { settle } of [first, second, first]) await settle()
  await settled(first, second)
  for (const { store } of [first, second]) {
    assert.deepEqual(labelsOf(store), labels)
    assert.deepEqual(
      store.doc.views.map(({ title, rule }) => [title, rule]),
      views.map(({ title, rule }) => [title, rule])
    )
  }
  const third = await secondDevice(first.api)
  assert.deepEqual(labelsOf(third.store), labels)
  assert.deepEqual(
    third.store.doc.views.map(({ title }) => title),
    views.map(({ title }) => title)
  )
})

test('an older FireDial that starts syncing writes the labels only, and costs none with a comma', async () => {
  const first = await withCommas()
  const labels = labelsOf(first.store)
  const { views } = structuredClone(first.store.doc)
  const listed = structuredClone(first.api.child('FireDial views').url)
  withoutCommas(first.api)
  first.api.child('FireDial views').url = listed ?? ''
  // One that starts syncing now has nothing to put back, and doesn't say it has it all.
  const second = await setup(first.api)
  await second.store.commit((doc) => void spark(doc, 'mine'))
  await second.settle()
  for (const { settle } of [first, second]) await settle()
  for (const { store } of [first, second])
    assert.deepEqual(
      labelsOf(store).filter((each) => each.length),
      labels
    )
  assert.deepEqual(
    first.store.doc.views.map(({ title, rule }) => [title, rule]),
    views.map(({ title, rule }) => [title, rule])
  )
  await settled(first, second)
})

test('a view with a comma that an older FireDial renames or deletes is so here, and its others stay', async () => {
  const change = async (there: (view: Record<string, unknown>) => Record<string, unknown>[]): Promise<string[]> => {
    const context = await withCommas()
    withoutCommas(context.api, (view) => (view['title'] === 'View' ? there(view) : [view]))
    await context.settle()
    return context.store.doc.views.map(({ title }) => title).toSorted()
  }
  assert.deepEqual(await change((view) => [{ ...view, title: 'New' }]), ['All', 'Home', 'Linux', 'New', 'three, four'])
  assert.deepEqual(await change(() => []), ['All', 'Home', 'Linux', 'three, four'])
})

test('a label an older FireDial renames or takes away is gone here too, and one no spark had stays', async () => {
  const first = await seeded()
  await first.store.commit((doc) => {
    doc.labels = ['Home', 'kept', 'Linux'].map((text) => LabelName.parse(text))
    return undefined
  })
  await first.settle()
  const second = await secondDevice(first.api)
  rewriteLabels(first.api, ({ '': _listed, ...labels }) =>
    Object.fromEntries(Object.entries(labels).map(([id, each]) => [id, JSON.stringify(each).includes('Linux') ? ['Tux'] : each]))
  )
  olderViews(first.api, (view) => [view['title'] === 'Linux' ? { ...view, title: 'Tux', rule: { all: false, include: ['Tux'], exclude: [] } } : view])
  for (const { settle } of [first, second]) await settle()
  await settled(first, second)
  for (const { store } of [first, second]) {
    assert.deepEqual(store.doc.labels, ['Home', 'kept'])
    assert.deepEqual(knownLabels(store.doc), ['Home', 'kept', 'Tux'])
  }
})

test('the only label, one with a comma, deleted on one device is gone on the other', async () => {
  const first = await setup()
  await first.store.commit((doc) => void spark(doc, 'a').labels.push(LabelName.parse('red, blue')))
  await first.settle()
  const second = await secondDevice(first.api)
  await first.store.commit((doc) => {
    keepingLabels(doc, ['red, blue'], () => {
      deleteLabels(doc, ['red, blue'])
    })
    return undefined
  })
  await first.settle()
  await second.settle()
  assert.deepEqual(knownLabels(second.store.doc), [])
  await settled(first, second)
})

test('All renamed on an older device is called All here', async () => {
  const first = await seeded()
  const all = viewOf(first.store.doc, 'All').id
  olderViews(first.api, (view) => [view['kind'] === 'all' ? { ...view, title: 'Everything', sort: 'date' } : view])
  await first.settle()
  assert.equal(viewOf(first.store.doc, 'All').id, all)
  assert.equal(viewOf(first.store.doc, 'All').sort, 'date', 'the change came')
})

test('view data without words, from an older FireDial, leaves them as they are; data with them brings them', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const search = async (words: string[]): Promise<void> => {
    await first.store.commit((doc) => {
      viewOf(doc, 'Home').rule.words = words
      return undefined
    })
    await first.settle()
  }
  await search(['rome'])
  await second.settle()
  const words = (store: Store): string[] => viewOf(store.doc, 'Home').rule.words
  assert.deepEqual(words(second.store), ['rome'])
  olderViews(first.api, ({ rule, ...each }) => {
    const { words: _, ...old } = z.looseObject({}).parse(rule)
    return [{ ...each, rule: old }]
  })
  await settled(first, second)
  for (const { store } of [first, second]) assert.deepEqual(words(store), ['rome'])
  await search([])
  await second.settle()
  assert.deepEqual(words(second.store), [])
})

test('view data without an order of the chips, from an older FireDial, leaves it as it is; data with one brings it', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const setRule = async (words: string[], order: string[]): Promise<void> => {
    await first.store.commit((doc) => {
      const include = ['Home', 'x'].map((label) => LabelName.parse(label))
      viewOf(doc, 'Home').rule = { all: false, include, exclude: [], words, order, strict: true }
      return undefined
    })
    await first.settle()
  }
  await setRule(['rome', 'bus'], ['label home', 'text bus', 'label x', 'text rome'])
  await second.settle()
  const rules = (): unknown[] => [first, second].map(({ store }) => viewOf(store.doc, 'Home').rule)
  const rule = {
    all: false,
    include: ['Home', 'x'],
    exclude: [],
    words: ['rome', 'bus'],
    order: ['label home', 'text bus', 'label x', 'text rome'],
    strict: true
  }
  assert.deepEqual(rules(), [rule, rule])
  const olderRules = (words: string[]): void => {
    olderViews(first.api, ({ rule: whole, ...each }) => {
      const { order: _, ...old } = z.looseObject({}).parse(whole)
      return [{ ...each, rule: each['title'] === 'Home' ? { ...old, words } : old }]
    })
  }
  olderRules(['rome', 'bus'])
  await settled(first, second)
  assert.deepEqual(rules(), [rule, rule])
  // Words it took off and added: the order goes on with those that are left.
  olderRules(['new', 'bus'])
  await first.settle()
  await second.settle()
  const changed = { ...rule, words: ['new', 'bus'], order: ['label home', 'text bus', 'label x', 'text new'] }
  assert.deepEqual(rules(), [changed, changed])
  // One that repeats the lists is none, and brings the others back to it.
  await setRule(['new', 'bus'], ['label home', 'label x', 'text new', 'text bus'])
  await second.settle()
  assert.deepEqual(rules(), [
    { ...changed, order: [] },
    { ...changed, order: [] }
  ])
})

test('a strict rule reaches the other device, and view data from an older FireDial leaves it so', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  await first.store.commit((doc) => {
    viewOf(doc, 'Home').rule = { all: false, include: [LabelName.parse('x')], exclude: [], words: [], order: [], strict: true }
    return undefined
  })
  await first.settle()
  await second.settle()
  const strict = (): unknown[] => [first, second].map(({ store }) => viewOf(store.doc, 'Home').rule.strict)
  assert.deepEqual(strict(), [true, true])
  olderViews(first.api, ({ rule: whole, ...each }) => {
    const { order: _, strict: __, ...old } = z.looseObject({}).parse(whole)
    return [{ ...each, rule: old }]
  })
  await settled(first, second)
  assert.deepEqual(strict(), [true, true])
  assert.deepEqual(
    [first, second].map(({ store }) => viewOf(store.doc, 'Home').rule.include),
    [['x'], ['x']],
    'without its own label'
  )
})

test('view data without words still brings the rest of a rule', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  olderViews(first.api, ({ rule, ...each }) => {
    const { words: _, ...old } = z.looseObject({}).parse(rule)
    return [{ ...each, rule: each['title'] === 'Home' ? { ...old, include: ['theirs'] } : old }]
  })
  await second.settle()
  assert.deepEqual(viewOf(second.store.doc, 'Home').rule.include, ['theirs'])
})

test('a spark the bookmark API refuses stays when the deleted folder comes back', async () => {
  const { store, api, settle } = await seeded()
  await store.commit((doc) => {
    const [first] = doc.sparks
    if (first) first.title = toLabel('refused')
    return undefined
  })
  await settle()
  await api.remove(api.folder().id)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await settle()
  await settle()
  assert.deepEqual(titles(store), ['refused', 'b', 'c'])
  // Only the refused creation failed: nothing tried to move a bookmark that is gone.
  for (const [, error] of warn.mock.calls) assert.match(String(error), /Invalid bookmark/)
  warn.mockRestore()
})

test('a new bookmark with an address FireDial takes comes in beside one it refuses', async () => {
  const { store, api, settle } = await seeded()
  api.child('a').url = `https://long.example/${'x'.repeat(LIMITS.url)}`
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'new'])
  assert.equal(store.doc.sparks[3]?.thumb, null)
})

test('a deleted view leaves no gap in the ages the data gives the views', async () => {
  const { store, api, settle } = await seeded()
  await store.commit((doc) => {
    doc.views = doc.views.filter((view) => view.title !== 'Home')
    return undefined
  })
  await settle()
  const views = readViewData([api.child('FireDial views')]) ?? []
  assert.deepEqual(
    views.map((view) => view.age).sort((a, b) => Number(a) - Number(b)),
    views.map((_, index) => index)
  )
})

test('a push does not try to move a bookmark Firefox removed and will not take back', async () => {
  const { store, api, kv } = await seeded()
  await store.commit((doc) => {
    const [first] = doc.sparks
    if (first) first.title = toLabel('refused')
    return undefined
  })
  await new BookmarkSync(store, kv, api, api.browserTree).requestPush()
  await api.remove(api.child('refused').id)
  await store.commit((doc) => {
    const [, second] = doc.sparks
    if (second) second.title = toLabel('edited')
    return undefined
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  await new BookmarkSync(store, kv, api, api.browserTree).requestPush()
  assert.deepEqual(
    warn.mock.calls.map(([, error]) => String(error)),
    ['Error: Invalid bookmark']
  )
  warn.mockRestore()
})

test('a view the data gives no age counts as the newest', async () => {
  const first = await seeded()
  olderViews(first.api, ({ age, ...each }) => [each['title'] === 'Home' ? each : { ...each, age }])
  const second = await secondDevice(first.api)
  assert.ok(viewOf(second.store.doc, 'Linux').id < viewOf(second.store.doc, 'Home').id)
})

// The views' names with what they include, in their order.
const viewsIn = ({ store }: Setup): string[] =>
  store.doc.views.filter((view) => view.kind === 'normal').map(({ title, rule }) => `${title}: ${[...rule.include, ...rule.words].join(' ')}`)
const idsOf = ({ store }: Setup): number[] => store.doc.views.filter((view) => view.kind === 'normal').map((view) => view.id)

// Two views called Home, the second one with a text.
async function twins(): Promise<Setup> {
  const first = await seeded()
  await first.store.commit((doc) => {
    allocView(doc, 'Home').rule.words = ['rome']
    return undefined
  })
  await first.settle()
  return first
}

test('two views of the same name are two on every device, whichever changes, moves or goes', async () => {
  const first = await twins()
  const second = await secondDevice(first.api)
  assert.deepEqual(viewsIn(second), ['Home: Home', 'Linux: Linux', 'Home: Home rome'])
  const [plain, linux, rome] = idsOf(second)
  await settled(first, second)

  await first.store.commit((doc) => {
    doc.views.reverse()
    return undefined
  })
  await first.settle()
  await second.settle()
  assert.deepEqual(viewsIn(second), ['Home: Home rome', 'Linux: Linux', 'Home: Home'])
  assert.deepEqual(idsOf(second), [rome, linux, plain], 'each is still the one it was')

  await second.store.commit((doc) => {
    const view = doc.views.find((each) => each.id === rome) ?? assert.fail()
    view.title = LabelName.parse('Trip')
    doc.views = doc.views.filter((each) => each.id !== linux)
    return undefined
  })
  await second.settle()
  const before = idsOf(first)
  await first.settle()
  assert.deepEqual(viewsIn(first), ['Trip: Home rome', 'Home: Home'])
  assert.deepEqual(idsOf(first), [before[0], before[2]], 'renamed, it is the same one')
  await settled(first, second)

  await first.store.commit((doc) => {
    doc.views = doc.views.filter((view) => view.title !== 'Home')
    return undefined
  })
  await first.settle()
  await second.settle()
  assert.deepEqual([viewsIn(second), idsOf(second)], [['Trip: Home rome'], [rome]])
  await settled(first, second)
})

test('view data without keys, from an older FireDial: known by name, one after the other, and nothing is written back', async () => {
  const first = await twins()
  const second = await secondDevice(first.api)
  const ids = idsOf(second)
  rewriteViews(first.api, (view) => ({ ...view, key: undefined, sort: view['title'] === 'Linux' ? 'date' : view['sort'] }))
  const { writes } = first.api
  await second.settle()
  await first.settle()
  assert.deepEqual(viewsIn(second), ['Home: Home', 'Linux: Linux', 'Home: Home rome'])
  assert.deepEqual(idsOf(second), ids)
  assert.equal(viewOf(first.store.doc, 'Linux').sort, 'date')
  await settled(first, second)
  assert.equal(first.api.writes, writes)
  const keys = (): unknown[] => readViewData([first.api.child('FireDial views')])?.map((view) => typeof view.key) ?? []
  assert.deepEqual(keys(), ['undefined', 'undefined', 'undefined', 'undefined'])
  await editCount(first, (doc) => {
    viewOf(doc, 'Linux').sort = 'name'
  })
  assert.deepEqual(keys(), ['undefined', 'string', 'string', 'string'], 'the next change writes them')
  await second.settle()
  assert.deepEqual(idsOf(second), ids)
  await settled(first, second)
})

test('an older FireDial changes the filter of a view and writes no key: still the same view', async () => {
  const context = await seeded()
  const ids = idsOf(context)
  rewriteViews(context.api, (view) => {
    const rule = z.record(z.string(), z.unknown()).parse(view['rule'])
    return { ...view, key: undefined, ...(view['title'] === 'Linux' ? { rule: { ...rule, include: ['Linux', 'rome'] } } : {}) }
  })
  await context.settle()
  assert.deepEqual(viewsIn(context), ['Home: Home', 'Linux: Linux rome'])
  assert.deepEqual(idsOf(context), ids)
})

test('a device with views of its own that starts syncing keeps them, and the others get them', async () => {
  const first = await seeded()
  const second = await setup(first.api)
  await second.store.commit((doc) => {
    for (const title of ['Mine', 'Linux']) allocView(doc, title)
    allocView(doc, 'Home').rule.words = ['mine']
    return undefined
  })
  await second.settle()
  const all = ['Home: Home', 'Linux: Linux', 'Mine: Mine', 'Home: Home mine']
  assert.deepEqual(viewsIn(second), all, 'Linux is the one there')
  await first.settle()
  assert.deepEqual(viewsIn(first), all)
  await settled(first, second)
})

test('a map from before the keys: views deleted on another device go, those here keep their ids', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const [home, linux] = idsOf(second)
  const { data } = second.kv
  data.set('bookmarkMap', z.object({ root: z.string(), sparks: z.unknown() }).parse(data.get('bookmarkMap')))
  assert.equal(parseMap(data.get('bookmarkMap')).views, null)
  assert.equal(parseMap({ root: null, sparks: [] }).views?.size, 0, 'nothing synced yet')
  await first.store.commit((doc) => {
    doc.views = doc.views.filter((view) => view.title !== 'Home')
    return undefined
  })
  await first.settle()
  await second.settle()
  assert.deepEqual(idsOf(second), [linux])
  assert.notEqual(home, linux)
  assert.deepEqual([...(parseMap(data.get('bookmarkMap')).views?.keys() ?? [])], [linux])
  await settled(first, second)
})

test('a bookmark deleted in the browser takes its spark, not its label', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  await first.store.commit((doc) => {
    doc.views = doc.views.filter((view) => view.kind === 'all')
    return undefined
  })
  await first.settle()
  await second.settle()
  await first.api.remove(first.api.child('c').id)
  await first.settle()
  await second.settle()
  for (const { store } of [first, second]) {
    assert.deepEqual(titles(store), ['a', 'b'])
    assert.deepEqual(knownLabels(store.doc), ['Home', 'Linux'])
    assert.deepEqual(store.doc.labels, ['Linux'])
  }
  await settled(first, second)
})

test("a spark whose address starts like FireDial's data stays a spark, through push and pull", async () => {
  const { store, api, settle } = await seeded()
  const urls = ['https://firedial.invalid/', 'https://firedial.invalid/labels/', 'https://firedial.invalid/views/1-1', 'https://firedial.invalid/x/1-1#a']
  await store.commit((doc) => {
    for (const url of urls) allocSpark(doc, { title: toLabel(url), url: SparkUrl.parse(url), thumb: null })
    return undefined
  })
  await settle()
  await settle()
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  await settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c', ...urls, 'new'])
  assert.deepEqual(api.shape().toSorted(), ['a', 'b', 'c', 'new', ...urls, ...DATA].toSorted())
})

const sparkOf = (doc: Doc, title: string): Spark => doc.sparks.find((each) => each.title === title) ?? assert.fail(`no ${title}`)
const edit = ({ store }: Setup, change: (doc: Doc) => void): Promise<boolean> =>
  store.commit((doc) => {
    change(doc)
    return undefined
  })

test('a bookmark renamed while its spark gets a label in FireDial: both stay, as one step to undo each', async () => {
  const context = await seeded()
  const { api, store } = context
  const [a, b] = [api.child('a'), api.child('b')]
  a.title = 'renamed'
  b.url = 'https://moved.example/'
  await edit(context, (doc) => {
    addLabels(doc.sparks.slice(0, 1), [LabelName.parse('web')])
    sparkOf(doc, 'b').title = toLabel('bee')
  })
  await context.settle()
  assert.deepEqual(
    store.doc.sparks.map(({ title, url, labels }) => [title, url, labels]),
    [
      ['renamed', 'https://a.example', ['Home', 'web']],
      ['bee', 'https://moved.example/', ['Home']],
      ['c', 'https://c.example', ['Linux']]
    ]
  )
  assert.deepEqual([a.title, b.title, b.url], ['renamed', 'bee', 'https://moved.example/'])
  await settled(context)
  await store.undo()
  await context.settle()
  assert.deepEqual([titles(store), a.title], [['a', 'bee', 'c'], 'a'])
  assert.deepEqual(labelsOf(store)[0], ['Home', 'web'])
  await settled(context)
})

test('the same thing changed in FireDial and in the bookmarks: FireDial counts, and the rest of both stays', async () => {
  const context = await seeded()
  const { api, store } = context
  const [a, b, c] = [api.child('a'), api.child('b'), api.child('c')]
  a.title = 'theirs'
  c.title = 'sea'
  await api.move(c.id, { parentId: api.folder().id, index: 0 })
  await edit(context, (doc) => {
    sparkOf(doc, 'a').title = toLabel('mine')
  })
  await context.settle()
  assert.deepEqual(titles(store), ['sea', 'mine', 'b'], 'and in the order of the bookmarks')
  await api.move(b.id, { parentId: api.folder().id, index: 0 })
  await edit(context, (doc) => doc.sparks.reverse())
  await context.settle()
  assert.deepEqual(titles(store), ['b', 'mine', 'sea'])
  assert.deepEqual(api.shape(), ['b', 'mine', 'sea', ...DATA])
  await settled(context)
})

test('two devices that change the same spark, view and labels before either looks keep both changes', async () => {
  const first = await seeded()
  await keepLabels(first, 'kept')
  const second = await secondDevice(first.api)
  await edit(first, (doc) => {
    addLabels(doc.sparks.slice(0, 1), [LabelName.parse('web')])
    viewOf(doc, 'Home').sort = 'date'
    allocView(doc, 'Theirs')
    doc.labels.push(LabelName.parse('one'))
  })
  await edit(second, (doc) => {
    addLabels(doc.sparks.slice(0, 1), [LabelName.parse('news')])
    sparkOf(doc, 'a').title = toLabel('renamed')
    viewOf(doc, 'Home').rule.words = ['mine']
    viewOf(doc, 'Linux').title = LabelName.parse('Tux')
    allocView(doc, 'Mine')
    doc.labels.push(LabelName.parse('two'))
  })
  const ids = idsOf(second)
  for (const { settle } of [first, second, first]) await settle()
  for (const device of [first, second]) {
    const { doc } = device.store
    assert.deepEqual(titles(device.store), ['renamed', 'b', 'c'])
    assert.deepEqual(sparkOf(doc, 'renamed').labels.toSorted(), ['Home', 'news', 'web'])
    assert.equal(viewOf(doc, 'Home').sort, 'date')
    assert.deepEqual(viewOf(doc, 'Home').rule.words, ['mine'])
    assert.deepEqual(viewsIn(device).toSorted(), ['Home: Home mine', 'Mine: Mine', 'Theirs: Theirs', 'Tux: Linux'])
    assert.deepEqual(doc.labels.toSorted(), ['kept', 'one', 'two'])
  }
  assert.deepEqual(
    ids.filter((id) => !idsOf(second).includes(id)),
    [],
    'the views here are still the ones they were'
  )
  await settled(first, second)
})

test('a label renamed on one device is so on a spark another one gave it meanwhile', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  await edit(first, (doc) => joinLabels(doc, [LabelName.parse('Linux')], LabelName.parse('Tux')))
  await edit(second, (doc) => addLabels(doc.sparks.slice(0, 1), [LabelName.parse('Linux')]))
  for (const { settle } of [first, second, first]) await settle()
  for (const { store } of [first, second]) assert.deepEqual(labelsOf(store), [['Home', 'Tux'], ['Home'], ['Tux']])
  await settled(first, second)
})

test('what comes or goes in the bookmarks while FireDial changes: new ones come in once, those gone come back', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  const { api } = first
  await edit(first, (doc) => {
    doc.views = doc.views.filter(({ title }) => title !== 'Home')
  })
  await first.settle()
  await api.remove(api.child('a').id)
  await api.create({ parentId: api.folder().id, title: 'new', url: 'https://new.example/' })
  await edit(second, (doc) => {
    sparkOf(doc, 'b').title = toLabel('bee')
    doc.views = doc.views.filter(({ title }) => title !== 'Linux')
  })
  for (const { settle } of [second, first]) await settle()
  for (const device of [first, second]) {
    assert.deepEqual(titles(device.store), ['a', 'bee', 'c', 'new'])
    assert.deepEqual(viewsIn(device), ['Home: Home'], 'one deleted here stays deleted')
  }
  await settled(first, second)
})

test('a push interrupted at any write and more changes: the newest count, and nothing is there twice', async () => {
  for (let writes = 0; writes < 8; writes++) {
    const context = await seeded()
    const { api, kv, store } = context
    await edit(context, (doc) => {
      sparkOf(doc, 'a').title = toLabel('once')
      spark(doc, 'd', 'Home')
      allocView(doc, 'New')
      doc.sparks.reverse()
    })
    // The background script stops: nothing it does from then on arrives.
    const stop = api.writes + writes
    const until = <T>(write: () => Promise<T>): Promise<T> => (api.writes >= stop ? new Promise(() => undefined) : write())
    const stopping: BookmarkApi = {
      getTree: () => api.getTree(),
      getChildren: (id) => api.getChildren(id),
      getSubTree: (id) => api.getSubTree(id),
      create: (details) => until(() => api.create(details)),
      update: (id, changes) => until(() => api.update(id, changes)),
      move: (id, destination) => until(() => api.move(id, destination)),
      remove: (id) => until(() => api.remove(id)),
      removeTree: (id) => until(() => api.removeTree(id))
    }
    void new BookmarkSync(store, { ...kv, set: (items) => until(() => kv.set(items)) }, stopping, api.browserTree).requestPush()
    for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate)
    const next: Setup = { ...context, settle: () => new BookmarkSync(store, kv, api, api.browserTree).start() }
    await edit(next, (doc) => {
      sparkOf(doc, 'once').title = toLabel('twice')
      viewOf(doc, 'New').sort = 'date'
    })
    await next.settle()
    assert.deepEqual(titles(store), ['d', 'c', 'b', 'twice'], `after ${writes} writes`)
    assert.deepEqual(viewsIn(next), ['Home: Home', 'Linux: Linux', 'New: New'])
    assert.equal(viewOf(store.doc, 'New').sort, 'date')
    assert.deepEqual(api.shape().toSorted(), ['d', 'c', 'b', 'twice', ...DATA].toSorted())
    await settled(next)
  }
})

test('a folder deleted and made anew says nothing about what changed before', async () => {
  const context = await seeded()
  await context.api.remove(context.api.folder().id)
  const folder = await context.api.create({ parentId: 'unfiled_____', title: 'FireDial' })
  await context.api.create({ parentId: folder.id, title: 'old', url: 'https://a.example/' })
  await edit(context, (doc) => {
    sparkOf(doc, 'b').title = toLabel('bee')
  })
  await context.settle()
  assert.deepEqual(titles(context.store), ['a', 'bee', 'c'])
  await settled(context)
})

test('a change made while the push looks at the folder is in it as well', async () => {
  const context = await seeded()
  const { api, store } = context
  api.child('a').title = 'renamed'
  await edit(context, (doc) => {
    sparkOf(doc, 'b').title = toLabel('bee')
  })
  const read = api.getSubTree.bind(api)
  vi.spyOn(api, 'getSubTree').mockImplementationOnce(async (id) => {
    await edit({ ...context, store: await opened(context.kv) }, (doc) => {
      sparkOf(doc, 'c').title = toLabel('sea')
    })
    return read(id)
  })
  await context.settle()
  assert.deepEqual(titles(store), ['renamed', 'bee', 'sea'])
  assert.deepEqual(api.shape(), ['renamed', 'bee', 'sea', ...DATA])
  await settled(context)
})

async function opened(kv: KeyValue): Promise<Store> {
  const store = new Store(kv, noLock)
  await store.load()
  return store
}

// A push whose storage writes are lost, all of them or all but the map, which a long push saves along the way.
async function cutShort({ store, kv, api }: Setup, saved: 'nothing' | 'the map'): Promise<void> {
  const set: KeyValue['set'] = (items) => (saved === 'the map' ? kv.set({ bookmarkMap: items['bookmarkMap'] }) : Promise.resolve())
  await new BookmarkSync(store, { ...kv, set }, api, api.browserTree).requestPush()
}

const push = ({ sync }: Setup): Promise<void> => sync.requestPush()

// A map as a FireDial from before the keys of the views left it.
function forgetKeys({ kv }: Setup): void {
  kv.data.set('bookmarkMap', z.object({ root: z.string(), sparks: z.unknown() }).parse(kv.data.get('bookmarkMap')))
}

const viewData = (api: FakeBookmarks) => readViewData([api.child('FireDial views')]) ?? []
const viewNames = ({ store }: Setup): string[] => store.doc.views.map(({ title }) => title)

test('data bookmarks of ten parts and more are not sparks, and an address that only contains such a part is one', async () => {
  const context = await seeded()
  const { api, store } = context
  const parentId = api.folder().id
  for (const part of ['labels/10-12#x', 'labels/1-12#x', 'views/11-11#x'])
    await api.create({ parentId, title: 'data', url: `https://firedial.invalid/${part}` })
  await api.create({ parentId, title: 'spark', url: 'https://firedial.invalid/labels/x1-1#a' })
  await context.settle()
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'spark'])
})

test('a new bookmark makes a spark without an image', async () => {
  const context = await seeded()
  await context.api.create({ parentId: context.api.folder().id, title: 'new', url: 'https://new.example/' })
  await context.settle()
  assert.equal(sparkOf(context.store.doc, 'new').thumb, null)
})

test('a view called All stays a view of its own, also before All', async () => {
  const first = await seeded()
  await edit(first, (doc) => {
    allocView(doc, 'All')
    doc.views.unshift(...doc.views.splice(-1))
  })
  await first.settle()
  const second = await secondDevice(first.api)
  assert.deepEqual(
    second.store.doc.views.map(({ kind, title }) => `${kind} ${title}`),
    ['normal All', 'all All', 'normal Home', 'normal Linux']
  )
})

test('view data without keys leaves a view made here alone', async () => {
  const first = await seeded()
  rewriteViews(first.api, (view) => ({ ...view, key: undefined }))
  const second = await setup(first.api)
  await edit(second, (doc) => allocView(doc, 'Mine'))
  await second.settle()
  assert.deepEqual(viewsIn(second).toSorted(), ['Home: Home', 'Linux: Linux', 'Mine: Mine'])
})

test('a map from before the keys knows views in data without keys by name, whatever their filter', async () => {
  const context = await seeded()
  const ids = idsOf(context)
  forgetKeys(context)
  rewriteViews(context.api, (view) => {
    const rule = z.record(z.string(), z.unknown()).parse(view['rule'])
    return { ...view, key: undefined, ...(view['title'] === 'Linux' ? { rule: { ...rule, include: ['Linux', 'rome'] } } : {}) }
  })
  await context.settle()
  assert.deepEqual(viewsIn(context), ['Home: Home', 'Linux: Linux rome'])
  assert.deepEqual(idsOf(context), ids)
})

test('a view another device calls View is not taken for the one with a comma here', async () => {
  const context = await withCommas()
  const keyOf = (title: string): string | undefined => viewData(context.api).find((view) => view.title === title)?.key
  const key = keyOf('one, two')
  context.kv.data.delete('bookmarkBase')
  rewriteViews(context.api, (view) => (view['title'] === 'one, two' ? { ...view, title: 'View', key: 'theirs' } : view))
  await edit(context, (doc) => {
    viewOf(doc, 'Home').sort = 'date'
  })
  await push(context)
  assert.equal(keyOf('one, two'), key)
})

test('what another device takes away from views called with a comma is gone here too', async () => {
  const first = await withCommas()
  const second = await secondDevice(first.api)
  await edit(first, (doc) => {
    doc.views = doc.views.filter(({ title }) => title !== 'three, four')
    viewOf(doc, 'Home').rule.exclude = []
  })
  await first.settle()
  await second.settle()
  assert.deepEqual(viewNames(second), ['All', 'Home', 'Linux', 'one, two'])
  assert.deepEqual(viewOf(second.store.doc, 'Home').rule.exclude, [])
})

test('data with commas and without keys is from a FireDial that reads commas: nothing is written back', async () => {
  const context = await withCommas()
  rewriteViews(context.api, (view) => ({ ...view, key: undefined }))
  const { writes } = context.api
  await context.settle()
  assert.equal(context.api.writes, writes)
})

test('a spark the data order does not know goes to the end, in a view with words too', async () => {
  for (const words of [[], ['example']]) {
    const context = await seeded()
    await edit(context, (doc) => {
      viewOf(doc, 'Home').rule.words = words
      allocSpark(doc, { title: toLabel('refused'), url: SparkUrl.parse('https://refused.example'), thumb: null })
      const made = sparkOf(doc, 'refused')
      addTo([made], viewOf(doc, 'Home'))
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await context.settle()
    await edit(context, (doc) => {
      const view = viewOf(doc, 'Home')
      view.sort = 'manual'
      moveInView(doc, view, [sparkOf(doc, 'refused').id], sparkOf(doc, shownIn(context.store, 'Home')[0] ?? '').id, false)
    })
    await context.settle()
    await context.api.update(context.api.child('a').id, { title: 'aa' })
    await context.settle()
    assert.equal(shownIn(context.store, 'Home').at(-1), 'refused', words.join())
    warn.mockRestore()
  }
})

test('a view another device adds under a name and filter used here comes in while this one changes', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  await edit(second, (doc) => allocView(doc, 'Linux'))
  await second.settle()
  await edit(first, (doc) => {
    sparkOf(doc, 'a').title = toLabel('renamed')
  })
  await push(first)
  assert.deepEqual(viewsIn(first), ['Home: Home', 'Linux: Linux', 'Linux: Linux'])
  const ids = idsOf(first)
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(
    ids.every((id) => id < first.store.doc.nextViewId),
    'a new view takes a new id'
  )
})

test('two views of one name and different filters made on two devices are both kept', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  for (const [device, word] of [
    [first, 'one'],
    [second, 'two']
  ] as const)
    await edit(device, (doc) => {
      allocView(doc, 'Mine').rule.words = [word]
    })
  await first.settle()
  await second.settle()
  assert.deepEqual(viewsIn(second).toSorted(), ['Home: Home', 'Linux: Linux', 'Mine: Mine one', 'Mine: Mine two'])
})

test('views a lost push wrote are not there twice', async () => {
  const context = await seeded()
  await edit(context, (doc) => {
    for (const title of ['One', 'Two']) allocView(doc, title)
  })
  await cutShort(context, 'nothing')
  await edit(context, (doc) => {
    viewOf(doc, 'One').sort = 'date'
  })
  await push(context)
  assert.deepEqual(viewNames(context), ['All', 'Home', 'Linux', 'One', 'Two'])
})

test('a view a push wrote before it stopped stays renamed or deleted here', async () => {
  for (const [change, names] of [
    [(doc: Doc) => (viewOf(doc, 'New').title = LabelName.parse('Other')), ['All', 'Home', 'Linux', 'Other']],
    [(doc: Doc) => (doc.views = doc.views.filter(({ title }) => title !== 'New')), ['All', 'Home', 'Linux']]
  ] as const) {
    const context = await seeded()
    await edit(context, (doc) => allocView(doc, 'New'))
    await cutShort(context, 'the map')
    await edit(context, change)
    await push(context)
    assert.deepEqual(viewNames(context), names)
  }
})

test('a map from before the keys takes the keys the data has, and gives new views one', async () => {
  const context = await seeded()
  const keys = viewData(context.api).map((view) => view.key)
  forgetKeys(context)
  const error = vi.spyOn(console, 'error')
  onTestFinished(() => {
    error.mockRestore()
  })
  await edit(context, (doc) => allocView(doc, 'New'))
  await push(context)
  const written = viewData(context.api).map((view) => view.key)
  assert.equal(error.mock.calls.length, 0)
  assert.deepEqual(written.slice(0, 3), keys)
  assert.equal(typeof written[3], 'string')
})

test('a view the data gives no age is placed by its age here', async () => {
  const context = await seeded()
  rewriteViews(context.api, (view) => (view['title'] === 'Home' ? { ...view, age: undefined } : view))
  await edit(context, (doc) => {
    allocView(doc, 'New')
  })
  await push(context)
  assert.deepEqual(
    viewData(context.api).map((view) => view.age),
    [0, 1, 2, 3]
  )
})

test('a change made while a push alone looks at the folder is pushed as well', async () => {
  const context = await seeded()
  const { api } = context
  await edit(context, (doc) => {
    sparkOf(doc, 'b').title = toLabel('bee')
  })
  api.child('a').title = 'renamed'
  const read = api.getSubTree.bind(api)
  vi.spyOn(api, 'getSubTree').mockImplementationOnce(async (id) => {
    await edit({ ...context, store: await opened(context.kv) }, (doc) => {
      sparkOf(doc, 'c').title = toLabel('sea')
    })
    return read(id)
  })
  await push(context)
  assert.deepEqual(api.shape(), ['renamed', 'bee', 'sea', ...DATA])
})

test('a push that finds its folder gone forgets what was in step, even when it then fails', async () => {
  const context = await seeded()
  const { api, kv } = context
  await api.remove(api.folder().id)
  vi.spyOn(api, 'create').mockRejectedValue(new Error('no'))
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  onTestFinished(() => {
    error.mockRestore()
  })
  await edit(context, (doc) => {
    sparkOf(doc, 'b').title = toLabel('bee')
  })
  await push(context)
  assert.equal(kv.data.has('bookmarkBase'), false)
})

test('a folder deleted while a push sorts it gets no more writes', async () => {
  const context = await seeded()
  const { api } = context
  const move = api.move.bind(api)
  vi.spyOn(api, 'move').mockImplementationOnce(async (id, destination) => {
    await move(id, destination)
    await api.remove(api.folder().id)
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => {
    warn.mockRestore()
  })
  await edit(context, (doc) => doc.sparks.unshift(...doc.sparks.splice(-1)))
  await push(context)
  assert.equal(warn.mock.calls.length, 0)
})

test('views from two devices that are too many together are all kept', async () => {
  const first = await seeded()
  const second = await secondDevice(first.api)
  for (const [device, name] of [
    [first, 'one'],
    [second, 'two']
  ] as const)
    await edit(device, (doc) => {
      for (let index = 0; index < 12; index++) allocView(doc, `${name} ${index}`)
    })
  await first.settle()
  await push(second)
  assert.equal(second.store.doc.views.length, 3 + 24)
})

test('a pull that finds nothing changed leaves what was in step as it is', async () => {
  const context = await seeded()
  await settled(context)
  context.kv.sets.length = 0
  await context.settle()
  assert.ok(!context.kv.sets.flat().includes('bookmarkBase'))
})

// A browser that can turn cloud sync on and off. cloud(on) is what the sync does: it stores its state, and the listeners hear of it.
async function cloudDevice(api = new FakeBookmarks()): Promise<Setup & { cloud: (on: boolean, key?: string) => Promise<void>; set: (on: boolean) => void }> {
  let isOn = false
  const kv = memory()
  const listeners: ((keys: ReadonlySet<string>) => void)[] = []
  kv.onChanged = (listener) => void listeners.push(listener)
  const store = new Store(kv, noLock)
  await store.load()
  const sync = new BookmarkSync(store, kv, api, api.browserTree, () => Promise.resolve(isOn))
  const cloud = async (on: boolean, key = 'sync'): Promise<void> => {
    isOn = on
    for (const listener of listeners) listener(new Set([key]))
    for (let turn = 0; turn < 100; turn++) await new Promise(setImmediate)
  }
  return { kv, store, api, sync, settle: () => sync.start(), cloud, set: (on) => (isOn = on) }
}

const change = (store: Store, edit: (doc: Doc) => void): Promise<boolean> =>
  store.commit((doc) => {
    edit(doc)
    return undefined
  })

// Sparks a, b and c in step with the folder, then cloud sync is on.
async function mirrored(api?: FakeBookmarks): Promise<Awaited<ReturnType<typeof cloudDevice>>> {
  const context = await cloudDevice(api)
  await change(context.store, (doc) => void ['a', 'b', 'c'].map((title) => spark(doc, title)))
  await context.settle()
  await context.cloud(true)
  return context
}

const linksOf = (api: FakeBookmarks): string[] =>
  (api.folder().children ?? []).filter(({ title }) => !DATA.includes(title)).map(({ title, url }) => `${title} ${url ?? 'none'}`)
const ABC = ['a https://a.example/', 'b https://b.example/', 'c https://c.example/']
const byHand = (api: FakeBookmarks, title: string, url: string): Promise<{ id: string }> => api.create({ parentId: api.folder().id, title, url })

test('while cloud sync is on, no change in the folder reaches the sparks, and the folder is put right again', async () => {
  const edits: Record<string, (api: FakeBookmarks) => unknown> = {
    renamed: (api) => (api.child('b').title = 'renamed'),
    'another URL': (api) => (api.child('b').url = 'https://other.example/'),
    deleted: (api) => api.remove(api.child('b').id),
    moved: (api) => api.move(api.child('c').id, { parentId: api.folder().id, index: 0 }),
    'the whole folder deleted': (api) => api.remove(api.folder().id)
  }
  for (const [what, edit] of Object.entries(edits)) {
    const { store, api, settle } = await mirrored()
    const { doc, revision } = store
    await edit(api)
    assert.notDeepEqual(api.root.children?.length ? linksOf(api) : [], ABC, what)
    await settle()
    assert.deepEqual(linksOf(api), ABC, what)
    assert.deepEqual([store.doc, store.revision], [doc, revision], what)
    const { writes } = api
    await settle()
    assert.equal(api.writes, writes, `${what}: nothing left to do`)
  }
})

test('while cloud sync is on, a folder that shows the sparks costs no write, and a bookmark deleted twice comes back twice', async () => {
  const { api, settle } = await mirrored()
  const { writes } = api
  await settle()
  assert.equal(api.writes, writes)
  for (let time = 0; time < 2; time++) {
    await api.remove(api.child('c').id)
    await settle()
    assert.deepEqual(linksOf(api), ABC)
  }
})

test('while cloud sync is on, bookmarks of the user stay as they are, in the folder and outside', async () => {
  const { store, api, settle } = await mirrored()
  await api.create({ parentId: 'unfiled_____', title: 'a', url: 'https://a.example/' })
  await byHand(api, 'mine', 'https://mine.example/')
  await byHand(api, 'my own title', 'https://a.example/')
  await api.create({ parentId: api.folder().id, title: 'Old group' })
  await settle()
  await change(store, (doc) => {
    spark(doc, 'd')
    doc.sparks.shift()
  })
  await settle()
  assert.deepEqual(titles(store), ['b', 'c', 'd'])
  assert.deepEqual(linksOf(api), [
    'b https://b.example/',
    'c https://c.example/',
    'd https://d.example/',
    'mine https://mine.example/',
    'my own title https://a.example/',
    'Old group none'
  ])
  assert.equal(api.child('a', api.root).url, 'https://a.example/')
})

test('cloud sync goes on: what changed in the folder before is read a last time, at once', async () => {
  const { store, api, settle, cloud } = await cloudDevice()
  await change(store, (doc) => void ['a', 'b', 'c'].map((title) => spark(doc, title)))
  await settle()
  api.child('a').title = 'renamed'
  await api.remove(api.child('b').id)
  await byHand(api, 'mine', 'https://mine.example/')
  await cloud(true, 'rev') // some other key: nobody looks
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
  await cloud(true)
  assert.deepEqual(titles(store), ['renamed', 'c', 'mine'])
  api.child('mine').title = 'later'
  await settle()
  assert.deepEqual(titles(store), ['renamed', 'c', 'mine'])
  assert.deepEqual(api.shape(), ['renamed', 'c', 'mine', 'FireDial views'])
})

test('cloud sync goes on with a change in FireDial not pushed yet: both sides stay', async () => {
  const { store, api, settle, set } = await cloudDevice()
  await change(store, (doc) => void ['a', 'b'].map((title) => spark(doc, title)))
  await settle()
  await byHand(api, 'mine', 'https://mine.example/')
  api.child('a').title = 'renamed'
  await change(store, (doc) => void spark(doc, 'c'))
  set(true)
  await settle()
  assert.deepEqual(titles(store).toSorted(), ['b', 'c', 'mine', 'renamed'])
  assert.deepEqual(api.shape().toSorted(), ['FireDial views', 'b', 'c', 'mine', 'renamed'])
})

test('cloud sync goes off: the folder shows the sparks first, then what is done in it counts again', async () => {
  const { store, api, settle, cloud, set } = await mirrored()
  await byHand(api, 'mine', 'https://mine.example/')
  api.child('a').title = 'renamed'
  await api.remove(api.child('b').id)
  await cloud(false)
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'mine'], 'only what FireDial never had is new')
  assert.deepEqual(linksOf(api), [...ABC, 'mine https://mine.example/'])
  api.child('a').title = 'renamed'
  await api.remove(api.child('b').id)
  await settle()
  assert.deepEqual(titles(store), ['renamed', 'c', 'mine'])
  set(true)
  await settle()
  set(false)
  api.child('c').title = 'old difference'
  await settle()
  assert.deepEqual(titles(store), ['renamed', 'c', 'mine'], 'the same when only a new start finds out')
})

test('cloud sync goes off while a change in the folder waits: that is an old difference', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { store, api, sync, set } = await mirrored()
  api.child('a').title = 'renamed'
  await byHand(api, 'mine', 'https://mine.example/')
  set(false)
  sync.requestPull()
  vi.advanceTimersByTime(300)
  for (let turn = 0; turn < 100; turn++) await new Promise(setImmediate)
  assert.deepEqual(titles(store), ['a', 'b', 'c', 'mine'])
})

test('cloud sync goes off, and a bookmark that was gone can not be made again: its spark stays', async () => {
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  onTestFinished(() => warnings.mockRestore())
  const { store, api, cloud } = await mirrored()
  await api.remove(api.child('b').id)
  const create = vi.spyOn(api, 'create').mockRejectedValue(new Error('no'))
  await cloud(false)
  create.mockRestore()
  assert.deepEqual(titles(store).toSorted(), ['a', 'b', 'c'])
  assert.ok(warnings.mock.calls.length)
})

test('cloud sync goes on and off again while the folder is read: it counts as off', async () => {
  const { store, api, cloud, set, settle } = await cloudDevice()
  await change(store, (doc) => void ['a', 'b'].map((title) => spark(doc, title)))
  await settle()
  const getSubTree = api.getSubTree.bind(api)
  let off: Promise<void> | undefined
  vi.spyOn(api, 'getSubTree').mockImplementation((id) => {
    off ??= cloud(false)
    return getSubTree(id)
  })
  set(true)
  await settle()
  await off
  api.child('a').title = 'renamed'
  await settle()
  assert.deepEqual(titles(store), ['renamed', 'b'])
})

test('without cloud sync the map says nothing about it; with it, a new start knows', async () => {
  const { kv, store, api, cloud } = await mirrored()
  assert.equal(parseMap(kv.data.get('bookmarkMap')).isMirror, true)
  api.child('a').title = 'renamed'
  await new BookmarkSync(store, kv, api, api.browserTree, () => Promise.resolve(true)).start()
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
  await cloud(false)
  assert.deepEqual(Object.keys(z.record(z.string(), z.unknown()).parse(kv.data.get('bookmarkMap'))), ['root', 'sparks', 'views'])
  const map = parseMap({ root: 'r', sparks: [], isMirror: 'x', mended: 'x' })
  assert.deepEqual([map.root, map.isMirror, map.mended], ['r', false, []])
  assert.deepEqual([parseMap(null).isMirror, parseMap(null).mended], [false, []])
})

test('two bookmarks for one spark: the older one stays, the same in every browser', async () => {
  for (const [dates, stays] of [
    [[1, 2], 0],
    [[2, 1], 1],
    [[undefined, 1], 0],
    [[1, undefined], 1],
    [[3, 3], 0]
  ] as const) {
    for (const mine of [0, 1]) {
      const { kv, store, api, settle } = await mirrored()
      const first = api.child('b')
      const { id } = await byHand(api, 'b', 'https://b.example')
      const second = api.folder().children?.find((node) => node.id === id) ?? assert.fail()
      Object.assign(first, { dateAdded: dates[0] })
      Object.assign(second, { dateAdded: dates[1] })
      const map = parseMap(kv.data.get('bookmarkMap'))
      const b = store.doc.sparks[1] ?? assert.fail()
      map.sparks.set(b.id, mine ? second.id : first.id)
      kv.data.set('bookmarkMap', { ...map, sparks: [...map.sparks], views: [...(map.views ?? [])] })
      await settle()
      assert.deepEqual(linksOf(api), ABC)
      assert.equal(api.child('b').id, stays ? second.id : first.id, `${dates.join()} ${mine}`)
      assert.equal(parseMap(kv.data.get('bookmarkMap')).sparks.get(b.id), api.child('b').id)
    }
  }
})

test('two sparks that are alike keep two bookmarks, and only a third one goes', async () => {
  const { kv, store, api, settle, cloud } = await cloudDevice()
  kv.data.set('prefs', { ...defaultPrefs(), mergeDuplicates: false })
  await store.load()
  await change(store, (doc) => void ['a', 'a'].map((title) => spark(doc, title)))
  await settle()
  await cloud(true)
  const ids = (): string[] => (api.folder().children ?? []).filter(({ title }) => title === 'a').map(({ id }) => id)
  const pair = ids()
  assert.equal(pair.length, 2)
  await byHand(api, 'a', 'https://a.example')
  await settle()
  assert.deepEqual(titles(store), ['a', 'a'])
  assert.deepEqual(ids(), pair)
})

test('without cloud sync, two bookmarks that are alike both stay', async () => {
  const { store, api, settle } = await seeded(false)
  await byHand(api, 'b', 'https://b.example')
  await settle()
  await change(store, (doc) => void spark(doc, 'd'))
  await settle()
  assert.deepEqual(titles(store).toSorted(), ['a', 'b', 'b', 'c', 'd'])
  assert.equal(api.shape().filter((title) => title === 'b').length, 2)
})

test('a browser that lacks the newest change and one that has it do not answer each other forever', async () => {
  const api = new FakeBookmarks()
  const here = await mirrored(api)
  const there = await cloudDevice(api)
  await there.settle()
  await there.cloud(true)
  assert.deepEqual(titles(there.store), ['a', 'b', 'c'])
  await change(here.store, (doc) => {
    Object.assign(doc.sparks[1] ?? assert.fail(), { title: 'newest' })
    doc.sparks.reverse()
  })
  for (let round = 0; round < 4; round++) for (const { settle } of [here, there]) await settle()
  const { writes } = api
  for (let round = 0; round < 4; round++) for (const { settle } of [here, there]) await settle()
  assert.equal(api.writes, writes)
  assert.deepEqual(api.shape(), ['c', 'newest', 'a', 'FireDial views'], 'the newer state counts')
  assert.deepEqual(
    [titles(here.store), titles(there.store)],
    [
      ['c', 'newest', 'a'],
      ['a', 'b', 'c']
    ]
  )
})

test('what was put right is put right again after the next change in FireDial, and so is another difference before it', async () => {
  const { kv, store, api, settle } = await mirrored()
  const rename = async (title: string): Promise<string | undefined> => {
    Object.assign(api.folder().children?.[0] ?? assert.fail(), { title })
    await settle()
    return api.shape()[0]
  }
  assert.equal(await rename('x'), 'a')
  const [look] = parseMap(kv.data.get('bookmarkMap')).mended
  assert.match(look ?? '', /^[0-9a-f]{64}$/)
  assert.equal(await rename('y'), 'a')
  assert.equal(await rename('x'), 'x', 'another browser says so')
  await byHand(api, 'mine', 'https://mine.example/')
  assert.equal(await rename('x'), 'x', "the user's own bookmark makes no difference")
  await change(store, (doc) => void spark(doc, 'd'))
  await settle()
  assert.equal(api.shape()[0], 'a')
  assert.equal(await rename('x'), 'a')
})

test('while cloud sync is on, a folder that is right is only looked at, and other news of the sync are none here', async () => {
  const { kv, store, settle, cloud } = await mirrored()
  kv.sets.length = 0
  await settle()
  assert.deepEqual(kv.sets, [])
  const load = vi.spyOn(store, 'load')
  await cloud(true)
  assert.equal(load.mock.calls.length, 0)
})

test('while cloud sync is on, the deleted folder comes back without any spark as well', async () => {
  const { api, settle, cloud } = await cloudDevice()
  await settle()
  await cloud(true)
  await api.remove(api.folder().id)
  await settle()
  assert.deepEqual(api.shape(), ['FireDial views'])
})

test('of two bookmarks for one spark the older one is kept, not one with a title of its own', async () => {
  const { kv, store, api, settle } = await mirrored()
  const first = api.child('b')
  const { id } = await byHand(api, 'b', 'https://b.example')
  const own = await byHand(api, 'my own title', 'https://b.example')
  await api.move(own.id, { parentId: api.folder().id, index: 0 })
  const map = parseMap(kv.data.get('bookmarkMap'))
  map.sparks.set(store.doc.sparks[1]?.id ?? assert.fail(), id) // the younger one
  kv.data.set('bookmarkMap', { ...map, sparks: [...map.sparks], views: [...(map.views ?? [])] })
  await settle()
  assert.deepEqual(linksOf(api), [...ABC, 'my own title https://b.example/'])
  assert.equal(api.child('b').id, first.id)
})

test("a spark keeps its bookmark, renamed by hand, over a new one like the spark's", async () => {
  const { api, settle } = await mirrored()
  const { id } = api.child('a')
  api.child('a').title = 'renamed'
  await byHand(api, 'a', 'https://a.example')
  await settle()
  await settle()
  assert.deepEqual(linksOf(api), ABC)
  assert.equal(api.child('a').id, id)
})

test('two sparks that are alike each get a bookmark again when one of theirs is deleted', async () => {
  const { kv, store, api, settle, cloud } = await cloudDevice()
  kv.data.set('prefs', { ...defaultPrefs(), mergeDuplicates: false })
  await store.load()
  await change(store, (doc) => void ['a', 'a'].map((title) => spark(doc, title)))
  await settle()
  await cloud(true)
  await api.remove(api.child('a').id)
  await settle()
  assert.deepEqual(api.shape(), ['a', 'a', 'FireDial views'])
  assert.equal(new Set(parseMap(kv.data.get('bookmarkMap')).sparks.values()).size, 2)
})

test('a change in FireDial not pushed yet goes before the look at the folder', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { store, api, sync } = await mirrored()
  const rename = async (): Promise<void> => {
    Object.assign(api.folder().children?.[0] ?? assert.fail(), { title: 'x' })
    sync.requestPull()
    vi.advanceTimersByTime(300)
    for (let turn = 0; turn < 100; turn++) await new Promise(setImmediate)
  }
  await rename()
  await change(store, (doc) => void Object.assign(doc.sparks[2] ?? assert.fail(), { title: 'new' }))
  await rename()
  assert.deepEqual(api.shape(), ['a', 'b', 'new', 'FireDial views'])
})
