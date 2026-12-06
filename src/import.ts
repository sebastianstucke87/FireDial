// Firefox's own bookmarks into FireDial, once and read-only: Firefox keeps them as they are.
// Every folder a bookmark is in becomes one of its labels, and each top folder a view too (Work ›
// Docs: labels Work and Docs, view Work). Bookmarks outside any folder come without a label.
// FireDial's own folder stays out. An address FireDial has already is left out, so a second
// import adds only what's new; while duplicates are merged, its folders still become labels.

import type { BookmarkTree } from './browser/index.ts'
import { sameAddress, sameLabel, toLabel, toLabelName, toSparkUrl, viewTitled } from './model.ts'
import type { Doc, Label, LabelName, SparkUrl } from './model.ts'

export interface BookmarkNode {
  id: string
  title: string
  type?: string | undefined
  folderType?: string | undefined
  url?: string | null | undefined
  children?: BookmarkNode[] | undefined
}

interface PlannedSpark {
  title: Label
  url: SparkUrl
  labels: LabelName[]
}

export interface ImportPlan {
  views: LabelName[] // new views, from top folders with sparks to add or to label
  sparks: PlannedSpark[]
  labeled: { url: SparkUrl; labels: LabelName[] }[] // merging duplicates: sparks in FireDial already get these labels
  folders: number // the folders the sparks come from
  known: number // left out: in FireDial already
  skipped: number // left out: no address FireDial can hold
}

// A folder name as a label: commas would split it, so they go.
function labelOf(title: string): LabelName | null {
  return toLabelName(title.replace(/,/g, ' '))
}

// skip: the id of FireDial's own folder; without one, a folder named FireDial in Other Bookmarks.
// merge: an address that's there already, in FireDial or in this import, adds its labels to that spark.
export function planImport(root: BookmarkNode, doc: Doc, skip: string | null, tree: BookmarkTree, merge = false): ImportPlan {
  const plan: ImportPlan = { views: [], sparks: [], labeled: [], folders: 0, known: 0, skipped: 0 }
  // By address: the labels a spark has, and those this import adds; listed once it adds any.
  const addresses = new Map<string, { has: readonly LabelName[]; adds: { url: SparkUrl; labels: LabelName[] }; listed: boolean }>(
    doc.sparks.map((spark) => [sameAddress(spark.url), { has: spark.labels, adds: { url: spark.url, labels: [] }, listed: false }])
  )
  const folders = new Set<string>()
  const addView = (top: LabelName | null): void => {
    if (top && !viewTitled(doc.views, top) && !plan.views.some((view) => sameLabel(view, top))) plan.views.push(top)
  }

  const add = (node: BookmarkNode, labels: readonly LabelName[], top: LabelName | null, folderId: string): void => {
    const url = toSparkUrl(node.url ?? '')
    if (!url || /^place:/i.test(url)) {
      plan.skipped += 1
      return
    }
    const key = sameAddress(url)
    const known = addresses.get(key)
    if (known) {
      plan.known += 1
      const added = merge ? labels.filter((label) => ![...known.has, ...known.adds.labels].some((each) => sameLabel(each, label))) : []
      if (!added.length) return
      known.adds.labels.push(...added)
      if (!known.listed) plan.labeled.push(known.adds)
      known.listed = true
      addView(top)
      return
    }
    const spark = { title: toLabel(node.title), url, labels: [...labels] }
    addresses.set(key, { has: spark.labels, adds: spark, listed: true })
    addView(top)
    plan.sparks.push(spark)
    folders.add(folderId)
  }

  const walk = (folder: BookmarkNode, labels: readonly LabelName[], top: LabelName | null): void => {
    for (const node of folder.children ?? []) {
      if (tree.isBookmark(node)) add(node, labels, top, folder.id)
      else if (tree.isFolder(node) && node.id !== skip) {
        const label = labelOf(node.title)
        walk(node, label && !labels.some((each) => sameLabel(each, label)) ? [...labels, label] : labels, top)
      }
    }
  }

  for (const area of root.children ?? []) {
    for (const node of area.children ?? []) {
      const ownFolder = node.id === skip || (skip === null && tree.isOtherBookmarks(area) && node.title === 'FireDial')
      if (tree.isBookmark(node)) add(node, [], null, area.id)
      else if (tree.isFolder(node) && !ownFolder) {
        const label = labelOf(node.title)
        walk(node, label ? [label] : [], label)
      }
    }
  }
  plan.folders = folders.size
  return plan
}
