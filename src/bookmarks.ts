// Two-way sync with native bookmarks, for Firefox Sync and bookmark tools: a "FireDial" folder
// in Other Bookmarks with one bookmark per spark, in All's order, plus data bookmarks for the
// labels and the views. Images stay local.
//
// Push makes the bookmarks match the store after a change in FireDial, pull makes the store match
// the bookmarks after a change in Firefox. Both only compare and fix, so running either one again
// changes nothing, and the bookmark events of a push run into a pull that finds nothing to do.
// Pull goes through the store like any change, so even a deletion in Firefox can be undone.
// The doc as it was when both were last in step is kept as well: when both changed since, a push first
// takes in what changed in the folder.
// Push never removes what it doesn't know: only bookmarks it made or adopted. Folders inside
// FireDial's folder are left alone.

import * as z from 'zod/mini'

import { diff } from './history.ts'
import {
  allocSpark,
  allocViewId,
  canonicalize,
  isSameFilter,
  hasCommas,
  isCalledView,
  keepLabels,
  keepPlaces,
  keepSparkCommas,
  keepViewCommas,
  labelsLeft,
  knowsExtra,
  listOf,
  makeView,
  normalViews,
  onceEach,
  sameAddress,
  sameLabel,
  SparkId,
  toLabel,
  toLabelNames,
  toSparkUrl,
  validLabels,
  ViewId,
  viewSchema
} from './model.ts'
import type { Doc, LabelName, Spark, View } from './model.ts'
import type { BookmarkTree } from './browser/index.ts'
import { docItems, parseDoc } from './store.ts'
import type { KeyValue, Store } from './store.ts'
import { becomes, rebase } from './sync.ts'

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
  views: Map<ViewId, string> | null // what each is called by in the bookmarks; null in a map from before that
}

function emptyMap(): BookmarkMap {
  return { root: null, sparks: new Map(), views: new Map() }
}

function entries<S extends z.ZodMiniType>(key: S) {
  return z.catch(listOf(z.tuple([key, z.string()])), [])
}

export function parseMap(raw: unknown): BookmarkMap {
  const result = z.object({ root: z.catch(z.nullable(z.string()), null), sparks: entries(SparkId), views: z.optional(entries(ViewId)) }).safeParse(raw)
  if (!result.success) return emptyMap()
  const { root, sparks, views } = result.data
  return { root, sparks: new Map(sparks), views: views ? new Map(views) : root === null ? new Map() : null }
}

function serializeMap(map: BookmarkMap): Record<string, unknown> {
  return { root: map.root, sparks: [...map.sparks], ...(map.views && { views: [...map.views] }) }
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
// Where the label data has the list of all labels, and their own order: no bookmark has these ids, so a
// FireDial from before them passes over them. It drops them when it writes, so data without them says nothing.
const LISTED = ''
const ARRANGED = '#'
// Says that labels with a comma are in it: a FireDial from before those drops them, and this too.
const COMMAS = ','
const isBookmark = (id: string): boolean => ![LISTED, ARRANGED, COMMAS].includes(id)

const urlOf = (node: TreeNode): string => node.url ?? ''
const childrenOf = (node: TreeNode | undefined): TreeNode[] => node?.children ?? []

// Only what dataUrls writes: a spark may have any other address, one that starts like the data's too.
function isDataUrl(url: string): boolean {
  return [labelData(), viewData()].some((prefix) => url.startsWith(prefix) && /^\d+-\d+#/.test(url.slice(prefix.length)))
}
function isData(tree: BookmarkTree, node: TreeNode): boolean {
  return tree.isBookmark(node) && isDataUrl(urlOf(node))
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

// The labels by bookmark id, and the lists of them; null without label bookmarks, or with
// broken ones, for then they say nothing about which labels a spark has.
export function readLabelData(nodes: readonly TreeNode[]): Map<string, LabelName[]> | null {
  const data = z.record(z.string(), z.catch(z.array(z.unknown()), [])).safeParse(readData(labelData(), nodes))
  return data.success ? new Map(Object.entries(data.data).map(([id, labels]) => [id, isBookmark(id) ? toLabelNames(labels) : validLabels(labels)])) : null
}

// A view as synced: its order by bookmark id. Ids differ from browser to browser, so what Date
// added goes by comes along: age, its place among the views, the oldest first, and with All
// sparksByAge, the sparks' bookmark ids, the oldest first. key tells it from others called the same.
// Data from before that has none of these.
function syncedViewSchema() {
  return z.object({
    ...viewSchema().shape,
    id: z.optional(z.unknown()),
    order: z.catch(listOf(z.string()), []),
    age: z.catch(z.optional(z.number()), undefined),
    key: z.catch(z.optional(z.string()), undefined),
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

// Which view here each of the synced ones is: by the key it has in the bookmarks, else by its name, for
// one that another browser made or that a FireDial from before the keys wrote. Each view once. One made
// here that the bookmarks never had is only the same with the same filter.
// isOlder: the synced ones are from a FireDial that calls views with a comma View, and has only the first.
function matchViews(views: readonly View[], synced: readonly SyncedView[], keys: ReadonlyMap<ViewId, string> | null, isOlder = false): Map<SyncedView, View> {
  const left = new Set(views)
  const found = new Map<SyncedView, View>()
  const match = (isIt: (item: SyncedView, view: View) => boolean): void => {
    for (const item of synced) {
      const view = found.has(item) ? undefined : [...left].find((each) => each.kind === item.kind && isIt(item, each))
      if (!view) continue
      found.set(item, view)
      left.delete(view)
    }
  }
  match((item, view) => item.key !== undefined && item.key === keys?.get(view.id))
  const first = isOlder ? views.find((view) => isCalledView(view) && keys?.has(view.id)) : undefined
  match((item, view) => view === first && item.title === 'View')
  match((item, view) => sameLabel(item.title, view.title) && isSameFilter(item.rule, view.rule))
  match((item, view) => sameLabel(item.title, view.title) && (keys === null || keys.has(view.id)))
  match((item) => item.kind !== 'normal')
  return found
}

function byAge(synced: readonly SyncedView[]): SyncedView[] {
  const known = synced.filter((view) => view.age !== undefined).sort((a, b) => (a.age ?? 0) - (b.age ?? 0))
  return [...known, ...synced.filter((view) => view.age === undefined)]
}

function sparksByAge(synced: readonly SyncedView[]): string[] {
  return synced.find((view) => view.kind === 'all')?.sparksByAge ?? []
}

// The views as the bookmarks have them, each with the id it has here. One the bookmarks never had
// stays. An order names sparks by bookmark id; sparks it doesn't know go to the end.
// stored: the data as it is. Words of a filter, or the order of its chips, that the FireDial it's from
// doesn't know stay as they are in this browser.
function applyViews(doc: Doc, synced: readonly SyncedView[], map: BookmarkMap, stored: unknown): void {
  const [hasWords, hasOrder] = [knowsExtra(stored, 'words'), knowsExtra(stored, 'order')]
  const sparkIds = reversed(map.sparks)
  const old = map.views
  const views = matchViews(doc.views, synced, old, !hasWords)
  const own = old === null ? [] : normalViews(doc.views).filter((view) => !old.has(view.id) && ![...views.values()].includes(view))
  for (const item of byAge(synced)) {
    if (!views.has(item)) views.set(item, makeView(allocViewId(doc), item.kind, item.title))
  }
  const keys = new Map<ViewId, string>()
  const known = synced.flatMap((item) => {
    const view = views.get(item)
    if (!view) return []
    if (item.kind === 'normal') keys.set(view.id, item.key ?? old?.get(view.id) ?? crypto.randomUUID())
    const { words, order, strict } = view.rule
    const rule = { ...item.rule, ...(hasWords ? {} : { words }), ...(hasOrder ? {} : { order, ...(strict ? { strict } : {}) }) }
    const read = item.order.flatMap((id) => sparkIds.get(id) ?? [])
    return { ...view, title: item.title, sort: item.sort, rule, order: !hasWords && words.length ? keepPlaces(view.order, read) : read }
  })
  map.views = keys
  doc.views = [...known, ...own]
}

// Pull: the doc takes over the folder. New bookmarks become sparks, what's gone from the folder
// goes from the doc, and the order of the bookmarks is All's order. Sparks a push couldn't map stay.
// Whether the folder lacks what an older FireDial couldn't read.
function applyTree(doc: Doc, root: TreeNode, map: BookmarkMap, tree: BookmarkTree): boolean {
  const own = structuredClone(doc)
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
  const stored = readData(viewData(), dataOf(tree, root, viewData()))
  if (views) applyViews(doc, views, map, stored)
  // An older one that starts syncing writes the labels only.
  const [isOldViews, isOldLabels] = [views !== null && !knowsExtra(stored, 'words'), labels !== null && !labels.has(COMMAS)]
  if (isOldLabels) keepSparkCommas(doc, own)
  if (isOldViews) keepViewCommas(doc, own)
  if (labels) doc.labels = labels.get(LISTED) ?? labelsLeft(own, doc, isOldLabels)
  doc.arranged = labels?.get(ARRANGED) ?? doc.arranged
  // A bookmark deleted in the browser takes its spark along, not the spark's labels.
  if (labels) keepLabels(doc, onceEach([...labels].flatMap(([id, names]) => (isBookmark(id) ? names : []))))
  return (isOldLabels || isOldViews) && hasCommas(own)
}

// The doc with what changed in the folder since both were last in step (base) as well; null when nothing did.
// Where both changed the same thing, the doc's counts. New bookmarks are left for the pull, and what's
// gone from the folder comes back, as the doc still has it.
function withFolder(base: Doc, doc: Doc, root: TreeNode, map: BookmarkMap, tree: BookmarkTree): Doc | null {
  const [had, present] = [new Set(base.sparks.map(({ id }) => id)), new Set(childrenOf(root).map(({ id }) => id))]
  const both: BookmarkMap = { ...map, sparks: new Map([...map.sparks].filter(([id, bookmarkId]) => had.has(id) && present.has(bookmarkId))) }
  const shared = new Set(both.sparks.values())
  const children = childrenOf(root).filter((node) => !isSpark(tree, node) || shared.has(node.id))
  const folder = structuredClone(base)
  folder.nextViewId = doc.nextViewId // no new view gets the id of one made here
  applyTree(folder, { ...root, children }, both, tree)

  // A new view in the folder that isn't new there: an interrupted push wrote it, or it's deleted here.
  const old = new Set(base.views.map(({ id }) => id))
  const made = doc.views.filter(({ id }) => !old.has(id))
  const keys = new Set(map.views?.values())
  const isKnown = (view: View): boolean =>
    keys.has(both.views?.get(view.id) ?? '') || made.some((own) => sameLabel(own.title, view.title) && isSameFilter(own.rule, view.rule))
  const views = folder.views.filter((view) => old.has(view.id) || !isKnown(view))
  const all = new Map([...base.views, ...views].map((view) => [String(view.id), view]))
  const order = mergeByAge(
    views.map(({ id }) => String(id)),
    base.views.map(({ id }) => String(id))
  )
  folder.views = order.flatMap((id) => all.get(id) ?? [])
  canonicalize(folder)
  if (!diff(base, folder, null, null)) return null

  const { nextViewId } = folder
  folder.nextViewId = base.nextViewId // else rebase would give the views made here new ids
  const merged = rebase(base, doc, folder)
  merged.nextViewId = Math.max(merged.nextViewId, nextViewId)
  return merged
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
  map.views = new Map()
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
    for (const [id, own] of [
      [LISTED, doc.labels],
      [ARRANGED, doc.arranged]
    ] as const) {
      const there = synced.get(id)
      if (there || own.length) labels[id] = fresh ? validLabels([...(there ?? []), ...own]) : own
    }
    for (const spark of doc.sparks) {
      const id = this.map.sparks.get(spark.id)
      if (id !== undefined && spark.labels.length) labels[id] = spark.labels
    }
    if (!nodes.length && !Object.keys(labels).length) return
    // Those of bookmarks not pulled yet may have lost some to an older FireDial: whoever has them still sees that.
    const isWhole = synced.has(COMMAS) || ![...present].some((id) => !own.has(id))
    if (isWhole && (present.size || Object.keys(labels).length)) labels[COMMAS] = []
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
    const there = matchViews(doc.views, synced ?? [], this.map.views)
    const known = byAge(synced ?? []).flatMap((item) => (item.age === undefined ? [] : String(there.get(item)?.id ?? '')))
    const ages = new Map(
      mergeByAge(
        known.filter(Boolean),
        doc.views.toSorted(byId).map(({ id }) => String(id))
      ).map((id, age) => [id, age])
    )
    const theirs = new Map([...there].map(([item, view]) => [view.id, item.key]))
    const keys = new Map(normalViews(doc.views).map(({ id }) => [id, theirs.get(id) ?? this.map.views?.get(id) ?? crypto.randomUUID()]))
    this.map.views = keys
    const views = doc.views.map((view) => ({
      kind: view.kind,
      title: view.title,
      sort: view.sort,
      rule: view.rule,
      order: bookmarksOf(view.order),
      age: ages.get(String(view.id)),
      ...(view.kind === 'normal' ? { key: keys.get(view.id) } : {}),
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
    if (this.store.revision === syncedRev && map.root !== null) return
    if (!(await this.takeFolder(map))) {
      this.wantPush = true // changed meanwhile: once more
      return
    }
    const { doc, revision } = this.store
    const save = (): Promise<void> => this.kv.set({ bookmarkMap: serializeMap(map) })
    await new Pusher(this.api, this.tree, map, save).push(doc)
    await this.kv.set({ bookmarkMap: serializeMap(map), syncedRev: revision, bookmarkBase: docItems(doc) })
  }

  // Takes in what changed in the folder since both were last in step. false when the store changed meanwhile.
  private async takeFolder(map: BookmarkMap): Promise<boolean> {
    const root = await mappedRoot(this.api, map)
    if (!root) {
      await this.kv.remove('bookmarkBase') // there will be another folder
      return true
    }
    const base = z.record(z.string(), z.unknown()).safeParse((await this.kv.get('bookmarkBase'))['bookmarkBase'])
    const merged = base.success ? withFolder(parseDoc(base.data), this.store.doc, root, map, this.tree) : null
    return !merged || this.store.commit(becomes(merged), { unchecked: true, ifRevision: this.store.revision })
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
    const folder = { isBehind: false }
    const applied = await this.store.commit(
      (doc) => {
        folder.isBehind = applyTree(doc, root, map, this.tree)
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
    // Merged duplicates left bookmarks without a spark: a push takes them out. It also puts in what the
    // folder doesn't have yet. Otherwise it finds nothing to do.
    const { sparks, views } = this.store.doc
    const ids = new Set(sparks.map((spark) => spark.id))
    const isBehind =
      folder.isBehind || [...map.sparks.keys()].some((id) => !ids.has(id)) || normalViews(views).some(({ id }) => map.views && !map.views.has(id))
    const { doc, revision } = this.store
    await this.kv.set({
      bookmarkMap: serializeMap(map),
      syncedRev: isBehind ? 0 : revision,
      ...(revision === syncedRev ? {} : { bookmarkBase: docItems(doc) })
    })
    this.wantPush = true
  }
}
