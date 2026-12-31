// What a user sees must survive a backup and a sync. Random docs, the same in every run, are
// written, read back and compared in every view and every sort, so a loss shows without a test
// that knows what to look for.

import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as z from 'zod/mini'

import { exportParts, parseBackup } from './backup.ts'
import { originOf } from './icons.ts'
import {
  allocSpark,
  allocView,
  arrange,
  arrangeViews,
  canonicalize,
  chipOrder,
  defaultPrefs,
  emptyDoc,
  knownLabels,
  LabelName,
  newThumbId,
  similarGroups,
  SparkUrl,
  toLabel
} from './model.ts'
import type { Doc, LabelSort, Prefs, Filter, Sort, Spark, ThumbId, ViewSort } from './model.ts'
import type { Check } from './offline.ts'
import { docItems, parseDoc, Store } from './store.ts'
import type { KeyValue } from './store.ts'
import { rebase } from './rebase.ts'

const DOCS = 20 // random docs per test
const STATES = [false, true] as const
const Stored = z.record(z.string(), z.unknown())

function namesIn<Name extends string>(all: Readonly<Record<Name, true>>): Name[] {
  return Object.keys(all).filter((name): name is Name => name in all)
}

// Every sort and every setting: a new one doesn't compile until it's here.
const SORTS = namesIn<Sort>({ manual: true, name: true, address: true, date: true })
const VIEW_SORTS = namesIn<ViewSort>({ manual: true, name: true, date: true })
const LABEL_SORTS = namesIn<LabelSort>({ name: true, address: true, date: true })
const BOTH = [false, true]
const PREFS: { readonly [Name in keyof Prefs]: readonly Prefs[Name][] } = {
  columns: [3, 5, 8],
  density: [1, 3, 5],
  groupWidth: [220, 236, 400],
  theme: ['light', 'dark', 'system'],
  color: ['firedial', 'rose', 'berry', 'violet', 'ocean', 'teal', 'forest', 'custom'],
  customColor: ['#12ab3f', '#000000'],
  showTitle: BOTH,
  showIcons: BOTH,
  showCounts: BOTH,
  layout: ['wide', 'tiles', 'square', 'list', 'rows'],
  showLabels: BOTH,
  showAll: BOTH,
  showDuplicates: BOTH,
  showEmpty: BOTH,
  showOffline: BOTH,
  showUnlabeled: BOTH,
  subtleAccent: BOTH,
  builtInIcons: BOTH,
  viewSort: VIEW_SORTS,
  labelListSort: VIEW_SORTS,
  labelSort: LABEL_SORTS,
  labelColor: ['monochrome', 'solid', 'colorful'],
  mergeDuplicates: BOTH
}

const LABELS = ['Work', 'ä ö', 'Trip to Rome', '+', '-', '"quoted"', '日本', '🔥', 'z9', 'Z10'].map((text) => LabelName.parse(text))
const TITLES = ['', 'a', 'B', 'Ünï “x”', '<b>', 'z9', 'Z10']

class Random {
  private state: number

  constructor(seed: number) {
    this.state = seed
  }

  below(limit: number): number {
    this.state = (this.state * 48271) % 2147483647
    return this.state % limit
  }

  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)] ?? assert.fail('nothing to pick from')
  }

  shuffled<T>(items: readonly T[]): T[] {
    return items
      .map((item) => ({ item, rank: this.below(1_000_000) }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ item }) => item)
  }

  some<T>(items: readonly T[], max: number): T[] {
    return this.shuffled(items).slice(0, this.below(max + 1))
  }
}

interface Sample {
  doc: Doc
  images: Map<ThumbId, string>
  icons: Map<string, string>
  checks: Map<string, Check>
}

// Sparks and views were dragged around, ids have gaps, images and (unless merged) addresses repeat.
function sample(seed: number, merge: boolean): Sample {
  const random = new Random(seed)
  const doc = emptyDoc()
  const images = new Map<ThumbId, string>()
  doc.nextSparkId += random.below(50)
  doc.nextViewId += random.below(20)
  for (const label of random.shuffled(LABELS).slice(0, 5)) allocView(doc, label)
  for (let index = 0; index < 12; index++) {
    const thumb = random.below(3) ? newThumbId() : null
    if (thumb) images.set(thumb, `data:image/png;base64,AAA${random.below(4)}`)
    const url = SparkUrl.parse(`https://s${merge ? index : random.below(6)}.example/`)
    allocSpark(doc, { title: toLabel(random.pick(TITLES)), url, thumb, labels: random.some(LABELS, 3) })
    doc.nextSparkId += random.below(3)
  }
  doc.labels = random.some(LABELS, LABELS.length)
  doc.arranged = random.some(LABELS, LABELS.length)
  doc.sparks = random.shuffled(doc.sparks)
  doc.views = random.shuffled(doc.views)
  for (const view of doc.views) {
    view.sort = random.pick(SORTS)
    view.order = random.shuffled(doc.sparks.map((spark) => spark.id))
    if (view.kind !== 'normal') continue
    const [include, exclude, words] = [random.some(LABELS, 2), random.some(LABELS, 1), random.some(['rome', 'a, b'], 2)]
    const rule: Filter = { all: random.pick(BOTH), include, exclude, words, order: [] }
    view.rule = { ...rule, order: random.shuffled(chipOrder(rule)) }
  }
  doc.prefs = {
    ...defaultPrefs(),
    ...Object.fromEntries(Object.entries(PREFS).map(([name, values]) => [name, random.pick<unknown>(values)])),
    mergeDuplicates: merge
  }
  canonicalize(doc)
  const urls = [...new Set(doc.sparks.map((spark) => spark.url))]
  const icons = new Map(random.some(urls, urls.length).map((url, index) => [originOf(url) ?? assert.fail(url), `data:image/png;base64,ICON${index}`]))
  const checks = new Map(random.some(urls, urls.length).map((url) => [url, { at: 1 + random.below(1_000_000), offline: random.pick(BOTH) }]))
  return { doc, images, icons, checks }
}

type Seen = Record<string, unknown>

// All that shows, by what it is: the settings, the sidebar in every sort, every view in every sort
// with its sparks, and the duplicates. Ids are left out: they may change.
function seen(doc: Doc, images: ReadonlyMap<ThumbId, string>): Seen {
  const shown = ({ title, url, labels, thumb }: Spark): unknown[] => [title, url, labels, thumb ? images.get(thumb) : null]
  const sidebar = (sort: ViewSort): unknown[] => arrangeViews(doc.views, sort).map((view) => [view.kind, view.title, view.sort, view.rule])
  return {
    ...Object.fromEntries(Object.entries(doc.prefs).map(([name, value]) => [`setting ${name}`, value])),
    ...Object.fromEntries(VIEW_SORTS.map((sort) => [`views by ${sort}`, sidebar(sort)])),
    ...Object.fromEntries(doc.views.flatMap((view) => SORTS.map((sort) => [`${view.title} by ${sort}`, arrange(doc, { ...view, sort }).map(shown)]))),
    labels: knownLabels(doc),
    'labels as added': doc.labels,
    'labels in the own order': doc.arranged,
    'similar sparks': similarGroups(doc.sparks).map((group) => group.map(shown))
  }
}

function assertSame(after: Seen, before: Seen, where: string): void {
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), where)
  for (const [what, value] of Object.entries(before)) assert.deepEqual(after[what], value, `${where}: ${what}`)
}

function memory(): KeyValue {
  const data = new Map<string, unknown>()
  return {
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

for (const merge of STATES) {
  const state = merge ? 'duplicates merged' : 'duplicates kept'

  test(`a backup brings back all that shows, in every sort (${state})`, async () => {
    for (let seed = 1; seed <= DOCS; seed++) {
      const { doc, images, icons, checks } = sample(seed, merge)
      const backup = parseBackup(JSON.parse(exportParts(doc, images, icons, checks).join('')))
      const store = new Store(
        memory(),
        (task) => task(),
        () => Promise.resolve(1)
      )
      await store.load()
      await store.replaceAll(backup)
      const stored = await store.thumbs(store.doc.sparks.flatMap((spark) => spark.thumb ?? []))
      assertSame(seen(store.doc, stored), seen(doc, images), `doc ${seed}`)
      assert.deepEqual(backup.icons, icons, `doc ${seed}: icons`)
      assert.deepEqual(backup.checks, checks, `doc ${seed}: checks`)
    }
  })

  test(`a doc as stored and synced reads back with all that shows, in every sort (${state})`, () => {
    for (let seed = 1; seed <= DOCS; seed++) {
      const { doc, images } = sample(seed, merge)
      const read = parseDoc(Stored.parse(JSON.parse(JSON.stringify(docItems(doc)))))
      assertSame(seen(read, images), seen(doc, images), `doc ${seed}`)
    }
  })

  // The other browser added something meanwhile: what's from here gets new ids, not a new age.
  test(`what was made here while another browser made something keeps its order and its age (${state})`, () => {
    const none = new Map<never, never>()
    for (let seed = 1; seed <= DOCS; seed++) {
      const random = new Random(seed)
      const { doc: base } = sample(seed, merge)
      const make = (doc: Doc, name: string): void => {
        allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: null })
        allocView(doc, name)
      }
      const [local, remote] = [structuredClone(base), structuredClone(base)]
      for (const name of ['mine1', 'mine2', 'mine3', 'mine4']) make(local, name)
      local.sparks = random.shuffled(local.sparks)
      local.views = random.shuffled(local.views)
      canonicalize(local)
      make(remote, 'theirs')
      canonicalize(remote)
      const mine = (doc: Doc): Seen => {
        const own = {
          ...doc,
          sparks: doc.sparks.filter((spark) => spark.title.startsWith('mine')),
          views: doc.views.filter((view) => view.title.startsWith('mine') || view.kind === 'all')
        }
        return seen(own, none)
      }
      assertSame(mine(rebase(base, local, remote)), mine(local), `doc ${seed}`)
    }
  })
}
