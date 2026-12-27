// What Delete, Merge and the other buttons act on, when they are on, and what they say: those at the
// bottom and the one beside the search. What is asked and said about it is in said.ts.

import { isLabelId, isListedId } from './lists.ts'
import type { EntryKind, Side } from './lists.ts'
import { asMarks, isMixed, nothingElse } from './marks.ts'
import type { Marks } from './marks.ts'
import { normalViews } from './model.ts'
import type { Doc, LabelName, Spark, SparkId, View } from './model.ts'
import { hasLabel } from './search.ts'

export interface Page {
  readonly doc: Pick<Doc, 'sparks' | 'views'>
  readonly similar: readonly (readonly Spark[])[] // the groups Duplicates lists
  readonly marks: Marks
  readonly dragged: Marks | null
  readonly editing: boolean
  readonly searching: boolean
  readonly side: Side
  readonly open: View | undefined // also behind a search
  readonly entry: EntryKind | undefined // the built-in one that's open, none in a search
  readonly spent: boolean // Delete was just used: a second click must not take what's open
}

// ---- Delete

// The open view of the user's own or the open label. A search shows none as open.
function openOwn({ searching, open }: Page): View | undefined {
  return !searching && open?.kind === 'normal' ? open : undefined
}

function isNothing({ sparks, views, labels }: Marks): boolean {
  return [sparks, views, labels].every((each) => !each.length)
}

// What Delete takes: what's marked, else the open view or label, unless it was just used.
export function deleteHeld(page: Page): Marks {
  const open = page.spent ? undefined : openOwn(page)
  return isNothing(page.marks) && open ? asMarks([open]) : page.marks
}

// The views to delete: the built-in ones stay.
export function viewsToDelete({ doc }: Pick<Page, 'doc'>, held: Marks): View[] {
  return normalViews(doc.views).filter((view) => held.views.includes(view.id))
}

function deletable(page: Page, held: Marks): Marks {
  return { ...held, views: viewsToDelete(page, held).map((view) => view.id) }
}

// ---- Merge

export type ToMerge = { kind: 'views'; views: View[] } | { kind: 'labels'; labels: LabelName[] } | { kind: 'sparks'; groups: SparkId[][] }

// Sparks become one only in Duplicates, and only within a group. In the order they're held.
export function mergeGroups({ entry, similar }: Pick<Page, 'entry' | 'similar'>, sparks: readonly SparkId[]): SparkId[][] {
  if (entry !== 'duplicates') return []
  return similar.map((group) => sparks.filter((id) => group.some((spark) => spark.id === id))).filter((group) => group.length > 1)
}

// Merge takes one kind at a time. null: there's nothing to make one.
export function toMerge(page: Page, held: Marks): ToMerge | null {
  if (isMixed(held)) return null
  const own = normalViews(page.doc.views)
  const views = held.views.flatMap((id) => own.find((view) => view.id === id) ?? [])
  if (views.length > 1) return { kind: 'views', views }
  if (held.labels.length > 1) return { kind: 'labels', labels: held.labels }
  const groups = mergeGroups(page, held.sparks)
  return groups.length ? { kind: 'sparks', groups } : null
}

// What Delete and Merge would take away: dimmed while one of them is pointed at or dragged over. The
// first view or label stays when they're merged. Of sparks, Merge dims none.
export function going(page: Page): { deleted: Marks; merged: Marks } {
  const held = page.editing ? (page.dragged ?? deleteHeld(page)) : nothingElse({})
  const merge = toMerge(page, held)
  return {
    deleted: deletable(page, held),
    merged: nothingElse({
      views: merge?.kind === 'views' ? merge.views.slice(1).map((view) => view.id) : [],
      labels: merge?.kind === 'labels' ? merge.labels.slice(1) : []
    })
  }
}

// ---- The row at the bottom

export type BarAction = 'trash' | 'merge' | 'label-bulk' | 'preview-bulk' | 'remove-from-view' // by data-action

// Armed when a click would do something, else the click says what to do first.
export interface BarButton {
  isHidden: boolean
  isArmed: boolean
  takes: boolean // what's dragged
  hint: () => string
}

// The label the sparks are removed from: the open view's own one.
export function removedLabel(page: Page): LabelName | null {
  return openOwn(page)?.title ?? null
}

// Marked with views or labels, sparks can only be deleted.
function sparksAlone({ marks }: Page): boolean {
  return marks.sparks.length > 0 && !isMixed(marks)
}

// Which ones there are depends on the page alone: marks and drags only change their look.
export function barButtons(page: Page): Record<BarAction, BarButton> {
  const { doc, marks, dragged, entry } = page
  // What a built-in entry has for marked sparks, besides Delete. Every other page has all of it.
  const isMissing = (own?: EntryKind): boolean => entry !== undefined && entry !== own
  const label = removedLabel(page)
  const marked = new Set(marks.sparks)
  // hint: is what check-words.ts looks for
  const button = (part: BarButton): BarButton => ({ ...part, isArmed: page.editing && !part.isHidden && part.isArmed })
  return {
    trash: button({
      isHidden: false,
      isArmed: !isNothing(deleteHeld(page)),
      takes: dragged !== null && !isNothing(deletable(page, dragged)),
      hint: () => deleteHint(page)
    }),
    merge: button({
      isHidden: isMissing('duplicates'),
      isArmed: toMerge(page, marks) !== null,
      takes: dragged !== null && toMerge(page, dragged) !== null,
      hint: () => mergeHint(page)
    }),
    'label-bulk': button({
      isHidden: isMissing('unlabeled'),
      isArmed: sparksAlone(page),
      takes: false,
      hint: () => 'Select sparks to edit their labels'
    }),
    'preview-bulk': button({
      isHidden: isMissing(),
      isArmed: sparksAlone(page),
      takes: false,
      hint: () => 'Select sparks to refresh or clear their previews'
    }),
    'remove-from-view': button({
      isHidden: label === null,
      isArmed: label !== null && sparksAlone(page) && doc.sparks.some((spark) => marked.has(spark.id) && hasLabel(spark.labels, label)),
      takes: false,
      hint: () => (sparksAlone(page) ? 'The filter shows the selected sparks' : 'Select sparks to remove them')
    })
  }
}

function deleteHint({ entry, side }: Page): string {
  if (entry === 'empty') return 'Select views or labels to delete them'
  return side === 'labels' ? 'Select sparks or labels to delete them' : 'Select sparks or views to delete them'
}

function mergeHint(page: Page): string {
  if (page.entry === 'duplicates') return 'Select multiple sparks in a group to merge them'
  if (sparksAlone(page)) return 'Merge sparks in Duplicates'
  return page.side === 'labels' ? 'Select multiple labels to merge them' : 'Select multiple views to merge them'
}

// ---- The button beside the search

type MainAction = 'merge duplicates' | 'delete empty' | 'label all' | 'check offline' | 'add view' | 'edit view'

export interface MainButton {
  does: MainAction // 'check offline' also stops the check
  text: string
  symbol: string
  isOff: boolean
  isHidden: boolean
  takes: boolean // what's dragged
}

// The labels a new view is made of: those marked, else the open one, unless sparks are marked.
export function labelsHeld({ marks, open }: Page): LabelName[] {
  if (marks.labels.length) return marks.labels
  return open && isLabelId(open.id) && !marks.sparks.length ? [open.title] : []
}

function addsView({ searching, side }: Pick<Page, 'searching' | 'side'>): boolean {
  return searching || side === 'labels'
}
// A view is made of either sparks or labels: a mix can only be deleted.
function makesView(sparks: readonly SparkId[], labels: readonly LabelName[]): boolean {
  return sparks.length > 0 !== labels.length > 0
}

// Whether it takes what's dragged: it makes a view of it.
export function addViewTakes(page: Pick<Page, 'searching' | 'side'>, { sparks, labels }: Marks): boolean {
  return addsView(page) && makesView(sparks, labels)
}

type MainLook = Omit<MainButton, 'isHidden' | 'takes'>

function viewAction(page: Page): MainLook {
  if (addsView(page)) {
    return { does: 'add view', text: 'Add view', symbol: '#i-plus', isOff: !page.searching && !makesView(page.marks.sparks, labelsHeld(page)) }
  }
  const isOwn = page.open?.kind === 'normal' && !isListedId(page.open.id)
  return { does: 'edit view', text: 'Edit view', symbol: '#i-funnel', isOff: !isOwn }
}

// What a built-in entry is there for: for all it shows at once, nothing marked.
function entryAction({ doc, similar, entry }: Page, shown: number, checking: boolean): MainLook | null {
  if (entry === 'duplicates') return { does: 'merge duplicates', text: 'Merge duplicates', symbol: '#i-merge', isOff: !similar.length }
  if (entry === 'empty') return { does: 'delete empty', text: 'Delete empty', symbol: '#i-trash', isOff: !shown }
  if (entry === 'unlabeled') return { does: 'label all', text: 'Label all', symbol: '#i-tag', isOff: !shown }
  if (entry !== 'offline') return null
  return checking
    ? { does: 'check offline', text: 'Cancel', symbol: '#i-x', isOff: false }
    : { does: 'check offline', text: 'Check all', symbol: '#i-globe-off', isOff: !doc.sparks.length }
}

// The same place in every view while editing: off where a view has no filter to edit. A search becomes
// a view with it. Built-in entries have what they're there for, editing or not. Sparks or labels
// dragged make it Add view, on for as long.
// shown: how many views and labels Empty shows, or sparks Unlabeled. checking: the offline check runs.
export function mainButton(page: Page, { shown, checking }: { shown: number; checking: boolean }): MainButton {
  const takes = page.dragged !== null && addViewTakes(page, page.dragged)
  const own = takes ? null : entryAction(page, shown, checking)
  const look = own ?? viewAction(page)
  return { ...look, isOff: !takes && look.isOff, isHidden: !page.editing && !page.searching && !own, takes }
}
