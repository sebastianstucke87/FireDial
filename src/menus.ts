// The entries of each right-click menu: of a spark, a view or label, marked ones and the page. What an
// entry does is data.

import { isLabelId, isListedId } from './lists.ts'
import type { Side } from './lists.ts'
import { asMarks, isMarked, isMixed, nothingElse } from './marks.ts'
import type { Marks } from './marks.ts'
import type { LabelName, Spark, SparkId, SparkUrl, View, ViewId } from './model.ts'
import { hasLabel } from './search.ts'
import { userText } from './ui/usertext.ts'
import type { Sentence } from './ui/usertext.ts'

export type MenuAction =
  | { do: 'open all'; urls: SparkUrl[] }
  | { do: 'open in new tab'; url: SparkUrl }
  | { do: 'copy URL'; url: SparkUrl }
  | { do: 'delete'; held: Marks }
  | { do: 'add spark' }
  | { do: 'edit spark'; spark: Spark }
  | { do: 'edit labels'; sparks: SparkId[] }
  | { do: 'add view of sparks'; sparks: SparkId[] } // named automatically, ready to rename
  | { do: 'add view of labels'; labels: LabelName[] }
  | { do: 'add view of search' }
  | { do: 'add name'; sparks: SparkId[] } // the + of the side asks for the name of a view or a label
  | { do: 'refresh previews'; sparks: readonly Spark[] }
  | { do: 'clear previews'; sparks: readonly Spark[] }
  | { do: 'remove from page'; sparks: SparkId[] }
  | { do: 'edit view'; view: View }
  | { do: 'edit label'; id: ViewId }
  | { do: 'set edit'; on: boolean }

export interface MenuEntry {
  icon: string
  label: Sentence
  does: MenuAction
  off?: boolean // there, but nothing to do: menus keep their places
}

export interface MenuState {
  readonly marks: Marks
  readonly editing: boolean
  readonly narrow: boolean // the narrow window only reads
  readonly searching: boolean
  readonly side: Side
  readonly pageLabel: LabelName | null // the open view's own one
  readonly view: View | undefined // the open one
  readonly sparks: readonly Spark[] // all of them, in the doc's order
  readonly rows: readonly View[] // the user's own views, then the labels, as the sidebar lists them
  readonly sparksIn: (view: View) => readonly Spark[]
}

function markedRows({ marks, rows }: MenuState): View[] {
  return rows.filter((view) => isMarked(marks, view))
}

function markedSparks({ marks, sparks }: MenuState): Spark[] {
  return sparks.filter((spark) => marks.sparks.includes(spark.id))
}

// What a right-click on a spark marks before its menu opens, null to leave the marks: in Edit, one
// that isn't marked becomes the only marked one.
export function marksOnSpark({ marks, editing }: MenuState, id: SparkId): Marks | null {
  return editing && !marks.sparks.includes(id) ? nothingElse({ sparks: [id] }) : null
}

// As with sparks. Built-in views can't be marked: their menu leaves the marks alone.
export function marksOnView({ marks, editing }: MenuState, view: View): Marks | null {
  return editing && view.kind === 'normal' && !isMarked(marks, view) ? asMarks([view]) : null
}

function openAllEntry(sparks: readonly Spark[]): MenuEntry {
  return {
    icon: 'open',
    label: 'Open all',
    does: { do: 'open all', urls: sparks.map((spark) => spark.url) },
    off: !sparks.length
  }
}
function deleteEntry(held: Marks): MenuEntry {
  return { icon: 'trash', label: 'Delete', does: { do: 'delete', held } }
}
function addViewEntry(does: MenuAction): MenuEntry {
  return { icon: 'plus', label: 'Add view', does }
}
function editViewEntry(view: View): MenuEntry {
  return { icon: 'funnel', label: 'Edit view', does: { do: 'edit view', view } }
}
function editLabelsEntry(sparks: SparkId[]): MenuEntry {
  return { icon: 'tag', label: 'Edit labels', does: { do: 'edit labels', sparks } }
}

// Views and labels alone have the menu of several rows.
function isMixedWithSparks(marks: Marks): boolean {
  return marks.sparks.length > 0 && isMixed(marks)
}

// On any of the marked sparks, views and labels: it acts on all of them.
function mixedMenu(state: MenuState): MenuEntry[] {
  const open = openAllEntry([...new Set([...markedSparks(state), ...markedRows(state).flatMap(state.sparksIn)])])
  return state.narrow ? [open] : [open, deleteEntry(state.marks)]
}

// Like a file manager: a right-click on a marked one acts on all marked ones. The state is the one
// after marksOnSpark.
export function sparkMenu(state: MenuState, spark: Spark): MenuEntry[] {
  if (state.marks.sparks.includes(spark.id) && isMixedWithSparks(state.marks)) return mixedMenu(state)
  const marked = markedSparks(state)
  return marked.length > 1 ? markedMenu(state, marked) : oneSparkMenu(state, spark)
}

// In a view or a label: takes the sparks out of it. Off for those a filter shows.
function removeEntry({ searching, pageLabel }: MenuState, sparks: readonly Spark[]): MenuEntry[] {
  if (searching || pageLabel === null) return []
  return [
    {
      icon: 'x',
      label: ['Remove from ', userText(pageLabel)],
      does: { do: 'remove from page', sparks: sparks.map((spark) => spark.id) },
      off: !sparks.some((spark) => hasLabel(spark.labels, pageLabel))
    }
  ]
}

// Also what the bar's Previews button offers.
export function previewEntries(sparks: readonly Spark[]): (MenuEntry & { label: string })[] {
  const previews = sparks.length === 1 ? 'preview' : 'previews'
  return [
    { icon: 'sync', label: `Refresh ${previews}`, does: { do: 'refresh previews', sparks } },
    { icon: 'image-off', label: `Clear ${previews}`, does: { do: 'clear previews', sparks }, off: !sparks.some((spark) => spark.thumb) }
  ]
}

// A new view takes all marked sparks with a marked one, else this one alone.
function sparksForView({ marks }: MenuState, spark: Spark): SparkId[] {
  return marks.sparks.includes(spark.id) ? marks.sparks : [spark.id]
}

function oneSparkMenu(state: MenuState, spark: Spark): MenuEntry[] {
  const open: MenuEntry = { icon: 'open', label: 'Open in new tab', does: { do: 'open in new tab', url: spark.url } }
  const copy: MenuEntry = { icon: 'copy', label: 'Copy URL', does: { do: 'copy URL', url: spark.url } }
  if (state.narrow) return [open, copy]
  return [
    open,
    { icon: 'edit', label: 'Edit spark', does: { do: 'edit spark', spark } },
    editLabelsEntry([spark.id]),
    addViewEntry({ do: 'add view of sparks', sparks: sparksForView(state, spark) }),
    ...previewEntries([spark]),
    copy,
    ...removeEntry(state, [spark]),
    deleteEntry(nothingElse({ sparks: [spark.id] }))
  ]
}

// Everything here acts on all marked sparks.
function markedMenu(state: MenuState, sparks: readonly Spark[]): MenuEntry[] {
  const open = openAllEntry(sparks)
  if (state.narrow) return [open]
  return [
    open,
    editLabelsEntry(state.marks.sparks),
    addViewEntry({ do: 'add view of sparks', sparks: state.marks.sparks }),
    ...previewEntries(sparks),
    ...removeEntry(state, sparks),
    deleteEntry(nothingElse({ sparks: sparks.map((spark) => spark.id) }))
  ]
}

// Of a view or a label. The state is the one after marksOnView.
export function viewMenu(state: MenuState, view: View): MenuEntry[] {
  const isOne = !isMarked(state.marks, view)
  if (!isOne && isMixedWithSparks(state.marks)) return mixedMenu(state)
  const all = isOne ? [view] : markedRows(state)
  const open = openAllEntry([...new Set(all.flatMap(state.sparksIn))])
  if (state.narrow) return [open]
  const one = all.length === 1
  return [
    open,
    ...(one && view.kind === 'normal' && !isListedId(view.id) ? [editViewEntry(view)] : []),
    ...(one && isLabelId(view.id) ? [{ icon: 'edit', label: 'Edit label', does: { do: 'edit label', id: view.id } } satisfies MenuEntry] : []),
    ...(all.every((each) => isLabelId(each.id)) ? [addViewEntry({ do: 'add view of labels', labels: all.map((each) => each.title) })] : []),
    ...(view.kind === 'normal' ? [deleteEntry(asMarks(all))] : [])
  ]
}

// Of empty space. null in the narrow window: the browser's own menu comes.
export function pageMenu({ marks, editing, narrow, searching, side, view }: MenuState): MenuEntry[] | null {
  if (narrow) return null
  return [
    { icon: 'plus', label: 'Add spark', does: { do: 'add spark' } },
    {
      icon: 'plus',
      label: side === 'labels' && !searching ? 'Add label' : 'Add view',
      does: searching ? { do: 'add view of search' } : { do: 'add name', sparks: marks.sparks }
    },
    ...(editing && view?.kind === 'normal' && !isListedId(view.id) && !searching ? [editViewEntry(view)] : []),
    { icon: 'edit', label: editing ? 'Done' : 'Edit', does: { do: 'set edit', on: !editing } }
  ]
}
