// Dragging in Edit: what is held, whether a spark, a row, the switch or the + takes it, and what a
// drop there does.

import { isLabelId, isListedId } from './lists.ts'
import type { Side } from './lists.ts'
import { isMarked, nothingElse } from './marks.ts'
import type { Marks } from './marks.ts'
import { carries, plural, shows, viewTitled } from './model.ts'
import type { Item, LabelName, SparkId, View, ViewId } from './model.ts'
import { hasLabel } from './search.ts'

export interface Drag {
  type: 'spark' | 'view' | 'label'
  held: Marks
}

// What's dragged is one, or all that's marked if it is.
export function sparkDrag(id: SparkId, marks: Marks): Drag {
  return { type: 'spark', held: marks.sparks.includes(id) ? marks : nothingElse({ sparks: [id] }) }
}

// A row of the sidebar, or its tile. Built-in entries stay where they are.
export function viewDrag(view: View | undefined, marks: Marks): Drag | null {
  if (view?.kind !== 'normal') return null
  const isLabel = isLabelId(view.id)
  const one = nothingElse(isLabel ? { labels: [view.title] } : { views: [view.id] })
  return { type: isLabel ? 'label' : 'view', held: isMarked(marks, view) ? marks : one }
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

interface Point {
  clientX: number
  clientY: number
}

// Whether the pointer is in the lower half of the box, or in the right one.
export function afterHalf(box: Box, point: Point, vertical: boolean): boolean {
  return vertical ? point.clientY > box.top + box.height / 2 : point.clientX > box.left + box.width / 2
}

// The page the sparks are on: the view open, and whether a search shows instead.
export interface Page {
  active: ViewId
  searching: boolean
}

// What a drop on a spark would make one of: nothing where it isn't on a spark.
export function droppedOn(target: SparkId | null, { held }: Drag): Marks {
  return nothingElse({ sparks: target === null ? [] : [target, ...held.sparks] })
}

// Where the mark goes on the spark under the pointer.
export type SparkMark = 'before' | 'after' | 'twin'

// Over a spark, or the tile that isn't one (null). merged: the groups Merge would make of
// droppedOn. Nothing takes a drop while searching, or on a spark that's dragged.
export function sparkMark(
  { type, held }: Drag,
  over: SparkId | null,
  { active, searching }: Page,
  merged: readonly (readonly SparkId[])[],
  after: boolean
): SparkMark | null {
  if (type !== 'spark' || searching) return null
  if (held.sparks.some((id) => id === over)) return null
  // labels have no order of their own; a duplicate dropped on its twin becomes one with it
  if (isListedId(active)) return merged.some((group) => group[0] === over) ? 'twin' : null
  return after && over !== null ? 'after' : 'before'
}

export type SparkDrop = { do: 'merge'; groups: readonly (readonly SparkId[])[] } | { do: 'reorder'; sparks: SparkId[]; target: SparkId | null; after: boolean }

export function sparkDrop(
  { type, held }: Drag,
  target: SparkId | null,
  { active, searching }: Page,
  merged: readonly (readonly SparkId[])[],
  after: boolean
): SparkDrop | null {
  if (type !== 'spark' || searching) return null
  if (isListedId(active)) return { do: 'merge', groups: merged }
  return { do: 'reorder', sparks: held.sparks, target, after: after && target !== null }
}

// Which of these labels a drop on the view would change: with Match all one more would show less, so
// there it only takes back what it excludes.
export function newIn({ rule }: View, labels: readonly LabelName[]): LabelName[] {
  return labels.filter((label) => hasLabel(rule.exclude, label) || (!rule.all && !hasLabel(rule.include, label)))
}

// Views are put in order, and so are labels; sparks go into views and labels; a view shows a label
// dropped on it too.
function takesHeld(target: View, { type, held }: Drag): boolean {
  if (target.kind !== 'normal') return false
  if (type === 'view') return !isLabelId(target.id) && !held.views.includes(target.id)
  if (type === 'spark') return true
  if (hasLabel(held.labels, target.title)) return false
  return isLabelId(target.id) || newIn(target, held.labels).length > 0
}

const putsInOrder = ({ type }: Drag, target: ViewId): boolean => type === 'view' || (type === 'label' && isLabelId(target))

// Where the mark goes on the row under the pointer.
export type RowMark = 'before' | 'after' | 'into'

export function rowMark(drag: Drag, target: View | undefined, after: boolean): RowMark | null {
  if (!target || !takesHeld(target, drag)) return null
  if (!putsInOrder(drag, target.id)) return 'into'
  return after ? 'after' : 'before'
}

export type RowDrop =
  | { do: 'addSparks'; sparks: SparkId[]; view: ViewId }
  | { do: 'include'; labels: LabelName[]; view: ViewId }
  | { do: 'orderViews'; views: ViewId[]; target: ViewId; after: boolean }
  | { do: 'orderLabels'; labels: LabelName[]; target: LabelName; after: boolean }

export function rowDrop(drag: Drag, target: View | undefined, after: boolean): RowDrop | null {
  if (!target || !takesHeld(target, drag)) return null
  const { type, held } = drag
  if (type === 'spark') return { do: 'addSparks', sparks: held.sparks, view: target.id }
  if (type === 'view') return { do: 'orderViews', views: held.views, target: target.id, after }
  if (isLabelId(target.id)) return { do: 'orderLabels', labels: held.labels, target: target.title, after }
  return { do: 'include', labels: held.labels, view: target.id }
}

// Views and Labels in the switch take what's held over them, never a view.
export const switchTakes = ({ type }: Drag): boolean => type !== 'view'

// Held over one of the two: 'open' marks it and shows that list after a rest, 'over' only marks it.
// The open list takes nothing, unless one is lent. lent: the side to go back to.
export function overSwitch(drag: Drag, to: Side, side: Side, lent: Side | null): 'open' | 'over' | null {
  if (!switchTakes(drag) || (to === side && !lent)) return null
  return to === side ? 'over' : 'open'
}

// The + makes a view of sparks, of several labels, or of one that has none yet; in Labels it makes a
// label for sparks. Not of sparks and labels at once: a mix can only be deleted.
export function newViewTakes({ type, held }: Drag, side: Side, views: readonly View[]): boolean {
  if (held.sparks.length && held.labels.length) return false
  if (side === 'labels') return held.sparks.length > 0
  return type !== 'view' && (held.sparks.length > 0 || held.labels.length > 1 || held.labels.some((label) => !viewTitled(views, label)))
}

// Sparks dropped on the + get a view or a label of their own: only its name is missing. A list lent
// stays open, as it shows what's made: unmark is the other one, whose marks go.
export type NewViewDrop = ({ do: 'name'; sparks: SparkId[] } | { do: 'viewFromLabels'; labels: LabelName[] }) & { unmark: Side | null }

export function newViewDrop(drag: Drag, side: Side, lent: Side | null, views: readonly View[]): NewViewDrop | null {
  if (!newViewTakes(drag, side, views)) return null
  const other: Side = side === 'labels' ? 'views' : 'labels'
  const unmark = lent ? other : null
  if (drag.type === 'label') return { do: 'viewFromLabels', labels: drag.held.labels, unmark }
  return { do: 'name', sparks: drag.held.sparks, unmark }
}

// A drop on a view adds the sparks to it: they stay where they are too. Built-in views take none.
export const takesSparks = (view: View | undefined): view is View => view?.kind === 'normal'
export const NO_SPARKS = 'Built-in views take no sparks: drop them on a view of your own'

// How many of the sparks dropped on a view change by it: they get its label, or show there now.
export function changedBy(sparks: readonly Item[], view: View): number {
  return sparks.filter((spark) => !carries(spark, view.title) || !shows(view, spark)).length
}

// Sparks that have the view's label now but don't show there: its filter doesn't ask for it.
export function leftOut(sparks: readonly Item[], view: View): string | null {
  const count = sparks.filter((spark) => !shows(view, spark)).length
  return count ? `${plural(count, 'spark')} left out by the filter` : null
}

// What's said once they're added. changed: changedBy from before. now: the view as it is then, none
// for a label. tell: with Undo.
export function addedSays(changed: number, sparks: readonly Item[], now: View | undefined): { by: 'tell' | 'notify'; text: string } {
  const left = now && leftOut(sparks, now)
  if (left) return { by: 'notify', text: left }
  return changed ? { by: 'tell', text: `${changed} added` } : { by: 'notify', text: 'Already added' }
}
