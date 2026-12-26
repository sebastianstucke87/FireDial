// What's marked, or held while dragging: sparks, views and labels, each as what it is.

import { isLabelId } from './lists.ts'
import type { LabelName, SparkId, View, ViewId } from './model.ts'

export interface Marks {
  sparks: SparkId[]
  views: ViewId[]
  labels: LabelName[]
}

export const nothingElse = (some: Partial<Marks>): Marks => ({ sparks: [], views: [], labels: [], ...some })

export const isMixed = ({ sparks, views, labels }: Marks): boolean => [sparks, views, labels].filter((each) => each.length).length > 1

// Views and labels come in one list on the page.
export function asMarks(all: readonly View[]): Marks {
  const labels = all.filter((view) => isLabelId(view.id)).map((view) => view.title)
  return nothingElse({ views: all.filter((view) => !isLabelId(view.id)).map((view) => view.id), labels })
}
