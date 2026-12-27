// Labels and views in the bookmarks: which nodes of FireDial's folder are sparks, which hold data, and what is in it.

import * as z from 'zod/mini'

import type { BookmarkTree } from './browser/index.ts'
import { listOf, toLabelNames, validLabels, viewSchema } from './model.ts'
import type { LabelName } from './model.ts'

export interface TreeNode {
  id: string
  title: string
  type?: string | undefined
  folderType?: string | undefined
  syncing?: boolean | undefined
  url?: string | null | undefined
  children?: TreeNode[] | undefined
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
