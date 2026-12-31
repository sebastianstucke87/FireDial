// What deleting and merging ask before, and say after, and what a progress bar says.

import { isOnePage, plural, shows } from './model.ts'
import type { Spark, SparkId, View } from './model.ts'
import { userText } from './ui/usertext.ts'
import type { Sentence } from './ui/usertext.ts'

// "Syncing 42%", rounded down so 100% means done. Without a total yet,
// just what is going on.
export function percent(doing: string, done: number, total: number): string {
  return total ? `${doing} ${Math.floor((done / total) * 100)}%` : doing
}

export interface DeleteQuestion {
  title: string
  text: Sentence
  alone: string // the button that leaves the views' sparks
  along: string | null // the one that takes them too, if there are any
}

// Deleting views: the views alone, their labels staying on the sparks, or their sparks with them.
// marked: the sparks that go either way. The views' own are those on top.
export function deleteQuestion(views: readonly View[], labels: number, marked: readonly SparkId[], sparks: readonly Spark[]): DeleteQuestion {
  const isAlone = !labels && !marked.length
  const [only] = isAlone && views.length === 1 ? views : []
  const counts = [plural(views.length, 'view'), ...(labels ? [plural(labels, 'label')] : []), ...(marked.length ? [plural(marked.length, 'spark')] : [])]
  const names = only ? userText(only.title) : listed(counts)
  const own = sparks.filter((spark) => !marked.includes(spark.id) && views.some((view) => shows(view, spark))).length
  const whose = views.length === 1 ? 'its' : 'their'
  const title = only ? 'Delete view' : isAlone ? 'Delete views' : 'Delete'
  return {
    title,
    text: ['Delete ', names, own ? ` only, or with ${whose} ${own === 1 ? 'spark' : plural(own, 'spark')}?` : '?'],
    alone: title,
    along: own ? `${title} and sparks` : null
  }
}

// "1 view, 2 labels and 3 sparks"
function listed(counts: readonly string[]): string {
  return counts.join(', ').replace(/, ([^,]*)$/, ' and $1')
}

// Undo takes merging back. Sparks of the same name can be different pages though: that's said first.
// null: nothing to ask.
export function mergeQuestion(groups: readonly (readonly SparkId[])[], sparks: readonly Spark[]): string | null {
  const byId = new Map(sparks.map((spark) => [spark.id, spark]))
  const lost = groups.filter((group) => !isOnePage(group.flatMap((id) => byId.get(id) ?? []))).length
  if (!lost) return null
  const count = groups.flat().length
  return groups.length > 1
    ? `Merge ${count} sparks into ${groups.length}? In ${plural(lost, 'group')} the URLs differ: only the newest one is kept.`
    : `Merge ${count} sparks into 1? The URLs differ: only the newest one is kept.`
}

// Views and the sparks that went along: each by its own number. null: nothing was deleted.
export function deletedText({ views, labels, sparks }: Readonly<Record<'views' | 'labels' | 'sparks', number>>): string | null {
  if (views && sparks) {
    return `${[plural(views, 'view'), ...(labels ? [plural(labels, 'label')] : []), plural(sparks, 'spark')].join(', ')} deleted`
  }
  const all = views + labels + sparks
  return all ? `${all} deleted` : null
}

// dropped: the excluded labels the view that's left can't have.
export function viewsMergedText(count: number, dropped: number): string {
  return dropped ? `${count} merged, ${plural(dropped, 'excluded label')} dropped` : mergedText(count)
}

export function mergedText(count: number, into = 1): string {
  return into === 1 ? `${count} merged` : `${count} merged into ${into}`
}
