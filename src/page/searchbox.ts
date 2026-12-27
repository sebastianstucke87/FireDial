// The search field: its chips, its suggestions, its keys.

import { knownLabels, LabelName, plural } from '../model.ts'
import { chipsOf, finds, inOrder, noSearch, toggleChip, withChip, withoutChip, withoutText } from '../search.ts'
import type { Chip, ChipItem, Search } from '../search.ts'
import { escapeStep, keyAction, labelOf, suggestionsFor, taken } from '../suggest.ts'
import type { Engine, Field, Suggestion, WebQuery } from '../suggest.ts'
import { clearable } from '../ui/clearable.ts'
import { $, $$, closest, el, html, icon } from '../ui/dom.ts'
import { isCompleting, withRemove } from '../ui/labelpick.ts'
import { partsOf, plainText, userText } from '../ui/usertext.ts'
import { openUrl } from './changes.ts'
import { changeMarks, markCount, renderBar } from './marking.ts'
import { chipStyle, renderViews } from './sidebar.ts'
import { LABELED } from './sparks.ts'
import { narrow, searching, state, store, thisBrowser } from './state.ts'
import { render, renderSparks } from './tiles.ts'

// Search: while typed, the page shows the sparks, views and labels it finds. The list below the field
// has what can be done with it: a URL to open, the text as a filter, the web and, after a + or -, the
// labels to add or leave out. "@keyword " or an engine's alias picks the search engine.

export const searchInput = $('#search', HTMLInputElement)
export const suggestBox = html('#suggest')
const searchBox = html('.Search')
const searchChips = html('#searchChips')
const refreshSearchClear = clearable(searchInput, {
  filled: searching,
  clear: () => {
    state.search = noSearch()
    renderChips()
  }
})
let engines: Engine[] = []
let suggestions: Suggestion[] = [] // those drawn, one per item of the list
let suggestIndex = 0

export async function loadEngines(): Promise<void> {
  try {
    engines = await thisBrowser.searchEngines(browser.search)
  } catch (error) {
    console.error('search.get:', error)
    engines = []
  }
}

async function webSearch({ engine, terms }: WebQuery, newTab: boolean): Promise<void> {
  if (!terms) return
  const tab = newTab ? await browser.tabs.create({ url: 'about:blank', active: false }) : undefined
  await thisBrowser.searchWeb(browser.search, terms, engine?.name, tab?.id)
}

const suggestItems = (): HTMLElement[] => $$('.SuggestItem', HTMLElement, suggestBox)

// Its icon says whether it includes or excludes; a click changes that. ×, Del or Backspace removes it.
export function searchChip({ label, excluded }: Chip): HTMLElement {
  const action = plainText([excluded ? 'Include ' : 'Exclude ', userText(label)])
  return el(
    'button',
    {
      type: 'button',
      class: 'Chip SearchChip',
      'data-label': label,
      style: chipStyle(label),
      title: action,
      'aria-label': action
    },
    icon(excluded ? 'minus' : 'plus'),
    el('span', {}, label)
  )
}

// A text taken over: it's searched for, a click changes nothing. The + and - are for labels.
export function searchText(text: string): HTMLElement {
  return el(
    'button',
    { type: 'button', class: 'Chip SearchChip SearchChip--text', 'data-text': text, title: text, 'aria-label': plainText(['Text ', userText(text)]) },
    icon('search'),
    el('span', {}, text)
  )
}
// Only the sparks just merged or labeled.
const searchAmong = (name: string): HTMLElement =>
  el(
    'button',
    { type: 'button', class: 'Chip SearchChip SearchChip--text', 'data-among': name, title: name },
    icon(name === LABELED ? 'tag' : 'merge'),
    el('span', {}, name)
  )
function searchItems(): ChipItem[] {
  const { items, order } = inOrder(state.search, state.searchOrder)
  state.searchOrder = order
  return items
}

export const searchCount = el('small', { class: 'SearchCount', role: 'status' })

const chipButtons = (): HTMLElement[] => $$('.SearchChip', HTMLElement, searchChips)
const chipButton = (label: string): HTMLElement | undefined => chipButtons().find((button) => button.dataset['label'] === label)

// The chips in the field, before the cursor. A chip that had the focus keeps it, one that's gone
// hands it to the next, else to the field.
export function renderChips(): void {
  const focused = chipButtons().findIndex((button) => button === document.activeElement)
  const items = searchItems()
  searchChips.replaceChildren(
    ...items.map((item) => {
      if ('among' in item) return withRemove(searchAmong(item.among), item.among)
      return 'text' in item ? withRemove(searchText(item.text), item.text) : withRemove(searchChip(item.chip), item.chip.label)
    })
  )
  searchInput.placeholder = items.length ? '' : narrow.matches ? 'Search' : 'Search or enter URL'
  refreshSearchClear()
  if (focused >= 0) (chipButtons()[focused] ?? searchInput).focus()
}

// Chips changed: what the search finds is shown.
export function searchFor(next: Search): void {
  state.search = next
  state.arrowed = null
  renderChips()
  void render()
  renderSuggest()
}

// A label picked becomes a chip, and takes the place of the text typed for it.
function addChip(label: LabelName, excluded: boolean, to: Search): void {
  searchInput.value = ''
  searchFor(withChip({ ...to, text: '' }, label, excluded))
  chipButton(label)?.closest('.PickChip')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) // with its ×
}
// The search without this chip.
function searchWithout(chip: HTMLElement): Search {
  const { text, label } = chip.dataset
  if (text !== undefined) return withoutText(state.search, text)
  return label === undefined ? { ...state.search, among: undefined } : withoutChip(state.search, label)
}

const findsHowMany = (wanted: Search): string => plural(store.doc.sparks.filter((spark) => finds(wanted, spark)).length, 'spark')

function suggestItem(suggestion: Suggestion): HTMLElement {
  const data: Record<string, string> = {}
  if (suggestion.kind === 'url') data['data-url'] = suggestion.url
  if (suggestion.kind === 'text') data['data-text'] = suggestion.text
  if (suggestion.kind === 'label') {
    data['data-label'] = suggestion.chip.label
    if (suggestion.chip.excluded) data['data-exclude'] = ''
  }
  return el(
    'div',
    { class: 'SuggestItem', role: 'option', ...data },
    icon(suggestion.icon),
    el('span', {}, ...partsOf(suggestion.says)),
    'finds' in suggestion && el('small', {}, findsHowMany(suggestion.finds)),
    el('kbd', {}, 'Enter')
  )
}

function renderSuggest(): void {
  lightByKey(null)
  const list = state.search.text && document.activeElement === searchInput ? suggestionsFor(state.search, knownLabels(store.doc), engines) : null
  if (!list) {
    suggestBox.hidden = true
    return
  }
  suggestions = list.suggestions
  suggestBox.replaceChildren(...suggestions.map(suggestItem))
  suggestBox.hidden = false
  highlight(list.lit)
}

// The highlighted suggestion is the one a screen reader reads out, the focus staying in the field.
// None for -1.
function highlight(index: number): void {
  const items = suggestItems()
  suggestIndex = index
  items.forEach((item, i) => {
    item.id = `suggest-${i}`
    item.classList.toggle('SuggestItem--active', i === suggestIndex)
    item.setAttribute('aria-selected', String(i === suggestIndex))
  })
  searchInput.setAttribute('aria-activedescendant', items[suggestIndex]?.id ?? '')
}

// The label an arrow key highlighted: the page shows what it would find.
function lightByKey(chip: Chip | null): void {
  if (chip === state.arrowed) return
  state.arrowed = chip
  renderFound()
}

function runSuggestion(suggestion: Suggestion | undefined, newTab: boolean): void {
  if (!suggestion) return
  const action = taken(suggestion, state.search, knownLabels(store.doc), engines)
  switch (action.do) {
    case 'addLabel':
      addChip(action.chip.label, action.chip.excluded, state.search)
      break
    case 'addText':
      searchInput.value = ''
      searchFor(action.search)
      searchChips.scrollLeft = searchChips.scrollWidth
      break
    case 'open':
      openUrl(action.url, newTab)
      break
    case 'searchWeb':
      void webSearch(action.query, newTab)
      break
  }
}

// A fresh search: the sparks with this label.
export function pickLabel(label: LabelName): void {
  addChip(label, false, noSearch())
  suggestBox.hidden = true
}

export function clearSearch(rerender = true): void {
  const was = searching()
  state.search = noSearch()
  state.arrowed = null
  searchInput.value = ''
  renderChips()
  suggestBox.hidden = true
  if (was && rerender) void render()
}

// Each Esc does one step: the list (the sparks it filters show), the marks, the search.
function escapeSearch(): void {
  const step = escapeStep({ value: searchInput.value, isOpen: !suggestBox.hidden, search: state.search }, markCount() > 0)
  switch (step) {
    case 'closeList':
      suggestBox.hidden = true
      break
    case 'unmark':
      changeMarks({})
      break
    case 'clearSearch':
      clearSearch()
      break
    case 'leave':
      searchInput.blur()
      break
  }
}

const focusFirstSpark = (): void => {
  $$('#sparks .Spark', HTMLElement)[0]?.focus()
}

function renderFound(): void {
  renderViews()
  renderBar()
  void renderSparks()
}

function searchTyped(): void {
  searchChips.scrollLeft = searchChips.scrollWidth // the text took some of its room: the last chip stays whole
  state.search = { ...state.search, text: searchInput.value.trim() }
  state.arrowed = null
  renderFound()
  renderSuggest()
}

// The field as a key finds it. The chips and labels are read only if the key asks for them.
function fieldFor(event: KeyboardEvent): Field {
  const isOpen = !suggestBox.hidden
  return {
    value: searchInput.value,
    isOpen,
    suggestions,
    lit: suggestIndex,
    isCompleting: isOpen && isCompleting(event, searchInput),
    search: state.search,
    get chips() {
      return inOrder(state.search, state.searchOrder).items
    },
    get labels() {
      return knownLabels(store.doc)
    }
  }
}

export function setUpSearchbox(): void {
  searchInput.after(searchCount)
  // The field keeps the focus, whatever in its box is clicked; only a chip takes it, for Del.
  searchBox.addEventListener('mousedown', (event) => {
    if (event.target === searchInput) return
    event.preventDefault()
    if (!closest(event, 'button')) searchInput.focus()
  })
  searchChips.addEventListener('click', (event) => {
    const box = closest(event, '.Chip__remove')?.closest('.PickChip')
    if (box) {
      searchFor(searchWithout(html('.SearchChip', box)))
      searchInput.focus()
      return
    }
    const label = closest(event, '.SearchChip')?.dataset['label']
    const chip = chipsOf(state.search).find((each) => each.label === label)
    if (!chip) return
    searchFor(toggleChip(state.search, chip.label))
    chipButton(chip.label)?.focus()
  })
  searchChips.addEventListener('keydown', (event) => {
    const chip = closest(event, '.SearchChip')
    if (!chip || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Delete' || event.key === 'Backspace') searchFor(searchWithout(chip))
    else if (event.key === 'Escape') {
      escapeSearch()
      if (!searching()) searchInput.focus() // the chips are gone
    } else {
      // typed on: it goes into the field
      if (event.key.length === 1 && event.key !== ' ') searchInput.focus()
      return
    }
    event.preventDefault()
    event.stopPropagation()
  })
  // Too many to see at once: the wheel moves along them.
  searchChips.addEventListener(
    'wheel',
    (event) => {
      if (searchChips.scrollWidth <= searchChips.clientWidth) return
      event.preventDefault()
      searchChips.scrollLeft += event.deltaY || event.deltaX
    },
    { passive: false }
  )
  // The field says whether its list is open, however the list opens or closes.
  new MutationObserver(() => {
    searchInput.setAttribute('aria-expanded', String(!suggestBox.hidden))
    if (suggestBox.hidden) searchInput.removeAttribute('aria-activedescendant')
  }).observe(suggestBox, { attributes: true, attributeFilter: ['hidden'] })
  searchInput.addEventListener('input', searchTyped)
  searchInput.addEventListener('keydown', (event) => {
    const action = keyAction(event, fieldFor(event))
    if (action.do === 'page') return
    event.stopPropagation()
    if (action.do === 'type') return
    event.preventDefault()
    switch (action.do) {
      case 'nothing':
        break
      case 'complete':
        searchInput.value = action.text
        searchTyped()
        break
      case 'removeChip':
        searchFor(action.search)
        searchChips.scrollLeft = searchChips.scrollWidth
        break
      case 'emptyField':
        searchInput.value = ''
        searchFor(action.search)
        break
      case 'light':
        highlight(action.index)
        lightByKey(labelOf(suggestions[action.index], knownLabels(store.doc)))
        break
      case 'toSparks':
        suggestBox.hidden = true
        focusFirstSpark()
        break
      case 'take':
        runSuggestion(action.suggestion, action.newTab)
        break
      case 'escape':
        escapeSearch()
        break
    }
  })
  // The list is there while the field is used: a click elsewhere closes it, one into the field opens it.
  searchInput.addEventListener('focus', renderSuggest)
  searchInput.addEventListener('click', () => {
    if (suggestBox.hidden) renderSuggest()
  })
  searchInput.addEventListener('blur', () => {
    if (document.activeElement !== searchInput) suggestBox.hidden = true // not when only the window lost it
  })
  document.addEventListener('mousedown', (event) => {
    if (!closest(event, '.SearchWrap')) suggestBox.hidden = true // not every click takes the focus away
  })
  // mousedown keeps the focus in the field; click runs it (search.search() needs a user action).
  suggestBox.addEventListener('mousedown', (event) => {
    event.preventDefault()
  })
  suggestBox.addEventListener('mousemove', (event) => {
    const item = closest(event, '.SuggestItem')
    if (item) highlight(suggestItems().indexOf(item))
  })
  suggestBox.addEventListener('click', (event) => {
    const item = closest(event, '.SuggestItem')
    if (item) runSuggestion(suggestions[suggestItems().indexOf(item)], event.ctrlKey || event.metaKey)
  })
}
