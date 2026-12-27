// The search: the text typed, matched as it is, and the labels picked as chips. Never one string
// to parse, so a label may be called anything.

import { carries, chipKey, cut, labelKey, labelOrder, LIMITS, mentions, sameLabel, toLabelName, toTexts } from './model.ts'
import type { LabelName, Filter } from './model.ts'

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

export function noSearch(): Search {
  return { text: '', include: [], exclude: [], words: [] }
}

export function isSearching({ text, include, exclude, words, among }: Search): boolean {
  return text !== '' || include.length + exclude.length + words.length > 0 || among !== undefined
}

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

// The filter of a view that shows what the search finds, later sparks too. The order of its chips is
// the search box's to add.
export function toFilter({ text, include, exclude, words }: Search): Omit<Filter, 'order'> {
  return { all: true, include: [...include], exclude: [...exclude], words: toTexts([...words, text]) }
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
export function withText(search: Search, text: string): Search {
  return { ...search, text: '', words: toTexts([...search.words, text]) }
}

export function withoutText(search: Search, text: string): Search {
  return { ...search, words: search.words.filter((each) => each !== text) }
}

// A + or - in front is for labels, always: to include or to leave out. Any other text is searched for.
export function isForLabel(text: string): boolean {
  return /^[-+]/.test(text)
}

// The label typed after a + or -, when there's none called so yet: it can be asked for all the same.
export function newLabel(text: string, labels: readonly LabelName[]): LabelName | null {
  const label = isForLabel(text) ? toLabelName(text.slice(1)) : null
  return label && !hasLabel(labels, label) ? label : null
}

// While a label is typed, the page shows what Enter would do with it, or with the one lit by the arrow keys.
// One that isn't there changes nothing yet.
export function meant(search: Search, labels: readonly LabelName[], lit?: Chip | null): Search {
  if (!isForLabel(search.text)) return search
  const others = { ...search, text: '' }
  const { offers, first } = offersFor(search, labels, 1)
  const offer = lit ?? offers[first]
  return offer && 'label' in offer && hasLabel(labels, offer.label) ? withChip(others, offer.label, offer.excluded) : others
}

const NAME_ROOM = 10 // characters kept free for the number that tells it from another name

// What a view made from the search is called: what it asks for, then what it leaves out. Empty when
// there's nothing to call it by.
export function nameOf({ text, include, exclude, words, among }: Search): string {
  const asked = [...(among ? [among.name] : []), ...include, ...words, text].join(' ').trim()
  const left = exclude.length ? `${asked ? 'without' : 'Without'} ${exclude.join(' ')}` : ''
  const name = `${asked} ${left}`.replace(/\s+/g, ' ').trim()
  return cut(name, LIMITS.label - NAME_ROOM).trim()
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

// What a list offers for the text typed: the text itself, a label to include or leave out, or a new one.
export type Offer = Chip | { text: string } | { made: LabelName }

export interface Offers {
  offers: Offer[]
  first: number // the one Enter takes: just what's typed; nothingFirst() when it can't be taken
  isPicked: boolean // what's typed is a chip already: Enter only empties the field
  sign: string // the + or - typed, if it is one
  longer?: LabelName | undefined // the best label with more to its name than what's typed
}
function nothingFirst(): number {
  return -1
}

function longerThan(name: string, labels: readonly LabelName[]): LabelName | undefined {
  return labels.find((label) => !sameLabel(label, name))
}

// In the search and in Edit view: the text itself, or after a + or - the label as typed, there or not, then
// those with the rest in their name, best first, at most max. A bare sign offers all labels. What's a chip
// already isn't offered again.
export function offersFor({ text, include, exclude, words }: Search, labels: readonly LabelName[], max: number): Offers {
  if (!isForLabel(text)) {
    const isPicked = hasLabel(words, text)
    return { offers: isPicked ? [] : [{ text }], first: isPicked ? nothingFirst() : 0, isPicked, sign: '' }
  }
  const excluded = text.startsWith('-')
  const chips = excluded ? exclude : include
  const isLeft = (label: LabelName): boolean => !hasLabel(chips, label)
  const name = text.slice(1)
  const needles = [name, text].map(labelKey)
  const isCalledSo = (label: LabelName): boolean => needles.includes(labelKey(label))
  const typed = newLabel(text, labels)
  const like = named(labels, needles)
  const called = like.find(isCalledSo) ?? typed
  const isPicked = called !== null && !isLeft(called)
  const left = like.filter(isLeft).slice(0, max)
  const offered = [...left.filter(isCalledSo), ...(typed && isLeft(typed) ? [typed] : []), ...left.filter((label) => !isCalledSo(label))]
  return {
    offers: offered.map((label) => ({ label, excluded })),
    first: called && !isPicked ? 0 : nothingFirst(),
    isPicked,
    sign: text.charAt(0),
    longer: longerThan(name, left)
  }
}

// In a dialog that only adds labels, where a sign in front is a character like any other: the label called
// so or a new one, then those with the text in their name, best first.
export function labelsFor(text: string, labels: readonly LabelName[], picked: readonly LabelName[]): Offers {
  const name = toLabelName(text)
  const like = named(labels, [labelKey(text)])
  const isPicked = name !== null && hasLabel(picked, name)
  return {
    offers: [...(name === null || hasLabel(labels, name) ? [] : [{ made: name }]), ...like.map((label) => ({ label, excluded: false }))],
    first: isPicked ? nothingFirst() : 0,
    isPicked,
    sign: '',
    longer: longerThan(
      text,
      like.filter((label) => !hasLabel(picked, label))
    )
  }
}

// What Tab and the Right arrow make of the text: the name of the label lit, or else of the best one with more
// to its name. null: there's none.
export function completed(text: string, { sign, longer }: Offers, lit?: Offer | null): string | null {
  const label = (lit && 'label' in lit && longerThan(text.slice(sign.length), [lit.label])) || longer
  return label === undefined ? null : sign + label
}

// The views and labels with all the texts in their name. Neither has labels: a search by label is
// for sparks alone.
export function namedLike<T extends { title: string }>({ text, include, exclude, words, among }: Search, all: readonly T[]): T[] {
  const texts = [...words, text].filter(Boolean).map(labelKey)
  if (!texts.length || include.length + exclude.length > 0 || among) return []
  return all.filter(({ title }) => texts.every((each) => labelKey(title).includes(each)))
}

export function hasLabel(labels: readonly string[], label: string): boolean {
  return labels.some((each) => sameLabel(each, label))
}

// The chips one after the other as they were added, labels and texts mixed. order: their keys.
export type ChipItem = { key: string; chip: Chip } | { key: string; text: string } | { key: string; among: string }
export function inOrder(from: Search, before: readonly string[]): { items: ChipItem[]; order: string[] } {
  const items: ChipItem[] = [
    ...(from.among ? [{ key: 'among', among: from.among.name }] : []),
    ...chipsOf(from).map((chip) => ({ key: chipKey('label', chip.label), chip })),
    ...from.words.map((text) => ({ key: chipKey('text', text), text }))
  ]
  const keys = new Set(items.map(({ key }) => key))
  const order = [...new Set([...before.filter((key) => keys.has(key)), ...keys])]
  return { items: items.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)), order }
}

export function withoutItem(from: Search, item: ChipItem | undefined): Search {
  if (!item) return from
  if ('among' in item) return { ...from, among: undefined }
  return 'text' in item ? withoutText(from, item.text) : withoutChip(from, item.chip.label)
}
