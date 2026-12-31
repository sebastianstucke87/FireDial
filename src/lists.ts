// What the sidebar lists besides the user's own views: the built-in entries, and the labels. Each
// is a view to the rest of the page, with an id of its own far above those of the stored ones, but
// is never stored: what it shows follows from the sparks alone.

import { contentsOf } from './contents.ts'
import type { Contents } from './contents.ts'
import { arrange, arrangeLabels, arrangeViews, labelKey, LabelName, labelOrder, makeView, membersOf, normalViews, sameLabel, ViewId } from './model.ts'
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

// The name of the icon that stands for a view, an entry or a label.
export function iconOfView(view: View): string {
  const icons: Readonly<Record<EntryKind, string>> = { duplicates: 'copy', empty: 'none', offline: 'globe-off', unlabeled: 'tag-off' }
  const entry = entryOf(view.id)
  if (entry) return icons[entry]
  if (view.kind === 'all') return 'grid'
  return isLabelId(view.id) ? 'tag' : 'sidebar'
}

// Duplicates, Empty, Offline and Unlabeled are there to tidy up: where nothing can be changed they aren't listed.
export function isToTidy(view: View): boolean {
  return entryOf(view.id) !== undefined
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

// What the sidebar lists: the built-in entries, All also when there's no view of the user's own; below
// them the user's own views, or the labels.
interface Listing {
  builtIn: View[]
  own: View[]
  labels: View[]
}

export class Lists {
  private readonly ids = new Map<string, ViewId>() // of the labels, by key
  private last: { doc: Doc; listed: Listed } | undefined
  private shown = new WeakMap<Doc, Map<View, readonly Spark[]>>()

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

  listing(doc: Doc, views: readonly View[] = doc.views): Listing {
    const { showAll, viewSort } = doc.prefs
    const arranged = arrangeViews(views, viewSort)
    const { entries, labels } = this.of(doc)
    const own = normalViews(arranged)
    return { builtIn: [...arranged.filter((view) => view.kind === 'all' && (showAll || !own.length)), ...entries], own, labels }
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

  // The sparks a view shows, in All's order, worked out once for each doc: the counts, Empty and every
  // key typed ask for them. The view may be one with the filter being edited.
  members(doc: Doc, view: View): readonly Spark[] {
    const known = this.shown.get(doc) ?? new Map<View, readonly Spark[]>()
    this.shown.set(doc, known)
    const members = known.get(view) ?? membersOf(doc, view)
    known.set(view, members)
    return members
  }

  // What Empty lists: the user's own views that show no spark, then the labels on none, each A to Z.
  empty(doc: Doc, views: readonly View[] = doc.views): View[] {
    const { byLabel, labels } = this.of(doc)
    const order = labelOrder()
    const own = views.filter((view) => view.kind === 'normal' && !this.members(doc, view).length)
    const unused = labels.filter((view) => !byLabel.has(labelKey(view.title)))
    return [own, unused].flatMap((views) => views.sort((a, b) => order(a.title, b.title)))
  }

  // As the page shows them: a view in its own sort, the labels all in the one they share.
  arranged(doc: Doc, view: View, offline: ReadonlySet<string>): Spark[] {
    if (isLabelId(view.id)) return arrange(doc, { ...view, sort: doc.prefs.labelSort })
    return isListedId(view.id) ? this.sparks(doc, view, offline) : arrange(doc, view)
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
