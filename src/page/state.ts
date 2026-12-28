// What the page is at: the store, what is open, marked, searched and dragged, and small helpers
// all of the page uses. It takes nothing from the other files here.

import { currentBrowser } from '../browser/index.ts'
import { hostOf } from '../contents.ts'
import type { Drag } from '../drops.ts'
import type { Fill } from '../fill.ts'
import { entryOf, isListedId, Lists } from '../lists.ts'
import type { EntryKind, Side } from '../lists.ts'
import type { Marks } from '../marks.ts'
import { arrangeViews, isSparkId, isViewId, LabelName, labelOrder, normalViews, ViewId } from '../model.ts'
import type { Filter, Spark, SparkId, ThumbId, View } from '../model.ts'
import { Checks } from '../offline.ts'
import { isSearching, noSearch } from '../search.ts'
import type { Chip, Search } from '../search.ts'
import { browserKeyValue, Store, webLock } from '../store.ts'
import { sameItems, SelectionTrail } from '../trail.ts'
import { el } from '../ui/dom.ts'
import { raiseToasts } from '../ui/modal.ts'
import { rememberNudges } from '../ui/scrollhint.ts'
import { showToast, toastArgs } from '../ui/toast.ts'
import type { Reveal as ToastReveal } from '../ui/toast.ts'
import type { Entry, KeptSearch } from './back.ts'

// What changes as the page is used, and is written from several files
interface State {
  active: ViewId
  draftFilter: { view: ViewId; rule: Filter } | null // a filter being edited, shown live
  spent: boolean // Delete was just used, and nothing else since: see setUpBar
  search: Search
  arrowed: Chip | null // the label offered that an arrow key highlighted
  editing: boolean
  drag: Drag | null
  lastSelected: number
  renderToken: number
  stale: boolean
  revealing: SparkId | null
  offline: { urls: ReadonlySet<string>; checked: boolean } // the sparks' URLs found offline
  checking: AbortController | null // Check is running
  side: Side
  sidedFor: ViewId | null // the view the side followed last
  opened: number // how many views were opened so far
  hasChanged: boolean // since this view was opened
  leaving: KeptSearch | null // one that's cleared for the change about to come
  seenViews: readonly View[] // those the open view and the marked ones are among
  arrival: Entry | null // the entry opened, until its page is drawn
  listScroll: Record<Side, number>
  savedScroll: string // as stored: only another one is written
  searchOrder: string[]
}
export const state: State = {
  active: ViewId.parse(0),
  draftFilter: null,
  spent: false,
  search: noSearch(),
  arrowed: null,
  editing: false,
  drag: null,
  lastSelected: -1,
  renderToken: 0,
  stale: false,
  revealing: null,
  offline: { urls: new Set(), checked: false },
  checking: null,
  side: 'views',
  sidedFor: null,
  opened: 0,
  hasChanged: false,
  leaving: null,
  seenViews: [],
  arrival: null,
  listScroll: { views: 0, labels: 0 },
  savedScroll: '',
  searchOrder: []
}

export const thisBrowser = currentBrowser() // picked once

// The lists already scrolled once, by name: their chevron is done for good, in every tab.
const nudged = async (): Promise<string[]> => {
  const { nudged: names } = await browserKeyValue.get('nudged')
  return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
}
// At once, not with the listeners: a dialog asks for it as it's made, and those import this file.
rememberNudges({
  scrolled: async (name) => (await nudged()).includes(name),
  remember: (name) => void nudged().then((names) => browserKeyValue.set({ nudged: [...new Set([...names, name])] }))
})

const THUMB_MAX_WIDTH = 640

export const FILL_SAVE_DELAY = 1000 // ms
export const REVEAL_TIME = 3000 // ms, as long as the animations of .Spark--reveal and .Reveal
export const DENSITIES: readonly (readonly [string, number])[] = [
  ['Tight', 6],
  ['Compact', 12],
  ['Cozy', 18],
  ['Roomy', 26],
  ['Airy', 36]
]
export const WIDTH_STEP = 10 // px per arrow key, for the sidebar
export const byLabel = labelOrder() // made once: making a comparer is slow
export const darkScheme = matchMedia('(prefers-color-scheme: dark)')
export const narrow = matchMedia('(max-width: 700px)') // read-only view; the same width as in newtab.css

export const store = new Store(browserKeyValue, webLock)
export const thumbs = new Map<ThumbId, string>() // images never change, so this never goes stale
export const fills = new Map<ThumbId, Fill>()
export const lists = new Lists()

export const selection = new Set<SparkId>()
export const markedViews = new Set<ViewId>()
export const markedLabels = new Set<LabelName>()
export const selectionTrail = new SelectionTrail<Marks>((a, b) => sameItems(a.sparks, b.sparks) && sameItems(a.views, b.views) && sameItems(a.labels, b.labels))
export const checks = new Checks(browserKeyValue)

export const sparkIdOf = (node: HTMLElement): SparkId | null => {
  const id = Number(node.dataset['id'] ?? NaN)
  return isSparkId(id) ? id : null
}

export const viewIdOf = (node: HTMLElement): ViewId | null => {
  const id = Number(node.dataset['id'] ?? node.dataset['view'] ?? NaN)
  return isViewId(id) ? id : null
}

export const sparkById = (id: SparkId | null): Spark | undefined => store.doc.sparks.find((spark) => spark.id === id)
export const viewById = (id: ViewId | null): View | undefined =>
  id !== null && isListedId(id) ? lists.view(store.doc, id) : store.doc.views.find((view) => view.id === id)
// The empty search box has the focus from the start: that's waiting, not typing. Keys and other tabs' changes go on.
export const isTyping = (): boolean => {
  const active = document.activeElement
  if (active instanceof HTMLInputElement && active.id === 'search' && active.value === '') return false
  return active?.matches('input:not([type=range]), textarea') ?? false
}
// What went wrong, in plain words. The browser's own messages and codes go to the console.
const DOWNLOAD_ERRORS: readonly (readonly [string, string])[] = [
  ['USER_', 'The download was cancelled'],
  ['FILE_', "The file couldn't be saved"],
  ['NETWORK_', 'No connection'],
  ['SERVER_', 'The server refused the download']
]
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  const plain =
    error instanceof DOMException && error.name === 'QuotaExceededError'
      ? 'Not enough storage space'
      : error instanceof TypeError && /fetch|network/i.test(text)
        ? 'No connection'
        : DOWNLOAD_ERRORS.find(([code]) => text.startsWith(code))?.[1]
  if (plain === undefined) return text
  console.warn('FireDial:', error)
  return plain
}
// What the sidebar lists: the built-in entries, All also when there's no view of the user's own; below
// them the user's own views, or the labels.
interface Listing {
  builtIn: View[]
  own: View[]
  labels: View[]
}

export function listing(views: readonly View[]): Listing {
  const { showAll, viewSort } = store.doc.prefs
  const arranged = arrangeViews(views, viewSort)
  const { entries, labels } = lists.of(store.doc)
  const own = normalViews(arranged)
  return { builtIn: [...arranged.filter((view) => view.kind === 'all' && (showAll || !own.length)), ...entries], own, labels }
}
// A view of the user's own.
export const isOwn = (view: View | undefined): boolean => view?.kind === 'normal' && !isListedId(view.id)
// What may be open: also what the side not shown lists.
export function isListed(id: ViewId): boolean {
  const view = viewById(id)
  return view?.kind === 'normal' || listing(store.doc.views).builtIn.some((each) => each.id === id)
}
// Where a view that's gone leads.
export function firstViewId(): ViewId {
  const { builtIn, own } = listing(store.doc.views)
  return [...builtIn, ...own][0]?.id ?? state.active
}
export const activeView = (): View | undefined => viewById(state.active)
export const isOnEntry = (entry: EntryKind): boolean => entryOf(state.active) === entry && !searching()
// Text or chips: the sparks shown are those the search finds.
export const searching = (): boolean => isSearching(state.search)
// The label the page stands for: the open view's own one.
export function pageLabel(): LabelName | null {
  const view = activeView()
  return view?.kind === 'normal' ? view.title : null
}

export function titleFromUrl(url: string): string {
  return hostOf(url) || url.split(/[/\\]/).filter(Boolean).pop() || url
}

export function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '')
    }
    reader.onerror = () => {
      reject(new Error(reader.error?.message ?? 'Read failed'))
    }
    reader.readAsDataURL(file)
  })
}

// Large screenshots are scaled down so storage and new tabs stay fast.
export async function shrinkImage(src: string): Promise<string> {
  const img = new Image()
  try {
    // onload rather than decode(): decode() never settles while the page is in the background.
    await new Promise((resolve, reject) => {
      img.onload = resolve
      img.onerror = reject
      img.src = src
    })
  } catch {
    return src
  }
  if (img.naturalWidth <= THUMB_MAX_WIDTH) return src
  const drawn = (from: CanvasImageSource, width: number, height: number): HTMLCanvasElement => {
    const canvas = el('canvas', { width, height })
    canvas.getContext('2d')?.drawImage(from, 0, 0, width, height)
    return canvas
  }
  // Halved down to under twice the width first: drawn in one go, text gets jagged.
  let from: CanvasImageSource = img
  for (let width = img.naturalWidth, height = img.naturalHeight; width > THUMB_MAX_WIDTH * 2;) {
    width = Math.round(width / 2)
    height = Math.round(height / 2)
    from = drawn(from, width, height)
  }
  return drawn(from, THUMB_MAX_WIDTH, Math.round((img.naturalHeight * THUMB_MAX_WIDTH) / img.naturalWidth)).toDataURL('image/webp', 0.85)
}

// to: where a click on it leads, in this tab.
export const notify = (text: string, to?: { reveal: ToastReveal; run: () => void }): void => {
  showToast(...toastArgs(text, store.doc.prefs, to?.reveal), to?.run)
  raiseToasts()
}
