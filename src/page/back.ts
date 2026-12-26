// The browser's Back and Forward among the views.

import { LabelName, ViewId } from '../model.ts'
import { noSearch } from '../search.ts'
import type { Search } from '../search.ts'
import { browserKeyValue } from '../store.ts'
import * as z from 'zod/mini'
import { main } from './box.ts'
import { findView, keptView, KeptView, opening } from './changes.ts'
import { setDone } from './done.ts'
import { unmarkAll } from './marking.ts'
import { clearSearch, renderChips, searchInput } from './searchbox.ts'
import { activeView, firstViewId, isListed, searching, state, store } from './state.ts'
import { render } from './tiles.ts'

// The search at each step of the history, as this tab left it: Undo and Redo go back to it when they
// open another view, or to what was just merged.
export interface KeptSearch {
  search: Search
  order: string[]
}
export const searchesAt = new Map<number, KeptSearch>()
export const keepSearch = (kept: KeptSearch = { search: state.search, order: state.searchOrder }): void => {
  searchesAt.set(store.position, kept)
}

// Where a new tab starts.
export function rememberView(): void {
  void browserKeyValue.set({ activeView: keptView(state.active), side: state.side })
}

// Back and Forward: each view opened is an entry of the tab's history, with where it was scrolled to.
// What changes the view by itself (undo, a view that's gone) changes the entry in place, so Back never
// leads to where the user hasn't been. A search is kept with it: Back from what it found leads to it.

export const KeptSearch = z.object({
  include: z.array(LabelName),
  exclude: z.array(LabelName),
  words: z.array(z.string()),
  text: z.string()
})
export const Entry = z.object({ view: KeptView, scroll: z.number(), search: z.optional(KeptSearch) })
export type Entry = z.infer<typeof Entry>
export let isSearchKept = false // in the tab's entry

function currentEntry(): Entry {
  if (state.arrival) return state.arrival
  const view = keptView(state.active)
  if (state.search.among) return { view, scroll: 0 } // what was just merged or labeled isn't kept
  const { include, exclude, words, text } = state.search
  return { view, scroll: main.scrollTop, ...(searching() ? { search: { include, exclude, words, text } } : {}) }
}

export function keepEntry(): void {
  const entry = currentEntry()
  isSearchKept = entry.search !== undefined
  history.replaceState(entry, '')
}

export function bringSearch(entry: Entry): void {
  state.search = { ...noSearch(), ...entry.search }
  isSearchKept = entry.search !== undefined
  searchInput.value = state.search.text
  renderChips()
}

// Opens a view. One that takes the place of the open one (merged, say) takes its entry too.
export function enterView(id: ViewId): void {
  if (id === state.active && !searching()) return
  if (!activeView()) {
    swapView(id)
    return
  }
  keepEntry()
  state.lastSelected = -1
  state.active = id
  state.opened += 1
  state.hasChanged = false
  if (!state.editing) setDone('')
  state.arrival = { view: keptView(id), scroll: 0 }
  isSearchKept = false
  history.pushState(state.arrival, '')
}

export function swapView(id: ViewId): void {
  state.lastSelected = -1
  state.active = id
  state.opened += 1
  state.hasChanged = false
  if (!state.editing) setDone('')
  state.arrival = { view: keptView(id), scroll: 0 }
  keepEntry()
}

// The one that takes the place of a view that's gone.
export const nextView = (): ViewId => (opening !== undefined && isListed(opening) ? opening : firstViewId())

// The open view may not be listed any more.
export function settle(): void {
  if (!isListed(state.active)) swapView(nextView())
}

export function setUpBack(): void {
  window.addEventListener('popstate', (event) => {
    const entry = Entry.safeParse(event.state)
    if (!entry.success) return
    const view = findView(entry.data.view)
    if (view && isListed(view.id)) {
      if (view.id !== state.active) unmarkAll()
      state.lastSelected = -1
      state.active = view.id
      state.opened += 1
      state.arrival = entry.data
    } else swapView(firstViewId())
    rememberView()
    clearSearch(false)
    bringSearch(entry.data)
    void render()
  })
  // Scrolled, or on the way to a site: Back leads here again.
  document.addEventListener('scrollend', keepEntry, true)
  window.addEventListener('pagehide', keepEntry)
}
