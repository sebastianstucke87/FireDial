// What the dialogs Edit view and Edit labels start with, and what they save of the labels picked.

import { chipOrder, labelKey, onceEach, sameLabel } from './model.ts'
import type { Item, LabelName, Filter } from './model.ts'

function isIn(labels: readonly LabelName[], label: string): boolean {
  return labels.some((each) => sameLabel(each, label))
}

// What Edit view shows of a filter: every chip in its order.
export function openedFilter(rule: Filter): Filter {
  return { ...rule, order: chipOrder(rule) }
}

function chipsAs({ all, exclude, order }: Filter): string {
  return JSON.stringify([all, order, exclude.map(labelKey).sort()])
}

// The filter Edit view saves: the chips are all there is, the grid is what the filter says. Unchanged it
// stays what it was.
export function savedFilter(before: Filter, picked: Omit<Filter, 'strict'>): Filter {
  return chipsAs(picked) === chipsAs(openedFilter(before)) ? before : { ...picked, strict: true }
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

function countOf({ counts }: LabelBatch, label: LabelName): number {
  return [...counts].find(([each]) => sameLabel(each, label))?.[1] ?? 0
}

export function onHowMany(batch: LabelBatch, label: LabelName): string {
  return `${countOf(batch, label)} of ${batch.size}`
}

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
