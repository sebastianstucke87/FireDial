// What the dialogs Edit view and Edit labels start with, and what they save of the labels picked.

import { chipOrder, labelKey, onceEach, sameLabel } from './model.ts'
import type { Item, LabelName, Rule } from './model.ts'

const isIn = (labels: readonly LabelName[], label: string): boolean => labels.some((each) => sameLabel(each, label))

// What Edit view shows of a rule: every chip in its order.
export const openedRule = (rule: Rule): Rule => ({ ...rule, order: chipOrder(rule) })

const chipsAs = ({ all, exclude, excludeWords, order }: Rule): string =>
  JSON.stringify([all, order, ...[exclude, excludeWords].map((each) => each.map(labelKey).sort())])

// The rule Edit view saves: the chips are all there is, the grid is what the filter says. Unchanged it
// stays what it was.
export function savedRule(before: Rule, picked: Omit<Rule, 'strict'>): Rule {
  return chipsAs(picked) === chipsAs(openedRule(before)) ? before : { ...picked, strict: true }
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
