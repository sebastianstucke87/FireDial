// FireDial's folder in the bookmarks: which nodes are sparks, which hold labels and views, what is in them,
// and which bookmark belongs to which spark.

import * as z from 'zod/mini'

import type { BookmarkTree } from './browser/index.ts'
import { isSameFilter, listOf, sameAddress, sameLabel, SparkId, toLabelNames, validLabels, ViewId, viewSchema } from './model.ts'
import type { LabelName, Spark, View } from './model.ts'
import { isCalledView } from './older.ts'

export interface TreeNode {
  id: string
  title: string
  type?: string | undefined
  folderType?: string | undefined
  syncing?: boolean | undefined
  url?: string | null | undefined
  children?: TreeNode[] | undefined
  dateAdded?: number | undefined
}

// Labels and views travel in bookmarks of their own in the FireDial folder, as JSON in the address
// of a domain that never exists. Sparks are named by their bookmark id there, which Firefox Sync
// keeps. Firefox takes addresses up to about 65 000 characters, so the JSON is split over as many
// as it takes.
function dataUrl(): string {
  return 'https://firedial.invalid/'
}
export function labelData(): string {
  return `${dataUrl()}labels/`
}
export function viewData(): string {
  return `${dataUrl()}views/`
}
const DATA_CHUNK = 60_000 // characters of JSON in one address
// Where the label data has the list of all labels, and their own order: no bookmark has these ids, so a
// FireDial from before them passes over them. It drops them when it writes, so data without them says nothing.
export function listedKey(): string {
  return ''
}
export function arrangedKey(): string {
  return '#'
}
// Says that labels with a comma are in it: a FireDial from before those drops them, and this too.
export function commasKey(): string {
  return ','
}
export function isBookmark(id: string): boolean {
  return ![listedKey(), arrangedKey(), commasKey()].includes(id)
}

export function urlOf(node: TreeNode): string {
  return node.url ?? ''
}
export function childrenOf(node: TreeNode | undefined): TreeNode[] {
  return node?.children ?? []
}

// Only what dataUrls writes: a spark may have any other address, one that starts like the data's too.
function isDataUrl(url: string): boolean {
  return [labelData(), viewData()].some((prefix) => url.startsWith(prefix) && /^\d+-\d+#/.test(url.slice(prefix.length)))
}
function isData(tree: BookmarkTree, node: TreeNode): boolean {
  return tree.isBookmark(node) && isDataUrl(urlOf(node))
}
export function isSpark(tree: BookmarkTree, node: TreeNode): boolean {
  return tree.isBookmark(node) && !isData(tree, node)
}
export function childBookmarks(tree: BookmarkTree, node: TreeNode): TreeNode[] {
  return childrenOf(node).filter((child) => isSpark(tree, child))
}
export function dataOf(tree: BookmarkTree, root: TreeNode, prefix: string): TreeNode[] {
  return childrenOf(root).filter((node) => isData(tree, node) && urlOf(node).startsWith(prefix))
}

// The addresses that hold this value: part/parts#JSON, in order.
function dataUrls(prefix: string, value: unknown): string[] {
  const text = encodeURIComponent(JSON.stringify(value))
  const chunks = Array.from({ length: Math.ceil(text.length / DATA_CHUNK) }, (_, index) => text.slice(index * DATA_CHUNK, (index + 1) * DATA_CHUNK))
  return chunks.map((chunk, index) => `${prefix}${index + 1}-${chunks.length}#${chunk}`)
}

// The value; undefined without data bookmarks, or with some of them missing or broken.
export function readData(prefix: string, nodes: readonly TreeNode[]): unknown {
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
export type SyncedView = z.infer<ReturnType<typeof syncedViewSchema>>

export function viewDataUrls(views: readonly SyncedView[]): string[] {
  return dataUrls(viewData(), views)
}

export function readViewData(nodes: readonly TreeNode[]): SyncedView[] | null {
  const raw = readData(viewData(), nodes)
  return raw === undefined ? null : listOf(syncedViewSchema()).parse(raw)
}

// What's known about the age stays, so browsers that disagree don't rewrite each other's. What's
// missing goes before the next newer one here, or to the end.
export function mergeByAge(known: readonly string[], own: readonly string[]): string[] {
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

// Which view here each of the synced ones is: by the key it has in the bookmarks, else by its name, for
// one that another browser made or that a FireDial from before the keys wrote. Each view once. One made
// here that the bookmarks never had is only the same with the same filter.
// isOlder: the synced ones are from a FireDial that calls views with a comma View, and has only the first.
export function matchViews(
  views: readonly View[],
  synced: readonly SyncedView[],
  keys: ReadonlyMap<ViewId, string> | null,
  isOlder = false
): Map<SyncedView, View> {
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

export function byAge(synced: readonly SyncedView[]): SyncedView[] {
  const known = synced.filter((view) => view.age !== undefined).sort((a, b) => (a.age ?? 0) - (b.age ?? 0))
  return [...known, ...synced.filter((view) => view.age === undefined)]
}

export function sparksByAge(synced: readonly SyncedView[]): string[] {
  return synced.find((view) => view.kind === 'all')?.sparksByAge ?? []
}

export interface BookmarkMap {
  root: string | null
  sparks: Map<SparkId, string>
  views: Map<ViewId, string> | null // what each is called by in the bookmarks; null in a map from before that
  isMirror: boolean // cloud sync is on: FireDial only writes the folder
  mended: string[] // how the folder looked each time it was put right since the last change in FireDial
}

function emptyMap(): BookmarkMap {
  return { root: null, sparks: new Map(), views: new Map(), isMirror: false, mended: [] }
}

function entries<S extends z.ZodMiniType>(key: S) {
  return z.catch(listOf(z.tuple([key, z.string()])), [])
}

export function parseMap(raw: unknown): BookmarkMap {
  const result = z
    .object({
      root: z.catch(z.nullable(z.string()), null),
      sparks: entries(SparkId),
      views: z.optional(entries(ViewId)),
      isMirror: z.catch(z.boolean(), false),
      mended: z.catch(z.array(z.string()), [])
    })
    .safeParse(raw)
  if (!result.success) return emptyMap()
  const { root, sparks, views, isMirror, mended } = result.data
  return { root, sparks: new Map(sparks), views: views ? new Map(views) : root === null ? new Map() : null, isMirror, mended }
}

export function serializeMap(map: BookmarkMap): Record<string, unknown> {
  return { root: map.root, sparks: [...map.sparks], ...(map.views && { views: [...map.views] }), ...(map.isMirror && { isMirror: true, mended: map.mended }) }
}

// Firefox stores URLs normalized: https://a.example becomes https://a.example/.
export function sameUrl(a: string, b: string): boolean {
  return sameAddress(a) === sameAddress(b)
}

// Bookmarks there more often than their sparks: which one each such spark keeps, the oldest first, and those
// too many. Ids differ from browser to browser in Chrome, the date doesn't. Only with the spark's title as
// well: one with another title may be the user's own.
export function doublesOf(tree: BookmarkTree, root: TreeNode, sparks: readonly Spark[]): { kept: Map<SparkId, string>; extra: string[] } {
  const keyOf = (title: string, url: string): string => JSON.stringify([title, sameAddress(url)])
  const alike = Map.groupBy(sparks, ({ title, url }) => keyOf(title, url))
  const kept = new Map<SparkId, string>()
  const extra: string[] = []
  for (const [key, nodes] of Map.groupBy(childBookmarks(tree, root), (node) => keyOf(node.title, urlOf(node)))) {
    const same = alike.get(key)
    if (!same || nodes.length <= same.length) continue
    const there = nodes.toSorted((a, b) => (a.dateAdded ?? 0) - (b.dateAdded ?? 0) || a.id.localeCompare(b.id))
    for (const [index, { id }] of there.entries()) {
      const spark = same[index]
      if (spark) kept.set(spark.id, id)
      else extra.push(id)
    }
  }
  return { kept, extra }
}

// Whether the folder starts with the sparks' bookmarks, as they are and in All's order.
export function shows(root: TreeNode, sparks: readonly Spark[], map: BookmarkMap): boolean {
  const look = (id: string | undefined, title: string, url: string): string => JSON.stringify([id, title, sameAddress(url)])
  const nodes = childrenOf(root).slice(0, sparks.length)
  return nodes.map((node) => look(node.id, node.title, urlOf(node))).join() === sparks.map(({ id, title, url }) => look(map.sparks.get(id), title, url)).join()
}

// How the sparks' bookmarks look now, short enough to keep.
export async function lookOf(root: TreeNode, map: BookmarkMap): Promise<string> {
  const own = new Set(map.sparks.values())
  const look = childrenOf(root).flatMap(({ id, title, url }) => (own.has(id) ? [[id, title, url]] : []))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(look)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
