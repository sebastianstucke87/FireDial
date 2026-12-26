// The search: the text typed, matched as it is, and the labels picked as chips. Never one string
// to parse, so a label may be called anything.

import { carries, chipKey, labelKey, labelOrder, LIMITS, mentions, sameLabel, toWords } from './model.ts'
import type { LabelName, Rule } from './model.ts'

export interface Search {
  text: string
  include: LabelName[]
  exclude: LabelName[]
  words: string[] // texts that became chips; text is what's being typed
  excludeWords: string[]
  among?: Among | undefined // only these sparks: what was just merged
}

interface Among {
  name: string
  ids: ReadonlySet<number>
}

export interface Chip {
  label: LabelName
  excluded: boolean
}

export interface WordChip {
  word: string
  excluded: boolean
}

export const noSearch = (): Search => ({ text: '', include: [], exclude: [], words: [], excludeWords: [] })

export const isSearching = ({ text, include, exclude, words, excludeWords, among }: Search): boolean =>
  text !== '' || include.length + exclude.length + words.length + excludeWords.length > 0 || among !== undefined

// What's typed is for FireDial first, not for the web: after a + or -, and beside a chip.
export const isFiltering = (search: Search): boolean => /^[-+]/.test(search.text) || isSearching({ ...search, text: '' })

// The text is in the title, the URL or a label; every included label is there, no excluded one, and
// no text left out.
export function finds(
  { text, include, exclude, words, excludeWords, among }: Search,
  spark: { id?: number; title: string; url: string; labels: LabelName[] }
): boolean {
  return (
    (!among || (spark.id !== undefined && among.ids.has(spark.id))) &&
    mentions(spark, text) &&
    words.every((word) => mentions(spark, word)) &&
    include.every((label) => carries(spark, label)) &&
    !exclude.some((label) => carries(spark, label)) &&
    !excludeWords.some((word) => mentions(spark, word))
  )
}

// The rule of a view that shows what the search finds, later sparks too. The order of its chips is
// the search box's to add.
export function toRule({ text, include, exclude, words, excludeWords }: Search): Omit<Rule, 'order'> {
  return { all: true, include: [...include], exclude: [...exclude], words: toWords([...words, text]), excludeWords: [...excludeWords] }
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

// The text typed becomes a chip, one only, as with labels.
export function withWord(search: Search, word: string, excluded = false): Search {
  const next = { ...withoutWord(search, word), text: '' }
  return excluded ? { ...next, excludeWords: toWords([...next.excludeWords, word]) } : { ...next, words: toWords([...next.words, word]) }
}

export function withoutWord(search: Search, word: string): Search {
  const others = (words: string[]): string[] => words.filter((each) => !sameLabel(each, word))
  return { ...search, words: others(search.words), excludeWords: others(search.excludeWords) }
}

export function toggleWord(search: Search, word: string): Search {
  return { ...withWord(search, word, !hasLabel(search.excludeWords, word)), text: search.text }
}

// The text to look for: a + or - in front only says what's to be done with it.
export const wordOf = (text: string): string => text.replace(/^[-+]/, '').trim()

// While something is typed for a chip, the page shows what Enter would do, not the text itself.
export function meant(search: Search, labels: readonly LabelName[]): Search {
  const { text } = search
  if (!text || !isFiltering(search)) return search
  if (text.length === 1 && /[-+]/.test(text)) return { ...search, text: '' }
  const [first] = offersFor(search, labels, 1)
  return first ? withChip({ ...search, text: '' }, first.label, first.excluded) : withWord(search, wordOf(text), text.startsWith('-'))
}

const NAME_ROOM = 10 // characters kept free for the number that tells it from another name

// What a view made from the search is called: what it asks for, then what it leaves out. Empty when
// there's nothing to call it by.
export function nameOf({ text, include, exclude, words, excludeWords, among }: Search): string {
  const asked = [...(among ? [among.name] : []), ...include, ...words, text].join(' ').trim()
  const out = [...exclude, ...excludeWords].join(' ')
  const left = out ? `${asked ? 'without' : 'Without'} ${out}` : ''
  return `${asked} ${left}`
    .replaceAll(',', ' ') // a label has none
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.label - NAME_ROOM)
    .trim()
}

// The chips whose labels are still there, written as those are now.
export function keptChips(search: Search, known: readonly LabelName[]): Search {
  const kept = (labels: LabelName[]): LabelName[] => labels.flatMap((label) => known.find((each) => sameLabel(each, label)) ?? [])
  return { ...search, include: kept(search.include), exclude: kept(search.exclude) }
}

// Those with one of these texts in their name: called just so first, then those that start so.
function named<T>(all: readonly T[], nameOfOne: (one: T) => string, needles: readonly string[]): T[] {
  const rank = (one: T): number => {
    const name = labelKey(nameOfOne(one))
    const at = needles.indexOf(name)
    if (at >= 0) return at
    return needles.length + (needles.some((needle) => needle && name.startsWith(needle)) ? 0 : 1)
  }
  return all.filter((one) => needles.some((needle) => labelKey(nameOfOne(one)).includes(needle))).sort((a, b) => rank(a) - rank(b))
}

// The labels the list offers for the text: those with it in their name, to include. After a + or -
// those matching the rest too, to include or exclude, and all of them while there's no rest yet.
export function offersFor(search: Search, labels: readonly LabelName[], max: number): Chip[] {
  const typed = labelKey(search.text)
  const rest = labelKey(search.text.slice(1))
  const isBare = /^[-+]$/.test(typed)
  const offer = (excluded: boolean, texts: readonly string[]): Chip[] => {
    const chips = excluded ? search.exclude : search.include
    return named(
      labels.filter((label) => !hasLabel(chips, label)),
      (label) => label,
      texts.filter((text) => text || isBare)
    )
      .slice(0, max)
      .map((label) => ({ label, excluded }))
  }
  return [...(typed.startsWith('-') ? offer(true, [rest]) : []), ...offer(false, typed.startsWith('+') ? [rest, typed] : [typed])]
}

// The views and labels with all the texts in their name, and none of those left out. Neither has
// labels: a search by label is for sparks alone.
export function namedLike<T extends { title: string }>({ text, include, exclude, words, excludeWords, among }: Search, all: readonly T[]): T[] {
  const texts = [...words, text].filter(Boolean)
  if (!texts.length || include.length + exclude.length > 0 || among) return []
  const has = (title: string, word: string): boolean => labelKey(title).includes(labelKey(word))
  return all.filter(({ title }) => texts.every((each) => has(title, each)) && !excludeWords.some((each) => has(title, each)))
}

export const hasLabel = (labels: readonly string[], label: string): boolean => labels.some((each) => sameLabel(each, label))

// The chips one after the other as they were added, labels and texts mixed. order: their keys.
export type ChipItem = { key: string; chip: Chip } | ({ key: string } & WordChip) | { key: string; among: string }
export function inOrder(from: Search, before: readonly string[]): { items: ChipItem[]; order: string[] } {
  const items: ChipItem[] = [
    ...(from.among ? [{ key: 'among', among: from.among.name }] : []),
    ...chipsOf(from).map((chip) => ({ key: chipKey('label', chip.label), chip })),
    ...from.words.map((word) => ({ key: chipKey('text', word), word, excluded: false })),
    ...from.excludeWords.map((word) => ({ key: chipKey('text', word), word, excluded: true }))
  ]
  const keys = new Set(items.map(({ key }) => key))
  const order = [...new Set([...before.filter((key) => keys.has(key)), ...keys])]
  return { items: items.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)), order }
}

export function withoutItem(from: Search, item: ChipItem | undefined): Search {
  if (!item) return from
  if ('among' in item) return { ...from, among: undefined }
  return 'word' in item ? withoutWord(from, item.word) : withoutChip(from, item.chip.label)
}
