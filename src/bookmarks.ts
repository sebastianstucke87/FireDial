// Two-way sync with native bookmarks, for Firefox Sync and bookmark tools: a "FireDial" folder
// in Other Bookmarks with one bookmark per spark, in All's order, plus data bookmarks for the
// labels and the views. Images stay local.
//
// Push makes the bookmarks match the store after a change in FireDial, pull makes the store match
// the bookmarks after a change in Firefox. Both only compare and fix, so running either one again
// changes nothing, and the bookmark events of a push run into a pull that finds nothing to do.
// Pull goes through the store like any change, so even a deletion in Firefox can be undone.
// Push never removes what it doesn't know: only bookmarks it made or adopted. Folders inside
// FireDial's folder are left alone.

import * as z from 'zod/mini'

import {
  allocSpark,
  allocViewId,
  knowsWords,
  labelKey,
  listOf,
  makeView,
  restoreOrganize,
  sameAddress,
  sameLabel,
  SparkId,
  toLabel,
  toLabelNames,
  toSparkUrl,
  validLabels,
  viewSchema
} from './model.ts'
import type { Doc, LabelName, Spark, View } from './model.ts'
import type { BookmarkTree } from './browser/index.ts'
import type { KeyValue, Store } from './store.ts'

function rootTitle(): string {
  return 'FireDial'
}

const SAVE_EVERY = 50 // bookmark writes between saving the map, so a crash can't orphan many
const PULL_DELAY = 300 // ms: Firefox Sync and bulk edits fire many events in a row

export interface TreeNode {
  id: string
  title: string
  type?: string | undefined
  folderType?: string | undefined
  syncing?: boolean | undefined
  url?: string | null | undefined
  children?: TreeNode[] | undefined
}

export interface BookmarkApi {
  getTree(): Promise<TreeNode[]>
  getChildren(id: string): Promise<TreeNode[]>
  getSubTree(id: string): Promise<TreeNode[]>
  create(details: { parentId: string; title: string; url?: string }): Promise<{ id: string }>
  update(id: string, changes: { title?: string; url?: string }): Promise<unknown>
  move(id: string, destination: { parentId: string; index: number }): Promise<unknown>
  remove(id: string): Promise<void>
  removeTree(id: string): Promise<void>
}

interface BookmarkMap {
  root: string | null
  sparks: Map<SparkId, string>
}

function emptyMap(): BookmarkMap {
  return { root: null, sparks: new Map() }
}

function entries<S extends z.ZodMiniType>(key: S) {
  return z.catch(listOf(z.tuple([key, z.string()])), [])
}

export function parseMap(raw: unknown): BookmarkMap {
  const result = z.object({ root: z.catch(z.nullable(z.string()), null), sparks: entries(SparkId) }).safeParse(raw)
  if (!result.success) return emptyMap()
  const { root, sparks } = result.data
  return { root, sparks: new Map(sparks) }
}

function serializeMap(map: BookmarkMap): Record<string, unknown> {
  return { root: map.root, sparks: [...map.sparks] }
}

// Labels and views travel in bookmarks of their own in the FireDial folder, as JSON in the address
// of a domain that never exists. Sparks are named by their bookmark id there, which Firefox Sync
// keeps. Firefox takes addresses up to about 65 000 characters, so the JSON is split over as many
// as it takes.
function dataUrl(): string {
  return 'https://firedial.invalid/'
}
function labelData(): string {
  return `${dataUrl()}labels/`
}
function viewData(): string {
  return `${dataUrl()}views/`
}
const DATA_CHUNK = 60_000 // characters of JSON in one address
// Where the label data has the labels kept without a spark: no bookmark has this id, so a FireDial
// from before them passes over it. It drops them when it writes, so data without them says nothing.
const KEPT = ''

const urlOf = (node: TreeNode): string => node.url ?? ''
const childrenOf = (node: TreeNode | undefined): TreeNode[] => node?.children ?? []

function isData(tree: BookmarkTree, node: TreeNode): boolean {
  return tree.isBookmark(node) && urlOf(node).startsWith(dataUrl())
}
function isSpark(tree: BookmarkTree, node: TreeNode): boolean {
  return tree.isBookmark(node) && !isData(tree, node)
}
function childBookmarks(tree: BookmarkTree, node: TreeNode): TreeNode[] {
  return childrenOf(node).filter((child) => isSpark(tree, child))
}
function dataOf(tree: BookmarkTree, root: TreeNode, prefix: string): TreeNode[] {
  return childrenOf(root).filter((node) => isData(tree, node) && urlOf(node).startsWith(prefix))
}

// The addresses that hold this value: part/parts#JSON, in order.
function dataUrls(prefix: string, value: unknown): string[] {
  const text = encodeURIComponent(JSON.stringify(value))
  const chunks = Array.from({ length: Math.ceil(text.length / DATA_CHUNK) }, (_, index) => text.slice(index * DATA_CHUNK, (index + 1) * DATA_CHUNK))
  return chunks.map((chunk, index) => `${prefix}${index + 1}-${chunks.length}#${chunk}`)
}

// The value; undefined without data bookmarks, or with some of them missing or broken.
function readData(prefix: string, nodes: readonly TreeNode[]): unknown {
  const parts = new Map<number, string | undefined>()
  let total = 0
  for (const node of nodes) {
    const match = /^(\d+)-(\d+)#(.*)/s.exec(urlOf(node).slice(prefix.length))
    if (!match) return undefined
    const [, index, count, chunk] = match
    if (total && total !== Number(count)) return undefined
    total = Number(count)
    if (Number(index) < 1 || Number(index) > total) return undefined // a part that can't belong
    parts.set(Number(index), chunk)
  }
  if (!total || parts.size !== total) return undefined
  try {
    return JSON.parse(decodeURIComponent(Array.from({ length: total }, (_, index) => parts.get(index + 1)).join('')))
  } catch {
    // a broken part
  }
  return undefined
}

export function labelDataUrls(labels: Readonly<Record<string, readonly LabelName[]>>): string[] {
  return dataUrls(labelData(), labels)
}

// The labels by bookmark id, and those without a spark; null without label bookmarks, or with
// broken ones, for then they say nothing about which labels a spark has.
export function readLabelData(nodes: readonly TreeNode[]): Map<string, LabelName[]> | null {
  const data = z.record(z.string(), z.catch(z.array(z.unknown()), [])).safeParse(readData(labelData(), nodes))
  return data.success ? new Map(Object.entries(data.data).map(([id, labels]) => [id, id === KEPT ? validLabels(labels) : toLabelNames(labels)])) : null
}

// A view as synced: its order by bookmark id. Ids differ from browser to browser, so what Date
// added goes by comes along: age, its place among the views, the oldest first, and with All
// sparksByAge, the sparks' bookmark ids, the oldest first. Data from before that has neither.
function syncedViewSchema() {
  return z.object({
    ...viewSchema().shape,
    id: z.optional(z.unknown()),
    order: z.catch(listOf(z.string()), []),
    age: z.catch(z.optional(z.number()), undefined),
    sparksByAge: z.catch(z.optional(listOf(z.string())), undefined)
  })
}
type SyncedView = z.infer<ReturnType<typeof syncedViewSchema>>

export function viewDataUrls(views: readonly SyncedView[]): string[] {
  return dataUrls(viewData(), views)
}

export function readViewData(nodes: readonly TreeNode[]): SyncedView[] | null {
  const raw = readData(viewData(), nodes)
  return raw === undefined ? null : listOf(syncedViewSchema()).parse(raw)
}

// Firefox stores URLs normalized: https://a.example becomes https://a.example/.
function sameUrl(a: string, b: string): boolean {
  return sameAddress(a) === sameAddress(b)
}

// What's left of an address once a site's redirects don't matter: to https, to or from www.
function pageOf(url: string): string {
  try {
    const { protocol, hostname, port, pathname, search, hash } = new URL(url)
    return `${protocol === 'https:' ? 'http:' : protocol}//${hostname.replace(/^www\./, '')}:${port}${pathname}${search}${hash}`
  } catch {
    return url
  }
}

export function samePage(a: string, b: string): boolean {
  return pageOf(a) === pageOf(b)
}

function reversed<Id>(map: ReadonlyMap<Id, string>): Map<string, Id> {
  return new Map([...map].map(([id, bookmarkId]) => [bookmarkId, id]))
}

// Puts the ranked items in rank order, in the places ranked items hold; the others stay put.
function sortRanked<Item extends { id: number }>(items: readonly Item[], rank: ReadonlyMap<number, number>): Item[] {
  const ranked = items.filter((item) => rank.has(item.id)).sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  let next = 0
  return items.map((item) => (rank.has(item.id) ? (ranked[next++] ?? item) : item))
}

// The items in the order of the keys, the others after them, as they were.
function inOrder<Item>(items: readonly Item[], keys: readonly string[], keyOf: (item: Item) => string): Item[] {
  const rank = new Map(keys.map((key, index) => [key, index]))
  const rankOf = (item: Item): number => rank.get(keyOf(item)) ?? keys.length
  return items.toSorted((a, b) => rankOf(a) - rankOf(b))
}

// What's known about the age stays, so browsers that disagree don't rewrite each other's. What's
// missing goes before the next newer one here, or to the end.
function mergeByAge(known: readonly string[], own: readonly string[]): string[] {
  const kept = new Set(known)
  const before = new Map<string, string[]>()
  let missing: string[] = []
  for (const key of own) {
    if (kept.has(key)) {
      before.set(key, missing)
      missing = []
    } else missing.push(key)
  }
  return [...[...kept].flatMap((key) => [...(before.get(key) ?? []), key]), ...missing]
}

const byId = (a: { id: number }, b: { id: number }): number => a.id - b.id

// What makes a view the same one in every browser.
function viewKey(view: { kind: View['kind']; title: string }): string {
  return view.kind === 'normal' ? `normal:${labelKey(view.title)}` : view.kind
}

function viewsByAge(synced: readonly SyncedView[]): string[] {
  return synced
    .flatMap((view) => (view.age === undefined ? [] : { id: view.age, key: viewKey(view) }))
    .sort(byId)
    .map(({ key }) => key)
}

function sparksByAge(synced: readonly SyncedView[]): string[] {
  return synced.find((view) => view.kind === 'all')?.sparksByAge ?? []
}

// The views as the bookmarks have them: views keep their ids where kind, or title for a normal
// view, match. An order names sparks by bookmark id; sparks it doesn't know go to the end. Data from
// before Organize has none, or a normal view called so: this browser's stays. Whether that has a name
// the data must get back. hasWords: whether the data is from a FireDial that knows a rule's words;
// else they stay, too.
function applyViews(doc: Doc, synced: readonly SyncedView[], sparkIds: ReadonlyMap<string, SparkId>, hasWords: boolean): boolean {
  restoreOrganize(synced, doc.sparks)
  const views = new Map(doc.views.map((view) => [viewKey(view), view]))
  const organize = synced.some((view) => view.kind === 'organize') ? undefined : views.get('organize')
  for (const item of inOrder(synced, viewsByAge(synced), viewKey)) {
    if (!views.has(viewKey(item))) views.set(viewKey(item), makeView(allocViewId(doc), item.kind, item.title))
  }
  doc.views = synced.flatMap((item) => {
    const view = views.get(viewKey(item))
    if (!view) return []
    const rule = hasWords ? item.rule : { ...item.rule, words: view.rule.words }
    return { ...view, title: item.title, sort: item.sort, rule, order: item.order.flatMap((id) => sparkIds.get(id) ?? []) }
  })
  if (!organize) return false
  doc.views.splice(doc.views.findIndex((view) => view.kind === 'all') + 1, 0, organize)
  return !sameLabel(organize.title, 'Organize')
}

// Pull: the doc takes over the folder. New bookmarks become sparks, what's gone from the folder
// goes from the doc, and the order of the bookmarks is All's order. Sparks a push couldn't map stay.
// Whether the folder lacks something that only this browser has.
function applyTree(doc: Doc, root: TreeNode, map: BookmarkMap, tree: BookmarkTree): boolean {
  const sparkIds = reversed(map.sparks)
  const seen = new Set<SparkId>()
  const position = new Map<number, number>()
  const labels = readLabelData(dataOf(tree, root, labelData()))
  const views = readViewData(dataOf(tree, root, viewData()))
  const nodes = childBookmarks(tree, root)
  const sparks = new Map(doc.sparks.map((spark) => [spark.id, spark]))
  const sparkOf = (node: TreeNode): Spark | undefined => {
    const known = sparkIds.get(node.id)
    return known === undefined ? undefined : sparks.get(known)
  }

  // New ones the oldest first, for the ids to follow the age.
  const made = new Map<string, Spark>()
  for (const node of inOrder(nodes, sparksByAge(views ?? []), (each) => each.id)) {
    const url = toSparkUrl(urlOf(node))
    if (url && !sparkOf(node)) made.set(node.id, allocSpark(doc, { title: toLabel(node.title), url, thumb: null }))
  }

  for (const node of nodes) {
    const spark = sparkOf(node)
    const url = toSparkUrl(urlOf(node))
    if (spark) seen.add(spark.id)
    const target = spark ?? made.get(node.id)
    if (!url || !target) continue
    map.sparks.set(target.id, node.id)
    seen.add(target.id)
    target.title = toLabel(node.title)
    if (!sameUrl(target.url, url)) target.url = url
    if (labels) target.labels = labels.get(node.id) ?? []
    position.set(target.id, position.size)
  }

  for (const id of map.sparks.keys()) {
    if (!seen.has(id)) map.sparks.delete(id)
  }
  const mapped = new Set(sparkIds.values())
  doc.sparks = sortRanked(
    doc.sparks.filter((spark) => seen.has(spark.id) || !mapped.has(spark.id)),
    position
  )
  doc.labels = labels?.get(KEPT) ?? doc.labels
  return views !== null && applyViews(doc, views, reversed(map.sparks), knowsWords(readData(viewData(), dataOf(tree, root, viewData()))))
}

// The folder with what's in it; undefined once it's deleted.
async function fetchRoot(api: BookmarkApi, id: string): Promise<TreeNode | undefined> {
  const [root] = await api.getSubTree(id).catch(() => [])
  return root
}

// The folder the map names; undefined while there's none yet, or once it's deleted.
async function mappedRoot(api: BookmarkApi, map: BookmarkMap): Promise<TreeNode | undefined> {
  return map.root === null ? undefined : fetchRoot(api, map.root)
}

// Other Bookmarks, where FireDial's folder goes.
async function otherBookmarks(api: BookmarkApi, tree: BookmarkTree): Promise<string> {
  const [top] = await api.getTree()
  const other = tree.otherBookmarks(childrenOf(top))
  if (!other) throw new Error('No Other Bookmarks')
  return other.id
}

async function findFolder(api: BookmarkApi, tree: BookmarkTree, parent: string): Promise<TreeNode | undefined> {
  return (await api.getChildren(parent)).find((node) => tree.isFolder(node) && node.title === rootTitle())
}

// FireDial's folder is in the bookmarks already, e.g. brought by browser sync from another device.
export async function hasBookmarkFolder(api: BookmarkApi, tree: BookmarkTree): Promise<boolean> {
  return (await findFolder(api, tree, await otherBookmarks(api, tree))) !== undefined
}

// The root folder. It comes back if it's gone: deleting it must not wipe FireDial.
async function ensureRoot(api: BookmarkApi, tree: BookmarkTree, map: BookmarkMap): Promise<TreeNode> {
  const current = await mappedRoot(api, map)
  if (current) return current
  map.sparks.clear()
  const parent = await otherBookmarks(api, tree)
  const id = (await findFolder(api, tree, parent))?.id ?? (await api.create({ parentId: parent, title: rootTitle() })).id
  map.root = id
  const root = await fetchRoot(api, id)
  if (!root) throw new Error('Bookmark folder vanished')
  return root
}

class Pusher {
  private readonly api: BookmarkApi
  private readonly tree: BookmarkTree
  private readonly map: BookmarkMap
  private readonly save: () => Promise<void>
  private writes = 0

  constructor(api: BookmarkApi, tree: BookmarkTree, map: BookmarkMap, save: () => Promise<void>) {
    this.api = api
    this.tree = tree
    this.map = map
    this.save = save
  }

  // One failed bookmark must not stop the rest: the spark just stays local until the next push.
  private async attempt<T>(write: () => Promise<T>): Promise<T | null> {
    try {
      const result = await write()
      if (++this.writes === SAVE_EVERY) {
        this.writes = 0
        await this.save()
      }
      return result
    } catch (error) {
      console.warn('FireDial bookmark sync:', error)
      return null
    }
  }

  private async removeStale(doc: Doc, root: TreeNode): Promise<void> {
    const sparkIds = new Set(doc.sparks.map((spark) => spark.id))
    const present = new Set(childBookmarks(this.tree, root).map((node) => node.id))
    for (const [id, bookmarkId] of this.map.sparks) {
      if (sparkIds.has(id)) continue
      this.map.sparks.delete(id)
      if (present.has(bookmarkId)) await this.attempt(() => this.api.remove(bookmarkId))
    }
  }

  private async pushSparks(doc: Doc, root: TreeNode): Promise<void> {
    const children = childBookmarks(this.tree, root)
    const taken = new Set(this.map.sparks.values())
    for (const spark of doc.sparks) {
      const mapped = this.map.sparks.get(spark.id)
      // Else a bookmark nobody claims with this address: an interrupted first sync, or a reinstall.
      const node = children.find((item) => item.id === mapped) ?? children.find((item) => sameUrl(urlOf(item), spark.url) && !taken.has(item.id))
      if (!node) {
        const created = await this.attempt(() => this.api.create({ parentId: root.id, title: spark.title, url: spark.url }))
        if (created) this.map.sparks.set(spark.id, created.id)
        continue
      }
      taken.add(node.id)
      this.map.sparks.set(spark.id, node.id)
      if (node.title !== spark.title || !sameUrl(urlOf(node), spark.url)) {
        await this.attempt(() => this.api.update(node.id, { title: spark.title, url: spark.url }))
      }
    }
  }

  // The bookmarks in All's order at the top of the folder, from a fresh look at it; data
  // bookmarks and folders follow.
  private async arrange(doc: Doc, rootId: string): Promise<void> {
    const root = await fetchRoot(this.api, rootId)
    if (!root) return
    const current = childrenOf(root).map((node) => node.id)
    const wanted = doc.sparks.flatMap((spark) => this.map.sparks.get(spark.id) ?? []).filter((id) => current.includes(id))
    for (const [index, id] of wanted.entries()) {
      if (current[index] === id) continue
      await this.attempt(() => this.api.move(id, { parentId: root.id, index }))
      current.splice(current.indexOf(id), 1)
      current.splice(index, 0, id)
    }
  }

  // Writes data bookmarks only where they differ.
  private async writeData(root: TreeNode, nodes: readonly TreeNode[], urls: readonly string[], title: string): Promise<void> {
    for (const [index, url] of urls.entries()) {
      const node = nodes[index]
      if (!node) await this.attempt(() => this.api.create({ parentId: root.id, title, url }))
      else if (node.url !== url) await this.attempt(() => this.api.update(node.id, { url }))
    }
    for (const node of nodes.slice(urls.length)) await this.attempt(() => this.api.remove(node.id))
  }

  // None at all while there never was a label. A push speaks only for its own sparks: labels of
  // bookmarks it hasn't pulled yet, say on a device that just started syncing, stay as they are, and
  // so do those kept without a spark there. Once some were kept, an empty list says they went.
  private async pushLabels(doc: Doc, root: TreeNode, fresh: boolean): Promise<void> {
    const nodes = dataOf(this.tree, root, labelData())
    const present = new Set(childBookmarks(this.tree, root).map((node) => node.id))
    const own = new Set(this.map.sparks.values())
    const labels: Record<string, LabelName[]> = {}
    const synced = readLabelData(nodes) ?? new Map<string, LabelName[]>()
    for (const [id, theirs] of synced) {
      if (present.has(id) && !own.has(id) && theirs.length) labels[id] = theirs
    }
    const kept = synced.get(KEPT)
    if (kept || doc.labels.length) labels[KEPT] = fresh ? validLabels([...(kept ?? []), ...doc.labels]) : doc.labels
    for (const spark of doc.sparks) {
      const id = this.map.sparks.get(spark.id)
      if (id !== undefined && spark.labels.length) labels[id] = spark.labels
    }
    if (!nodes.length && !Object.keys(labels).length) return
    const sorted = Object.fromEntries(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))) // a reorder changes no label
    const urls = Object.keys(sorted).length || present.size ? labelDataUrls(sorted) : [] // no bookmark left to label
    await this.writeData(root, nodes, urls, 'FireDial labels')
  }

  // A device that hasn't synced yet leaves views it finds alone: the pull after this push takes them.
  private async pushViews(doc: Doc, root: TreeNode, fresh: boolean): Promise<void> {
    const nodes = dataOf(this.tree, root, viewData())
    const synced = readViewData(nodes)
    if (fresh && synced) return
    const present = new Set(childBookmarks(this.tree, root).map((node) => node.id))
    const bookmarksOf = (ids: readonly SparkId[]): string[] => ids.flatMap((id) => this.map.sparks.get(id) ?? [])
    const sparks = mergeByAge(
      sparksByAge(synced ?? []).filter((id) => present.has(id)),
      bookmarksOf(doc.sparks.toSorted(byId).map((spark) => spark.id))
    )
    const own = doc.views.toSorted(byId).map(viewKey)
    const ages = new Map(
      mergeByAge(
        viewsByAge(synced ?? []).filter((key) => own.includes(key)),
        own
      ).map((key, age) => [key, age])
    )
    const views = doc.views.map((view) => ({
      kind: view.kind,
      title: view.title,
      sort: view.sort,
      rule: view.rule,
      order: bookmarksOf(view.order),
      age: ages.get(viewKey(view)),
      ...(view.kind === 'all' ? { sparksByAge: sparks } : {})
    }))
    await this.writeData(root, nodes, viewDataUrls(views), 'FireDial views')
  }

  async push(doc: Doc): Promise<void> {
    const fresh = this.map.root === null
    await this.removeStale(doc, await ensureRoot(this.api, this.tree, this.map))
    const root = await ensureRoot(this.api, this.tree, this.map) // what's left: nothing removed may be adopted
    await this.pushSparks(doc, root)
    await this.arrange(doc, root.id)
    const now = await fetchRoot(this.api, root.id)
    if (!now) return
    await this.pushLabels(doc, now, fresh)
    await this.pushViews(doc, now, fresh)
  }
}

// Runs in the background script, one job at a time. A job asked for while one runs waits for it.
export class BookmarkSync {
  private readonly store: Store
  private readonly kv: KeyValue
  private readonly api: BookmarkApi
  private readonly tree: BookmarkTree
  private running = false
  private wantPush = false
  private wantPull = false
  private pullTimer: ReturnType<typeof setTimeout> | undefined

  constructor(store: Store, kv: KeyValue, api: BookmarkApi, tree: BookmarkTree) {
    this.store = store
    this.kv = kv
    this.api = api
    this.tree = tree
  }

  requestPush(): Promise<void> {
    this.wantPush = true
    return this.pump()
  }

  requestPull(): void {
    clearTimeout(this.pullTimer)
    this.pullTimer = setTimeout(() => {
      this.wantPull = true
      void this.pump()
    }, PULL_DELAY)
  }

  // At startup: unsynced changes in FireDial first, then whatever happened to the bookmarks.
  start(): Promise<void> {
    this.wantPush = true
    this.wantPull = true
    return this.pump()
  }

  // Resolves once nothing is left to do, or at once when another call is already at it.
  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.wantPush || this.wantPull) {
        if (this.wantPush) {
          this.wantPush = false
          await this.push()
        } else {
          this.wantPull = false
          await this.pull()
        }
      }
    } catch (error) {
      console.error('FireDial bookmark sync:', error)
    } finally {
      this.running = false
    }
  }

  private async readSyncState(): Promise<{ map: BookmarkMap; syncedRev: number }> {
    const { bookmarkMap, syncedRev } = await this.kv.get(['bookmarkMap', 'syncedRev'])
    return { map: parseMap(bookmarkMap), syncedRev: Number(syncedRev) || 0 }
  }

  private async push(): Promise<void> {
    await this.store.load()
    const { map, syncedRev } = await this.readSyncState()
    const { doc, revision } = this.store
    if (revision === syncedRev && map.root !== null) return
    const save = (): Promise<void> => this.kv.set({ bookmarkMap: serializeMap(map) })
    await new Pusher(this.api, this.tree, map, save).push(doc)
    await this.kv.set({ bookmarkMap: serializeMap(map), syncedRev: revision })
  }

  private async pull(): Promise<void> {
    await this.store.load()
    const { map, syncedRev } = await this.readSyncState()
    const root = await mappedRoot(this.api, map)
    if (!root) {
      map.root = null // gone: push puts it back
      await this.kv.set({ bookmarkMap: serializeMap(map) })
      this.wantPush = true
      return
    }
    const folder: { isLacking?: boolean } = {}
    const applied = await this.store.commit(
      (doc) => {
        folder.isLacking = applyTree(doc, root, map, this.tree)
        return undefined
      },
      { unchecked: true, ifRevision: syncedRev }
    )
    if (!applied) {
      // FireDial changed since the last push: that goes first.
      this.wantPush = true
      this.wantPull = true
      return
    }
    // Merged duplicates left bookmarks without a spark: a push takes them out, and it brings back what
    // the folder lacks. Otherwise the push finds nothing to do.
    const ids = new Set(this.store.doc.sparks.map((spark) => spark.id))
    const merged = [...map.sparks.keys()].some((id) => !ids.has(id))
    await this.kv.set({ bookmarkMap: serializeMap(map), syncedRev: merged || folder.isLacking ? 0 : this.store.revision })
    this.wantPush = true
  }
}
