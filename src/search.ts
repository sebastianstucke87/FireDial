// The search: the text typed, matched as it is, and the labels picked as chips. Never one string
// to parse, so a label may be called anything.

import { carries, chipKey, labelKey, labelOrder, LIMITS, mentions, sameLabel, splitLabels, toLabelName, toWords } from './model.ts'
import type { LabelName, Rule } from './model.ts'

export interface Search {
  text: string
  include: LabelName[]
  exclude: LabelName[]
  words: string[] // texts that became chips; text is what's being typed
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

export const noSearch = (): Search => ({ text: '', include: [], exclude: [], words: [] })

export const isSearching = ({ text, include, exclude, words, among }: Search): boolean =>
  text !== '' || include.length + exclude.length + words.length > 0 || among !== undefined

// The text is in the title, the URL or a label; every included label is there, no excluded one.
export function finds({ text, include, exclude, words, among }: Search, spark: { id?: number; title: string; url: string; labels: LabelName[] }): boolean {
  return (
    (!among || (spark.id !== undefined && among.ids.has(spark.id))) &&
    mentions(spark, text) &&
    words.every((word) => mentions(spark, word)) &&
    include.every((label) => carries(spark, label)) &&
    !exclude.some((label) => carries(spark, label))
  )
}

// The rule of a view that shows what the search finds, later sparks too. The order of its chips is
// the search box's to add.
export function toRule({ text, include, exclude, words }: Search): Omit<Rule, 'order'> {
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

// A + or - in front is for labels, always: to include or to leave out. Any other text is searched for.
export const isForLabel = (text: string): boolean => /^[-+]/.test(text)

// The label typed after a + or -, when there's none called so yet: it can be asked for all the same.
export function newLabel(text: string, labels: readonly LabelName[]): LabelName | null {
  const label = isForLabel(text) ? toLabelName(text.slice(1)) : null
  return label && !hasLabel(labels, label) ? label : null
}

// While a label is typed, the page shows what Enter would do, not the text itself.
export function meant(search: Search, labels: readonly LabelName[]): Search {
  if (!isForLabel(search.text)) return search
  const others = { ...search, text: '' }
  const { offers, first } = offersFor(search, labels, 1)
  const offer = offers[first]
  return offer && 'label' in offer && search.text.length > 1 ? withChip(others, offer.label, offer.excluded) : others
}

const NAME_ROOM = 10 // characters kept free for the number that tells it from another name

// What a view made from the search is called: what it asks for, then what it leaves out. Empty when
// there's nothing to call it by.
export function nameOf({ text, include, exclude, words, among }: Search): string {
  const asked = [...(among ? [among.name] : []), ...include, ...words, text].join(' ').trim()
  const left = exclude.length ? `${asked ? 'without' : 'Without'} ${exclude.join(' ')}` : ''
  return `${asked} ${left}`
    .replaceAll(',', ' ') // a label has none
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.label - NAME_ROOM)
    .trim()
}

// The chips whose labels are still there, written as those are now. before: the labels there were. One
// that wasn't among them was typed, and stays.
export function keptChips(search: Search, known: readonly LabelName[], before: readonly LabelName[]): Search {
  const kept = (labels: LabelName[]): LabelName[] =>
    labels.flatMap((label) => known.find((each) => sameLabel(each, label)) ?? (hasLabel(before, label) ? [] : label))
  return { ...search, include: kept(search.include), exclude: kept(search.exclude) }
}

// The labels with one of these texts in their name: called just so first, then those that start so.
function named(labels: readonly LabelName[], needles: readonly string[]): LabelName[] {
  const rank = (label: LabelName): number => {
    const name = labelKey(label)
    const at = needles.indexOf(name)
    if (at >= 0) return at
    return needles.length + (needles.some((needle) => needle && name.startsWith(needle)) ? 0 : 1)
  }
  return labels.filter((label) => needles.some((needle) => labelKey(label).includes(needle))).sort((a, b) => rank(a) - rank(b))
}

// What a list offers for the text typed: the text itself, a label to include or leave out, or new labels.
export type Offer = Chip | { word: string } | { names: LabelName[] }

// first: the one Enter takes; NOTHING when what's typed is picked already, so Enter only empties the field.
export interface Offers {
  offers: Offer[]
  first: number
}
const NOTHING = -1

// In the search and in Edit view: the text itself, or after a + or - the labels with the rest in their
// name, best first, at most max, then the label as typed, if there's none called so. A bare sign offers all
// labels. What's a chip already isn't offered again.
export function offersFor({ text, include, exclude, words }: Search, labels: readonly LabelName[], max: number): Offers {
  if (!isForLabel(text)) return hasLabel(words, text) ? { offers: [], first: NOTHING } : { offers: [{ word: text }], first: 0 }
  const excluded = text.startsWith('-')
  const chips = excluded ? exclude : include
  const isLeft = (label: LabelName): boolean => !hasLabel(chips, label)
  const typed = newLabel(text, labels)
  const needles = [text.slice(1), text].map(labelKey)
  const like = named(labels, needles)
  const called = like.find((label) => needles.includes(labelKey(label))) ?? typed
  return {
    offers: [...like.filter(isLeft).slice(0, max), ...(typed && isLeft(typed) ? [typed] : [])].map((label) => ({ label, excluded })),
    first: called && !isLeft(called) ? NOTHING : 0
  }
}

// In a dialog that only adds labels, where a sign in front says nothing: the new labels the text makes,
// then all with it in their name. Enter takes the label called so, else one that starts so and isn't
// picked yet, else the first row.
export function labelsFor(text: string, labels: readonly LabelName[], picked: readonly LabelName[]): Offers {
  const typed = labelKey(text.replace(/^[-+]/, ''))
  const names = splitLabels(text)
  const isNew = !names.every((label) => hasLabel(labels, label))
  const like = labels.filter((label) => labelKey(label).includes(typed))
  const called = labels.find((label) => sameLabel(label, text)) ?? labels.find((label) => sameLabel(label, typed))
  const offers: Offer[] = [...(isNew ? [{ names }] : []), ...like.map((label) => ({ label, excluded: false }))]
  if (called ? hasLabel(picked, called) : names.length > 0 && names.every((label) => hasLabel(picked, label))) return { offers, first: NOTHING }
  const best = called ?? (typed && like.find((label) => labelKey(label).startsWith(typed) && !hasLabel(picked, label)))
  return { offers, first: best ? like.indexOf(best) + Number(isNew) : 0 }
}

// The views and labels with all the texts in their name. Neither has labels: a search by label is
// for sparks alone.
export function namedLike<T extends { title: string }>({ text, include, exclude, words, among }: Search, all: readonly T[]): T[] {
  const texts = [...words, text].filter(Boolean).map(labelKey)
  if (!texts.length || include.length + exclude.length > 0 || among) return []
  return all.filter(({ title }) => texts.every((each) => labelKey(title).includes(each)))
}

export const hasLabel = (labels: readonly string[], label: string): boolean => labels.some((each) => sameLabel(each, label))

// The chips one after the other as they were added, labels and texts mixed. order: their keys.
export type ChipItem = { key: string; chip: Chip } | { key: string; word: string } | { key: string; among: string }
export function inOrder(from: Search, before: readonly string[]): { items: ChipItem[]; order: string[] } {
  const items: ChipItem[] = [
    ...(from.among ? [{ key: 'among', among: from.among.name }] : []),
    ...chipsOf(from).map((chip) => ({ key: chipKey('label', chip.label), chip })),
    ...from.words.map((word) => ({ key: chipKey('text', word), word }))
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
