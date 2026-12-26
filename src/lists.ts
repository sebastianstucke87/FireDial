// What the sidebar lists besides the user's own views: the built-in entries, and the labels. Each
// is a view to the rest of the page, with an id of its own far above those of the stored ones, but
// is never stored: what it shows follows from the sparks alone.

import { contentsOf } from './contents.ts'
import type { Contents } from './contents.ts'
import { arrangeLabels, labelKey, LabelName, labelOrder, makeView, membersOf, sameLabel, ViewId } from './model.ts'
import type { Doc, Prefs, Spark, View } from './model.ts'

// The two lists the sidebar switches between.
export type Side = 'views' | 'labels'

const ENTRIES = ['duplicates', 'empty', 'offline', 'unlabeled'] as const // A to Z, as listed
export type EntryKind = (typeof ENTRIES)[number]

const FIRST_ENTRY = 900_000_000
const FIRST_LABEL = 900_000_100

// A label's id follows from its name alone: undo opens the label it was made in, also after a reload.
const HASH_BASE = 1_114_129n // above every character's code
const HASH_SIZE = 4_503_599_627_370_449n // below 2 ** 52: a safe integer with FIRST_LABEL too
function idOfKey(key: string): ViewId {
  let hash = 0n
  for (const char of key) hash = (hash * HASH_BASE + BigInt(char.codePointAt(0) ?? 0)) % HASH_SIZE
  return ViewId.parse(FIRST_LABEL + Number(hash))
}

export function isLabelId(id: ViewId): boolean {
  return id >= FIRST_LABEL
}
// Not stored: an entry or a label.
export function isListedId(id: ViewId): boolean {
  return id >= FIRST_ENTRY
}
export function entryOf(id: ViewId): EntryKind | undefined {
  return ENTRIES[id - FIRST_ENTRY]
}

function nameOfEntry(entry: EntryKind): LabelName {
  return LabelName.parse(entry.slice(0, 1).toUpperCase() + entry.slice(1))
}

function shownEntries({ showDuplicates, showEmpty, showOffline, showUnlabeled }: Prefs): EntryKind[] {
  const shown: Readonly<Record<EntryKind, boolean>> = { duplicates: showDuplicates, empty: showEmpty, offline: showOffline, unlabeled: showUnlabeled }
  return ENTRIES.filter((entry) => shown[entry])
}

// What's worked out once for each doc: every click draws from it.
interface Listed extends Contents {
  entries: View[]
  labels: View[] // sorted as the sidebar lists them
}

export class Lists {
  private readonly ids = new Map<string, ViewId>() // of the labels, by key
  private last: { doc: Doc; listed: Listed } | undefined

  // The doc is never changed in place, but by a new one.
  of(doc: Doc): Listed {
    if (this.last?.doc === doc) return this.last.listed
    const contents = contentsOf(doc)
    const listed = {
      ...contents,
      entries: shownEntries(doc.prefs).map((entry) => makeView(ViewId.parse(FIRST_ENTRY + ENTRIES.indexOf(entry)), 'all', nameOfEntry(entry))),
      labels: arrangeLabels(doc, doc.prefs.labelListSort, contents.names).map((name) => makeView(this.idOf(name), 'normal', name))
    }
    this.last = { doc, listed }
    return listed
  }

  view(doc: Doc, id: ViewId): View | undefined {
    const { entries, labels } = this.of(doc)
    return (isLabelId(id) ? labels : entries).find((view) => view.id === id)
  }

  label(doc: Doc, name: string): View | undefined {
    return this.of(doc).labels.find((view) => sameLabel(view.title, name))
  }

  idOf(label: LabelName): ViewId {
    const key = labelKey(label)
    const id = this.ids.get(key) ?? idOfKey(key)
    this.ids.set(key, id)
    return id
  }

  // What Empty lists: the user's own views that show no spark, then the labels on none, each A to Z.
  empty(doc: Doc, views: readonly View[] = doc.views): View[] {
    const { byLabel, labels } = this.of(doc)
    const order = labelOrder()
    const own = views.filter((view) => view.kind === 'normal' && !membersOf(doc, view).length)
    const unused = labels.filter((view) => !byLabel.has(labelKey(view.title)))
    return [own, unused].flatMap((views) => views.sort((a, b) => order(a.title, b.title)))
  }

  // By name; duplicates group by group. Empty has none.
  sparks(doc: Doc, view: View, offline: ReadonlySet<string>): Spark[] {
    const { byLabel, similar, sparks, unlabeled } = this.of(doc)
    switch (entryOf(view.id)) {
      case 'duplicates':
        return similar.flat()
      case 'empty':
        return []
      case 'offline':
        return sparks.filter((spark) => offline.has(spark.url))
      case 'unlabeled':
        return unlabeled
      default:
        return byLabel.get(labelKey(view.title)) ?? []
    }
  }
}
