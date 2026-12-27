// The suggestions below the search: which there are and in which order, what taking one does, and
// what the keys do in the field.

import { isBlocked, sameLabel, searchUrl } from './model.ts'
import type { LabelName } from './model.ts'
import { completed, isSearching, offersFor, withChip, withoutItem, withText } from './search.ts'
import type { Chip, ChipItem, Offers, Search } from './search.ts'
import { userText } from './ui/usertext.ts'
import type { Sentence } from './ui/usertext.ts'

const MAX_LABELS = 3

export interface Engine {
  name: string
  isDefault: boolean
  alias?: string | undefined
}

// What the web is searched for, and with which engine. explicit: it was called by its keyword.
export interface WebQuery {
  engine: Engine | undefined
  terms: string
  explicit: boolean
}

function engineKeywords({ alias, name }: Engine): string[] {
  return [alias, `@${name.replace(/\s.*/s, '')}`].filter((keyword) => keyword !== undefined).map((keyword) => keyword.toLowerCase())
}

// "@keyword " or an engine's alias in front picks the search engine.
export function parseQuery(text: string, engines: readonly Engine[]): WebQuery {
  const end = text.search(/\s/)
  const keyword = text.slice(0, end).toLowerCase()
  const engine = end > 0 ? engines.find((each) => engineKeywords(each).includes(keyword)) : undefined
  if (engine) return { engine, terms: text.slice(end).trim(), explicit: true }
  return { engine: engines.find((each) => each.isDefault) ?? engines[0], terms: text, explicit: false }
}

// finds: the search it stands for, to count its sparks.
export type Suggestion = { says: Sentence } & (
  | { kind: 'url'; icon: 'copy' | 'open'; url: string }
  | { kind: 'text'; icon: 'search'; text: string; finds: Search }
  | { kind: 'label'; icon: 'tag'; chip: Chip; finds: Search }
  | { kind: 'web'; icon: 'globe' }
)

function urlSuggestion(url: string): Suggestion {
  const blocked = isBlocked(url)
  return { kind: 'url', icon: blocked ? 'copy' : 'open', says: [blocked ? 'Copy ' : 'Go to ', userText(url)], url }
}

function labelSuggestion(chip: Chip, search: Search): Suggestion {
  const { label, excluded } = chip
  const finds = withChip({ ...search, text: '' }, label, excluded)
  return { kind: 'label', icon: 'tag', says: excluded ? ['Exclude ', userText(label)] : label, chip, finds }
}

function webSuggestion({ engine, terms }: WebQuery): Suggestion {
  return { kind: 'web', icon: 'globe', says: engine?.name ? [userText(engine.name), ': ', userText(terms)] : terms }
}

export interface SuggestionList {
  suggestions: Suggestion[]
  lit: number // the one Enter takes; -1 for none
}

// What Enter does comes first: a URL typed opens, all else filters. The web is last, unless its engine is
// called by its keyword. With a text or label that is a chip already, Enter only empties the field.
// null: the list is closed, as nothing is typed. The web and a URL take the text alone, without the chips.
export function suggestionsFor(search: Search, labels: readonly LabelName[], engines: readonly Engine[]): SuggestionList | null {
  const { text } = search
  if (!text) return null
  const query = parseQuery(text, engines)
  const url = searchUrl(text)
  const { offers, first } = offersFor(search, labels, MAX_LABELS)
  // Offered is the text or labels, never both.
  const texts = offers.flatMap((offer): Suggestion[] =>
    'text' in offer ? [{ kind: 'text', icon: 'search', says: ['FireDial: ', userText(offer.text)], text: offer.text, finds: search }] : []
  )
  const chips = offers.flatMap((offer) => ('label' in offer ? [labelSuggestion(offer, search)] : []))
  const filters = [...texts, ...chips]
  const web = webSuggestion(query)
  return {
    suggestions: [...(url ? [urlSuggestion(url)] : []), ...(query.explicit ? [web, ...filters] : [...filters, web])],
    lit: url || query.explicit ? 0 : first
  }
}

// The label a suggestion stands for, written as it is now.
export function labelOf(suggestion: Suggestion | undefined, labels: readonly LabelName[]): Chip | null {
  if (suggestion?.kind !== 'label') return null
  const { label, excluded } = suggestion.chip
  return { label: labels.find((each) => sameLabel(each, label)) ?? label, excluded }
}

// What taking a suggestion does. search: with the text as a chip, the field empty.
export type Taken = { do: 'addLabel'; chip: Chip } | { do: 'addText'; search: Search } | { do: 'open'; url: string } | { do: 'searchWeb'; query: WebQuery }

export function taken(suggestion: Suggestion, search: Search, labels: readonly LabelName[], engines: readonly Engine[]): Taken {
  const chip = labelOf(suggestion, labels)
  if (chip) return { do: 'addLabel', chip }
  if (suggestion.kind === 'text') return { do: 'addText', search: withText(search, suggestion.text) }
  if (suggestion.kind === 'url') return { do: 'open', url: suggestion.url }
  return { do: 'searchWeb', query: parseQuery(search.text, engines) }
}

// A key pressed in the field. A KeyboardEvent fits.
export interface Pressed {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}

export interface Field {
  value: string // as it stands there; the search has it trimmed
  isOpen: boolean // the list
  suggestions: readonly Suggestion[]
  lit: number
  isCompleting: boolean // the key is one that completes, with the cursor where it does
  search: Search
  chips: readonly ChipItem[] // in the order they show
  labels: readonly LabelName[]
}

// What a key does. The page's own keys work on with 'page' alone: with all others the event stops here.
// 'type' leaves the key to the field; with all but these two the browser's own action is prevented.
export type KeyAction =
  | { do: 'page' | 'type' | 'nothing' }
  | { do: 'complete'; text: string }
  | { do: 'removeChip' | 'emptyField'; search: Search }
  | { do: 'light'; index: number }
  | { do: 'toSparks' } // the list closes
  | { do: 'take'; suggestion: Suggestion; newTab: boolean }
  | { do: 'escape' } // see escapeStep

export function keyAction(pressed: Pressed, field: Field): KeyAction {
  if (isForPage(pressed, field)) return { do: 'page' }
  const text = completion(field)
  if (text !== null) return { do: 'complete', text }
  switch (pressed.key) {
    case 'Backspace':
      return backspace(field)
    case 'ArrowDown':
      return arrowDown(field)
    case 'ArrowUp':
      return arrowUp(field)
    case 'Enter':
      return enter(field, pressed.altKey || pressed.ctrlKey || pressed.metaKey)
    case 'Escape':
      return { do: 'escape' }
    default:
      return { do: 'type' }
  }
}

// Nothing typed yet (the box has the focus from the start): the page's keys work.
function isForPage({ key, ctrlKey, metaKey }: Pressed, { value, isOpen, search }: Field): boolean {
  if (value !== '' || isOpen) return false
  return key === 'Escape' ? !isSearching(search) : key === 'Delete' || ctrlKey || metaKey
}

function offered({ search, labels }: Field): Offers {
  return offersFor(search, labels, MAX_LABELS)
}

function completion(field: Field): string | null {
  // the labels are asked for only when needed: every key typed comes by here
  if (!field.isOpen || !field.isCompleting) return null
  const { search, suggestions, lit, labels } = field
  return completed(search.text, offered(field), labelOf(suggestions[lit], labels))
}

function backspace({ value, search, chips }: Field): KeyAction {
  return value === '' && chips.length ? { do: 'removeChip', search: withoutItem(search, chips.at(-1)) } : { do: 'type' }
}

function arrowDown({ isOpen, suggestions, lit }: Field): KeyAction {
  return !isOpen || lit === suggestions.length - 1 ? { do: 'toSparks' } : { do: 'light', index: lit + 1 }
}

function arrowUp({ isOpen, suggestions, lit }: Field): KeyAction {
  if (!isOpen) return { do: 'nothing' }
  return { do: 'light', index: lit > 0 ? lit - 1 : suggestions.length - 1 }
}

function enter(field: Field, newTab: boolean): KeyAction {
  if (!field.isOpen) return { do: 'toSparks' }
  const suggestion = field.suggestions[field.lit]
  if (suggestion) return { do: 'take', suggestion, newTab }
  return offered(field).isPicked ? { do: 'emptyField', search: { ...field.search, text: '' } } : { do: 'nothing' }
}

export type EscapeStep = 'closeList' | 'unmark' | 'clearSearch' | 'leave'

// Each Esc does one step: the list (the sparks it filters show), the marks, the search.
export function escapeStep({ value, isOpen, search }: Pick<Field, 'value' | 'isOpen' | 'search'>, hasMarks: boolean): EscapeStep {
  if (isOpen) return 'closeList'
  if (hasMarks) return 'unmark'
  return value || isSearching(search) ? 'clearSearch' : 'leave'
}
