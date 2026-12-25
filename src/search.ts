// The search: the text typed, matched as it is, and the labels picked as chips. Never one string
// to parse, so a label may be called anything.

import { carries, labelKey, labelOrder, LIMITS, mentions, sameLabel, toWords } from './model.ts'
import type { LabelName, Rule } from './model.ts'

export interface Search {
  text: string
  include: LabelName[]
  exclude: LabelName[]
  words: string[] // texts that became chips; text is what's being typed
}

export interface Chip {
  label: LabelName
  excluded: boolean
}

export const noSearch = (): Search => ({ text: '', include: [], exclude: [], words: [] })

export const isSearching = ({ text, include, exclude, words }: Search): boolean => text !== '' || include.length + exclude.length + words.length > 0

// The text is in the title, the URL or a label; every included label is there, no excluded one.
export function finds({ text, include, exclude, words }: Search, spark: { title: string; url: string; labels: LabelName[] }): boolean {
  return (
    mentions(spark, text) &&
    words.every((word) => mentions(spark, word)) &&
    include.every((label) => carries(spark, label)) &&
    !exclude.some((label) => carries(spark, label))
  )
}

// The rule of a view that shows what the search finds, later sparks too.
export function toRule({ text, include, exclude, words }: Search): Rule {
  return { all: true, include: [...include], exclude: [...exclude], words: toWords([...words, text]) }
}

// A to Z, included or not, so a chip stays where it is when a click changes it.
export function chipsOf({ include, exclude }: Search): Chip[] {
  const order = labelOrder()
  const chips = [...include.map((label) => ({ label, excluded: false })), ...exclude.map((label) => ({ label, excluded: true }))]
  return chips.sort((a, b) => order(a.label, b.label))
}

export function withoutChip(search: Search, label: string): Search {
  const others = (labels: LabelName[]): LabelName[] => labels.filter((each) => !sameLabel(each, label))
  return { ...search, include: others(search.include), exclude: others(search.exclude) }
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

// The text typed becomes a chip.
export function withWord(search: Search, word: string): Search {
  return { ...search, text: '', words: toWords([...search.words, word]) }
}

export function withoutWord(search: Search, word: string): Search {
  return { ...search, words: search.words.filter((each) => each !== word) }
}

// While a label is typed after a + or -, the sparks show what Enter would do, not the text itself.
export function meant(search: Search, labels: readonly LabelName[]): Search {
  if (!/^[-+]/.test(search.text)) return search
  if (search.text.length === 1) return { ...search, text: '' }
  const [first] = offersFor(search, labels, 1)
  return first ? withChip({ ...search, text: '' }, first.label, first.excluded) : search
}

const NAME_ROOM = 10 // characters kept free for the number that tells it from another name

// What a view made from the search is called: what it asks for, then what it leaves out. Empty when
// there's nothing to call it by.
export function nameOf({ text, include, exclude, words }: Search): string {
  const asked = [...include, ...words, text].join(' ').trim()
  const left = exclude.length ? `${asked ? 'without' : 'Without'} ${exclude.join(' ')}` : ''
  return `${asked} ${left}`
    .replaceAll(',', ' ') // a label has none
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.label - NAME_ROOM)
    .trim()
}

// Those of the texts are behind the labels'.
export function withoutLastChip(search: Search): Search {
  const word = search.words.at(-1)
  if (word !== undefined) return withoutWord(search, word)
  const last = chipsOf(search).at(-1)
  return last ? withoutChip(search, last.label) : search
}

// The chips whose labels are still there, written as those are now.
export function keptChips(search: Search, known: readonly LabelName[]): Search {
  const kept = (labels: LabelName[]): LabelName[] => labels.flatMap((label) => known.find((each) => sameLabel(each, label)) ?? [])
  return { ...search, include: kept(search.include), exclude: kept(search.exclude) }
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
