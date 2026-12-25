// Undo steps: only what a change touched, so thousands of them stay small. A step holds both
// sides of the change: the views and sparks it touched, and the order of views or sparks if it
// changed. A view's own order is part of the view. The labels kept without a spark are few: each
// side has all of them.

import * as z from 'zod/mini'

import { canonicalize, labelListSchema, listOf, prefsReader, SparkId, sparkSchema, unmarked, ViewId, viewSchema } from './model.ts'
import type { Doc, LabelName, Prefs, Spark, ThumbId, View } from './model.ts'

interface SparkChange {
  id: SparkId
  value: Spark | null // null: the spark doesn't exist on this side
}

interface ViewChange {
  id: ViewId
  value: View | null
}

interface Side {
  sparks: SparkChange[]
  views: ViewChange[]
  sparkOrder: SparkId[] | null
  viewOrder: ViewId[] | null
  labels: LabelName[] | null
  prefs: Prefs | null
  active: ViewId | null // the view to show after going to this side
}

export interface Step {
  before: Side
  after: Side
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// compared: what of an item counts as a change.
function changes<Item extends { id: number }>(
  from: readonly Item[],
  to: readonly Item[],
  compared: (item: Item) => Item = (item) => item
): { id: Item['id']; before: Item | null; after: Item | null }[] {
  const old = new Map<Item['id'], Item>(from.map((item) => [item.id, item]))
  const result: { id: Item['id']; before: Item | null; after: Item | null }[] = []
  for (const item of to) {
    const previous = old.get(item.id)
    if (!previous || !same(compared(previous), compared(item))) result.push({ id: item.id, before: previous ?? null, after: item })
    old.delete(item.id)
  }
  for (const item of old.values()) result.push({ id: item.id, before: item, after: null })
  return result
}

function ids(items: readonly { id: number }[]): number[] {
  return items.map((item) => item.id)
}

// null when nothing changed.
export function diff(before: Doc, after: Doc, activeBefore: ViewId | null, activeAfter: ViewId | null): Step | null {
  const sparks = changes(before.sparks, after.sparks)
  const views = changes(before.views, after.views, unmarked)
  const sparkOrderChanged = !same(ids(before.sparks), ids(after.sparks))
  const viewOrderChanged = !same(ids(before.views), ids(after.views))
  const labelsChanged = !same(before.labels, after.labels)
  const prefsChanged = !same(before.prefs, after.prefs)
  if (!sparks.length && !views.length && !sparkOrderChanged && !viewOrderChanged && !labelsChanged && !prefsChanged) return null
  return {
    before: {
      sparks: sparks.map(({ id, before: value }) => ({ id, value })),
      views: views.map(({ id, before: value }) => ({ id, value })),
      sparkOrder: sparkOrderChanged ? before.sparks.map((spark) => spark.id) : null,
      viewOrder: viewOrderChanged ? before.views.map((view) => view.id) : null,
      labels: labelsChanged ? before.labels : null,
      prefs: prefsChanged ? before.prefs : null,
      active: activeBefore
    },
    after: {
      sparks: sparks.map(({ id, after: value }) => ({ id, value })),
      views: views.map(({ id, after: value }) => ({ id, value })),
      sparkOrder: sparkOrderChanged ? after.sparks.map((spark) => spark.id) : null,
      viewOrder: viewOrderChanged ? after.views.map((view) => view.id) : null,
      labels: labelsChanged ? after.labels : null,
      prefs: prefsChanged ? after.prefs : null,
      active: activeAfter
    }
  }
}

function applyChanges<Item extends { id: number }>(items: readonly Item[], list: readonly { id: Item['id']; value: Item | null }[]): Item[] {
  const byId = new Map<Item['id'], Item>(items.map((item) => [item.id, item]))
  for (const { id, value } of list) {
    if (value) byId.set(id, value)
    else byId.delete(id)
  }
  return [...byId.values()]
}

// Items in the order given; those it doesn't know keep their place among themselves, at the end.
function sortBy(items: { id: number }[], order: readonly number[]): void {
  const rank = new Map(order.map((id, index) => [id, index]))
  items.sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length))
}

// A step from before Organize doesn't know its place: right after All, or first without All.
function withOrganize(order: readonly ViewId[], views: readonly View[]): readonly ViewId[] {
  const idOf = (kind: View['kind']): ViewId | undefined => views.find((view) => view.kind === kind)?.id
  const [all, organize] = [idOf('all'), idOf('organize')]
  if (organize === undefined || order.includes(organize)) return order
  return order.toSpliced(order.findIndex((id) => id === all) + 1, 0, organize)
}

// Sets the doc to this side of a step. Things changed by others since then stay as they are.
export function applySide(doc: Doc, side: Side): void {
  doc.sparks = applyChanges(doc.sparks, side.sparks)
  doc.views = applyChanges(doc.views, side.views)
  if (side.labels) doc.labels = side.labels
  if (side.prefs) doc.prefs = side.prefs
  if (side.viewOrder) sortBy(doc.views, withOrganize(side.viewOrder, doc.views))
  if (side.sparkOrder) sortBy(doc.sparks, side.sparkOrder)
  canonicalize(doc)
}

export function stepThumbs(step: Step): ThumbId[] {
  return [...step.before.sparks, ...step.after.sparks].map(({ value }) => value?.thumb).filter((thumb) => thumb != null)
}

function sideSchema(prefsOf: (raw: unknown) => Prefs) {
  return z.object({
    sparks: listOf(z.object({ id: SparkId, value: z.catch(z.nullable(sparkSchema()), null) })),
    views: listOf(z.object({ id: ViewId, value: z.catch(z.nullable(viewSchema()), null) })),
    sparkOrder: z.catch(z.nullable(listOf(SparkId)), null),
    viewOrder: z.catch(z.nullable(listOf(ViewId)), null),
    labels: z.catch(z.nullable(labelListSchema()), null), // none in steps from before they were kept
    prefs: z.pipe(
      z.optional(z.unknown()),
      z.transform((prefs: unknown) => (prefs ? prefsOf(prefs) : null))
    ),
    active: z.catch(z.nullable(ViewId), null)
  })
}

// Made once for many steps: making it takes longer than reading one.
export function stepSchema() {
  const prefsOf = prefsReader()
  return z.catch(z.nullable(z.object({ before: sideSchema(prefsOf), after: sideSchema(prefsOf) })), null)
}

export function parseStep(raw: unknown): Step | null {
  return stepSchema().parse(raw)
}

export function stepKey(index: number): string {
  return `step:${index}`
}
