// What the dialogs Edit view and Edit labels start with, and what they save of the labels picked.

import { carries, chipKey, chipOrder, labelKey, onceEach, sameLabel, shownLabels } from './model.ts'
import type { Item, LabelName, Rule, Shelf, View } from './model.ts'

const isIn = (labels: readonly LabelName[], label: string): boolean => labels.some((each) => sameLabel(each, label))

// The view's rule as Edit view shows it: with the view's own label, where that puts sparks into it.
export function openedRule(shelf: Shelf<Item>, view: View): Rule {
  const { rule, title } = view
  const include = shownLabels(shelf, view)
  const order = chipOrder(rule)
  return { ...rule, include, order: include.length > rule.include.length ? [chipKey('label', title), ...order] : order }
}

const chipsAs = ({ all, exclude, order }: Rule): string => JSON.stringify([all, order, exclude.map(labelKey).sort()])

// The rule Edit view saves. Unchanged it stays what it was. Else the chips are all there is, once
// sparks with the view's own label would show beside them: the grid is what the filter says.
export function savedRule(shelf: Shelf<Item>, view: View, opened: Rule, picked: Omit<Rule, 'strict'>): Rule {
  if (chipsAs(picked) === chipsAs(opened)) return view.rule
  const isOwnAsked = isIn([...picked.include, ...picked.exclude], view.title) || shelf.sparks.some((spark) => carries(spark, view.title))
  return view.rule.strict || isOwnAsked ? { ...picked, strict: true } : picked
}

// The labels on any of some sparks, and on how many of them.
export interface LabelBatch {
  size: number
  counts: ReadonlyMap<LabelName, number>
}

export function batchOf(sparks: readonly Pick<Item, 'labels'>[]): LabelBatch {
  const labels = onceEach(sparks.flatMap((spark) => spark.labels))
  return { size: sparks.length, counts: new Map(labels.map((label) => [label, sparks.filter((spark) => isIn(spark.labels, label)).length])) }
}

const countOf = ({ counts }: LabelBatch, label: LabelName): number => [...counts].find(([each]) => sameLabel(each, label))?.[1] ?? 0

export const onHowMany = (batch: LabelBatch, label: LabelName): string => `${countOf(batch, label)} of ${batch.size}`

export function onSome(batch: LabelBatch): LabelName[] {
  return [...batch.counts.keys()].filter((label) => countOf(batch, label) < batch.size)
}

// What Edit labels changes on all of the sparks. some: those left on only some of them.
export function labelChanges(batch: LabelBatch, picked: readonly LabelName[], some: readonly LabelName[]): { added: LabelName[]; removed: LabelName[] } {
  return {
    added: picked.filter((label) => countOf(batch, label) < batch.size && !isIn(some, label)),
    removed: [...batch.counts.keys()].filter((label) => !isIn(picked, label))
  }
}
