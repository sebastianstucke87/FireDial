// The search: the text typed, matched as it is, and the labels picked as chips. Never one string
// to parse, so a label may be called anything.

import { carries, labelKey, labelOrder, mentions, sameLabel, toWords } from './model.ts'
import type { LabelName, Rule } from './model.ts'

export interface Search {
  text: string
  include: LabelName[]
  exclude: LabelName[]
}

export interface Chip {
  label: LabelName
  excluded: boolean
}

export const noSearch = (): Search => ({ text: '', include: [], exclude: [] })

export const isSearching = ({ text, include, exclude }: Search): boolean => text !== '' || include.length > 0 || exclude.length > 0

// The text is in the title, the URL or a label; every included label is there, no excluded one.
export function finds({ text, include, exclude }: Search, spark: { title: string; url: string; labels: LabelName[] }): boolean {
  return mentions(spark, text) && include.every((label) => carries(spark, label)) && !exclude.some((label) => carries(spark, label))
}

// The rule of a view that shows what the search finds, later sparks too.
export function toRule({ text, include, exclude }: Search): Rule {
  return { all: true, include: [...include], exclude: [...exclude], words: toWords([text]) }
}

// A to Z, included or not, so a chip stays where it is when a click changes it.
export function chipsOf({ include, exclude }: Search): Chip[] {
  const order = labelOrder()
  const chips = [...include.map((label) => ({ label, excluded: false })), ...exclude.map((label) => ({ label, excluded: true }))]
  return chips.sort((a, b) => order(a.label, b.label))
}

export function withoutChip(search: Search, label: string): Search {
  const others = (labels: LabelName[]): LabelName[] => labels.filter((each) => !sameLabel(each, label))
  return { text: search.text, include: others(search.include), exclude: others(search.exclude) }
}

// A label is one chip only: picked the other way, it changes over.
export function withChip(search: Search, label: LabelName, excluded: boolean): Search {
  const next = withoutChip(search, label)
  return excluded ? { ...next, exclude: [...next.exclude, label] } : { ...next, include: [...next.include, label] }
}

// What a click on a chip does: included becomes excluded, and back.
export function toggleChip(search: Search, label: LabelName): Search {
  return withChip(search, label, !search.exclude.some((each) => sameLabel(each, label)))
}

export function withoutLastChip(search: Search): Search {
  const last = chipsOf(search).at(-1)
  return last ? withoutChip(search, last.label) : search
}

// The chips whose labels are still there, written as those are now.
export function keptChips(search: Search, known: readonly LabelName[]): Search {
  const kept = (labels: LabelName[]): LabelName[] => labels.flatMap((label) => known.find((each) => sameLabel(each, label)) ?? [])
  return { text: search.text, include: kept(search.include), exclude: kept(search.exclude) }
}

// The labels the list offers for the text: those with it in their name, to include. After a + or -
// those matching the rest too, to include or exclude. A label called just as typed comes first.
export function offersFor(search: Search, labels: readonly LabelName[], max: number): Chip[] {
  const typed = labelKey(search.text)
  const rest = labelKey(search.text.slice(1))
  const offer = (excluded: boolean, needles: readonly string[]): Chip[] => {
    const chips = excluded ? search.exclude : search.include
    const rank = (label: LabelName): number => {
      const at = needles.indexOf(labelKey(label))
      return at < 0 ? needles.length : at
    }
    return labels
      .filter((label) => needles.some((needle) => needle && labelKey(label).includes(needle)) && !chips.some((each) => sameLabel(each, label)))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, max)
      .map((label) => ({ label, excluded }))
  }
  return [...(typed.startsWith('-') ? offer(true, [rest]) : []), ...offer(false, typed.startsWith('+') ? [rest, typed] : [typed])]
}
