// FireDial new tab page.

import './start.ts'
import * as z from 'zod/mini'

import { allSites, currentBrowser } from './browser/index.ts'

import { backupName, exportParts, importSummary, readBackup } from './backup.ts'
import { parseMap } from './bookmarks.ts'
import { honeycomb, labelColor, mainColor, markOn, readableOn, textOn } from './color.ts'
import { saveFile } from './download.ts'
import { loadIcons } from './favicons.ts'
import { addIcons, iconWidth, isSmallIcon, originOf, originOfKey, readIcons, SiteIcons, SMALL_ICON, sitesOf } from './icons.ts'
import { blobToDataUrl, isStoredImage, readImage, siteAccess } from './images.ts'
import { addChecks, checkAll, Checks, checkUrl, isCheckable, isErrorPage, readChecks, urlOfKey } from './offline.ts'
import { batchOf, labelChanges, onHowMany, onSome, openedRule, savedRule } from './dialogs.ts'
import type { LabelBatch } from './dialogs.ts'
import { planImport } from './import.ts'
import type { ImportPlan } from './import.ts'
import {
  accentOf,
  addLabels,
  addTo,
  allocSpark,
  duplicateGroups,
  findByAddress,
  allocView,
  arrange,
  arrangeViews,
  carries,
  clamp,
  defaultPrefs,
  deleteLabels,
  deleteView,
  includeLabels,
  isColor,
  isLabelColor,
  isLayout,
  isSparkId,
  isTheme,
  isVanilla,
  isViewId,
  joinLabels,
  joinViews,
  keepingLabels,
  keepLabels,
  knownLabels,
  LabelName,
  labelOrder,
  LimitError,
  LIMITS,
  MAX_COLUMNS,
  MAX_COLUMN_WIDTH,
  membersOf,
  isOnePage,
  mergeSparks,
  MIN_COLUMNS,
  MIN_COLUMN_WIDTH,
  moveInView,
  moveLabels,
  moveViews,
  newThumbId,
  normalViews,
  isBlocked,
  labelProblem,
  nameTyped,
  mentions,
  nextViewName,
  normalizeUrl,
  percent,
  plural,
  removeFrom,
  removeLabels,
  renameLabel,
  toLabelName,
  renameView,
  ruleFor,
  sameLabel,
  searchUrl,
  shownName,
  shows,
  toHexColor,
  toLabel,
  toSparkUrl,
  ViewId,
  viewsOfLabel,
  viewTitled
} from './model.ts'
import type { LabelSort, Prefs, Rule, Sort, Spark, SparkId, ThumbId, View, ViewSort } from './model.ts'
import { entryOf, isLabelId, isListedId, Lists } from './lists.ts'
import type { EntryKind, Side } from './lists.ts'
import { shortUrl } from './contents.ts'
import {
  chipsOf,
  completed,
  finds,
  hasLabel,
  inOrder,
  isSearching,
  keptChips,
  meant,
  nameOf,
  namedLike,
  newLabel,
  noSearch,
  offersFor,
  toRule,
  toggleChip,
  withChip,
  withoutChip,
  withoutItem,
  withoutWord,
  withWord
} from './search.ts'
import type { Chip, ChipItem, Offers, Search } from './search.ts'
import { browserKeyValue, Store, webLock } from './store.ts'
import { FRAME_KEY, THEME_KEY } from './theme-key.ts'
import type { CommitOptions, ImportedData, Mutate } from './store.ts'
import { sameItems, SelectionTrail } from './trail.ts'
import { clearable } from './ui/clearable.ts'
import { Confirm } from './ui/confirm.ts'
import type { Question } from './ui/confirm.ts'
import { $, $$, closest, el, html, icon, targetOf } from './ui/dom.ts'
import { ButtonMenu, Dropdown, part } from './ui/dropdown.ts'
import type { Choice } from './ui/dropdown.ts'
import { ChipRuler } from './ui/chipruler.ts'
import { closedByKey, editable } from './ui/editable.ts'
import { emptyPage } from './ui/empty.ts'
import { Modal, dropHints, markHint, raiseToasts } from './ui/modal.ts'
import { isCompleting, LabelPick, withRemove } from './ui/labelpick.ts'
import { nameField } from './ui/namefield.ts'
import { drawBox } from './ui/pointerdrag.ts'
import { clickDone } from './ui/press.ts'
import { resizable } from './ui/resize.ts'
import { Reveal } from './ui/reveal.ts'
import { addScrollbar } from './ui/scrollbar.ts'
import { rememberNudges, scrollHints } from './ui/scrollhint.ts'
import { acrossBrowsers, cloudName, initSync, isSyncing, saveToDrive } from './ui/sync.ts'
import { showToast, toastArgs } from './ui/toast.ts'
import type { Reveal as ToastReveal } from './ui/toast.ts'
import { urlField as openUrlField } from './ui/urlfield.ts'
import { partsOf, plainText, userText } from './ui/usertext.ts'
import type { Sentence } from './ui/usertext.ts'

const thisBrowser = currentBrowser() // picked once

// The lists already scrolled once, by name: their chevron is done for good, in every tab.
const nudged = async (): Promise<string[]> => {
  const { nudged: names } = await browserKeyValue.get('nudged')
  return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
}
rememberNudges({
  scrolled: async (name) => (await nudged()).includes(name),
  remember: (name) => void nudged().then((names) => browserKeyValue.set({ nudged: [...new Set([...names, name])] }))
})

const THUMB_MAX_WIDTH = 640
const SMALL_IMAGE = 128 // px wide: an icon rather than a screenshot
const COLOR_SAMPLE = 32 // px: the size an image is read at for its main color
const COLOR_SAVE_DELAY = 1000 // ms
const REVEAL_TIME = 3000 // ms, as long as the animations of .Spark--reveal and .Reveal
const DENSITIES: readonly (readonly [string, number])[] = [
  ['Tight', 6],
  ['Compact', 12],
  ['Cozy', 18],
  ['Roomy', 26],
  ['Airy', 36]
]
const WIDTH_STEP = 10 // px per arrow key, for the sidebar
const MAX_LABEL_HITS = 3
const byLabel = labelOrder() // made once: making a comparer is slow
const darkScheme = matchMedia('(prefers-color-scheme: dark)')
const narrow = matchMedia('(max-width: 700px)') // read-only view; the same width as in newtab.css

const store = new Store(browserKeyValue, webLock)
const thumbs = new Map<ThumbId, string>() // images never change, so this never goes stale
const colors = new Map<ThumbId, string>()
const lists = new Lists()

// What's marked, or held while dragging.
interface Marks {
  sparks: SparkId[]
  views: ViewId[]
  labels: LabelName[]
}
const isMixed = ({ sparks, views, labels }: Marks): boolean => [sparks, views, labels].filter((each) => each.length).length > 1

const selection = new Set<SparkId>()
const markedViews = new Set<ViewId>()
const markedLabels = new Set<LabelName>()
const selectionTrail = new SelectionTrail<Marks>((a, b) => sameItems(a.sparks, b.sparks) && sameItems(a.views, b.views) && sameItems(a.labels, b.labels))

interface Drag {
  type: 'spark' | 'view' | 'label'
  held: Marks
}

let active = ViewId.parse(0)
let draftRule: { view: ViewId; rule: Rule } | null = null // a rule being edited, shown live
let search: Search = noSearch()
let arrowed: Chip | null = null // the label offered that an arrow key highlighted
let editing = false
let drag: Drag | null = null
let lastSelected = -1
let renderToken = 0
let stale = false
let revealing: SparkId | null = null
const checks = new Checks(browserKeyValue)
let offline: { urls: ReadonlySet<string>; checked: boolean } = { urls: new Set(), checked: false } // the sparks' URLs found offline
let checking: AbortController | null = null // Check is running

// Helpers

const sparkIdOf = (node: HTMLElement): SparkId | null => {
  const id = Number(node.dataset['id'] ?? NaN)
  return isSparkId(id) ? id : null
}

const viewIdOf = (node: HTMLElement): ViewId | null => {
  const id = Number(node.dataset['id'] ?? node.dataset['view'] ?? NaN)
  return isViewId(id) ? id : null
}

const sparkById = (id: SparkId | null): Spark | undefined => store.doc.sparks.find((spark) => spark.id === id)
const viewById = (id: ViewId | null): View | undefined =>
  id !== null && isListedId(id) ? lists.view(store.doc, id) : store.doc.views.find((view) => view.id === id)
// The empty search box has the focus from the start: that's waiting, not typing. Keys and other tabs' changes go on.
const isTyping = (): boolean => {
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
function errorText(error: unknown): string {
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
let side: Side = 'views'
let sidedFor: ViewId | null = null // the view the side followed last

function listing(views: readonly View[]): Listing {
  const { showAll, viewSort } = store.doc.prefs
  const arranged = arrangeViews(views, viewSort)
  const { entries, labels } = lists.of(store.doc)
  const own = normalViews(arranged)
  return { builtIn: [...arranged.filter((view) => view.kind === 'all' && (showAll || !own.length)), ...entries], own, labels }
}
// A view of the user's own.
const isOwn = (view: View | undefined): boolean => view?.kind === 'normal' && !isListedId(view.id)
// What may be open: also what the side not shown lists.
function isListed(id: ViewId): boolean {
  const view = viewById(id)
  return view?.kind === 'normal' || listing(store.doc.views).builtIn.some((each) => each.id === id)
}
// Where a view that's gone leads.
function firstViewId(): ViewId {
  const { builtIn, own } = listing(store.doc.views)
  return [...builtIn, ...own][0]?.id ?? active
}
const activeView = (): View | undefined => viewById(active)
const isOnEntry = (entry: EntryKind): boolean => entryOf(active) === entry && !searching()
// Text or chips: the sparks shown are those the search finds.
const searching = (): boolean => isSearching(search)
// The label the page stands for: the open view's own one.
function pageLabel(): LabelName | null {
  const view = activeView()
  return view?.kind === 'normal' ? view.title : null
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function titleFromUrl(url: string): string {
  return hostOf(url) || url.split(/[/\\]/).filter(Boolean).pop() || url
}

function letterOf(preview: { title: string; url: string }): string {
  const host = preview.url.replace(/^[a-z]+:\/+(www\.)?/i, '')
  return (preview.title.trim() || host).charAt(0)
}

function readFile(file: File): Promise<string> {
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
async function shrinkImage(src: string): Promise<string> {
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
  const canvas = el('canvas', { width: THUMB_MAX_WIDTH, height: Math.round((img.naturalHeight * THUMB_MAX_WIDTH) / img.naturalWidth) })
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/webp', 0.85)
}

// to: where a click on it leads, in this tab.
const notify = (text: string, to?: { reveal: ToastReveal; run: () => void }): void => {
  showToast(...toastArgs(text, store.doc.prefs, to?.reveal), to?.run)
  raiseToasts()
}

// Opening sparks

async function copyBlocked(url: string): Promise<void> {
  await navigator.clipboard.writeText(url)
  notify('URL copied: paste it in the address bar')
}

function openTab(url: string): void {
  if (isBlocked(url)) {
    void copyBlocked(url)
    return
  }
  void browser.tabs.create({ url, active: false })
}

function openUrl(url: string, newTab: boolean): void {
  if (newTab) openTab(url)
  else if (isBlocked(url)) void copyBlocked(url)
  else location.href = url
}

// Changes: every change goes through the store, so all of them are undoable and reach all tabs.

// The view a change under way is about to open. Chrome tells of the change before it's done here,
// and the view open until then may be gone already.
let opening: ViewId | undefined
let opened = 0 // how many views were opened so far
let hasChanged = false // since this view was opened

// The search at each step of the history, as this tab left it: Undo and Redo go back to it when they
// open another view, or to what was just merged.
interface KeptSearch {
  search: Search
  order: string[]
}
const searchesAt = new Map<number, KeptSearch>()
let leaving: KeptSearch | null = null // one that's cleared for the change about to come
const keepSearch = (kept: KeptSearch = { search, order: searchOrder }): void => {
  searchesAt.set(store.position, kept)
}

// Whether it was saved: beyond a limit it isn't, and a notification says so.
// gone: the labels it's to take away; any other stays, also without a spark.
async function change(mutate: Mutate, { gone = [], ...options }: Omit<CommitOptions, 'active'> & { gone?: readonly LabelName[] } = {}): Promise<boolean> {
  const before = opened
  const { revision } = store
  let isSaved = true
  setDone('') // Undo is about this one now
  keepSearch(leaving ?? undefined)
  leaving = null
  let shown: ViewId | undefined
  try {
    await store.commit(
      (doc) => {
        shown = keepingLabels(doc, gone, () => mutate(doc))
        opening = shown
        return shown
      },
      { ...options, active }
    )
  } catch (error) {
    if (!(error instanceof LimitError)) throw error
    shown = undefined
    isSaved = false
    notify(error.message)
  }
  followViews()
  opening = undefined
  if (shown !== undefined && opened === before) enterView(shown) // unless another one was opened meanwhile
  if (store.revision !== revision) hasChanged = true
  await afterChange()
  return isSaved
}

async function afterChange(): Promise<void> {
  followViews()
  await clickDone()
  selectionTrail.clear()
  if (store.doc.sparks.length) welcomeModal.close()
  dropUnknownMarks()
  settle()
  rememberView()
  await render()
}

// What's gone isn't marked any more.
function dropUnknownMarks(): void {
  const sparks = new Set(store.doc.sparks.map((spark) => spark.id))
  const labels = new Set(markedLabels.size ? knownLabels(store.doc) : [])
  for (const id of selection) if (!sparks.has(id)) selection.delete(id)
  for (const name of markedLabels) if (!labels.has(name)) markedLabels.delete(name)
  if (!selection.size) lastSelected = -1
}

async function travel(step: () => Promise<ViewId | null>): Promise<void> {
  setDone('')
  keepSearch()
  const from = active // a view that's gone closes by itself
  const shown = await step()
  // labeled ones without labels again are back where they were
  if (search.among?.name === LABELED) {
    const ids = new Set([...search.among.ids].filter((id) => store.doc.sparks.some((spark) => spark.id === id && spark.labels.length > 0)))
    if (ids.size) search = { ...search, among: { name: LABELED, ids } }
    else clearSearch(false)
  }
  // the merge is undone: its duplicates are back
  const { among } = search
  if (among && lists.of(store.doc).similar.some((group) => group.some((spark) => among.ids.has(spark.id)))) clearSearch(false)
  followViews()
  const kept = searchesAt.get(store.position)
  if (shown !== null && shown !== active && viewById(shown) !== undefined) swapView(shown)
  if (kept && (active !== from || kept.search.among)) {
    search = kept.search
    searchOrder = kept.order
    searchInput.value = search.text
    suggestBox.hidden = true
  }
  hasChanged = true
  await afterChange()
}

function undo(): Promise<void> {
  const step = selectionTrail.undo(marks())
  if (!step) return travel(() => store.undo())
  setMarks(step)
  return Promise.resolve()
}

function redo(): Promise<void> {
  const step = selectionTrail.redo(marks())
  if (!step) return travel(() => store.redo())
  setMarks(step)
  return Promise.resolve()
}

// A sync may give views other ids, and their old ones to others. What's kept of a view while the doc
// changes finds it again: All by its kind, the others by name, or by id if they're called something
// else now.

const KeptView = z.object({ id: ViewId, kind: z.string(), title: z.string() })
type KeptView = z.infer<typeof KeptView>

function keptView(id: ViewId): KeptView {
  const { kind, title } = viewById(id) ?? { kind: 'normal', title: '' }
  return { id, kind: isLabelId(id) ? 'label' : isListedId(id) ? 'entry' : kind, title }
}

// before: the views until now. One called the same among them is another one.
function findView({ id, kind, title }: KeptView, views = store.doc.views, before: readonly View[] = []): View | undefined {
  if (kind === 'label') return lists.label(store.doc, title) ?? viewById(id)
  if (kind === 'entry') return lists.of(store.doc).entries.find((view) => view.title === title)
  if (kind !== 'normal') return views.find((view) => view.kind === kind)
  const same = normalViews(views).find((view) => view.id === id)
  if (same && sameLabel(same.title, title)) return same
  const others = views.filter((view) => !before.some((each) => each.id === view.id && sameLabel(each.title, view.title)))
  return viewTitled(others, title) ?? same
}

let seenViews: readonly View[] = [] // those the open view and the marked ones are among

function followViews(): void {
  const before = seenViews
  seenViews = store.doc.views
  if (before === seenViews) return
  const now = (id: ViewId): View | undefined => findView(before.find((view) => view.id === id) ?? keptView(id), store.doc.views, before)
  const marked = [...markedViews].flatMap((id) => now(id)?.id ?? [])
  markedViews.clear()
  for (const id of marked) markedViews.add(id)
  const open = now(active)
  if (open) active = open.id
  else swapView(nextView())
}

// Where a new tab starts.
function rememberView(): void {
  void browserKeyValue.set({ activeView: keptView(active), side })
}

// Back and Forward: each view opened is an entry of the tab's history, with where it was scrolled to.
// What changes the view by itself (undo, a view that's gone) changes the entry in place, so Back never
// leads to where the user hasn't been. A search is kept with it: Back from what it found leads to it.

const KeptSearch = z.object({
  include: z.array(LabelName),
  exclude: z.array(LabelName),
  words: z.array(z.string()),
  text: z.string()
})
const Entry = z.object({ view: KeptView, scroll: z.number(), search: z.optional(KeptSearch) })
type Entry = z.infer<typeof Entry>

let arrival: Entry | null = null // the entry opened, until its page is drawn
let isSearchKept = false // in the tab's entry

function currentEntry(): Entry {
  if (arrival) return arrival
  const view = keptView(active)
  if (search.among) return { view, scroll: 0 } // what was just merged or labeled isn't kept
  const { include, exclude, words, text } = search
  return { view, scroll: main.scrollTop, ...(searching() ? { search: { include, exclude, words, text } } : {}) }
}

function keepEntry(): void {
  const entry = currentEntry()
  isSearchKept = entry.search !== undefined
  history.replaceState(entry, '')
}

function bringSearch(entry: Entry): void {
  search = { ...noSearch(), ...entry.search }
  isSearchKept = entry.search !== undefined
  searchInput.value = search.text
  renderChips()
}

// Opens a view. One that takes the place of the open one (merged, say) takes its entry too.
function enterView(id: ViewId): void {
  if (id === active && !searching()) return
  if (!activeView()) {
    swapView(id)
    return
  }
  keepEntry()
  lastSelected = -1
  active = id
  opened += 1
  hasChanged = false
  if (!editing) setDone('')
  arrival = { view: keptView(id), scroll: 0 }
  isSearchKept = false
  history.pushState(arrival, '')
}

function swapView(id: ViewId): void {
  lastSelected = -1
  active = id
  opened += 1
  hasChanged = false
  if (!editing) setDone('')
  arrival = { view: keptView(id), scroll: 0 }
  keepEntry()
}

// The one that takes the place of a view that's gone.
const nextView = (): ViewId => (opening !== undefined && isListed(opening) ? opening : firstViewId())

// The open view may not be listed any more.
function settle(): void {
  if (!isListed(active)) swapView(nextView())
}

window.addEventListener('popstate', (event) => {
  const entry = Entry.safeParse(event.state)
  if (!entry.success) return
  const view = findView(entry.data.view)
  if (view && isListed(view.id)) {
    if (view.id !== active) unmarkAll()
    lastSelected = -1
    active = view.id
    opened += 1
    arrival = entry.data
  } else swapView(firstViewId())
  rememberView()
  clearSearch(false)
  bringSearch(entry.data)
  void render()
})
// Scrolled, or on the way to a site: Back leads here again.
document.addEventListener('scrollend', keepEntry, true)
window.addEventListener('pagehide', keepEntry)

async function loadThumbs(sparks: readonly Spark[]): Promise<void> {
  const missing = sparks
    .map((spark) => spark.thumb)
    .filter((thumb) => thumb !== null)
    .filter((thumb) => !thumbs.has(thumb))
  for (const [id, src] of await store.thumbs(missing)) thumbs.set(id, src)
}

const thumbOf = (spark: Spark): string => (spark.thumb ? (thumbs.get(spark.thumb) ?? '') : '')

// Rendering

let labelsBefore: readonly LabelName[] = []
function render(): Promise<void> {
  applyPrefs()
  const known = knownLabels(store.doc)
  search = keptChips(search, known, labelsBefore) // a label gone takes its chip along
  labelsBefore = known
  renderChips()
  renderViews()
  renderSelection()
  void refreshOffline()
  return renderSparks()
}

// What Offline lists, read for the URLs not read yet; drawn again only if it changed.
async function refreshOffline(): Promise<void> {
  const urls = [...new Set(store.doc.sparks.map((spark) => spark.url))]
  await checks.load(urls)
  const [found, checked] = [checks.offline(urls), checks.checked(urls)]
  if (checked === offline.checked && found.size === offline.urls.size && found.isSubsetOf(offline.urls)) return
  offline = { urls: found, checked }
  if (!isTyping()) renderViews()
  if (isOnEntry('offline')) void renderSparks()
}

function settingValue(prefs: Prefs, name: string | undefined): string {
  if (name === 'titles') return prefs.showTitle ? 'on' : 'off'
  if (name === 'previews') return prefs.showIcons ? 'icon' : 'shot'
  if (name === 'counts') return prefs.showCounts ? 'on' : 'off'
  if (name === 'theme') return prefs.theme
  if (name === 'color') return prefs.color
  if (name === 'labels') return prefs.showLabels ? prefs.labelColor : 'hide'
  if (name === 'all') return prefs.showAll ? 'on' : 'off'
  if (name === 'show-duplicates') return prefs.showDuplicates ? 'on' : 'off'
  if (name === 'show-offline') return prefs.showOffline ? 'on' : 'off'
  if (name === 'show-empty') return prefs.showEmpty ? 'on' : 'off'
  if (name === 'show-unlabeled') return prefs.showUnlabeled ? 'on' : 'off'
  if (name === 'duplicates') return prefs.mergeDuplicates ? 'merge' : 'allow'
  return prefs.layout
}

// Fills are the color itself. What's written on them and what's drawn on the page follow from it.
function applyAccent(accent: string): void {
  const root = document.documentElement
  const page = getComputedStyle(root)
  const onAccent = textOn(accent)
  root.style.setProperty('--on-accent', onAccent)
  root.style.setProperty('--off-accent', textOn(onAccent))
  root.style.setProperty('--accent-mark', markOn(accent, [page.getPropertyValue('--surface'), page.getPropertyValue('--bg')], 'var(--text)'))
  root.style.setProperty('--accent-text', readableOn(accent, page.getPropertyValue('--surface-2')))
}

// The page's first paint happens before the store is read: theme.ts paints it in the last theme
// shown, so a dark FireDial doesn't flash light. Only the colors, never data.
function rememberTheme(theme: string, prefs: Prefs): void {
  try {
    localStorage.setItem(THEME_KEY, theme)
    localStorage.setItem(FRAME_KEY, JSON.stringify({ rail: prefs.groupWidth, color: prefs.color, custom: prefs.customColor }))
  } catch {
    // no localStorage: the first paint is light
  }
}

const layoutPick = new Dropdown(html('#layoutPick'), 'Shape')
// From small to large, which is A to Z too. The values are what's stored, older than the names.
const LAYOUT_CHOICES: Choice<Prefs['layout']>[] = [
  { value: 'list', label: 'Bar' },
  { value: 'rows', label: 'Line' },
  { value: 'wide', label: 'Panel' },
  { value: 'tiles', label: 'Rectangle' },
  { value: 'square', label: 'Square' }
]
const isRows = (): boolean => shownLayout() === 'rows' // one spark a line, with its icon and URL
// Duplicates are always rows with icon and title, to compare them line by line. The settings that
// change nothing there are off meanwhile.
// What was just merged or labeled is still shown there, as a search.
const showsResult = (): boolean => search.among !== undefined && isListedId(active)
const keepsRows = (): boolean => isOnEntry('duplicates') || (showsResult() && entryOf(active) === 'duplicates')
const shownLayout = (): Prefs['layout'] => (keepsRows() ? 'rows' : store.doc.prefs.layout)
function applyLayout(): void {
  document.documentElement.dataset['layout'] = shownLayout()
  columnsInput.disabled = isRows()
  layoutPick.disabled = keepsRows()
  const { prefs } = store.doc
  document.documentElement.dataset['titles'] = prefs.showTitle || keepsRows() ? 'on' : 'off'
  for (const name of ['titles', 'previews'])
    for (const button of $$(`[data-setting='${name}'] > button`, HTMLButtonElement))
      button.disabled = keepsRows() || isBlank(prefs, name, button.dataset['value'])
}

function applyPrefs(): void {
  const root = document.documentElement
  const { prefs } = store.doc
  root.dataset['theme'] = prefs.theme === 'system' ? (darkScheme.matches ? 'dark' : 'light') : prefs.theme
  rememberTheme(root.dataset['theme'], prefs)
  root.dataset['color'] = prefs.color
  root.style.setProperty('--custom', prefs.customColor)
  applyAccent(accentOf(prefs))
  root.dataset['counts'] = prefs.showCounts ? 'on' : 'off'
  root.dataset['labels'] = prefs.showLabels ? 'on' : 'off'
  root.dataset['labelColor'] = prefs.labelColor
  applyDensity(prefs.density)
  applyGroupWidth(prefs.groupWidth)
  applyColumns(prefs.columns)
  if (document.activeElement !== customInput) customInput.value = prefs.customColor.toUpperCase()
  for (const cell of $$('.Hex', HTMLElement)) cell.setAttribute('aria-pressed', String(prefs.color === 'custom' && cell.dataset['hex'] === prefs.customColor))
  html('#app').classList.toggle('App--options', editing)
  html('#options').hidden = !editing
  renderHistory()
  barStart.hidden = !editing
  renderBar()
  layoutPick.setParts([
    part('Shape', LAYOUT_CHOICES, prefs.layout, (layout) => {
      void changePrefs((next) => {
        applySetting(next, 'layout', layout)
      })
    })
  ])
  for (const button of $$('[data-setting] > button', HTMLButtonElement)) {
    const name = button.parentElement?.dataset['setting']
    button.setAttribute('aria-pressed', String(settingValue(prefs, name) === button.dataset['value']))
    button.disabled = isBlank(prefs, name, button.dataset['value'])
  }
  applyLayout()
}

// The most columns the current layout and spacing fit, without the options next to the grid.
function columnLimit(): number {
  const style = getComputedStyle(grid)
  const gap = Number.parseFloat(style.columnGap) || 0
  const tile = Number.parseFloat(style.getPropertyValue('--tile-min'))
  const margins = Number.parseFloat(getComputedStyle(main).paddingLeft) + Number.parseFloat(style.getPropertyValue('--scrollbar'))
  const width = innerWidth - html('.Rail').offsetWidth - margins
  return clamp(Math.floor((width + gap) / (tile + gap)), MIN_COLUMNS, MAX_COLUMNS)
}

// The saved count stays as it is: it comes back with a layout or window that fits it.
function applyColumns(columns: number): void {
  const limit = columnLimit()
  const shown = Math.min(columns, limit)
  const { style } = document.documentElement
  style.setProperty('--columns', String(columns))
  style.setProperty('--columns-shown', String(shown))
  columnsInput.max = String(limit)
  columnsInput.value = String(shown)
  // The most the window holds, short of the slider's own end: it says why it stops there.
  columnsOut.value = String(shown)
}

function applyDensity(density: number): void {
  const [name, gap] = DENSITIES[clamp(density, 1, DENSITIES.length) - 1] ?? ['', 0]
  document.documentElement.style.setProperty('--gap', `${gap}px`)
  densityInput.value = String(density)
  densityOut.value = name
}

const railResize = html('#railResize')

let groupWidth = defaultPrefs().groupWidth // px, as shown: ahead of the prefs while dragging

function applyGroupWidth(width: number): void {
  groupWidth = clamp(Math.round(width), MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
  document.documentElement.style.setProperty('--rail', `${groupWidth}px`)
  railResize.setAttribute('aria-valuenow', String(groupWidth))
}

function renderHistory(): void {
  historyBox.hidden = !hasHistory()
  const [back, forth] = [$('#undo', HTMLButtonElement), $('#redo', HTMLButtonElement)]
  const had = [back, forth].find((button) => button === document.activeElement)
  back.disabled = !store.canUndo && !selectionTrail.canUndo
  forth.disabled = !store.canRedo && !selectionTrail.canRedo
  if (had?.disabled) (had === back ? forth : back).focus() // the last step: the other one has the focus
  renderTally()
}

// Beside Undo: how many are marked, or for a moment what was done to how many.
const DONE_TIME = 6000 // ms
// Undo and Redo show while editing, and after any other change until another view is opened.
const hasHistory = (): boolean => editing || (hasChanged && !narrow.matches)
const historyBox = html('#history')
const tally = html('#tally')
let done = ''
let doneTimer = 0

function renderTally(): void {
  const count = markCount()
  const words = done || (count ? `${count} selected` : '')
  if (words) {
    const text = html('b', tally)
    text.textContent = words // they stay while it closes
    historyBox.style.setProperty('--open', `${text.offsetWidth}px`)
  }
  historyBox.classList.toggle('History--open', words !== '')
  historyBox.classList.toggle('History--done', done !== '')
}

function setDone(words: string): void {
  window.clearTimeout(doneTimer)
  done = words
  renderTally()
  if (words)
    doneTimer = window.setTimeout(() => {
      setDone('')
    }, DONE_TIME)
}

// What an action did to how many. Outside Edit there's no Undo in sight: a notification says it. No
// names in it: they're the user's own words, as long as those are.
function tell(words: string): void {
  if (hasHistory()) setDone(words)
  else notify(words)
}

// The sparks of a label have no order of their own; one sort for all labels.
const LABEL_SORT_CHOICES: Choice<LabelSort>[] = [
  { value: 'date', label: 'Date added' },
  { value: 'name', label: 'Name' },
  { value: 'address', label: 'URL' }
]
const SORT_CHOICES: Choice<Sort>[] = [{ value: 'manual', label: 'Custom' }, ...LABEL_SORT_CHOICES]
const sparksOf = (view: View): Spark[] =>
  isLabelId(view.id) ? arrange(store.doc, { ...view, sort: store.doc.prefs.labelSort }) : lists.sparks(store.doc, view, offline.urls)

// Of the views in the sidebar, and of the labels.
const LIST_SORT_CHOICES: Choice<ViewSort>[] = [
  { value: 'manual', label: 'Custom' },
  { value: 'date', label: 'Date added' },
  { value: 'name', label: 'Name' }
]

// The doc as shown: with the rule being edited in place of the stored one.
function shownDoc(): { views: View[]; sparks: Spark[] } {
  const { views, sparks } = store.doc
  const draft = draftRule
  return { views: draft ? views.map((view) => (view.id === draft.view ? { ...view, rule: draft.rule } : view)) : views, sparks }
}

const entriesNav = html('#entries')
// Each list keeps where it was scrolled to, for a new tab too.
const ListScroll = z.catch(z.object({ views: z.number(), labels: z.number() }), { views: 0, labels: 0 })
let listScroll: Record<Side, number> = { views: 0, labels: 0 }
let drawnSide: Side | null = null
let scrollSaver = 0
let savedScroll = '' // as stored: only another one is written

function renderViews(): void {
  const shelf = shownDoc()
  followSide()
  const { builtIn, own, labels } = listing(shelf.views)
  const row = (view: View): HTMLElement => viewItem(view, sparkCount(view, shelf))
  const listed = side === 'labels' ? labels : own
  const focused = sideSwitch.contains(document.activeElement) ? document.activeElement : null
  const focusedRow = focused ? undefined : viewRows().find((each) => each === document.activeElement || each.querySelector('.Name') === document.activeElement)
  const focusedId = focusedRow ? viewIdOf(focusedRow) : null
  for (const button of $$('button', HTMLButtonElement, sideSwitch)) button.setAttribute('aria-pressed', String(button.dataset['side'] === side))
  // the row held stays in the page, out of sight: gone from it, the browser would end the drag
  const held = dragRow && !listed.some((view) => dragRow && view.id === viewIdOf(dragRow)) ? [dragRow] : []
  const was = groupsNav.scrollTop
  if (drawnSide !== null) listScroll[drawnSide] = was
  const flipped = drawnSide !== side
  drawnSide = side
  groupsNav.replaceChildren(sideSwitch, ...listed.map(row), ...held)
  entriesNav.replaceChildren(...builtIn.map(row))
  entriesNav.hidden = !builtIn.length
  groupsNav.scrollTop = flipped ? listScroll[side] : was
  if (dragRow) dragRow.hidden = lent !== null
  if (focused instanceof HTMLElement) focused.focus()
  if (focusedId !== null) {
    const again = viewRows().find((each) => viewIdOf(each) === focusedId)
    ;(again?.tabIndex === 0 ? again : again?.querySelector<HTMLElement>('.Name'))?.focus({ preventScroll: true })
  }
  newGroup.title = side === 'labels' ? 'Add label' : 'Add view'
  newGroup.setAttribute('aria-label', newGroup.title)
  groupsNav.setAttribute('aria-label', side === 'labels' ? 'Labels' : 'Views')
  const choices = (views: readonly View[]): Choice<ViewId>[] => views.map((view) => ({ value: view.id, label: view.title }))
  viewPick.setParts([
    part('Views', choices([...builtIn, ...own]), active, openView),
    ...(labels.length ? [part('Labels', choices(labels), active, openView)] : [])
  ])
  const sparksPart = isLabelId(active)
    ? part('Sparks', LABEL_SORT_CHOICES, store.doc.prefs.labelSort, setLabelSort)
    : part('Sparks', SORT_CHOICES, isListedId(active) ? 'name' : (activeView()?.sort ?? 'manual'), setSort)
  const { labelListSort, viewSort } = store.doc.prefs
  const listPart =
    side === 'labels' ? part('Labels', LIST_SORT_CHOICES, labelListSort, setLabelListSort) : part('Views', LIST_SORT_CHOICES, viewSort, setViewSort)
  sortPick.setParts([sparksPart, listPart])
  sortPick.disabled = isListedId(active) && !isLabelId(active) // always by name
  renderGoing()
  viewReveal.redraw()
}

function chipStyle(label: LabelName): string {
  if (store.doc.prefs.labelColor !== 'colorful') return ''
  const color = labelColor(label.toLocaleLowerCase(), accentOf(store.doc.prefs))
  return `--chip: ${color}; --on-chip: ${textOn(color)}`
}

const labelChip = (label: LabelName): HTMLElement => el('span', { class: 'Chip', 'data-label': label, style: chipStyle(label), title: label }, label)

// The icons of what's built in; views of the user's own and labels have none.
const ENTRY_ICONS: Readonly<Record<EntryKind, string>> = { duplicates: 'copy', empty: 'none', offline: 'globe-off', unlabeled: 'tag-off' }
function iconOfView(view: View): string {
  const entry = entryOf(view.id)
  return entry ? ENTRY_ICONS[entry] : 'grid'
}

// Not a link, so Firefox's context menu shows no link items for views. The name is the row's button;
// the row itself is no button, as it holds the field to rename the view in Edit.
function viewItem(view: View, count: number | null): HTMLElement {
  if (view.kind !== 'normal') return builtInItem(view, count)
  const isActive = view.id === active && !searching()
  const input = nameField(view.title, isLabelId(view.id) ? 'Label name' : 'View name', (name) => {
    if (!name) input.value = view.title
    void (name ? renameViewTo(view.id, name) : Promise.resolve(view.id)).then((id) => {
      if (isByKey()) focusView(id)
    })
  })
  const isByKey = closedByKey(input)
  input.tabIndex = -1
  return el(
    'div',
    {
      class: `Group${isActive ? ' Group--active' : ''}${isMarkedRow(view) ? ' Group--marked' : ''}`,
      'data-id': view.id,
      'data-kind': view.kind,
      // in Edit the row is what the keyboard goes to: Enter opens it, or renames the open one, Space marks it
      ...(editing ? { tabindex: 0, role: 'group', 'aria-label': view.title, 'aria-description': isMarkedRow(view) ? 'Selected' : '' } : {})
    },
    el('span', { class: 'Handle', draggable: true }, icon('grip')),
    el('span', { class: 'Group__icon', 'aria-hidden': 'true' }),
    el('button', { type: 'button', class: 'Name', ...(isActive ? { 'aria-current': 'true' } : {}) }, view.title),
    input,
    el('small', {}, String(count))
  )
}

// All, Duplicates, Empty, Offline, Unlabeled: to show or hide in the settings, nothing else to change.
function builtInItem(view: View, count: number | null): HTMLElement {
  const isActive = view.id === active && (!searching() || showsResult())
  return el(
    'div',
    { class: `Group Group--fixed${isActive ? ' Group--active' : ''}`, 'data-id': view.id, 'data-kind': view.kind },
    el('span', { class: 'Group__icon', 'aria-hidden': 'true' }, icon(iconOfView(view))),
    el('button', { type: 'button', class: 'Name', ...(isActive ? { 'aria-current': 'true' } : {}) }, view.title),
    count !== null && el('small', {}, String(count))
  )
}

const isMarkedRow = (view: View): boolean => (isLabelId(view.id) ? [...markedLabels].some((name) => sameLabel(name, view.title)) : markedViews.has(view.id))

// How many a label or a built-in entry lists; duplicates by group, offline only once checked.
const sparkCount = (view: View, shelf: ReturnType<typeof shownDoc>): number | null => (isListedId(view.id) ? listedCount(view) : membersOf(shelf, view).length)
function listedCount(view: View): number | null {
  const entry = entryOf(view.id)
  if (entry === 'offline' && !offline.checked) return null
  if (entry === 'empty') return emptyOnes().length
  return entry === 'duplicates' ? lists.of(store.doc).similar.length : lists.sparks(store.doc, view, offline.urls).length
}

// Which list is below the built-in entries.
const sideButton = (to: Side, text: string): HTMLElement => el('button', { type: 'button', 'data-side': to }, icon(to === 'views' ? 'sidebar' : 'tag'), text)
const sideSwitch = el('div', { class: 'Segmented Side', role: 'group', 'aria-label': 'List' }, sideButton('views', 'Views'), sideButton('labels', 'Labels'))

// The other list: what's marked in the one that goes isn't marked any more, unless the page shows it.
function setSide(next: Side): void {
  if (side === next) return
  side = next
  unmarkUnseen([...selection], tiledViews())
}

// The list goes to where the view just opened is.
function followSide(): void {
  if (active === sidedFor) return
  sidedFor = active
  if (isLabelId(active)) setSide('labels')
  else if (isOwn(activeView())) setSide('views')
}

// The page goes along where the other list has the same name; else only the list changes.
function flipTo(next: Side): void {
  if (side === next) return
  const label = searching() ? null : pageLabel()
  setSide(next)
  sidedFor = active
  const same = label === null ? undefined : next === 'labels' ? lists.label(store.doc, label) : viewTitled(store.doc.views, label)
  if (same) {
    openView(same.id, true)
    return
  }
  rememberView()
  renderViews()
  renderSelection()
}

// Held over the switch, what's dragged opens the other list, until it's dropped.
let dragRow: HTMLElement | null = null
let lent: Side | null = null // the side to go back to
let rest = 0
const HOLD = 250 // ms
function sideAt(event: Event): Side | null {
  const to = closest(event, '[data-side]')?.dataset['side']
  return to === 'views' || to === 'labels' ? to : null
}
sideSwitch.addEventListener('click', (event) => {
  const to = sideAt(event)
  if (to) flipTo(to)
})
// The wheel over it, too: down for Labels, up for Views. It stops at the ends, so one long turn flips once.
sideSwitch.addEventListener(
  'wheel',
  (event) => {
    if (event.ctrlKey || !event.deltaY) return // Ctrl zooms
    event.preventDefault()
    flipTo(event.deltaY > 0 ? 'labels' : 'views')
  },
  { passive: false }
)
function overSide(to: Side | null): void {
  for (const button of $$('button', HTMLButtonElement, sideSwitch)) button.classList.toggle('Side--over', button.dataset['side'] === to)
}
sideSwitch.addEventListener('dragover', (event) => {
  const to = sideAt(event)
  if (!drag || !to || drag.type === 'view' || (to === side && !lent)) return
  event.preventDefault() // the pointer says so too
  overSide(to)
  if (rest || to === side) return
  rest = window.setTimeout(() => {
    rest = 0
    if (!drag) return
    lent ??= side
    side = to // only until the drop: marks stay
    renderViews()
    newGroup.classList.toggle('Skeleton--target', newViewTakes(drag))
    renderBar()
  }, HOLD)
})
sideSwitch.addEventListener('dragleave', (event) => {
  const to = event.relatedTarget instanceof Element ? event.relatedTarget.closest('[data-side]') : null
  if (to && to === closest(event, '[data-side]')) return
  overSide(null)
  clearTimeout(rest)
  rest = 0
})
// Dropped on the switch itself: that list stays open.
sideSwitch.addEventListener('drop', (event) => {
  const to = sideAt(event)
  if (!drag || !to || drag.type === 'view') return
  event.preventDefault()
  if (lent) side = lent
  lent = null
  endDrag()
  setTimeout(() => {
    setSide(to)
    sidedFor = active
    rememberView()
    renderViews()
    renderSelection()
  })
})

function visibleSparks(): Spark[] {
  if (!searching()) {
    const view = activeView()
    if (view && isListedId(view.id)) return sparksOf(view)
    const shelf = shownDoc()
    const shown = view ? shelf.views.find((each) => each.id === view.id) : undefined
    return shown ? arrange(shelf, shown) : store.doc.sparks
  }
  const wanted = meant(search, knownLabels(store.doc), arrowed)
  return lists.of(store.doc).sparks.filter((spark) => finds(wanted, spark)) // by name, as the view made from it
}

// The open view's sparks, or those the search finds.
async function renderSparks(): Promise<void> {
  const token = ++renderToken
  const sparks = visibleSparks()
  searchCount.textContent = searching() ? plural(sparks.length, 'spark') : ''
  await loadThumbs(sparks)
  await siteIcons.load(originsOf(sparks.filter(wantsIcon)))
  await clickDone()
  if (token !== renderToken) return
  const tiled = tiledViews()
  unmarkUnseen(
    sparks.map((spark) => spark.id),
    tiled
  )
  void findIcons(sparks)
  const hasTile = !searching() && !narrow.matches && !entryOf(active)
  const empty = sparks.length || tiled.length ? null : emptyMain()
  applyLayout()
  const before = [...tiles(), ...viewTiles()]
  const focused = before.findIndex((tile) => tile.contains(document.activeElement))
  const focusedId = viewIdOf(before[focused] ?? grid)
  grid.replaceChildren(
    ...(searching() && !search.among && sparks.length ? [groupHead('flame', 'Sparks')] : []),
    ...sparks.map(sparkTile),
    ...viewGroup('views', tiled),
    ...viewGroup('labels', tiled),
    ...(hasTile ? [addTile()] : [])
  )
  grid.classList.toggle('Sparks--twins', isOnEntry('duplicates'))
  if (isOnEntry('duplicates')) showTwins(sparks)
  chipRows = tiles().flatMap((tile, index) => {
    const box = tile.querySelector<HTMLElement>('.Chips')
    const labels = [...(sparks[index]?.labels ?? [])].sort(byLabel)
    return box && labels.length ? [{ box, labels, shown: -1 }] : []
  })
  chipSizes.disconnect()
  chipSizes.observe(ruler.widest)
  if (chipRows[0]) chipSizes.observe(chipRows[0].box)
  fitChips()
  for (const old of $$('#main > .Empty', Element)) old.remove()
  if (empty) grid.after(empty)
  if (focused >= 0) {
    const all = [...tiles(), ...viewTiles()]
    ;(all.find((tile) => viewIdOf(tile) === focusedId) ?? all[Math.min(focused, all.length - 1)] ?? searchInput).focus({ preventScroll: true })
  }
  if (arrival) main.scrollTop = arrival.scroll // shown where it was left
  arrival = null
  if (isSearchKept && !searching()) keepEntry() // over: Forward doesn't bring it back
  renderBar()
  sparkReveal.redraw()
}

// Each group has a frame, and shows what tells its sparks apart.
function showTwins(sparks: readonly Spark[]): void {
  const starts = new Set(lists.of(store.doc).similar.map(([first]) => first))
  let group: HTMLElement | null = null
  for (const [at, tile] of tiles().entries()) {
    const spark = sparks[at]
    if (!spark) continue
    if (!group || starts.has(spark)) {
      group = el('div', { class: 'Twins', role: 'group', 'aria-label': spark.title || hostOf(spark.url) })
      tile.before(group)
    }
    group.append(tile)
    html('.Host', tile).textContent = shortUrl(spark.url, true)
  }
}

// A spark shows its labels on one line, else the sparks of its row grow and what's in them moves:
// as many as fit, then how many more there are.
let chipRows: { box: HTMLElement; labels: LabelName[]; shown: number }[] = []
const ruler = new ChipRuler((label) => labelChip(label))
html('#app').append(ruler.node)
const chipSizes = new ResizeObserver(fitChips)

function fitChips(): void {
  const room = chipRows[0]?.box.clientWidth // the same in all
  if (!room) return // labels are hidden
  const fits = ruler.fit(
    chipRows.map(({ labels }) => labels),
    room
  )
  for (const [index, row] of chipRows.entries()) {
    const shown = fits[index] ?? 0
    if (shown === row.shown) continue
    row.shown = shown
    const left = row.labels.slice(shown)
    const more = left.length ? [el('span', { class: 'Chip Chip--more', title: left.join(', ') }, `+${left.length}`)] : []
    row.box.replaceChildren(...row.labels.slice(0, shown).map((label) => labelChip(label)), ...more)
  }
}

// Without a spark, where the + tile isn't there to add one.
function emptyMain(): HTMLElement | null {
  if (searching()) return emptyPage('No matches')
  if (isOnEntry('duplicates')) return emptyPage('No duplicate sparks')
  if (isOnEntry('empty')) return emptyPage('No empty views or labels')
  if (isOnEntry('unlabeled')) return emptyPage('No unlabeled sparks')
  if (isOnEntry('offline')) return emptyPage(offline.checked || !store.doc.sparks.length ? 'No offline sparks' : 'Not checked yet')
  return narrow.matches ? emptyPage('No sparks') : null
}

let colorSave = 0

function rememberColor(id: ThumbId, color: string): void {
  colors.set(id, color)
  clearTimeout(colorSave)
  colorSave = window.setTimeout(() => void store.saveColors(colors), COLOR_SAVE_DELAY)
}

function readColor(img: HTMLImageElement): string | null {
  const context = el('canvas', { width: COLOR_SAMPLE, height: COLOR_SAMPLE }).getContext('2d', { willReadFrequently: true })
  try {
    context?.drawImage(img, 0, 0, COLOR_SAMPLE, COLOR_SAMPLE)
    const pixels = context?.getImageData(0, 0, COLOR_SAMPLE, COLOR_SAMPLE)
    return pixels ? mainColor(pixels.data, COLOR_SAMPLE, COLOR_SAMPLE) : null
  } catch {
    return null // images from other sites can't be read
  }
}

// Small icons, upscaled once each in a worker of its own (js/upscaler.js), for as long as the tab is
// open: a blob URL, '' for one that can't be.
const upscaled = new Map<string, string>()
const upscaling = new Map<string, Promise<string>>()
const waiting = new Map<number, (blob: Blob | null) => void>()
let upscaler: Worker | null = null
let nextId = 0

// img: the icon, loaded.
function upscaledOf(src: string, img: HTMLImageElement): Promise<string> {
  const known = upscaling.get(src)
  if (known) return known
  let pixels: ImageData | undefined
  try {
    const { naturalWidth: width, naturalHeight: height } = img
    const context = el('canvas', { width, height }).getContext('2d', { willReadFrequently: true })
    context?.drawImage(img, 0, 0)
    pixels = context?.getImageData(0, 0, width, height)
  } catch {
    // unreadable: shown as it is
  }
  if (!pixels) {
    upscaled.set(src, '')
    return Promise.resolve('')
  }
  if (!upscaler) {
    upscaler = new Worker('js/upscaler.js')
    upscaler.addEventListener('message', (event: MessageEvent<{ id: number; blob: Blob | null }>) => {
      waiting.get(event.data.id)?.(event.data.blob)
      waiting.delete(event.data.id)
    })
  }
  const id = nextId++
  const result = new Promise<Blob | null>((resolve) => {
    waiting.set(id, resolve)
  }).then((blob) => {
    const url = blob ? URL.createObjectURL(blob) : ''
    upscaled.set(src, url)
    return url
  })
  upscaling.set(src, result)
  upscaler.postMessage({ id, pixels }, [pixels.data.buffer])
  return result
}

// thumb: the image's id, null for one that isn't stored yet.
function thumbBox(preview: { title: string; url: string }, src: string, thumb: ThumbId | null): HTMLElement {
  const box = el('div', { class: 'Thumb' })
  const known = thumb ? colors.get(thumb) : undefined
  const letter = (): HTMLElement => el('span', { class: 'Letter' }, letterOf(preview))
  // A web address (from older versions or a backup) would be loaded from its site: the letter instead.
  if (!isStoredImage(src)) {
    box.append(letter())
    return box
  }
  const big = upscaled.get(src)
  const img = el('img', { src: big || src, alt: '', draggable: false, loading: 'lazy' })
  img.addEventListener(
    'error',
    () => {
      img.replaceWith(letter())
    },
    { once: true }
  )
  img.addEventListener(
    'load',
    () => {
      box.classList.toggle('Thumb--small', !!big || img.naturalWidth < SMALL_IMAGE)
      if (known === undefined) {
        const color = readColor(img)
        if (color) box.style.setProperty('--thumb-color', color)
        if (thumb) rememberColor(thumb, color ?? '')
      }
      if (big === undefined && img.naturalWidth <= SMALL_ICON) {
        void upscaledOf(src, img).then((url) => {
          if (url) img.src = url
        })
      }
    },
    { once: true }
  )
  if (known) box.style.setProperty('--thumb-color', known)
  box.append(img)
  return box
}

// In Edit, sparks FireDial can't open have no href: Firefox starts no drag on a link to file: and
// the like, so they couldn't be moved. A tab stop keeps them in the arrow-key walk.
function sparkTile(spark: Spark): HTMLElement {
  const host = hostOf(spark.url)
  const linked = !editing || !isBlocked(spark.url)
  return el(
    'a',
    {
      class: `Spark${selection.has(spark.id) ? ' Spark--selected' : ''}`,
      href: linked ? spark.url : undefined,
      tabindex: linked ? undefined : 0,
      draggable: editing,
      'aria-description': selection.has(spark.id) ? 'Selected' : '',
      'data-id': spark.id
    },
    store.doc.prefs.showIcons || isRows() ? thumbBox(spark, iconOf(spark), null) : thumbBox(spark, thumbOf(spark) || iconOf(spark), spark.thumb),
    el(
      'div',
      { class: 'Text' },
      el('div', { class: 'Title' }, spark.title || host),
      el('div', { class: 'Host' }, isRows() ? shortUrl(spark.url, true) : host || spark.url),
      spark.labels.length > 0 && el('div', { class: 'Chips' }) // see fitChips
    ),
    el('button', { type: 'button', class: 'Strip EditSpark', title: 'Edit spark', 'aria-label': 'Edit spark', tabindex: -1 }, icon('edit'))
  )
}

const emptyOnes = (): View[] => lists.empty(store.doc, shownDoc().views)
// The views and labels the page shows as tiles, beside the sparks: those a search finds, or Empty's.
function tiledViews(): View[] {
  if (!searching()) return isOnEntry('empty') ? emptyOnes() : []
  const { own, labels } = listing(store.doc.views)
  return namedLike(
    meant(search, knownLabels(store.doc), arrowed),
    [own, labels].flatMap((views) => views.toSorted((a, b) => byLabel(a.title, b.title)))
  )
}
const viewTiles = (): HTMLElement[] => $$('#sparks .ViewTile', HTMLElement)

// What a group of tiles is, as in the settings.
const groupHead = (iconName: string, text: string): HTMLElement => el('h2', { class: 'GroupHead' }, icon(iconName), text)

function viewGroup(of: Side, all: readonly View[]): HTMLElement[] {
  const isLabels = of === 'labels'
  const own = all.filter((view) => isLabelId(view.id) === isLabels)
  if (!own.length) return []
  return [groupHead(isLabels ? 'tag' : 'sidebar', isLabels ? 'Labels' : 'Views'), ...own.map(viewTile)]
}

// A div, not a button: Firefox starts no drag on a button.
function viewTile(view: View): HTMLElement {
  const isMarked = isMarkedRow(view)
  return el(
    'div',
    {
      class: `Spark ViewTile${isMarked ? ' Spark--selected' : ''}`,
      role: 'button',
      tabindex: 0,
      draggable: editing,
      'data-view': view.id,
      title: view.title,
      'aria-label': plainText([userText(view.title), `, ${isLabelId(view.id) ? 'label' : 'view'}`]),
      'aria-description': isMarked ? 'Selected' : ''
    },
    el('div', { class: 'Thumb' }, icon(isLabelId(view.id) ? 'tag' : 'sidebar')),
    el('div', { class: 'Text' }, el('div', { class: 'Title' }, view.title), searching() && el('div', { class: 'Host' }, plural(sparksIn(view).length, 'spark')))
  )
}

// A div, not a button: Firefox doesn't let an input inside a button take clicks.
function addTile(): HTMLElement {
  return el(
    'div',
    { class: 'Spark AddSpark Skeleton', role: 'button', tabindex: 0, title: 'Add spark', 'aria-label': 'Add spark' },
    el('div', { class: 'Thumb' }),
    // a stand-in for all a spark has: laid out like one with labels, so it's as high
    el(
      'div',
      { class: 'Text' },
      el('div', { class: 'Title' }, ' '),
      el('div', { class: 'Host' }, ' '),
      el('div', { class: 'Chips' }, el('span', { class: 'Chip' }, ' '))
    ),
    el('span', { class: 'Plus' }, icon('plus'))
  )
}

function openAddTile(tile: HTMLElement): void {
  if (tile.classList.contains('AddSpark--editing')) return
  tile.classList.add('AddSpark--editing')
  tile.title = ''
  const error = el('p', { class: 'Field__error', id: 'addUrlError', hidden: true })
  const mark = (problem: string | null): void => {
    tile.classList.toggle('AddSpark--invalid', problem !== null)
    input.toggleAttribute('aria-invalid', problem !== null)
    error.hidden = problem === null
    error.replaceChildren(...(problem === null ? [] : [icon('alert'), el('span', {}, problem)]))
  }
  const input: HTMLInputElement = openUrlField(
    (url) => {
      const problem = urlProblem(url)
      if (problem === null) void addSparkFromUrl(url, pageLabel())
      else {
        mark(problem) // it stays, to be corrected
        if (isByKey()) input.focus()
      }
    },
    () => void renderSparks()
  )
  const isByKey = closedByKey(input)
  input.setAttribute('aria-describedby', error.id)
  input.addEventListener('input', () => {
    mark(null)
  })
  html('.Plus', tile).replaceWith(input, error)
  input.focus()
}

// Why a URL can't be saved, in words; null when it can.
function urlProblem(text: string): string | null {
  if (!text.trim()) return 'Add a URL'
  const url = normalizeUrl(text)
  if (!toSparkUrl(url)) return `URLs can't be over ${LIMITS.url} characters`
  // Chrome takes a space in the host and writes it as %20
  return URL.canParse(url) && !new URL(url).hostname.includes('%') ? null : 'Not a URL'
}

// While the URL was typed, another tab or a sync may have changed the label: the open view gives the
// one it has now, and one that's gone doesn't come back.
async function addSparkFromUrl(text: string, label: LabelName | null): Promise<void> {
  const url = toSparkUrl(normalizeUrl(text))
  if (!url) {
    notify('Not added: the URL is too long')
    return renderSparks()
  }
  const open = isOwn(activeView()) ? keptView(active) : null
  let known: SparkId | undefined // merging duplicates: the spark with this address, which keeps its name
  let added: SparkId | undefined
  let gone: LabelName | undefined
  await change(
    (doc) => {
      known = doc.prefs.mergeDuplicates ? findByAddress(doc.sparks, url)?.id : undefined
      const spark = allocSpark(doc, { title: toLabel(titleFromUrl(url)), url, thumb: null })
      const view = open && findView(open, doc.views)
      const now = knownLabels(doc).find((each) => label !== null && sameLabel(each, label))
      if (view) addTo([spark], view)
      else if (now !== undefined) addLabels([spark], [now])
      gone = spark.labels.length ? undefined : (label ?? undefined)
      added = spark.id
      return undefined
    },
    { keep: () => known }
  )
  const id = known ?? added
  const spark = sparkById(id ?? null)
  const view = open && findView(open, store.doc.views)
  if (gone !== undefined && spark) notify('Added without a label')
  else if (spark && view) tellLeftOut([spark], view)
  if (known !== undefined) revealSpark(known)
}

// Selection and edit mode

const tiles = (): HTMLElement[] => $$('#sparks .Spark[data-id]', HTMLElement)
const viewRows = (): HTMLElement[] => $$('.Rail .Group', HTMLElement)

function renderSelection(): void {
  for (const tile of tiles()) {
    const id = sparkIdOf(tile)
    tile.classList.toggle('Spark--selected', id !== null && selection.has(id))
    tile.setAttribute('aria-description', id !== null && selection.has(id) ? 'Selected' : '')
  }
  for (const tile of viewTiles()) {
    const view = viewById(viewIdOf(tile))
    const isMarked = view !== undefined && isMarkedRow(view)
    tile.classList.toggle('Spark--selected', isMarked)
    tile.setAttribute('aria-description', isMarked ? 'Selected' : '')
  }
  for (const row of viewRows()) {
    const view = viewById(viewIdOf(row))
    row.classList.toggle('Group--marked', view !== undefined && isMarkedRow(view))
    if (editing) row.setAttribute('aria-description', view !== undefined && isMarkedRow(view) ? 'Selected' : '')
  }
  renderBar()
  renderHistory()
}

const marks = (): Marks => ({ sparks: [...selection], views: [...markedViews], labels: [...markedLabels] })
const markCount = (): number => selection.size + markedViews.size + markedLabels.size
const nothingElse = (some: Partial<Marks>): Marks => ({ sparks: [], views: [], labels: [], ...some })
// Views and labels, each as what it is.
function asMarks(all: readonly View[]): Marks {
  const labels = all.filter((view) => isLabelId(view.id)).map((view) => view.title)
  return nothingElse({ views: all.filter((view) => !isLabelId(view.id)).map((view) => view.id), labels })
}

// The open view of the user's own or the open label. A search shows none as open.
function openOwn(): View | undefined {
  const view = searching() ? undefined : activeView()
  return view && (isOwn(view) || isLabelId(view.id)) ? view : undefined
}
// What Delete takes: what's marked, else the open view or label.
function deleteHeld(): Marks {
  const open = openOwn()
  return markCount() || !open ? marks() : asMarks([open])
}

// The row at the bottom. Its buttons have fixed places and widths: marks and drags only change their
// look, Check turns into Cancel while it runs. Which ones there are depends on the page alone.
function renderBar(): void {
  const label = searching() ? null : pageLabel()
  setText(bar['remove-from-view'].button, label === null ? 'Remove' : ['Remove from ', userText(label)])
  bar['remove-from-view'].button.hidden = label === null
  const entry = searching() ? undefined : entryOf(active)
  const own: readonly BarPart[] | undefined = entry && ENTRY_BAR[entry]
  for (const part of [bar.merge, bar['label-bulk'], bar['preview-bulk']]) part.button.hidden = own ? !own.includes(part) : false
  for (const { button, isArmed, takes } of Object.values<BarPart>(bar)) {
    const armed = editing && !button.hidden && isArmed()
    button.classList.toggle('BarButton--armed', armed)
    button.setAttribute('aria-disabled', String(!armed)) // not disabled: a click says what to do first
    button.classList.toggle('BarButton--takes', drag !== null && takes !== undefined && takes(drag.held))
  }
  // the same place in every view while editing: off where a view has no rule to edit. A search
  // becomes a view with it. Built-in entries have what they're there for, editing or not.
  const viewButton = $('#viewFilter', HTMLButtonElement)
  const isTarget = drag !== null && addViewTakes(drag.held)
  const does = isTarget ? null : entryAction()
  viewButton.hidden = !editing && !searching() && !does
  viewButton.classList.toggle('BarButton--takes', isTarget)
  const { text, symbol, isOff } = does ?? viewAction()
  viewButton.disabled = !isTarget && isOff // off, it gets no drag events
  html('span', viewButton).textContent = text
  viewButton.title = text // where it's narrow the icon stands alone
  viewButton.setAttribute('aria-label', text)
  viewButton.querySelector('use')?.setAttribute('href', symbol)
  renderGoing()
}

interface MainAction {
  text: string
  symbol: string
  isOff: boolean
}

const viewAction = (): MainAction =>
  addsView() ? { text: 'Add view', symbol: '#i-plus', isOff: !canAddView() } : { text: 'Edit view', symbol: '#i-funnel', isOff: !isOwn(activeView()) }

// What a built-in entry is there for: for all their sparks at once, nothing marked.
function entryAction(): (MainAction & { run: () => void }) | null {
  if (isOnEntry('duplicates')) return { text: 'Merge duplicates', symbol: '#i-merge', isOff: !lists.of(store.doc).similar.length, run: () => void mergeAll() }
  if (isOnEntry('empty')) return { text: 'Delete empty', symbol: '#i-trash', isOff: !emptyOnes().length, run: () => void deleteItems(asMarks(emptyOnes())) }
  if (isOnEntry('unlabeled')) return { text: 'Label all', symbol: '#i-tag', isOff: !visibleSparks().length, run: () => void labelEach() }
  if (!isOnEntry('offline')) return null
  return {
    text: checking ? 'Cancel' : 'Check all',
    symbol: checking ? '#i-x' : '#i-globe-off',
    isOff: !checking && !store.doc.sparks.length,
    run: () => void checkOffline()
  }
}

// The row shows icons only where it's narrow: the words are the tooltip then.
function setText(button: HTMLElement, sentence: Sentence): void {
  const text = plainText(sentence)
  html('span', button).replaceChildren(...partsOf(sentence))
  button.title = text
  button.setAttribute('aria-label', text)
}

// What Delete and Merge would take away: dimmed while one of them is pointed at or dragged over.
function renderGoing(): void {
  const held = editing ? (drag?.held ?? deleteHeld()) : nothingElse({})
  const sparks = new Set(held.sparks)
  const joined = viewsToMerge(held)
  const doomed = ownViews().filter((view) => held.views.includes(view.id))
  for (const row of [...viewRows(), ...viewTiles()]) {
    const view = viewById(viewIdOf(row))
    const at = view && isLabelId(view.id) ? held.labels.findIndex((name) => sameLabel(name, view.title)) : -1
    row.classList.toggle('Goes', (view !== undefined && joined.indexOf(view) > 0) || (at > 0 && labelsToMerge(held).length > 0))
    row.classList.toggle('Doomed', at >= 0 || (view !== undefined && doomed.includes(view)))
  }
  for (const tile of tiles()) {
    const id = sparkIdOf(tile)
    tile.classList.toggle('Doomed', id !== null && sparks.has(id))
  }
}

function setMarks({ sparks, views, labels }: Marks): void {
  selection.clear()
  markedViews.clear()
  markedLabels.clear()
  sparks.forEach((id) => selection.add(id))
  views.forEach((id) => markedViews.add(id))
  labels.forEach((name) => markedLabels.add(name))
  if (markCount()) {
    setDone('')
    dropHints()
  }
  if (!selection.size) lastSelected = -1
  renderSelection()
}

const clearMarks = (): void => {
  setMarks(nothingElse({}))
}

// For good: Undo doesn't mark them again.
function unmarkAll(): void {
  selectionTrail.clear()
  if (markCount()) clearMarks()
}

// Only what's in sight is marked: Delete never takes away what can't be seen.
function unmarkUnseen(sparks: readonly SparkId[], tiled: readonly View[]): void {
  if (!markCount() || draftRule) return
  const seen = new Set(sparks)
  const onPage = asMarks(tiled.filter(isMarkedRow))
  const left: Marks = {
    sparks: [...selection].filter((id) => seen.has(id)),
    views: side === 'views' ? [...markedViews] : onPage.views,
    labels: side === 'labels' ? [...markedLabels] : onPage.labels
  }
  if (left.sparks.length + left.views.length + left.labels.length === markCount()) return
  selectionTrail.clear()
  setMarks(left)
}

// The user's own changes: these can be undone. These are marked then, and nothing else.
function changeMarks(some: Partial<Marks>): void {
  const { sparks, views, labels } = nothingElse(some)
  const next = { sparks: [...new Set(sparks)], views: [...new Set(views)], labels: [...new Set(labels)] }
  selectionTrail.record(marks(), next)
  setMarks(next)
}

// One kind: what's marked of the others stays, so all can go at once.
function markAlso(some: Partial<Marks>): void {
  changeMarks({ ...marks(), ...some })
}

// A click on a marked one always takes its mark away; Shift marks a range.
function toggleTile(tile: HTMLElement, range: boolean): void {
  const all = tiles()
  const index = all.indexOf(tile)
  const id = sparkIdOf(tile)
  if (id === null) return
  const ids = new Set(selection)
  if (!ids.delete(id)) {
    const from = range && lastSelected >= 0 ? lastSelected : index
    for (const item of all.slice(Math.min(from, index), Math.max(from, index) + 1)) ids.add(sparkIdOf(item) ?? id)
  }
  markAlso({ sparks: [...ids] })
  lastSelected = index
}

// A view or label on the page: a click marks as on a spark, Shift marks a range.
let lastViewTile: ViewId | null = null
function toggleViewTile(view: View, range: boolean): void {
  const all = tiledViews()
  const [from, to] = [lastViewTile, view.id].map((id) => all.findIndex((each) => each.id === id))
  lastViewTile = view.id
  if (!range || from === undefined || to === undefined || from < 0 || isMarkedRow(view)) {
    toggleRow(view)
    return
  }
  const also = asMarks(all.slice(Math.min(from, to), Math.max(from, to) + 1))
  markAlso({ views: [...markedViews, ...also.views], labels: [...markedLabels, ...also.labels] })
}

// In Edit, Ctrl marks a view of the user's own, Shift all from the last one marked. As in a file
// manager, the open one counts as marked first. A click on a marked one takes its mark away; on
// any other it opens the view.
function clickView(view: View, event: MouseEvent): void {
  if (isLabelId(view.id)) {
    clickLabel(view, event)
    return
  }
  if (markedViews.has(view.id)) {
    markAlso({ views: [...markedViews].filter((id) => id !== view.id) })
    return
  }
  if (!editing || !withMarkKey(event) || view.kind !== 'normal') {
    openView(view.id)
    return
  }
  const { own } = listing(store.doc.views)
  const ids = own.map((each) => each.id)
  const before = markCount() ? [...markedViews] : ids.filter((id) => id === active)
  const [from, to] = [ids.indexOf(before.at(-1) ?? view.id), ids.indexOf(view.id)]
  markAlso({ views: [...before, ...(event.shiftKey ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [view.id])] })
}

// As a view.
function clickLabel(view: View, event: MouseEvent): void {
  if (isMarkedRow(view)) {
    markAlso({ labels: [...markedLabels].filter((name) => !sameLabel(name, view.title)) })
    return
  }
  if (!editing || !withMarkKey(event)) {
    openView(view.id)
    return
  }
  const names = lists.of(store.doc).labels.map((each) => each.title)
  const before = markCount() ? [...markedLabels] : names.filter((name) => isLabelId(active) && name === activeView()?.title)
  const [from, to] = [names.indexOf(before.at(-1) ?? view.title), names.indexOf(view.title)]
  markAlso({ labels: [...before, ...(event.shiftKey ? names.slice(Math.min(from, to), Math.max(from, to) + 1) : [view.title])] })
}

// By key: this one's mark alone.
function toggleRow(view: View): void {
  if (isLabelId(view.id)) {
    const left = [...markedLabels].filter((name) => !sameLabel(name, view.title))
    markAlso({ labels: isMarkedRow(view) ? left : [...left, view.title] })
  } else markAlso({ views: isMarkedRow(view) ? [...markedViews].filter((id) => id !== view.id) : [...markedViews, view.id] })
}

const withMarkKey = (event: MouseEvent): boolean => event.ctrlKey || event.metaKey || event.shiftKey

function setEditing(on: boolean): void {
  editing = on
  document.body.classList.toggle('editing', on)
  const toggle = html('#editToggle')
  toggle.setAttribute('aria-pressed', String(on))
  html('span', toggle).textContent = on ? 'Done' : 'Edit'
  dropHints()
  if (!on) {
    hasChanged = false
    setDone('')
    selectionTrail.clear()
    clearMarks()
  } else void showSiteAccess()
  applyPrefs()
  renderViews()
  void renderSparks()
}

// Changes to sparks and views

// All deleting ends here: what's marked, or the one item from a menu or the trash. Views ask
// whether their sparks go too; the built-in ones stay. Neither takes the other along.
async function deleteItems(held: Marks): Promise<void> {
  const doomed = ownViews().filter((view) => held.views.includes(view.id))
  let withSparks = false
  if (doomed.length) {
    const answer = await askDeleteViews(doomed, held.labels.length, held.sparks)
    if (!answer) return
    withSparks = answer === 'sparks'
  }
  const sparks = new Set(held.sparks)
  const count = { sparks: 0, views: 0 }
  const isSaved = await change(
    (doc) => {
      const before = { sparks: doc.sparks.length, views: doc.views.length }
      // a sync may have given the views other ids while the dialog was open
      for (const view of doomed.flatMap((each) => findView(each, doc.views) ?? [])) deleteView(doc, view, withSparks)
      doc.sparks = doc.sparks.filter((spark) => !sparks.has(spark.id))
      count.sparks = before.sparks - doc.sparks.length
      count.views = before.views - doc.views.length
      if (held.labels.length) deleteLabels(doc, held.labels)
      return undefined
    },
    { gone: held.labels }
  )
  if (!isSaved) return
  const all = count.sparks + count.views + held.labels.length
  // views and the sparks that went along: each by its own number
  if (count.views && count.sparks) {
    const labels = held.labels.length ? [plural(held.labels.length, 'label')] : []
    tell(`${[plural(count.views, 'view'), ...labels, plural(count.sparks, 'spark')].join(', ')} deleted`)
  } else if (all) tell(`${all} deleted`)
}

const ownViews = (): View[] => store.doc.views.filter((view) => view.kind === 'normal')

// Merge takes one kind at a time.
function viewsToMerge(held: Marks): View[] {
  const views = isMixed(held) ? [] : held.views.flatMap((id) => ownViews().find((view) => view.id === id) ?? [])
  return views.length > 1 ? views : []
}
const labelsToMerge = (held: Marks): LabelName[] => (isMixed(held) || held.labels.length < 2 ? [] : held.labels)
const mergeGroups = (held: Marks): SparkId[][] =>
  isOnEntry('duplicates') && !isMixed(held)
    ? lists
        .of(store.doc)
        .similar.map((group) => held.sparks.filter((id) => group.some((spark) => spark.id === id)))
        .filter((group) => group.length > 1)
    : []
const canMerge = (held: Marks): boolean => [viewsToMerge(held), labelsToMerge(held), mergeGroups(held)].some((each) => each.length > 0)

// Of views and labels the first of what's held stays, of sparks the newest, with what the others have;
// it lights up. Undo brings them back. Views that become one leave the labels alone, labels that become
// one the views.
async function merge(held: Marks): Promise<void> {
  if (viewsToMerge(held).length) await mergeViews(viewsToMerge(held))
  else if (labelsToMerge(held).length) await mergeLabels(labelsToMerge(held))
  else await mergeHeldSparks(mergeGroups(held), 'Merge')
}

async function mergeViews(views: readonly View[]): Promise<void> {
  const [first] = views
  if (!first) return
  const wasOpen = views.some((view) => view.id === active)
  let dropped = 0
  const isSaved = await change((doc) => {
    dropped = joinViews(
      doc,
      views.flatMap(({ id }) => doc.views.find((view) => view.id === id) ?? [])
    )
    return wasOpen ? first.id : undefined
  })
  if (!isSaved) return
  clearMarks()
  revealViews([first.id])
  if (dropped) notify(`${views.length} merged, ${plural(dropped, 'excluded label')} dropped`)
  else tell(`${views.length} merged`)
}

async function mergeLabels(labels: readonly LabelName[]): Promise<void> {
  const [first, ...others] = labels
  if (first === undefined) return
  const wasOpen = labels.some((label) => lists.idOf(label) === active)
  const isSaved = await change(
    (doc) => {
      joinLabels(doc, others, first)
      return wasOpen ? lists.idOf(first) : undefined
    },
    { gone: others }
  )
  if (!isSaved) return
  clearMarks()
  revealViews([lists.idOf(first)])
  tell(`${labels.length} merged`)
}

const mergeAll = (): Promise<void> =>
  mergeHeldSparks(
    lists.of(store.doc).similar.map((group) => group.map((spark) => spark.id)),
    'Merge duplicates'
  )

// Undo takes it back. Sparks of the same name can be different pages though: that's said first.
function askToMerge(groups: readonly SparkId[][], title: string): Promise<boolean> {
  const lost = groups.filter((group) => !isOnePage(group.flatMap((id) => sparkById(id) ?? []))).length
  if (!lost) return Promise.resolve(true)
  const count = groups.flat().length
  const text =
    groups.length > 1
      ? `Merge ${count} sparks into ${groups.length}? In ${plural(lost, 'group')} the URLs differ: only the newest one is kept.`
      : `Merge ${count} sparks into 1? The URLs differ: only the newest one is kept.`
  return confirm.ask({ title, text, button: 'Merge', plain: true })
}

async function mergeHeldSparks(held: readonly SparkId[][], title: string): Promise<void> {
  if (!held.length || !(await askToMerge(held, title))) return
  // the newest stays, as when duplicates are merged by themselves
  const groups = held.map((group) => group.toSorted((a, b) => b - a))
  const isSaved = await change((doc) => {
    for (const group of groups) mergeSparks(doc, group)
    return undefined
  })
  clearMarks()
  if (!isSaved) return
  const count = groups.flat().length
  const kept = groups.flatMap(([id]) => sparkById(id ?? null) ?? [])
  const ids = kept.map((spark) => spark.id)
  const [first] = kept
  // one that's still like another stays where it is; else it's gone from here: a click leads to it
  if (!first || kept.every((spark) => lists.of(store.doc).similar.some((group) => group.includes(spark)))) {
    revealSparks(ids)
    tell(`${count} merged`)
    return
  }
  showResult('Merged', kept, kept.length === 1 ? `${count} merged` : `${count} merged into ${kept.length}`)
}

// Sparks that are gone from the page by what was done to them. Several stay right here, as a search
// for just them: Add view keeps them. For a single one, a click on the notification leads to it.
const LABELED = 'Labeled'
function showResult(name: 'Merged' | typeof LABELED, sparks: readonly Spark[], text: string): void {
  const [first] = sparks
  if (!first) return
  if (sparks.length > 1) {
    searchInput.value = ''
    searchFor({ ...noSearch(), among: { name, ids: new Set(sparks.map((spark) => spark.id)) } })
    setDone(text)
    return
  }
  const viewId = viewWith(first)
  notify(text, {
    reveal: { viewId, sparkId: first.id },
    run: () => {
      openView(viewId)
      revealSparks([first.id])
    }
  })
}

function showLabeled(ids: ReadonlySet<SparkId>): void {
  const sparks = store.doc.sparks.filter((spark) => ids.has(spark.id) && spark.labels.length)
  showResult(LABELED, sparks, `${sparks.length} labeled`)
}

// Where a spark can be seen: All, else a view of the user's own, a label or a built-in entry.
function viewWith(spark: Spark): ViewId {
  const { labels, entries } = lists.of(store.doc)
  const { builtIn, own } = listing(store.doc.views)
  const isIn = (view: View): boolean => (isListedId(view.id) ? lists.sparks(store.doc, view, offline.urls) : membersOf(store.doc, view)).includes(spark)
  return [...builtIn.filter((view) => !isListedId(view.id)), ...own, ...labels, ...entries].find(isIn)?.id ?? firstViewId()
}

// Sparks that have the view's label now but don't show there: its filter doesn't ask for it.
function tellLeftOut(sparks: readonly Spark[], view: View): boolean {
  const count = sparks.filter((spark) => !shows(view, spark)).length
  if (count) notify(`${plural(count, 'spark')} left out by the filter`)
  return count > 0
}

// A drop on a view adds the sparks to it: they stay where they are too.
async function addSparksTo(sparks: readonly SparkId[], viewId: ViewId): Promise<void> {
  const view = viewById(viewId)
  if (view?.kind !== 'normal') {
    notify('Built-in views take no sparks: drop them on a view of your own')
    return
  }
  const ids = new Set(sparks)
  let count = 0
  const isSaved = await change((doc) => {
    const target = isLabelId(viewId) ? view : doc.views.find((each) => each.id === viewId)
    if (!target) return undefined
    const dropped = doc.sparks.filter((spark) => ids.has(spark.id))
    count = dropped.filter((spark) => !carries(spark, target.title) || !shows(target, spark)).length
    addTo(dropped, target)
    return undefined
  })
  if (!isSaved) return
  const now = isLabelId(viewId) ? undefined : viewById(viewId)
  if (
    now &&
    tellLeftOut(
      store.doc.sparks.filter((spark) => ids.has(spark.id)),
      now
    )
  )
    return
  if (count) tell(`${count} added`)
  else notify('Already added')
}

// Labels dropped on a view: it shows what has them too.
async function includeIn(viewId: ViewId, labels: readonly LabelName[]): Promise<void> {
  let added: readonly LabelName[] | undefined
  await change((doc) => {
    const view = doc.views.find((each) => each.id === viewId && each.kind === 'normal')
    if (!view) return undefined
    added = newIn(view, labels)
    includeLabels(view, labels)
    return undefined
  })
  clearMarks()
  if (added) {
    revealViews([viewId])
    tell(`${added.length} added`)
  }
}

// Takes the label the page stands for off the sparks.
async function removeFromPage(sparks: readonly SparkId[]): Promise<void> {
  const label = pageLabel()
  if (label === null) return
  const [ids, viewId] = [new Set(sparks), active]
  let [changed, stillShown] = [0, 0]
  const isSaved = await change((doc) => {
    const marked = doc.sparks.filter((spark) => ids.has(spark.id))
    const view = doc.views.find((each) => each.id === viewId)
    if (view?.kind === 'normal') ({ changed, stillShown } = removeFrom(view, marked))
    else changed = removeLabels(marked, [label])
    return undefined
  })
  clearMarks()
  if (isSaved) tell(`${changed} removed`)
  if (stillShown) notify(`${plural(stillShown, 'spark')} still shown by the filter`)
}

// The previews go, as one step to undo: the sparks show their site's icon instead.
async function clearPreviews(sparks: readonly Spark[]): Promise<void> {
  const access = askIconAccess() // first of all: only the click itself may ask
  const ids = new Set(sparks.map((spark) => spark.id))
  let count = 0
  const isSaved = await change((doc) => {
    const cleared = doc.sparks.filter((spark) => ids.has(spark.id) && spark.thumb)
    for (const spark of cleared) spark.thumb = null
    count = cleared.length
    return undefined
  })
  if (isSaved && count) tell(`${count} cleared`)
  await access
  await findIcons(
    store.doc.sparks.filter((spark) => ids.has(spark.id)),
    'all'
  )
}

// Puts the sparks before or after the target spark in the open view's order; without a target, at its end.
async function reorderSparks(ids: readonly SparkId[], targetId: SparkId | null, after: boolean): Promise<void> {
  const viewId = active
  await change((doc) => {
    const view = doc.views.find((each) => each.id === viewId)
    if (view) moveInView(doc, view, ids, targetId, after)
    return undefined
  })
}

// A new view called this gets the sparks. It lights up, and opens if opens says so. Its id. rule: what it
// shows besides.
async function nameView(text: string, sparks: readonly SparkId[], opens: boolean, rule?: Rule): Promise<ViewId | undefined> {
  const ids = new Set(sparks)
  let id: ViewId | undefined
  const isSaved = await change((doc) => {
    const view = allocView(doc, text)
    if (rule) view.rule = ruleFor(view.title, rule)
    addTo(
      doc.sparks.filter((spark) => ids.has(spark.id)),
      view
    )
    id = view.id
    return opens ? view.id : undefined
  })
  if (!isSaved || id === undefined) return undefined
  if (ids.size) clearMarks()
  revealViews([id])
  return id
}

// A label that gets the name of another becomes one with it: only Undo tells the two apart again.
function tellLabelsMerged(before: readonly LabelName[], from: LabelName, to: string): void {
  if (sameLabel(from, to) || !hasLabel(before, from) || !hasLabel(before, to)) return
  if (!hasLabel(knownLabels(store.doc), from)) tell('Labels merged')
}

async function renameViewTo(id: ViewId, text: string): Promise<ViewId> {
  if (isLabelId(id)) return renameLabelTo(id, text)
  const from = viewById(id)?.title
  if (from === undefined) return id
  const joins = naming?.id === id ? naming.revision : undefined
  const before = knownLabels(store.doc)
  const isSaved = await change(
    (doc) => {
      const view = doc.views.find((item) => item.id === id)
      if (view) renameView(doc, view, text)
      return undefined
    },
    { gone: [from], ...(joins === undefined ? {} : { joins }) }
  )
  if (!isSaved) return id
  revealViews([id])
  tellLabelsMerged(before, from, text)
  return id
}

async function renameLabelTo(id: ViewId, text: string): Promise<ViewId> {
  const from = viewById(id)?.title
  if (from === undefined) return id
  const before = knownLabels(store.doc)
  let to: LabelName | undefined
  await change(
    (doc) => {
      const name = renameLabel(doc, from, text)
      to = name
      return id === active ? lists.idOf(name) : undefined
    },
    { gone: [from] }
  )
  if (to === undefined) return id
  revealViews([lists.idOf(to)])
  tellLabelsMerged(before, from, to)
  return lists.idOf(to)
}

// A label without a spark, or with those dropped on the +.
async function nameLabel(text: string, sparks: readonly SparkId[]): Promise<void> {
  const ids = new Set(sparks)
  let named: LabelName | undefined
  await change((doc) => {
    const typed = nameTyped(text)
    const name = knownLabels(doc).find((label) => sameLabel(label, typed)) ?? typed
    addLabels(
      doc.sparks.filter((spark) => ids.has(spark.id)),
      [name]
    )
    keepLabels(doc, [name])
    named = name
    return undefined
  })
  if (named === undefined) return
  if (ids.size) clearMarks()
  else openView(lists.idOf(named))
  revealViews([lists.idOf(named)])
}

async function reorderLabels(names: readonly LabelName[], target: LabelName, after: boolean): Promise<void> {
  await change((doc) => {
    moveLabels(doc, names, target, after)
    return undefined
  })
}

async function reorderViews(ids: readonly ViewId[], targetId: ViewId, after: boolean): Promise<void> {
  await change((doc) => {
    moveViews(doc, ids, targetId, after)
    return undefined
  })
}

function setSort(sort: Sort): void {
  const viewId = active
  void change((doc) => {
    const view = doc.views.find((each) => each.id === viewId)
    if (view) view.sort = sort
    return undefined
  })
}

function setLabelSort(sort: LabelSort): void {
  void changePrefs((prefs) => {
    prefs.labelSort = sort
  })
}

function setLabelListSort(sort: ViewSort): void {
  void changePrefs((prefs) => {
    prefs.labelListSort = sort
  })
}

function setViewSort(sort: ViewSort): void {
  void changePrefs((prefs) => {
    prefs.viewSort = sort
  })
}

// Opens a view as a click on it does: without a search. Another page starts with nothing marked, unless
// it's the same in the other list: there what's still in sight stays marked.
function openView(id: ViewId, keepsMarks = false): void {
  if (id !== active && !keepsMarks) unmarkAll()
  enterView(id)
  rememberView()
  clearSearch(false)
  void render()
}

// What just landed lights up: a spark, or a view in the sidebar.
const sparkReveal = new Reveal(REVEAL_TIME, 'Spark--reveal')
const viewReveal = new Reveal(REVEAL_TIME)

function revealSparks(ids: readonly SparkId[]): void {
  sparkReveal.show(() => [{ list: main, rows: tiles().filter((tile) => ids.some((id) => sparkIdOf(tile) === id)) }])
}
const revealSpark = (id: SparkId): void => {
  revealSparks([id])
}

function revealViews(ids: readonly ViewId[]): void {
  viewReveal.show(() => [{ list: groupsNav, rows: viewRows().filter((row) => ids.some((id) => id === viewIdOf(row))) }])
}

// Views in the rail: rename inline (edit mode), new view

function focusViewName(id: ViewId): void {
  const input = document.querySelector(`#groups .Group[data-id="${id}"] .NameInput`)
  if (!(input instanceof HTMLInputElement)) return
  input.focus()
  input.select()
}

// For the keyboard, which was in the view's field; not when something else has the focus by now.
function focusView(id: ViewId): void {
  const row = viewRows().find((each) => viewIdOf(each) === id)
  if (!row || document.activeElement !== document.body) return
  row.tabIndex = -1
  row.focus({ preventScroll: true, focusVisible: true })
}

const groupsNav = html('#groups')
const grid = html('#sparks')

const viewPick = new Dropdown(html('#groupPick'), 'View')
const sortPick = new Dropdown(html('#viewSort'), 'Sort', { lead: 'sort', named: true })

const newGroup = html('#newGroup')

// A search becomes a view at once: named by itself, opened, lit up, its name ready to type over.
async function viewFromSearch(): Promise<void> {
  // a label typed counts, there or not: Enter would take it
  const known = knownLabels(store.doc)
  const typed = newLabel(search.text, known)
  const from = meant(search, typed ? [...known, typed] : known, arrowed)
  const wanted = nameOf(from) || nextViewName(store.doc.views)
  // For one label only, it's that label's own view, called as the label is: nothing to type. Any other
  // name isn't a label's, or the view would show the sparks of that one too.
  const [only] = from.include
  const there = !from.among && only !== undefined && sameLabel(only, wanted) ? viewTitled(store.doc.views, wanted) : undefined
  if (there) {
    openView(there.id)
    revealViews([there.id])
    return
  }
  const isLabelOnly = !from.among && only !== undefined && sameLabel(only, wanted) && !viewTitled(store.doc.views, wanted)
  const taken = (name: string): boolean =>
    viewTitled(store.doc.views, name) !== undefined || (!isLabelOnly && knownLabels(store.doc).some((label) => sameLabel(label, name)))
  let name = wanted
  for (let count = 2; taken(name); count++) name = `${wanted} ${count}`
  const { order } = inOrder(from, searchOrder)
  // these sparks have nothing in common a filter could ask for: they become the view's own
  const own = from.among ? visibleSparks().map((spark) => spark.id) : []
  leaving = { search, order: searchOrder }
  clearSearch(false)
  const id = await nameView(name, own, true, from.among ? undefined : { ...toRule(from), order })
  if (id !== undefined && !isLabelOnly) nameNow(id, true)
}

function labelsHeld(): LabelName[] {
  if (markedLabels.size) return [...markedLabels]
  const label = pageLabel()
  return isLabelId(active) && label !== null && !selection.size ? [label] : []
}
// Either sparks or labels: a mix can only be deleted.
const canAddView = (): boolean => searching() || (markedLabels.size > 0 ? !selection.size : labelsHeld().length > 0 || selection.size > 0)
const addsView = (): boolean => searching() || side === 'labels'
const addViewTakes = ({ sparks, labels }: Marks): boolean => addsView() && sparks.length > 0 !== labels.length > 0

// One view with all of these. A single label's is its own view; when there's one already, it opens.
async function viewFromLabels(labels: readonly LabelName[], sparks: readonly SparkId[] = []): Promise<void> {
  const [only] = labels
  if (only !== undefined && labels.length === 1 && !sparks.length) {
    const there = viewTitled(store.doc.views, only)
    if (there) {
      openView(there.id)
      revealViews([there.id])
    } else await nameView(only, [], true)
    clearMarks()
    return
  }
  const wanted = nameOf({ ...noSearch(), include: [...labels] }) || nextViewName(store.doc.views)
  const taken = (name: string): boolean => viewTitled(store.doc.views, name) !== undefined || knownLabels(store.doc).some((label) => sameLabel(label, name))
  let name = wanted
  for (let count = 2; taken(name); count++) name = `${wanted} ${count}`
  const id = await nameView(name, sparks, true, { all: false, include: [...labels], exclude: [], words: [], order: [] })
  clearMarks()
  if (id !== undefined) nameNow(id, true)
}

function addView(): void {
  if (searching()) void viewFromSearch()
  else void viewFromLabels(labelsHeld(), [...selection])
}

// The view just added, while its name is typed: naming it is one to undo with adding it.
let naming: { id: ViewId; revision: number } | undefined

// Outside Edit too: the row shows its field until it's left.
function nameNow(id: ViewId, isNew = false): void {
  const row = viewRows().find((each) => viewIdOf(each) === id)
  const input = row?.querySelector('.NameInput')
  if (!row || !(input instanceof HTMLInputElement)) return
  row.classList.add('Group--naming')
  input.addEventListener(
    'blur',
    () => {
      row.classList.remove('Group--naming')
      naming = undefined
    },
    { once: true }
  )
  row.scrollIntoView({ block: 'nearest' })
  input.focus()
  input.setSelectionRange(0, input.value.length, 'backward') // a long name shows its start
  if (isNew) naming = { id, revision: store.revision } // after the focus: leaving another field clears it
}

// All a label has to edit is its name: that's done in its row, also when it's found by a search.
function editLabel(id: ViewId): void {
  setSide('labels')
  renderViews()
  nameNow(id)
}

// The + asks for a name. The sparks dropped on it get the view or the label; the page stays as it is
// then. Without any, the new one opens.
function startNewGroup(sparks: readonly SparkId[] = []): void {
  if (!newGroup.isConnected) return
  const to = side // as it is now: a drop on the + of the list lent gives it back
  const input = el('input', {
    class: 'NewGroupInput',
    placeholder: to === 'labels' ? 'Add label' : 'Add view', // which list it's for
    'aria-label': to === 'labels' ? 'Label name' : 'View name'
  })
  newGroup.replaceWith(input)
  input.focus()
  editable(
    input,
    () => {
      input.replaceWith(newGroup)
      if (!input.value.trim()) return
      if (to === 'labels') void nameLabel(input.value, sparks)
      else void nameView(input.value, sparks, !sparks.length)
    },
    () => {
      input.value = ''
    }
  )
}

// Search: while typed, the page shows the sparks, views and labels it finds. The list below the field
// has what can be done with it: a URL to open, the text as a filter, the web and, after a + or -, the
// labels to add or leave out. "@keyword " or an engine's alias picks the search engine.

interface Engine {
  name: string
  isDefault: boolean
  alias?: string | undefined
}

interface ParsedQuery {
  engine: Engine | undefined
  terms: string
  explicit: boolean
}

const searchInput = $('#search', HTMLInputElement)
const suggestBox = html('#suggest')
const searchBox = html('.Search')
const searchChips = html('#searchChips')
const refreshSearchClear = clearable(searchInput, {
  filled: searching,
  clear: () => {
    search = noSearch()
    renderChips()
  }
})
let engines: Engine[] = []
let suggestIndex = 0

async function loadEngines(): Promise<void> {
  try {
    engines = await thisBrowser.searchEngines(browser.search)
  } catch (error) {
    console.error('search.get:', error)
    engines = []
  }
}

const engineKeywords = (engine: Engine): string[] =>
  [engine.alias, `@${engine.name.split(/\s+/)[0] ?? ''}`].filter((keyword) => keyword !== undefined).map((keyword) => keyword.toLowerCase())

function parseQuery(text: string): ParsedQuery {
  const match = /^(\S+)\s+(.*)$/s.exec(text)
  const keyword = match?.[1]?.toLowerCase() ?? ''
  const engine = keyword ? engines.find((item) => engineKeywords(item).includes(keyword)) : undefined
  if (engine) return { engine, terms: (match?.[2] ?? '').trim(), explicit: true }
  return { engine: engines.find((item) => item.isDefault) ?? engines[0], terms: text, explicit: false }
}

async function webSearch({ engine, terms }: ParsedQuery, newTab: boolean): Promise<void> {
  if (!terms) return
  const tab = newTab ? await browser.tabs.create({ url: 'about:blank', active: false }) : undefined
  await thisBrowser.searchWeb(browser.search, terms, engine?.name, tab?.id)
}

const suggestItems = (): HTMLElement[] => $$('.SuggestItem', HTMLElement, suggestBox)

// Its icon says whether it includes or excludes; a click changes that. ×, Del or Backspace removes it.
function searchChip({ label, excluded }: Chip): HTMLElement {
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
const searchWord = (word: string): HTMLElement =>
  el(
    'button',
    { type: 'button', class: 'Chip SearchChip SearchChip--word', 'data-word': word, title: word, 'aria-label': plainText(['Text ', userText(word)]) },
    icon('search'),
    el('span', {}, word)
  )
// Only the sparks just merged or labeled.
const searchAmong = (name: string): HTMLElement =>
  el(
    'button',
    { type: 'button', class: 'Chip SearchChip SearchChip--word', 'data-among': name, title: name },
    icon(name === LABELED ? 'tag' : 'merge'),
    el('span', {}, name)
  )
let searchOrder: string[] = []
function searchItems(): ChipItem[] {
  const { items, order } = inOrder(search, searchOrder)
  searchOrder = order
  return items
}

const searchCount = el('small', { class: 'SearchCount', role: 'status' })
searchInput.after(searchCount)

const chipButtons = (): HTMLElement[] => $$('.SearchChip', HTMLElement, searchChips)
const chipButton = (label: string): HTMLElement | undefined => chipButtons().find((button) => button.dataset['label'] === label)

// The chips in the field, before the cursor. A chip that had the focus keeps it, one that's gone
// hands it to the next, else to the field.
function renderChips(): void {
  const focused = chipButtons().findIndex((button) => button === document.activeElement)
  const items = searchItems()
  searchChips.replaceChildren(
    ...items.map((item) => {
      if ('among' in item) return withRemove(searchAmong(item.among), item.among)
      return 'word' in item ? withRemove(searchWord(item.word), item.word) : withRemove(searchChip(item.chip), item.chip.label)
    })
  )
  searchInput.placeholder = items.length ? '' : narrow.matches ? 'Search' : 'Search or enter URL'
  refreshSearchClear()
  if (focused >= 0) (chipButtons()[focused] ?? searchInput).focus()
}

// Chips changed: what the search finds is shown.
function searchFor(next: Search): void {
  search = next
  arrowed = null
  renderChips()
  void render()
  renderSuggest()
}

// A label picked becomes a chip, and takes the place of the text typed for it.
function addChip(label: LabelName, excluded: boolean, to: Search): void {
  searchInput.value = ''
  searchFor(withChip({ ...to, text: '' }, label, excluded))
  chipButton(label)?.closest('.RuleChip')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) // with its ×
}

// The field keeps the focus, whatever in its box is clicked; only a chip takes it, for Del.
searchBox.addEventListener('mousedown', (event) => {
  if (event.target === searchInput) return
  event.preventDefault()
  if (!closest(event, 'button')) searchInput.focus()
})
// The search without this chip.
function searchWithout(chip: HTMLElement): Search {
  const { word, label } = chip.dataset
  if (word !== undefined) return withoutWord(search, word)
  return label === undefined ? { ...search, among: undefined } : withoutChip(search, label)
}
searchChips.addEventListener('click', (event) => {
  const box = closest(event, '.Chip__remove')?.closest('.RuleChip')
  if (box) {
    searchFor(searchWithout(html('.SearchChip', box)))
    searchInput.focus()
    return
  }
  const label = closest(event, '.SearchChip')?.dataset['label']
  const chip = chipsOf(search).find((each) => each.label === label)
  if (!chip) return
  searchFor(toggleChip(search, chip.label))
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

const findsHowMany = (wanted: Search): string => plural(store.doc.sparks.filter((spark) => finds(wanted, spark)).length, 'spark')

function renderSuggest(): void {
  lightByKey(null)
  const { text } = search // what's typed; the web and a URL take that alone
  if (!text || document.activeElement !== searchInput) {
    suggestBox.hidden = true
    return
  }
  const parsed = parseQuery(text)
  const { offers, first } = offersFor(search, knownLabels(store.doc), MAX_LABEL_HITS)
  const url = searchUrl(text)
  const goTo = !url
    ? []
    : [
        el(
          'div',
          { class: 'SuggestItem', role: 'option', 'data-url': url },
          icon(isBlocked(url) ? 'copy' : 'open'),
          el('span', {}, isBlocked(url) ? 'Copy ' : 'Go to ', userText(url)),
          el('kbd', {}, 'Enter')
        )
      ]
  const offerItem = (name: Sentence, wanted: Search, iconName: 'tag' | 'search', data: Record<string, string>): HTMLElement =>
    el(
      'div',
      { class: 'SuggestItem', role: 'option', ...data },
      icon(iconName),
      el('span', {}, ...partsOf(name)),
      el('small', {}, findsHowMany(wanted)),
      el('kbd', {}, 'Enter')
    )
  const offerItems = offers.flatMap((offer) => {
    if ('word' in offer) return offerItem(['FireDial: ', userText(offer.word)], search, 'search', { 'data-word': offer.word })
    if ('made' in offer) return []
    const { label, excluded } = offer
    return offerItem(excluded ? ['Exclude ', userText(label)] : label, withChip({ ...search, text: '' }, label, excluded), 'tag', {
      'data-label': label,
      ...(excluded ? { 'data-exclude': '' } : {})
    })
  })
  const webItem = el(
    'div',
    { class: 'SuggestItem', role: 'option' },
    icon('globe'),
    el('span', {}, ...(parsed.engine?.name ? [userText(parsed.engine.name), ': ', userText(parsed.terms)] : [parsed.terms])),
    el('kbd', {}, 'Enter')
  )
  // What Enter does comes first: a URL typed opens, all else filters. The web is last, unless its engine is
  // called by its keyword. With a text or label that is a chip already, Enter only empties the field.
  suggestBox.replaceChildren(...goTo, ...(parsed.explicit ? [webItem, ...offerItems] : [...offerItems, webItem]))
  suggestBox.hidden = false
  highlight(url || parsed.explicit ? 0 : first)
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
  if (chip === arrowed) return
  arrowed = chip
  renderFound()
}

// The label a suggestion stands for.
function labelOf(item: HTMLElement | undefined): Chip | null {
  const { label, exclude } = item?.dataset ?? {}
  if (label === undefined) return null
  const known = knownLabels(store.doc).find((each) => sameLabel(each, label)) ?? toLabelName(label)
  return known && { label: known, excluded: exclude !== undefined }
}

// The field says whether its list is open, however the list opens or closes.
new MutationObserver(() => {
  searchInput.setAttribute('aria-expanded', String(!suggestBox.hidden))
  if (suggestBox.hidden) searchInput.removeAttribute('aria-activedescendant')
}).observe(suggestBox, { attributes: true, attributeFilter: ['hidden'] })

function runSuggestion(item: HTMLElement | null | undefined, newTab: boolean): void {
  if (!item) return
  const { url } = item.dataset
  const asked = labelOf(item)
  if (asked) {
    addChip(asked.label, asked.excluded, search)
  } else if (item.dataset['word'] !== undefined) {
    searchInput.value = ''
    searchFor(withWord(search, item.dataset['word']))
    searchChips.scrollLeft = searchChips.scrollWidth
  } else if (url) {
    openUrl(url, newTab)
  } else {
    void webSearch(parseQuery(search.text), newTab)
  }
}

// A fresh search: the sparks with this label.
function pickLabel(label: LabelName): void {
  addChip(label, false, noSearch())
  suggestBox.hidden = true
}

function clearSearch(rerender = true): void {
  const was = searching()
  search = noSearch()
  arrowed = null
  searchInput.value = ''
  renderChips()
  suggestBox.hidden = true
  if (was && rerender) void render()
}

// Each Esc does one step: the list (the sparks it filters show), the marks, the search.
function escapeSearch(): void {
  if (!suggestBox.hidden) suggestBox.hidden = true
  else if (markCount()) changeMarks({})
  else if (searchInput.value || searching()) clearSearch()
  else searchInput.blur()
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
  search = { ...search, text: searchInput.value.trim() }
  arrowed = null
  renderFound()
  renderSuggest()
}
searchInput.addEventListener('input', searchTyped)

function moveLight(index: number): void {
  highlight(index)
  lightByKey(labelOf(suggestItems()[index]))
}

searchInput.addEventListener('keydown', (event) => {
  const open = !suggestBox.hidden
  // Nothing typed yet (the box has the focus from the start): the page's keys work
  const idle = event.key === 'Escape' ? !searching() : event.key === 'Delete' || event.ctrlKey || event.metaKey
  if (searchInput.value === '' && !open && idle) return
  event.stopPropagation()
  const offered = (): Offers => offersFor(search, knownLabels(store.doc), MAX_LABEL_HITS)
  const full = open && isCompleting(event, searchInput) ? completed(search.text, offered(), labelOf(suggestItems()[suggestIndex])) : null
  if (full !== null) {
    event.preventDefault()
    searchInput.value = full
    searchTyped()
  } else if (event.key === 'Backspace' && searchInput.value === '' && chipButtons().length) {
    event.preventDefault()
    searchFor(withoutItem(search, searchItems().at(-1)))
    searchChips.scrollLeft = searchChips.scrollWidth
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!open || suggestIndex === suggestItems().length - 1) {
      suggestBox.hidden = true
      focusFirstSpark()
    } else moveLight(suggestIndex + 1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (open) moveLight(suggestIndex > 0 ? suggestIndex - 1 : suggestItems().length - 1)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const item = suggestItems()[suggestIndex]
    if (!open) focusFirstSpark()
    else if (item) runSuggestion(item, event.altKey || event.ctrlKey || event.metaKey)
    else if (offered().isPicked) {
      searchInput.value = ''
      searchFor({ ...search, text: '' })
    }
  } else if (event.key === 'Escape') {
    event.preventDefault()
    escapeSearch()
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
  runSuggestion(closest(event, '.SuggestItem'), event.ctrlKey || event.metaKey)
})

// Options: applied immediately, saved to prefs, undoable

// Merging duplicates merges those there are, in the same step, after asking and a backup.
async function startMerging(): Promise<void> {
  const groups = duplicateGroups(store.doc.sparks)
  if (groups.length) {
    const text = `Merge ${groups.flat().length} sparks that share a URL into ${groups.length}, and new ones as they come.`
    if (!(await confirm.ask(acrossBrowsers({ title: 'Merge duplicates', text, button: 'Merge' })))) return
    try {
      await autoBackup('merged')
    } catch (error) {
      notify(errorText(error))
      return
    }
  }
  await changePrefs((prefs) => {
    prefs.mergeDuplicates = true
  })
  const count = groups.flat().length
  if (count) tell(groups.length === 1 ? `${count} merged` : `${count} merged into ${groups.length}`)
}

// A list row of only its preview says nothing: in the list, titles and labels can't both be hidden.
function isBlank(prefs: Prefs, name: string | undefined, value: string | undefined): boolean {
  if (prefs.layout !== 'list' && prefs.layout !== 'rows') return false
  if (name === 'titles' && value === 'off') return !prefs.showLabels
  if (name === 'labels' && value === 'hide') return !prefs.showTitle
  return false
}

function applySetting(prefs: Prefs, name: string, value: string): void {
  if (name === 'titles') prefs.showTitle = value === 'on'
  else if (name === 'previews') prefs.showIcons = value === 'icon'
  else if (name === 'counts') prefs.showCounts = value === 'on'
  else if (name === 'theme' && isTheme(value)) prefs.theme = value
  else if (name === 'color' && isColor(value)) prefs.color = value
  else if (name === 'layout' && isLayout(value)) prefs.layout = value
  else if (name === 'labels' && value === 'hide') prefs.showLabels = false
  else if (name === 'labels' && isLabelColor(value)) {
    prefs.showLabels = true
    prefs.labelColor = value
  } else if (name === 'all') prefs.showAll = value === 'on'
  else if (name === 'show-duplicates') prefs.showDuplicates = value === 'on'
  else if (name === 'show-offline') prefs.showOffline = value === 'on'
  else if (name === 'show-empty') prefs.showEmpty = value === 'on'
  else if (name === 'show-unlabeled') prefs.showUnlabeled = value === 'on'
  else if (name === 'duplicates') prefs.mergeDuplicates = value === 'merge'
  if ((prefs.layout === 'list' || prefs.layout === 'rows') && !prefs.showTitle && !prefs.showLabels) prefs.showTitle = true // into the list with both hidden
}

async function changePrefs(edit: (prefs: Prefs) => void): Promise<void> {
  await change((doc) => {
    edit(doc.prefs)
    return undefined
  })
}

const columnsInput = $('#columns', HTMLInputElement)
const columnsOut = $('#columnsOut', HTMLOutputElement)
const densityInput = $('#density', HTMLInputElement)
const densityOut = $('#densityOut', HTMLOutputElement)

columnsInput.addEventListener('input', () => {
  applyColumns(Number(columnsInput.value))
})
columnsInput.addEventListener('change', () => {
  const columns = clamp(Number(columnsInput.value), MIN_COLUMNS, MAX_COLUMNS)
  void changePrefs((prefs) => {
    prefs.columns = columns
  })
})
densityInput.addEventListener('input', () => {
  applyDensity(Number(densityInput.value))
  applyColumns(store.doc.prefs.columns)
})
densityInput.addEventListener('change', () => {
  const density = Number(densityInput.value)
  void changePrefs((prefs) => {
    prefs.density = density
  })
})

// In Edit, the sidebar's right edge is dragged.
resizable(railResize, {
  size: () => groupWidth,
  set: () => groupWidth,
  step: WIDTH_STEP,
  names: () => $$('#groups .NameInput, .Rail .Group--fixed .Name', HTMLElement),
  show: (width) => {
    applyGroupWidth(width)
    applyColumns(store.doc.prefs.columns)
  },
  save: () => {
    const width = groupWidth
    if (width === store.doc.prefs.groupWidth) return
    void changePrefs((prefs) => {
      prefs.groupWidth = width
    })
  }
})

darkScheme.addEventListener('change', applyPrefs)
window.addEventListener('resize', () => {
  applyColumns(store.doc.prefs.columns)
})

// The custom color: a cell of the honeycomb, or a typed value.

const honeycombPanel = html('#honeycomb')
const customInput = $('#customColor', HTMLInputElement)

html('#honeycombCells').append(
  ...honeycomb().map((row) =>
    el(
      'div',
      { class: 'Honeycomb__row' },
      ...row.map((hex) => {
        const cell = el('button', { type: 'button', class: 'Hex', 'data-hex': hex, 'aria-label': hex }, el('i'))
        cell.style.setProperty('--hex', hex)
        return cell
      })
    )
  )
)

function setCustomColor(hex: string): void {
  void changePrefs((prefs) => {
    prefs.color = 'custom'
    prefs.customColor = hex
  })
}

customInput.addEventListener('change', () => {
  const hex = toHexColor(customInput.value)
  if (hex) setCustomColor(hex)
  else customInput.value = store.doc.prefs.customColor.toUpperCase()
})

customInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') customInput.blur()
})

function applyNarrow(): void {
  viewPick.close()
  sortPick.close()
  settle()
  if (narrow.matches && editing) setEditing(false)
  else void render()
}

narrow.addEventListener('change', applyNarrow)

// Export and import

const importModal = new Modal($('#importModal', HTMLDialogElement), 'Importing', false)
const importProgress = $('#importProgress', HTMLProgressElement)
const importDetail = html('#importDetail')
const importDone = html('#importDone')

// Resolves once the file is saved.
async function writeBackup(auto: boolean): Promise<{ name: string; blob: Blob }> {
  const ids = store.doc.sparks.map((spark) => spark.thumb).filter((thumb) => thumb !== null)
  const icons = await readIcons(browserKeyValue, sitesOf(store.doc.sparks.map((spark) => spark.url)))
  const checked = await readChecks(
    browserKeyValue,
    store.doc.sparks.map((spark) => spark.url)
  )
  const blob = new Blob(exportParts(store.doc, await store.thumbs(ids), icons, checked), { type: 'application/json' })
  if (blob.size > LIMITS.backupBytes) throw new LimitError('The backup would be larger than 1 GB')
  const name = backupName(new Date(), auto)
  const url = URL.createObjectURL(blob)
  try {
    await saveFile(browser.downloads, url, name, auto)
  } finally {
    URL.revokeObjectURL(url)
  }
  return { name, blob }
}

// What may not happen without a backup of what it replaces. outcome: what didn't happen, if that fails.
// 'nowhere' when there was nothing to keep, so no file.
// With sync on, a copy goes to the FireDial folder in Google Drive or OneDrive too: the change reaches every
// browser, so the downloads folder of this one may not be where it's missed. The file here is
// what counts: without Drive, the change still goes ahead.
type SavedTo = 'nowhere' | 'downloads' | 'both'
async function autoBackup(outcome: string): Promise<SavedTo> {
  if (isVanilla(store.doc)) return 'nowhere'
  let backup: { name: string; blob: Blob }
  try {
    backup = await writeBackup(true)
  } catch (error) {
    throw new Error(`The backup failed, so nothing was ${outcome}: ${errorText(error)}`, { cause: error })
  }
  try {
    await saveToDrive(backup.name, backup.blob)
  } catch (error) {
    console.warn('FireDial backup to Drive:', error)
    notify(`Backup not saved to ${cloudName()}`)
    return 'downloads'
  }
  return isSyncing() ? 'both' : 'downloads'
}

async function exportData(): Promise<void> {
  try {
    await writeBackup(false)
    notify('Backup exported')
  } catch (error) {
    notify(`Export failed: ${errorText(error)}`)
  }
}

async function replaceData(data: ImportedData): Promise<void> {
  swapView(await store.replaceAll(data))
  thumbs.clear()
  colors.clear()
  clearMarks()
}

// Without a share done, the bar just shows that something is going on.
function showImport(detail: string, share?: number): void {
  importDetail.textContent = detail
  if (share === undefined) importProgress.removeAttribute('value')
  else importProgress.value = share
}

function endImport(title: string, detail: string, button: string): void {
  importModal.title = title
  importDone.textContent = button
  importModal.dismissible = true
  importDetail.textContent = detail
  importProgress.hidden = true
  importDone.hidden = false
}

// Cancel works until the sparks are saved: nothing has changed before that, but the backup.
class Cancelled extends Error {}
const importCancel = $('#importCancel', HTMLButtonElement)
let importing: AbortController | null = null
importCancel.addEventListener('click', () => {
  importing?.abort()
})

async function importFile(file: File, cancel: AbortSignal): Promise<string> {
  if (file.size > LIMITS.backupBytes) throw new LimitError('The file is larger than 1 GB')
  const go = (): void => {
    if (cancel.aborted) throw new Cancelled()
  }
  showImport('Reading the file')
  const backup = readBackup(await file.text(), store.doc.prefs.mergeDuplicates)
  go()
  showImport('Saving a backup')
  await autoBackup('restored')
  let done = 0
  const sparks = []
  const stored = await store.images() // as they are: shrunk, they'd count as new and sync again
  for (const spark of backup.sparks) {
    go()
    const shrink = spark.src.startsWith('data:') && !stored.has(spark.src)
    sparks.push({ ...spark, src: shrink ? await shrinkImage(spark.src) : spark.src })
    showImport(percent('Restoring', ++done, backup.sparks.length), done / backup.sparks.length)
  }
  go()
  importCancel.hidden = true
  showImport('Saving')
  await replaceData({ ...backup, sparks })
  await addIcons(browserKeyValue, backup.icons)
  await addChecks(browserKeyValue, backup.checks)
  const merged = sparks.length - store.doc.sparks.length
  return importSummary(backup.views.filter((view) => view.kind === 'normal').length, store.doc.sparks.length, backup.skipped, merged)
}

// Steps that can take a while (the backup goes to Drive too) behind the import modal, which closes
// by itself when they're done. A failure stays in it with its reason: null.
async function withProgress<T>(title: string, run: () => Promise<T>): Promise<T | null> {
  const closed = openWork(title, '')
  try {
    const result = await run()
    importModal.close()
    await closed
    return result
  } catch (error) {
    endImport(`${title} failed`, errorText(error), 'Close')
    await closed
    return null
  }
}

// The import modal with a running bar and what's going on: closed by its caller.
function openWork(title: string, detail: string): Promise<string> {
  importModal.title = title
  importModal.dismissible = false
  importProgress.hidden = false
  importDone.hidden = true
  showImport(detail)
  return importModal.open()
}

// The page follows after Done, so the modal keeps its look until then.
async function runImport(file: File): Promise<void> {
  importCancel.hidden = false
  importing = new AbortController()
  const closed = openWork('Restoring', '')
  try {
    const summary = await importFile(file, importing.signal)
    const ask = !(await browser.permissions.contains(allSites()).catch(() => false))
    importDone.dataset['ask'] = ask ? 'sites' : ''
    endImport('Backup restored', ask ? `${summary}. New sites need site access for their icons.` : summary, ask ? 'Allow site access' : 'Done')
  } catch (error) {
    importDone.dataset['ask'] = ''
    if (error instanceof Cancelled) importModal.close()
    else endImport('Restore failed', errorText(error), 'Close')
  } finally {
    importing = null
    importCancel.hidden = true
  }
  await afterChange() // behind the result, so it's there to see before Done
  await closed
}

const importInput = $('#importFile', HTMLInputElement)

// After an import, Done asks for the site access this browser lacks: the click itself has to.
importDone.addEventListener('click', () => {
  if (importDone.dataset['ask'] !== 'sites') return
  importDone.dataset['ask'] = ''
  void askIconAccess()
})

// Asks first, then picks the file: the click on the answer still counts as the user's for the picker.
async function askImport(): Promise<void> {
  if (await confirm.ask(acrossBrowsers(IMPORT))) importInput.click()
}

importInput.addEventListener('change', () => {
  const file = importInput.files?.[0]
  importInput.value = ''
  if (file) void runImport(file)
})

// Context menu on sparks, groups and empty space. Text fields keep Firefox's menu, and
// Shift+right-click always opens Firefox's menu.

interface MenuEntry {
  icon: string
  label: Sentence
  run: () => void
  disabled?: boolean // there, but nothing to do: menus keep their places
}

async function copyUrl(spark: Spark): Promise<void> {
  await navigator.clipboard.writeText(spark.url)
  notify('URL copied')
}

const MANY_TABS = 15 // from here on, opening (or refreshing) that many pages asks first

const sparksIn = (view: View): Spark[] => (isListedId(view.id) ? sparksOf(view) : arrange(shownDoc(), view))

async function openAll(...views: readonly View[]): Promise<void> {
  const urls = [...new Set(views.flatMap(sparksIn))].map((spark) => spark.url)
  if (!urls.length) {
    notify('No sparks to open')
    return
  }
  await openUrls(urls, 'Open all')
}

async function openUrls(urls: readonly string[], title = 'Open'): Promise<void> {
  const able = urls.filter((url) => !isBlocked(url))
  if (able.length >= MANY_TABS && !(await confirm.ask({ title, text: `Open ${able.length} tabs?`, button: 'Open', plain: true }))) return
  able.forEach(openTab)
  if (able.length === urls.length) notify(`Opened ${plural(able.length, 'tab')}`)
  else notify(able.length ? `Opened ${able.length} of ${plural(urls.length, 'tab')}` : 'No tab could be opened')
}

// A new view with the marked sparks, or this one; named automatically, ready to rename.
async function newViewFrom(spark: Spark): Promise<void> {
  const ids = selection.has(spark.id) ? [...selection] : [spark.id]
  const id = await nameView(nextViewName(store.doc.views), ids, true)
  if (id !== undefined) nameNow(id, true)
}

const openAllEntry = (sparks: readonly Spark[]): MenuEntry => ({
  icon: 'open',
  label: 'Open all',
  run: () =>
    void openUrls(
      sparks.map((spark) => spark.url),
      'Open all'
    ),
  disabled: !sparks.length
})
const deleteEntry = (held: Marks): MenuEntry => ({ icon: 'trash', label: 'Delete', run: () => void deleteItems(held) })

const isMixedMarked = (): boolean => selection.size > 0 && markedViews.size + markedLabels.size > 0

// On any of the marked sparks, views and labels: it acts on all of them.
function mixedMenu(): MenuEntry[] {
  const { own, labels } = listing(store.doc.views)
  const open = openAllEntry([...new Set([...markedSparks(), ...[...own, ...labels].filter(isMarkedRow).flatMap(sparksIn)])])
  return narrow.matches ? [open] : [open, deleteEntry(marks())]
}

// Like a file manager: a right-click on a marked one acts on all marked ones; in Edit, any other one
// becomes the only marked one and the menu acts on it alone.
function sparkMenu(spark: Spark): MenuEntry[] {
  if (selection.has(spark.id) && isMixedMarked()) return mixedMenu()
  if (editing && !selection.has(spark.id)) changeMarks({ sparks: [spark.id] })
  const marked = selection.size > 1 ? store.doc.sparks.filter((item) => selection.has(item.id)) : []
  return marked.length > 1 ? markedMenu(marked) : oneSparkMenu(spark)
}

// In a view or a label: takes the sparks out of it. Off for those a filter shows.
function removeEntry(sparks: readonly Spark[]): MenuEntry[] {
  const label = searching() ? null : pageLabel()
  if (label === null) return []
  return [
    {
      icon: 'x',
      label: ['Remove from ', userText(label)],
      run: () => void removeFromPage(sparks.map((spark) => spark.id)),
      disabled: !sparks.some((spark) => hasLabel(spark.labels, label))
    }
  ]
}

function previewEntries(sparks: readonly Spark[]): (MenuEntry & { label: string })[] {
  const previews = sparks.length === 1 ? 'preview' : 'previews'
  return [
    { icon: 'sync', label: `Refresh ${previews}`, run: () => void refreshPreviews(sparks) },
    { icon: 'image-off', label: `Clear ${previews}`, run: () => void clearPreviews(sparks), disabled: !sparks.some((spark) => spark.thumb) }
  ]
}

function oneSparkMenu(spark: Spark): MenuEntry[] {
  const open = {
    icon: 'open',
    label: 'Open in new tab',
    run: () => {
      openUrl(spark.url, true)
    }
  }
  const copy = { icon: 'copy', label: 'Copy URL', run: () => void copyUrl(spark) }
  if (narrow.matches) return [open, copy]
  const labels = {
    icon: 'tag',
    label: 'Edit labels',
    run: () => void openLabelModal([spark.id])
  }
  const fromThis = { icon: 'plus', label: 'Add view', run: () => void newViewFrom(spark) }
  return [
    open,
    { icon: 'edit', label: 'Edit spark', run: () => void openSparkModal(spark) },
    labels,
    fromThis,
    ...previewEntries([spark]),
    copy,
    ...removeEntry([spark]),
    deleteEntry(nothingElse({ sparks: [spark.id] }))
  ]
}

// Everything here acts on all marked sparks.
function markedMenu(sparks: readonly Spark[]): MenuEntry[] {
  const open = openAllEntry(sparks)
  if (narrow.matches) return [open]
  const [first] = sparks
  return [
    open,
    { icon: 'tag', label: 'Edit labels', run: () => void openLabelModal() },
    ...(first ? [{ icon: 'plus', label: 'Add view', run: () => void newViewFrom(first) }] : []),
    ...previewEntries(sparks),
    ...removeEntry(sparks),
    deleteEntry(nothingElse({ sparks: sparks.map((spark) => spark.id) }))
  ]
}

// As with sparks. Built-in views can't be marked: their menu leaves the marks alone.
function viewMenu(view: View): MenuEntry[] {
  if (isMarkedRow(view) && isMixedMarked()) return mixedMenu()
  if (editing && view.kind === 'normal' && !isMarkedRow(view)) changeMarks(asMarks([view]))
  const { own, labels } = listing(store.doc.views)
  const marked = isMarkedRow(view) ? [...own, ...labels].filter(isMarkedRow) : []
  const all = marked.length > 1 ? marked : [view]
  const open = openAllEntry([...new Set(all.flatMap(sparksIn))])
  if (narrow.matches) return [open]
  return [
    open,
    ...(isOwn(view) && all.length === 1 ? [{ icon: 'funnel', label: 'Edit view', run: () => void openRuleModal(view) }] : []),
    ...(isLabelId(view.id) && all.length === 1
      ? [
          {
            icon: 'edit',
            label: 'Edit label',
            run: () => {
              editLabel(view.id)
            }
          }
        ]
      : []),
    ...(all.every((each) => isLabelId(each.id)) ? [{ icon: 'plus', label: 'Add view', run: () => void viewFromLabels(all.map((each) => each.title)) }] : []),
    ...(view.kind === 'normal' ? [deleteEntry(asMarks(all))] : [])
  ]
}

function pageMenu(): MenuEntry[] {
  const view = activeView()
  return [
    { icon: 'plus', label: 'Add spark', run: () => void openSparkModal() },
    {
      icon: 'plus',
      label: side === 'labels' && !searching() ? 'Add label' : 'Add view',
      run: () => {
        if (searching()) void viewFromSearch()
        else startNewGroup([...selection])
      }
    },
    ...(editing && view && isOwn(view) && !searching() ? [{ icon: 'funnel', label: 'Edit view', run: () => void openRuleModal(view) }] : []),
    {
      icon: 'edit',
      label: editing ? 'Done' : 'Edit',
      run: () => {
        setEditing(!editing)
      }
    }
  ]
}

const menu = html('.ContextMenu')

function menuFor(node: Element): MenuEntry[] | null {
  const tile = node.closest('#sparks .Spark[data-id]')
  if (tile instanceof HTMLElement) {
    const spark = sparkById(sparkIdOf(tile))
    return spark ? sparkMenu(spark) : null
  }
  const viewEl = node.closest('.Rail .Group, #sparks .ViewTile')
  if (viewEl instanceof HTMLElement) {
    const view = viewById(viewIdOf(viewEl))
    return view ? viewMenu(view) : null
  }
  return narrow.matches ? null : pageMenu()
}

function openMenu(event: MouseEvent, entries: readonly MenuEntry[]): void {
  event.preventDefault()
  menu.replaceChildren(
    ...entries.map(({ icon: iconName, label, run, disabled = false }) => {
      const entry = el(
        'button',
        { type: 'button', class: 'ContextMenu__item', role: 'menuitem', tabindex: -1 },
        icon(iconName),
        el('span', {}, ...partsOf(label))
      )
      entry.disabled = disabled
      entry.addEventListener('click', () => {
        closeMenu()
        run()
      })
      return entry
    })
  )
  if (menu.hidden) menuOpener = document.activeElement
  menu.hidden = false
  const { width, height } = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(0, Math.min(event.clientX, innerWidth - width - 4))}px`
  menu.style.top = `${Math.max(0, Math.min(event.clientY, innerHeight - height - 4))}px`
  // by key the first entry is lit; with the mouse, only once an arrow is pressed
  const target = event.button === 2 ? menu : (menuItems()[0] ?? menu)
  target.focus({ preventScroll: true })
}

let menuOpener: Element | null = null
const menuItems = (): HTMLButtonElement[] => $$('.ContextMenu__item', HTMLButtonElement, menu).filter((entry) => !entry.disabled)

function closeMenu(): void {
  if (menu.hidden) return
  const hadFocus = menu.contains(document.activeElement)
  menu.hidden = true
  if (hadFocus && menuOpener instanceof HTMLElement) menuOpener.focus({ preventScroll: true })
  menuOpener = null
}

menu.addEventListener('keydown', (event) => {
  const items = menuItems()
  const at = items.findIndex((entry) => entry === document.activeElement)
  const goes: Readonly<Record<string, number>> = { ArrowDown: at + 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1 }
  const next = goes[event.key]
  event.stopPropagation()
  if (next !== undefined) items[(next + items.length) % items.length]?.focus({ preventScroll: true })
  else if (event.key === 'Escape' || event.key === 'Tab') closeMenu()
  else return
  event.preventDefault()
})

document.addEventListener('contextmenu', (event) => {
  const target = targetOf(event)
  // Text fields keep Firefox's own menu (cut, copy, paste), except a view's name not being typed in.
  const naming = target?.closest('.NameInput') && target !== document.activeElement
  if (!target || (!naming && target.closest('input, textarea, select, dialog'))) return
  if (target.closest('.ContextMenu')) {
    event.preventDefault()
    return
  }
  const entries = menuFor(target)
  if (entries) openMenu(event, entries)
})

document.addEventListener('mousedown', (event) => {
  const target = targetOf(event)
  if (!target || !menu.contains(target)) closeMenu()
  // a right click would put the cursor into the name first, and Firefox's own menu would come
  if (event.button === 2 && target?.matches('.NameInput') && target !== document.activeElement) event.preventDefault()
})
document.addEventListener('scroll', closeMenu, true)
window.addEventListener('blur', closeMenu)

// Edit dialog

// What the Labels dialog and the spark dialog have in common; those picked are listed too, known or not.
const labelsToPick = {
  title: 'Labels',
  placeholder: 'Search or add labels',
  plus: ['Add', 'added'],
  minus: ['Remove', 'removed'],
  labels: ({ include }: Search): LabelName[] => {
    const known = knownLabels(store.doc)
    return [...known, ...include.filter((label) => !hasLabel(known, label))].sort(byLabel)
  },
  count: (label: LabelName): string => String(labelCount(label))
} as const
// One that can't be excluded: a click does nothing. views: those it puts the spark into, named in its tooltip.
function plainChip(label: LabelName, views: readonly View[] = []): HTMLElement {
  const named = userText(views.map((view) => view.title).join(', '))
  const note = views.length ? plainText([views.length === 1 ? 'View: ' : 'Views: ', named]) : ''
  return el('span', { class: 'Chip SearchChip', 'data-label': label, style: chipStyle(label), title: note || label }, icon('plus'), el('span', {}, label))
}

const sparkModal = new Modal($('#sparkModal', HTMLDialogElement), 'Edit')
const sparkForm = sparkModal.form
const sparkDrop = html('.Drop', sparkForm)
const titleField = $('[name=title]', HTMLInputElement, sparkForm)
const urlField = $('[name=url]', HTMLInputElement, sparkForm)
const refreshTitleClear = clearable(titleField)
const refreshUrlClear = clearable(urlField)
const fileField = $('[name=file]', HTMLInputElement, sparkForm)
const fieldOf = (input: HTMLInputElement): HTMLElement => {
  const node = input.closest('.Field')
  if (!(node instanceof HTMLElement)) throw new Error('Input outside a field')
  return node
}
const clearThumb = $('[data-action="clear-thumb"]', HTMLButtonElement, sparkForm)
const refreshThumb = $('[data-action="refresh-thumb"]', HTMLButtonElement, sparkForm)
const sparkLabelError = html('#sparkLabelError')
const tooMany = (): boolean => sparkPick.picked.include.length > LIMITS.labelsPerSpark
const sparkPick: LabelPick = new LabelPick(html('#sparkPick'), {
  ...labelsToPick,
  name: 'sparkPick',
  chip: ({ label }, { include }) =>
    plainChip(label, viewsOfLabel(listing(store.doc.views).own, { title: titleField.value, url: urlField.value, labels: include }, label)),
  onChange: () => {
    sparkLabelError.textContent = tooMany() ? `A spark has at most ${LIMITS.labelsPerSpark} labels` : ''
    sparkLabelError.hidden = !tooMany()
  }
})
let draftSrc = ''
// An image dragged from a web page comes as its address: loaded once, on request, then kept.
let draftLink = ''
let capturing = false

function draftHint(): HTMLElement[] {
  if (draftSrc) return []
  const host = draftLink ? hostOf(draftLink) : ''
  if (!host) return [el('div', { class: 'Drop__hint' }, 'Paste or drop a preview')]
  const load = el('button', { type: 'button', class: 'Button' }, el('span', {}, 'Load image from ', userText(host)))
  load.addEventListener('click', () => void loadDraftLink())
  return [el('div', { class: 'Drop__hint' }, load)]
}

// The preview and the clear buttons follow the draft and the fields.
function renderPreview(): void {
  const preview = { title: titleField.value, url: urlField.value }
  sparkDrop.classList.toggle('Drop--empty', !draftSrc)
  sparkDrop.replaceChildren(thumbBox(preview, draftSrc, null), ...draftHint())
  clearThumb.disabled = !draftSrc && !draftLink
  refreshThumb.disabled = capturing || !originOf(normalizeUrl(preview.url))
  refreshTitleClear()
  refreshUrlClear()
}

async function setDraftImage(file: File | undefined): Promise<void> {
  if (!file?.type.startsWith('image/')) return
  if (file.size > LIMITS.imageBytes) {
    notify(`Previews can't be over ${LIMITS.imageBytes / 1024 ** 2} MB`)
    return
  }
  draftLink = ''
  draftSrc = await shrinkImage(await readFile(file))
  renderPreview()
}

// A new preview of the page in the URL field. Access to all sites (what a capture needs) is asked
// for by the click itself, and kept; saved with the spark like any other preview.
async function refreshDraft(): Promise<void> {
  const url = normalizeUrl(urlField.value)
  if (!originOf(url)) return
  if (!(await browser.permissions.request(allSites()).catch(() => false))) {
    notify('Not refreshed: FireDial needs access to the site to take a preview')
    return
  }
  capturing = true
  renderPreview()
  try {
    const src = await capturePage(url, new AbortController())
    if (src) {
      draftLink = ''
      draftSrc = src
    } else notify('No preview could be taken')
  } finally {
    capturing = false
    renderPreview()
  }
}

// Access to the image's site is asked for by the click itself, and kept until the browser closes.
async function loadDraftLink(): Promise<void> {
  const link = draftLink
  const origin = originOf(link)
  if (!origin) return
  const access = siteAccess([origin])
  if (!(await browser.permissions.request(access).catch(() => false))) {
    notify('Not loaded: FireDial needs access to the site')
    return
  }
  try {
    const response = await fetch(link, { credentials: 'omit' })
    const blob = response.ok ? await readImage(response) : null
    if (!blob?.type.startsWith('image/')) {
      notify('Not loaded: no image at that URL')
      return
    }
    const src = await shrinkImage(await blobToDataUrl(blob))
    if (draftLink !== link) return
    draftLink = ''
    draftSrc = src
    renderPreview()
  } catch (error) {
    notify(error instanceof LimitError ? error.message : "Not loaded: the site didn't answer")
  }
}

// label: what a new spark starts with.
async function openSparkModal(spark?: Spark): Promise<void> {
  const label = pageLabel()
  sparkModal.title = spark ? 'Edit spark' : 'Add spark'
  html('#sparkSave', sparkForm).textContent = spark ? 'Save' : 'Add'
  titleField.value = spark?.title ?? ''
  urlField.value = spark?.url ?? ''
  urlBefore = urlField.value
  markTitle(null)
  markUrl(null)
  if (spark) await loadThumbs([spark])
  const srcBefore = spark ? thumbOf(spark) : ''
  draftSrc = srcBefore
  draftLink = ''
  sparkPick.set({ include: spark ? spark.labels : label === null ? [] : [label] })
  renderPreview()

  const closed = sparkModal.open()
  ;(spark ? titleField : urlField).focus()
  if ((await closed) !== 'save') return

  const url = toSparkUrl(normalizeUrl(urlField.value))
  if (!url) return
  const title = toLabel(titleField.value)
  const src = draftSrc
  const newThumb = src && src !== srcBefore ? newThumbId() : null
  const thumb = src === srcBefore ? (spark?.thumb ?? null) : newThumb
  if (newThumb) thumbs.set(newThumb, src)
  const labels = [...sparkPick.picked.include]
  let edited: SparkId | undefined // merging duplicates: this one keeps the name just given
  await change(
    (doc) => {
      const target = doc.sparks.find((item) => item.id === spark?.id)
      if (target) Object.assign(target, { title, url, thumb, labels })
      edited = (target ?? allocSpark(doc, { title, url, thumb, labels })).id
      return undefined
    },
    { ...(newThumb ? { thumbs: { [newThumb]: src } } : {}), keep: () => edited }
  )
  if (document.activeElement === document.body)
    tiles()
      .find((tile) => sparkIdOf(tile) === edited)
      ?.focus({ preventScroll: true })
}

// What can't be saved: the field marked, and why in words under it.
function markField(field: HTMLInputElement, error: HTMLElement, problem: string | null): void {
  fieldOf(field).classList.toggle('Field--invalid', problem !== null)
  field.toggleAttribute('aria-invalid', problem !== null)
  error.hidden = problem === null
  html('span', error).textContent = problem ?? ''
}

let urlBefore = ''
const urlError = html('#sparkUrlError')
const markUrl = (problem: string | null): void => {
  markField(urlField, urlError, problem)
}
const titleError = html('#sparkNameError')
const markTitle = (problem: string | null): void => {
  markField(titleField, titleError, problem)
}
// Without a name a spark is fine.
const titleProblem = (text: string): string | null => (text.trim() ? labelProblem(text) : null)

// No usable name or URL, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
sparkForm.addEventListener('submit', (event) => {
  sparkPick.commit()
  if (tooMany()) {
    event.preventDefault()
    event.stopImmediatePropagation()
    sparkPick.focus()
    return
  }
  const badTitle = titleProblem(titleField.value)
  const badUrl = urlField.value === urlBefore && urlBefore ? null : urlProblem(urlField.value) // one it had can stay
  if (badTitle === null && badUrl === null) return
  event.preventDefault()
  event.stopImmediatePropagation()
  markTitle(badTitle)
  markUrl(badUrl)
  if (badTitle === null) urlField.focus()
  else titleField.focus()
})

// Only title and URL change the preview: redrawing it for other fields makes the image flash.
sparkForm.addEventListener('input', (event) => {
  if (event.target === urlField) markUrl(null)
  if (event.target === titleField) markTitle(null)
  if (event.target === urlField || event.target === titleField) renderPreview()
})

fileField.addEventListener('change', () => {
  void setDraftImage(fileField.files?.[0])
  fileField.value = ''
})

sparkForm.addEventListener('paste', (event) => {
  const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'))
  if (!file) return
  event.preventDefault()
  void setDraftImage(file)
})

// Drop an image file, or an image dragged from a web page (its link).
sparkDrop.addEventListener('dragover', (event) => {
  event.preventDefault()
  event.stopPropagation()
  sparkDrop.classList.add('Drop--over')
})
sparkDrop.addEventListener('dragleave', () => {
  sparkDrop.classList.remove('Drop--over')
})
sparkDrop.addEventListener('drop', (event) => {
  event.preventDefault()
  event.stopPropagation()
  sparkDrop.classList.remove('Drop--over')
  const file = [...(event.dataTransfer?.files ?? [])].find((item) => item.type.startsWith('image/'))
  if (file) {
    void setDraftImage(file)
    return
  }
  const link = event.dataTransfer
    ?.getData('text/uri-list')
    .split('\n')
    .find((line) => line && !line.startsWith('#'))
  if (!link) return
  if (isStoredImage(link.trim())) {
    draftLink = ''
    draftSrc = link.trim()
  } else {
    draftLink = link.trim()
    draftSrc = ''
  }
  renderPreview()
})

// Drag and drop: reorder sparks and views, drop sparks onto a view to add them there too.

// All of it works in edit mode only: elsewhere sparks are just links.

function startDrag(next: Drag): void {
  drag = next
  document.body.classList.add('dragging')
  newGroup.classList.toggle('Skeleton--target', newViewTakes(next))
  sideSwitch.classList.toggle('Side--takes', next.type !== 'view')
  renderBar()
}

// The + makes a view of sparks, of several labels, or of one that has none yet.
function newViewTakes({ type, held }: Drag): boolean {
  if (side === 'labels') return held.sparks.length > 0
  return type !== 'view' && (held.sparks.length > 0 || held.labels.length > 1 || held.labels.some((label) => !viewTitled(store.doc.views, label)))
}

// What's dragged is one, or all that's marked if it is.
const heldSpark = (id: SparkId): Marks => (selection.has(id) ? marks() : nothingElse({ sparks: [id] }))
function heldView(id: ViewId): Marks {
  const view = viewById(id)
  if (view && isMarkedRow(view)) return marks()
  return nothingElse(view && isLabelId(id) ? { labels: [view.title] } : { views: [id] })
}

const DROP_MARKS = ['Spark--drop', 'Spark--twin', 'Spark--dropAfter', 'Group--drop', 'Group--dropBefore', 'Group--dropAfter']

function clearDropMarks(): void {
  for (const node of $$(DROP_MARKS.map((mark) => `.${mark}`).join(', '), Element)) node.classList.remove(...DROP_MARKS)
}

function afterHalf(node: Element, event: MouseEvent, vertical: boolean): boolean {
  const rect = node.getBoundingClientRect()
  return vertical ? event.clientY > rect.top + rect.height / 2 : event.clientX > rect.left + rect.width / 2
}

// As its row in the sidebar.
function dragViewTile(tile: HTMLElement, id: ViewId, event: DragEvent): void {
  startDrag({ type: isLabelId(id) ? 'label' : 'view', held: heldView(id) })
  if (event.dataTransfer) {
    const rect = tile.getBoundingClientRect()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', viewById(id)?.title ?? '')
    event.dataTransfer.setDragImage(tile, event.clientX - rect.left, event.clientY - rect.top)
  }
  requestAnimationFrame(() => {
    if (drag) for (const node of tile.matches('.Spark--selected') ? $$('.ViewTile.Spark--selected', Element) : [tile]) node.classList.add('Spark--dragging')
  })
}

grid.addEventListener('dragstart', (event) => {
  const without = closest(event, '.ViewTile')
  const withoutId = without && editing ? viewIdOf(without) : null
  if (without && withoutId !== null) {
    dragViewTile(without, withoutId, event)
    return
  }
  const tile = closest(event, '.Spark[data-id]')
  const id = tile ? sparkIdOf(tile) : null
  if (!tile || id === null || !editing) {
    event.preventDefault()
    return
  }
  const held = heldSpark(id)
  const ids = new Set(held.sparks)
  startDrag({ type: 'spark', held })
  if (event.dataTransfer) {
    const rect = tile.getBoundingClientRect()
    event.dataTransfer.effectAllowed = 'copyMove'
    event.dataTransfer.setDragImage(tile, event.clientX - rect.left, event.clientY - rect.top)
    // Dropped outside FireDial, on Firefox's toolbar say: the address and the title, not the
    // tile's whole text with its host and labels.
    const dragged = store.doc.sparks.filter((spark) => ids.has(spark.id))
    event.dataTransfer.setData('text/x-moz-url', dragged.map((spark) => `${spark.url}\n${spark.title || hostOf(spark.url)}`).join('\n'))
    event.dataTransfer.setData('text/uri-list', dragged.map((spark) => spark.url).join('\r\n'))
    event.dataTransfer.setData('text/plain', dragged.map((spark) => spark.url).join('\n'))
  }
  requestAnimationFrame(() => {
    for (const node of tiles()) {
      const nodeId = sparkIdOf(node)
      node.classList.toggle('Spark--dragging', drag?.type === 'spark' && nodeId !== null && ids.has(nodeId))
    }
  })
})

grid.addEventListener('dragover', (event) => {
  if (drag?.type !== 'spark' || searching()) return
  const over = closest(event, '.Spark')
  if (!over) return
  const overId = sparkIdOf(over)
  if (overId !== null && drag.held.sparks.includes(overId)) return
  if (isListedId(active)) {
    // labels have no order of their own; a duplicate dropped on its twin becomes one with it
    if (overId === null || !mergeGroups(nothingElse({ sparks: [overId, ...drag.held.sparks] })).some((group) => group[0] === overId)) return
    event.preventDefault()
    clearDropMarks()
    over.classList.add('Spark--twin')
    return
  }
  event.preventDefault()
  const after = overId !== null && afterHalf(over, event, isRows())
  clearDropMarks()
  over.classList.add(after ? 'Spark--dropAfter' : 'Spark--drop')
})

grid.addEventListener('drop', (event) => {
  const over = closest(event, '.Spark')
  if (drag?.type !== 'spark' || !over || searching()) return
  event.preventDefault()
  const { sparks } = drag.held
  const targetId = sparkIdOf(over)
  const after = targetId !== null && afterHalf(over, event, isRows())
  endDrag()
  if (isListedId(active)) {
    if (targetId !== null) void mergeHeldSparks(mergeGroups(nothingElse({ sparks: [targetId, ...sparks] })), 'Merge')
    return
  }
  void reorderSparks(sparks, targetId, after)
})

groupsNav.addEventListener('dragstart', (event) => {
  const viewEl = closest(event, '.Group')
  const id = viewEl ? viewIdOf(viewEl) : null
  if (!viewEl || id === null || closest(event, '.NameInput')) {
    event.preventDefault()
    return
  }
  if (viewById(id)?.kind !== 'normal') {
    event.preventDefault()
    return
  }
  startDrag({ type: isLabelId(id) ? 'label' : 'view', held: heldView(id) })
  dragRow = viewEl
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', viewById(id)?.title ?? '')
    event.dataTransfer.setDragImage(viewEl, 16, viewEl.offsetHeight / 2)
  }
  requestAnimationFrame(() => {
    viewEl.classList.add('Group--dragging')
    if (viewEl.matches('.Group--marked')) for (const row of $$('.Group--marked', Element)) row.classList.add('Group--dragging')
  })
})

// Views are put in order, and so are labels; sparks go into views and labels; a view shows a label
// dropped on it too.
function takesHeld(target: View, { type, held }: Drag): boolean {
  if (target.kind !== 'normal') return false
  if (type === 'view') return !isLabelId(target.id) && !held.views.includes(target.id)
  if (type === 'spark') return true
  if (held.labels.some((name) => sameLabel(name, target.title))) return false
  return isLabelId(target.id) || newIn(target, held.labels).length > 0
}

const putsInOrder = ({ type }: Drag, target: ViewId): boolean => type === 'view' || (type === 'label' && isLabelId(target))

// Which of these labels a drop on the view would change: with Match all one more would show less, so
// there it only takes back what it excludes.
const newIn = ({ rule }: View, labels: readonly LabelName[]): LabelName[] =>
  labels.filter((label) => hasLabel(rule.exclude, label) || (!rule.all && !hasLabel(rule.include, label)))

groupsNav.addEventListener('dragover', (event) => {
  const over = closest(event, '.Group')
  const overId = over ? viewIdOf(over) : null
  if (!drag || !over || overId === null) return
  const target = viewById(overId)
  if (!target || !takesHeld(target, drag)) {
    clearDropMarks()
    return
  }
  event.preventDefault()
  clearDropMarks()
  if (!putsInOrder(drag, overId)) over.classList.add('Group--drop')
  else over.classList.add(afterHalf(over, event, true) ? 'Group--dropAfter' : 'Group--dropBefore')
})

groupsNav.addEventListener('dragleave', (event) => {
  if (!(event.relatedTarget instanceof Node) || !groupsNav.contains(event.relatedTarget)) clearDropMarks()
})

groupsNav.addEventListener('drop', (event) => {
  const over = closest(event, '.Group')
  const target = over ? viewIdOf(over) : null
  if (!drag || !over || target === null) return
  event.preventDefault()
  const current = drag
  const after = afterHalf(over, event, true)
  const onto = viewById(target)
  endDrag()
  if (!onto || !takesHeld(onto, current)) return
  if (current.type === 'label') {
    if (isLabelId(target)) void reorderLabels(current.held.labels, onto.title, after)
    else void includeIn(target, current.held.labels)
    return
  }
  if (current.type === 'spark') {
    clearMarks()
    void addSparksTo(current.held.sparks, target)
  } else {
    void reorderViews(current.held.views, target, after)
  }
})

function endDrag(): void {
  drag = null
  dragRow = null
  clearTimeout(rest)
  rest = 0
  if (lent) {
    side = lent
    lent = null
    setTimeout(renderViews) // once the browser is done with the drag: it still needs the row held
  }
  clearDropMarks()
  document.body.classList.remove('dragging')
  newGroup.classList.remove('Skeleton--target')
  sideSwitch.classList.remove('Side--takes')
  overSide(null)
  for (const button of $$('.BarButton--over', Element)) button.classList.remove('BarButton--over')
  renderBar()
  for (const node of $$('.Spark--dragging, .Group--dragging', Element)) {
    node.classList.remove('Spark--dragging', 'Group--dragging')
  }
}

document.addEventListener('dragend', endDrag)

// Sparks dropped on the + get a view or a label of their own: only its name is missing.

newGroup.addEventListener('dragover', (event) => {
  if (!drag || !newViewTakes(drag)) return
  event.preventDefault()
  newGroup.classList.add('Group--drop')
})

newGroup.addEventListener('dragleave', clearDropMarks)

newGroup.addEventListener('drop', (event) => {
  if (!drag || !newViewTakes(drag)) return
  event.preventDefault()
  const { sparks, labels } = drag.held
  const isLabels = drag.type === 'label'
  if (!isLabels) startNewGroup(sparks)
  if (lent) {
    const gone = side === 'labels' ? markedViews : markedLabels
    gone.clear()
    lent = null // the list lent stays open: it shows what's made
    sidedFor = active
    rememberView()
    setTimeout(renderViews)
  }
  endDrag()
  if (isLabels) void viewFromLabels(labels)
})

// A button of the row at the bottom: armed when a click would do something, else the click says what
// to do first.
interface BarPart {
  button: HTMLButtonElement
  isArmed: () => boolean
  run: (held: Marks) => Promise<void> // with what's marked, or dropped on it
  hint: () => string
  takes?: (held: Marks) => boolean // whether it takes what's dragged
  held?: () => Marks // what a click acts on, if not just what's marked
}

const barStart = html('#barStart')
const markedSparks = (): Spark[] => store.doc.sparks.filter((spark) => selection.has(spark.id))
const anySpark = (): boolean => selection.size > 0
// Marked with views or labels, sparks can only be deleted.
const sparksAlone = (): boolean => anySpark() && !isMixedMarked()

const bar = {
  trash: {
    button: $('#trash', HTMLButtonElement),
    isArmed: () => markCount() > 0 || openOwn() !== undefined,
    held: deleteHeld,
    run: deleteItems,
    hint: () =>
      isOnEntry('empty')
        ? 'Select views or labels to delete them'
        : side === 'labels'
          ? 'Select sparks or labels to delete them'
          : 'Select sparks or views to delete them',
    takes: ({ sparks, views, labels }) => sparks.length > 0 || labels.length > 0 || ownViews().some((view) => views.includes(view.id))
  },
  merge: {
    button: $('#merge', HTMLButtonElement),
    isArmed: () => canMerge(marks()),
    run: merge,
    hint: () =>
      isOnEntry('duplicates')
        ? 'Select multiple sparks in a group to merge them'
        : selection.size && !markedViews.size && !markedLabels.size
          ? 'Merge sparks in Duplicates'
          : side === 'labels'
            ? 'Select multiple labels to merge them'
            : 'Select multiple views to merge them',
    takes: canMerge
  },
  'label-bulk': {
    button: $('#labelBulk', HTMLButtonElement),
    isArmed: sparksAlone,
    run: () => openLabelModal(),
    hint: () => 'Select sparks to edit their labels'
  },
  'preview-bulk': {
    button: $('#previewBulk', HTMLButtonElement),
    isArmed: sparksAlone,
    run: () => {
      previewMenu.toggle()
      return Promise.resolve()
    },
    hint: () => 'Select sparks to refresh or clear their previews'
  },
  'remove-from-view': {
    button: $('#removeFromView', HTMLButtonElement),
    isArmed: () => {
      const label = pageLabel()
      return label !== null && !isMixedMarked() && markedSparks().some((spark) => spark.labels.some((each) => sameLabel(each, label)))
    },
    run: ({ sparks }) => removeFromPage(sparks),
    hint: () => (sparksAlone() ? 'The filter shows the selected sparks' : 'Select sparks to remove them')
  }
} satisfies Record<string, BarPart> // by data-action

const previewMenu = new ButtonMenu(html('#previewMenu'), bar['preview-bulk'].button, () =>
  previewEntries(markedSparks()).map((entry) => ({ ...entry, name: entry.label, label: entry.label.split(' ')[0] ?? '', isOff: entry.disabled ?? false }))
)

// What a built-in entry has for marked sparks, besides Delete. Every other page has all of it.
const ENTRY_BAR: Readonly<Record<EntryKind, readonly BarPart[]>> = {
  duplicates: [bar.merge],
  empty: [],
  offline: [],
  unlabeled: [bar['label-bulk']]
}

// Beside a wide sidebar the icons take two lines: the page keeps clear of both.
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--bars', `${Math.max(barStart.offsetHeight, 40) + 20}px`)
}).observe(barStart)

function press({ isArmed, run, hint, held = marks }: BarPart): void {
  if (isArmed()) {
    void run(held())
    return
  }
  const text = hint()
  dropHints(text)
  notify(text)
  markHint()
}

// Delete, Merge and Add view take what's dragged there; Merge only what it can make one.
function takesDrops({ button, run, takes }: Required<Pick<BarPart, 'button' | 'run' | 'takes'>>): void {
  button.addEventListener('dragover', (event) => {
    if (!drag || !takes(drag.held)) return
    event.preventDefault()
    button.classList.add('BarButton--over')
  })
  button.addEventListener('dragleave', (event) => {
    if (!(event.relatedTarget instanceof Node) || !button.contains(event.relatedTarget)) button.classList.remove('BarButton--over')
  })
  button.addEventListener('drop', (event) => {
    if (!drag || !takes(drag.held)) return
    event.preventDefault()
    const { held } = drag
    endDrag()
    button.classList.add('BarButton--gulp')
    void run(held)
  })
  button.addEventListener('animationend', () => {
    button.classList.remove('BarButton--gulp')
  })
}

takesDrops(bar.trash)
takesDrops({
  button: $('#viewFilter', HTMLButtonElement),
  takes: addViewTakes,
  run: ({ sparks, labels }) => {
    if (searching()) clearSearch(false)
    return viewFromLabels(labels, sparks)
  }
})
takesDrops(bar.merge)

// Edit mode: drag a box to select sparks and views of the user's own (Shift adds to it). It starts on empty space,
// or on a view: there it waits for the mouse to move, because a click shows the view.

const main = html('#main')

function startBox(event: PointerEvent): void {
  closeMenu()
  const before = marks()
  const added = event.shiftKey ? before : nothingElse({})
  const paint = (touches: (node: Element) => boolean): void => {
    const sparks = tiles()
      .filter(touches)
      .flatMap((tile) => sparkIdOf(tile) ?? [])
    const views = viewRows()
      .filter(touches)
      .map((row) => viewById(viewIdOf(row)))
      .filter((view) => view?.kind === 'normal')
      .filter((view) => view !== undefined)
    setMarks({
      sparks: [...added.sparks, ...sparks],
      views: [...added.views, ...views.filter((view) => !isLabelId(view.id)).map((view) => view.id)],
      labels: [...added.labels, ...views.filter((view) => isLabelId(view.id)).map((view) => view.title)]
    })
  }
  drawBox(event, paint, (isKept) => {
    if (isKept) selectionTrail.record(before, marks())
    else setMarks(before)
    renderHistory()
  })
}

main.addEventListener('pointerdown', (event) => {
  if (!editing || event.button !== 0 || closest(event, '.Spark')) return
  event.preventDefault()
  startBox(event)
  if (!event.shiftKey) clearMarks()
})

// Above the sparks too: the space around the search and the sort, not their controls.
html('.Top').addEventListener('pointerdown', (event) => {
  if (!editing || event.button !== 0 || closest(event, 'input, button, label, a, [role], .Suggest')) return
  event.preventDefault()
  startBox(event)
  if (!event.shiftKey) clearMarks()
})

html('.Rail').addEventListener('pointerdown', (event) => {
  if (!editing || event.button !== 0 || closest(event, '.Handle, .NameInput, .NewGroup, .NewGroupInput, .Side')) return
  startBox(event)
})

// Clicks and keyboard

const actions: Readonly<Record<string, (event: Event) => void>> = {
  ...Object.fromEntries(
    Object.entries<BarPart>(bar).map(([action, part]) => [
      action,
      () => {
        press(part)
      }
    ])
  ),
  undo: () => void undo(),
  redo: () => void redo(),
  'toggle-edit': () => {
    setEditing(!editing)
  },
  'new-group': () => {
    if (searching()) void viewFromSearch()
    else startNewGroup([...selection])
  },
  'cancel-refresh': () => {
    refreshing?.abort()
  },
  'import-bookmarks': () => void importBookmarks(),
  export: () => void exportData(),
  import: () => void askImport(),
  upload: () => {
    fileField.click()
  },
  'refresh-thumb': () => void refreshDraft(),
  'clear-thumb': () => {
    draftSrc = ''
    draftLink = ''
    renderPreview()
  },
  about: () => {
    openAbout()
  },
  'ask-delete-everything': () => void askThen(acrossBrowsers(DELETE_EVERYTHING), deleteEverything),
  'ask-reset-settings': () => void askThen(acrossBrowsers(RESET_SETTINGS), resetSettings),
  'allow-sites': () => void askIconAccess().then(showSiteAccess),
  'ask-start-over': () => void askThen(acrossBrowsers(START_OVER), startOver),
  'load-examples': () => void loadExamples(false),
  'filter-view': () => {
    const view = activeView()
    const does = entryAction()
    if (does) does.run()
    else if (addsView()) addView()
    else if (view) void openRuleModal(view)
  },
  reload: () => {
    location.reload()
  }
}

document.addEventListener('click', (event) => {
  const action = closest(event, '[data-action]')?.dataset['action']
  const run = action ? actions[action] : undefined
  if (run) {
    run(event)
    return
  }

  const setting = closest(event, '[data-setting] > button')
  const name = setting?.parentElement?.dataset['setting']
  const value = setting?.dataset['value']
  if (name === 'duplicates' && value === 'merge' && !store.doc.prefs.mergeDuplicates) {
    void startMerging()
    return
  }
  if (name && value) {
    if (name === 'color') honeycombPanel.hidden = value !== 'custom' || !honeycombPanel.hidden
    const icons = name === 'previews' && value === 'icon'
    const access = icons ? askIconAccess() : Promise.resolve(false) // only the click itself may ask
    void changePrefs((prefs) => {
      applySetting(prefs, name, value)
    })
      .then(() => access)
      .then(() => (icons ? findIcons(store.doc.sparks, 'all') : undefined))
    return
  }

  const cell = closest(event, '.Hex')?.dataset['hex']
  if (cell) {
    setCustomColor(cell)
    return
  }

  const chip = closest(event, '#sparks .Chip')?.dataset['label']
  const chipLabel = chip === undefined ? undefined : knownLabels(store.doc).find((each) => sameLabel(each, chip))
  if (chipLabel) {
    event.preventDefault()
    const chipView = viewTitled(store.doc.views, chipLabel)
    if (chipView && isListed(chipView.id)) openView(chipView.id)
    else pickLabel(chipLabel)
    return
  }

  const add = closest(event, '#sparks .AddSpark')
  if (add) {
    openAddTile(add)
    return
  }

  const tile = closest(event, '#sparks .Spark[data-id]')
  if (tile) {
    const spark = sparkById(sparkIdOf(tile))
    if (!spark) return
    if (closest(event, '.EditSpark')) {
      event.preventDefault()
      void openSparkModal(spark)
    } else if (editing) {
      event.preventDefault()
      toggleTile(tile, event.shiftKey)
    } else if (isBlocked(spark.url)) {
      event.preventDefault()
      void copyBlocked(spark.url)
    }
    return // the link opens the spark
  }

  const without = closest(event, '#sparks .ViewTile')
  const emptyView = without ? viewById(viewIdOf(without)) : undefined
  if (emptyView) {
    if (editing) toggleViewTile(emptyView, event.shiftKey)
    else openView(emptyView.id)
    return
  }

  const viewEl = closest(event, '.Rail .Group')
  const view = viewEl ? viewById(viewIdOf(viewEl)) : undefined
  if (view && (!closest(event, '.NameInput') || marksView(event))) clickView(view, event)
})

// A click on the open view's name edits it, unless it marks the view.
const marksView = (event: MouseEvent): boolean => editing && withMarkKey(event) && closest(event, '#groups .NameInput') !== document.activeElement
document.addEventListener('mousedown', (event) => {
  if (closest(event, '#groups .NameInput') && marksView(event)) event.preventDefault()
})

// A middle click on a view opens all its sparks, like a middle click on a spark opens that one.
document.addEventListener('mousedown', (event) => {
  if (event.button === 1 && closest(event, '.Rail .Group')) event.preventDefault() // no autoscroll
})

document.addEventListener('auxclick', (event) => {
  if (event.button !== 1) return
  const viewEl = closest(event, '.Rail .Group')
  if (viewEl) {
    event.preventDefault()
    const view = viewById(viewIdOf(viewEl))
    if (view && !closest(event, '.NameInput')) void openAll(view)
    return
  }
  const tile = closest(event, '#sparks .Spark[data-id]')
  if (!tile) return
  const url = sparkById(sparkIdOf(tile))?.url ?? ''
  if (!isBlocked(url)) return // the link opens it, in Edit too
  event.preventDefault()
  void copyBlocked(url)
})

// The nearest in the next row that way: rows end early where a group does.
function tileBeside(all: readonly HTMLElement[], tile: HTMLElement, way: 'down' | 'up'): HTMLElement | undefined {
  const from = tile.getBoundingClientRect()
  const places = all.map((each) => ({ each, box: each.getBoundingClientRect() }))
  const ahead = places.filter(({ box }) => (way === 'down' ? box.top >= from.bottom : box.bottom <= from.top))
  const next = way === 'down' ? ahead[0] : ahead.at(-1)
  const row = ahead.filter(({ box }) => next && box.top < next.box.bottom && box.bottom > next.box.top)
  return row.toSorted((a, b) => Math.abs(a.box.left - from.left) - Math.abs(b.box.left - from.left))[0]?.each
}

const ARROW_STEPS: Readonly<Record<string, number | 'down' | 'up'>> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'down', ArrowUp: 'up' }

document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || isTyping()) return

  const key = event.key.toLowerCase()
  const mod = event.ctrlKey || event.metaKey
  if (event.key === 'Escape' && !menu.hidden) {
    closeMenu()
    return
  }
  if (event.key === 'Escape') {
    if (markCount()) changeMarks({})
    else if (searching()) clearSearch()
    else if (editing) setEditing(false)
    return
  }
  // Undo everywhere: dropping sparks on a view or an import changes things outside Edit too.
  if (mod && (key === 'z' || key === 'y') && !narrow.matches) {
    event.preventDefault()
    void (key === 'y' || event.shiftKey ? redo() : undo())
    return
  }
  if (mod && key === 'a' && editing) {
    event.preventDefault()
    const { views, labels } = asMarks(tiledViews())
    markAlso({
      sparks: [...selection, ...visibleSparks().map((spark) => spark.id)],
      views: [...markedViews, ...views],
      labels: [...markedLabels, ...labels]
    })
    return
  }

  const focused = document.activeElement
  const viewEl = focused?.closest('.Rail .Group')
  if (viewEl instanceof HTMLElement && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    const id = viewIdOf(viewEl)
    const row = viewById(id)
    if (editing && row?.kind === 'normal' && (event.key === ' ' || mod)) {
      toggleRow(row)
      return
    }
    if (id !== null && editing && id === active) focusViewName(id)
    else if (id !== null) openView(id)
    return
  }
  if (focused instanceof HTMLElement && focused.matches('.AddSpark') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    openAddTile(focused)
    return
  }

  // Held down, it deletes once: not the next view or label too.
  if (event.key === 'Delete' && editing && !event.repeat) {
    event.preventDefault()
    press(bar.trash)
    return
  }

  const tile = focused?.closest('#sparks .Spark')
  // Enter on a link clicks it; a spark without href (see sparkTile) gets that click here. In Edit
  // Space marks too, as in the sidebar. On a view or label in Empty it's a button's key.
  const isSpace = event.key === ' ' && !mod && (editing || tile?.matches('.ViewTile'))
  if ((isSpace || (event.key === 'Enter' && !tile?.hasAttribute('href'))) && tile instanceof HTMLElement && tile === focused) {
    event.preventDefault()
    tile.click()
    return
  }
  const plain = !mod && !event.altKey && !event.shiftKey
  if (plain && !narrow.matches && event.key === 'F2' && tile instanceof HTMLElement) {
    const focusedSpark = sparkById(sparkIdOf(tile))
    if (!focusedSpark) return
    event.preventDefault()
    void openSparkModal(focusedSpark)
    return
  }
  const step = ARROW_STEPS[event.key]
  if (tile instanceof HTMLElement && step !== undefined) {
    event.preventDefault()
    const all = $$('#sparks .Spark', HTMLElement)
    if (typeof step === 'number') {
      const index = all.indexOf(tile) + step
      if (index < 0) searchInput.focus()
      else all[Math.min(index, all.length - 1)]?.focus()
    } else (tileBeside(all, tile, step) ?? (step === 'up' ? searchInput : all.at(-1)))?.focus()
  } else if (event.key === '/' && !mod) {
    event.preventDefault()
    searchInput.focus()
  }
})

// Other tabs and the background change the store too. Tabs follow along, except while hidden
// or while the user is typing here: then the change waits so it doesn't take the input away.

async function followStore(): Promise<void> {
  if (document.hidden || isTyping()) {
    stale = true
    return
  }
  stale = false
  await clickDone() // a click under way means what it's on now
  if (await store.refresh()) await afterChange()
}

document.addEventListener('visibilitychange', () => {
  if (stale) void followStore()
})
document.addEventListener('focusout', () => {
  if (stale) setTimeout(() => void followStore(), 0)
})

function openAbout(): void {
  html('#aboutVersion').textContent = `FireDial ${browser.runtime.getManifest().version}`
  void aboutModal.open()
}

// In words, not colours: whether FireDial may reach the sites, for their icons and previews. The
// button says it, as its verb's result once given.
async function showSiteAccess(): Promise<void> {
  const allowed = await browser.permissions.contains(allSites()).catch(() => false)
  const button = $('#allowSites', HTMLButtonElement)
  button.textContent = allowed ? 'Site access allowed' : 'Allow site access'
  button.disabled = allowed
}
browser.permissions.onAdded.addListener(() => void showSiteAccess())
browser.permissions.onRemoved.addListener(() => void showSiteAccess())

const aboutModal = new Modal($('#aboutModal', HTMLDialogElement), 'About FireDial')
html('.Modal__title', aboutModal.dialog).replaceChildren($('.Logo', SVGElement).cloneNode(true))
html('.Modal__body', aboutModal.dialog).tabIndex = 0 // it has nothing to focus, so keys couldn't scroll it
const confirm = new Confirm()

// The browser's bookmarks, once: read only, into labels and views; then each site's icon, which is
// what the access to all sites is for. It is kept once given.

const ICON_SIZE = 96 // px at most: under SMALL_IMAGE, so it shows as an icon

// Access to all sites is asked for only with something to import, by the Import button itself.
// fromWelcome: its question as tall as the welcome it takes the place of.
// What an import of the browser's bookmarks will do, in words.
function importText(plan: ImportPlan): string {
  const known = plan.known ? `${plan.known} ${plan.known === 1 ? 'is' : 'are'} in FireDial already` : ''
  const labels = plan.labeled.length ? `${plural(plan.labeled.length, 'spark')} there get${plan.labeled.length === 1 ? 's' : ''} their folders as labels` : ''
  if (!plan.sparks.length) return `${[known, labels].filter(Boolean).join('; ')}.`
  const rest = [known, labels].filter(Boolean).join('; ')
  return `Import ${plural(plan.sparks.length, 'bookmark')} from ${plural(plan.folders, 'folder')}${rest ? ` (${rest})` : ''}.`
}

async function importBookmarks(fromWelcome = false): Promise<void> {
  const [root] = await browser.bookmarks.getTree()
  const { bookmarkMap } = await browserKeyValue.get('bookmarkMap')
  const plan = root ? planImport(root, store.doc, parseMap(bookmarkMap).root, thisBrowser.bookmarks, store.doc.prefs.mergeDuplicates) : null
  if (!plan?.sparks.length && !plan?.labeled.length) {
    notify(plan?.known ? 'Nothing new to import' : 'No bookmarks to import')
    return
  }
  let access: Promise<boolean> = Promise.resolve(false)
  const asked = confirm.ask(
    {
      title: 'Import bookmarks',
      text: `${importText(plan)} Folders become labels; top folders also become views. The browser's bookmarks stay as they are.`,
      button: 'Import',
      plain: true // Undo takes it back
    },
    () => {
      access = browser.permissions.request(allSites()).catch(() => false)
    }
  )
  if (fromWelcome) asTallAsWelcome(confirm.form)
  const sure = await asked
  confirm.form.style.minHeight = ''
  if (!sure) return
  // Without site access, the sparks come in all the same, with the icons the browser has.
  await access
  const added = new Set<SparkId>()
  let labeled = 0
  await change((doc) => {
    for (const title of plan.views) if (!viewTitled(doc.views, title)) allocView(doc, title)
    for (const spark of plan.sparks) added.add(allocSpark(doc, { ...spark, thumb: null }).id)
    for (const { url, labels } of plan.labeled) {
      const known = findByAddress(doc.sparks, url)
      try {
        if (known) labeled += addLabels([known], labels)
      } catch (error) {
        if (!(error instanceof LimitError)) throw error // a spark with all the labels it can hold keeps them
      }
    }
    return undefined
  })
  const parts = [
    added.size ? `Imported ${plural(added.size, 'bookmark')}` : '',
    added.size && plan.views.length ? plural(plan.views.length, 'new view') : '',
    labeled ? `${added.size ? 'labeled' : 'Labeled'} ${plural(labeled, 'spark')}` : ''
  ].filter(Boolean)
  if (parts.length) notify(parts.join(', '))
  await findIcons(
    store.doc.sparks.filter((spark) => added.has(spark.id)),
    'all'
  )
}

// An answer as a small PNG, if it's an image at all. Through an <img>, which reads ICO and SVG too.
async function iconImage(response: Response): Promise<string | null> {
  const blob = await readImage(response)
  if (!blob.type.startsWith('image/')) return null
  const url = URL.createObjectURL(blob)
  try {
    const img = el('img', { src: url, alt: '' })
    await img.decode()
    const width = img.naturalWidth || ICON_SIZE
    const height = img.naturalHeight || ICON_SIZE
    const scale = Math.min(1, ICON_SIZE / Math.max(width, height))
    const canvas = el('canvas', { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) })
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

const originsOf = (sparks: readonly Spark[]): string[] => [...new Set(sparks.map((spark) => originOf(spark.url)).filter((origin) => origin !== null))]

// The browser's copy of a site's icon. For a site it has no icon of, Chrome gives its own globe,
// which isn't the site's icon.
let globe: Promise<string> | null = null
async function browserIcon(url: string): Promise<string> {
  globe ??= thisBrowser.iconOf('https://example.invalid/')
  const icon = await thisBrowser.iconOf(url)
  return isStoredImage(icon) && icon !== (await globe) ? icon : ''
}

// Sparks without a preview show their site's icon. Known ones show at once; the others are looked
// for meanwhile (the browser's own copy first, then the site, if allowed) and show once found.
const siteIcons = new SiteIcons(browserKeyValue)
const lookingFor = new Set<string>()

// With Previews set to Icon, every spark shows its site's icon.
const wantsIcon = (spark: Spark): boolean => !spark.thumb || store.doc.prefs.showIcons || isRows()

function iconOf(spark: Spark): string {
  const origin = wantsIcon(spark) ? originOf(spark.url) : null
  return origin ? siteIcons.get(origin) : ''
}

// The sites to look for: those never looked for, or found without an icon a while ago ('due'); all
// without an icon ('all': site access was just allowed, say); or all without one, in the browser's
// copies only ('browser': cheap, for sites just visited). With site access, a small icon the site
// itself wasn't asked for is looked for too: the browser's copies are small (Chrome's are 32 px).
// Found icons show as they come in; a look at the sites themselves shows its progress.
async function findIcons(sparks: readonly Spark[], which: 'due' | 'all' | 'browser' = 'due'): Promise<void> {
  const pages = new Map<string, string>() // a page of each site, for the browser's copy
  for (const spark of sparks) {
    const origin = wantsIcon(spark) ? originOf(spark.url) : null
    if (origin && !pages.has(origin)) pages.set(origin, spark.url)
  }
  const origins = [...pages.keys()]
  await siteIcons.load(origins)
  const access = which !== 'browser' && (await browser.permissions.contains(allSites()).catch(() => false))
  const looked = which === 'due' ? siteIcons.due(origins) : origins.filter((origin) => !siteIcons.get(origin))
  const due = [...new Set([...looked, ...(access ? siteIcons.upgradable(origins) : [])])].filter((origin) => !lookingFor.has(origin))
  if (!due.length || (which === 'browser' && !thisBrowser.keepsIcons)) return
  for (const origin of due) lookingFor.add(origin)
  const found = new Map<string, string>()
  try {
    const fromBrowser = await Promise.all(due.map(async (origin) => [origin, await browserIcon(pages.get(origin) ?? origin)] as const))
    for (const [origin, icon] of fromBrowser) if (icon) found.set(origin, icon)
    await keepIcons(found) // the others stay as they were, for now
    if (which === 'browser') return
    const current = (origin: string): string => found.get(origin) || siteIcons.get(origin)
    const rest = due.filter((origin) => (!current(origin) || isSmallIcon(current(origin))) && !thisBrowser.closedSites.has(origin))
    // A site's icon replaces a smaller one only.
    const bigger = (origin: string, src: string): boolean => (iconWidth(src) ?? Infinity) > (iconWidth(current(origin)) ?? 0)
    if (rest.length && access) {
      // Shown in batches, not one by one: each one shown draws the sparks anew.
      let batch = new Map<string, string>()
      const show = (): Promise<void> => {
        const shown = batch
        batch = new Map()
        return keepIcons(shown)
      }
      const timer = setInterval(() => void show(), ICON_BATCH)
      showIconCard(0, rest.length)
      const fromSites = await loadIcons(rest, iconImage, {
        onDone: (done) => {
          showIconCard(done, rest.length)
        },
        onIcon: (origin, src) => {
          if (bigger(origin, src)) batch.set(origin, src)
        }
      }).finally(() => {
        clearInterval(timer)
      })
      await show()
      for (const [origin, src] of fromSites) if (bigger(origin, src)) found.set(origin, src)
    }
    // The ones without an icon: not asked again for a while; the sites asked: not again for a bigger one.
    await siteIcons.save(due, found, new Set(access ? rest : []))
  } finally {
    for (const origin of due) lookingFor.delete(origin)
    iconCard.hidden = true
    // Icons found go to Drive too, so other browsers have them.
    if (found.size && isSyncing()) void browser.runtime.sendMessage({ sync: 'now' }).catch(() => undefined)
  }
}

const ICON_BATCH = 300 // ms of found icons shown together

// Icons found: kept and shown. Nothing found draws nothing.
async function keepIcons(found: ReadonlyMap<string, string>): Promise<void> {
  if (!found.size) return
  await siteIcons.save([...found.keys()], found)
  await renderSparks()
}

// Icons the browser has no copy of come from the sites, which takes access to them. Asked for by the
// click that makes sparks show icons; once granted, the browser asks no more.
function askIconAccess(): Promise<boolean> {
  return browser.permissions.request(allSites()).catch(() => false)
}
// The notifications go above the cards of work going on.
new ResizeObserver(([entry]) => {
  const height = entry?.target.getBoundingClientRect().height ?? 0
  document.documentElement.style.setProperty('--firedial-cards', height ? `${height + 8}px` : '0px')
}).observe(html('#cards'))

const iconCard = html('#iconCard')
const iconBar = $('#iconBar', HTMLProgressElement)

function showIconCard(done: number, total: number): void {
  html('#iconCardText').textContent = percent('Finding icons', done, total)
  iconBar.value = done / total
  iconCard.hidden = false
}

// Check: every spark's URL, to find the offline ones. Results show as they come in;
// the end says how many are offline, unless they're shown.
const checkCard = html('#checkCard')
const checkBar = $('#checkBar', HTMLProgressElement)

async function checkOffline(): Promise<void> {
  if (checking) {
    checking.abort()
    return
  }
  if (!(await askIconAccess())) {
    notify('Not checked: FireDial needs access to the sites')
    return
  }
  const urls = [...new Set(store.doc.sparks.map((spark) => spark.url))].filter((url) => {
    const origin = originOf(url)
    return isCheckable(url) && origin !== null && !thisBrowser.closedSites.has(origin)
  })
  checking = new AbortController()
  const { signal } = checking
  renderBar()
  let batch = new Map<string, boolean>()
  const show = async (): Promise<void> => {
    const shown = batch
    if (!shown.size) return
    batch = new Map()
    await checks.save(shown)
    await refreshOffline()
  }
  const timer = setInterval(() => void show(), ICON_BATCH)
  try {
    showCheckCard(0, urls.length)
    const { found, connected } = await checkAll(urls, {
      check: (url) => checkUrl(url, { signal }), // cancelled, the rest is unknown: a first failure doesn't count
      onDone: showCheckCard,
      onFound: (url, offline) => batch.set(url, offline)
    })
    clearInterval(timer)
    batch = found
    await show()
    const count = store.doc.sparks.filter((spark) => offline.urls.has(spark.url)).length
    if (signal.aborted) return
    if (urls.length && !connected) notify('No connection')
    else if (!isOnEntry('offline')) notify(count ? plural(count, 'offline spark') : 'No offline sparks')
    if (isSyncing()) void browser.runtime.sendMessage({ sync: 'now' }).catch(() => undefined)
  } finally {
    clearInterval(timer)
    checking = null
    checkCard.hidden = true
    renderBar()
  }
}

function showCheckCard(done: number, total: number): void {
  html('#checkCardText').textContent = percent('Checking sparks', done, total)
  checkBar.value = total ? done / total : 0
  checkCard.hidden = false
}

// Checks another tab made, or sync brought: read again.
browserKeyValue.onChanged((keys) => {
  const urls = [...keys].map(urlOfKey).filter((url) => url !== null)
  if (!urls.length) return
  checks.forget(urls)
  void refreshOffline()
})

// Back from another tab: sites visited meanwhile may be in the browser's copies now.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void findIcons(store.doc.sparks, 'browser')
})

// Site access just allowed: the sites found without an icon may have one after all.
browser.permissions.onAdded.addListener(() => void findIcons(store.doc.sparks, 'all'))

// Icons another tab found. This tab's own are known already, and a site without one changes nothing.
browserKeyValue.onChanged((keys) => {
  const origins = [...keys].map(originOfKey).filter((origin) => origin !== null)
  if (!origins.length) return
  const before = origins.map((origin) => siteIcons.get(origin))
  siteIcons.forget(origins)
  void siteIcons.load(origins).then(() => (origins.some((origin, index) => siteIcons.get(origin) !== before[index]) ? renderSparks() : undefined))
})

// Previews, taken again: each page opens in a tab of its own, is captured once it has loaded, and
// the tab closes; FireDial's tab comes back. A page that can't be captured keeps what it had.

const PAGE_WAIT = 6000 // ms at most for a page to load; then it is captured as it is
const PAGE_SETTLE = 600 // ms after loading, for late images and fonts

// Once the tab has loaded, after PAGE_WAIT, or on a cancel. Until the site answers, the tab is an
// empty page that counts as loaded.
function tabLoaded(tabId: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      browser.tabs.onUpdated.removeListener(listen)
      signal.removeEventListener('abort', done)
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', done)
    const look = (tab: browser.tabs.Tab): void => {
      if (tab.status === 'complete' && isCheckable(tab.url ?? '')) done()
    }
    const listen = (id: number, _: browser.tabs._OnUpdatedChangeInfo, tab: browser.tabs.Tab): void => {
      if (id === tabId) look(tab)
    }
    const timer = setTimeout(done, PAGE_WAIT)
    browser.tabs.onUpdated.addListener(listen)
    // It may have loaded before the listener was there.
    void browser.tabs.get(tabId).then(look, done)
  })
}

// Whether the page itself is there: not an error page, the browser's or the site's, and not the
// empty tab a download leaves.
async function hasPage(tabId: number): Promise<boolean> {
  const { url = '' } = await browser.tabs.get(tabId)
  if (!isCheckable(url)) return false
  try {
    const [found] = await browser.scripting.executeScript({
      target: { tabId },
      injectImmediately: true, // it may never finish loading
      func: () => {
        const [entry] = performance.getEntriesByType('navigation')
        return entry && 'responseStatus' in entry ? entry.responseStatus : 0
      }
    })
    return typeof found?.result !== 'number' || !isErrorPage(found.result)
  } catch {
    // No script gets into the browser's error pages, nor into a few sites, like its own store.
    return (await checkUrl(url)) === 'online'
  }
}

const NOTE_TIME = 800 // ms the note on a captured page stays before its tab closes

// Needs access to all sites, which the caller asks for (kept once given). Closing the page's tab
// cancels the whole refresh, like the card's Cancel. Where the page has to be in front to be
// captured, note (if any) appears on it once it's captured.
async function capturePage(url: string, cancel: AbortController, note: string | null = null): Promise<string> {
  const home = await browser.tabs.getCurrent()
  const tab = await browser.tabs.create({ url, active: thisBrowser.previewInFront, ...(home?.windowId === undefined ? {} : { windowId: home.windowId }) })
  let ending = false
  const closed = (id: number): void => {
    if (id === tab.id && !ending) cancel.abort()
  }
  browser.tabs.onRemoved.addListener(closed)
  try {
    if (tab.id === undefined) return ''
    const tabId = tab.id
    await tabLoaded(tabId, cancel.signal)
    await new Promise((resolve) => setTimeout(resolve, PAGE_SETTLE))
    if (cancel.signal.aborted) return ''
    let src = ''
    try {
      if (await hasPage(tabId)) src = await shrinkImage(await thisBrowser.capture(tab))
    } catch {
      // the browser doesn't let this page be captured
    }
    const stopped = (): boolean => cancel.signal.aborted // read anew: closing the tab cancels meanwhile
    if (note && !stopped()) {
      await thisBrowser.noteOnPage(async () => {
        await browser.scripting
          .executeScript({ target: { tabId }, injectImmediately: true, func: showToast, args: toastArgs(note, store.doc.prefs) })
          .catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, NOTE_TIME))
      })
    }
    return src
  } finally {
    ending = true
    browser.tabs.onRemoved.removeListener(closed)
    if (tab.id !== undefined) await browser.tabs.remove(tab.id).catch(() => undefined)
    await thisBrowser.backTo(home)
  }
}

// The card that stays while previews are taken: how far it is, and Cancel. One refresh at a time.
const refreshCard = html('#refreshCard')
const refreshBar = $('#refreshBar', HTMLProgressElement)
let refreshing: AbortController | null = null

const pageTitle = document.title

// The card, and FireDial's tab title: in Chrome the page being captured is in front, the tab strip isn't.
function showRefresh(done: number, total: number): void {
  html('#refreshText').textContent = total > 1 ? percent('Refreshing previews', done, total) : 'Refreshing preview'
  refreshBar.value = done / total
  refreshCard.hidden = false
  document.title = total > 1 ? percent('Refreshing', done, total) : 'Refreshing preview'
}

// Each marked spark. The new previews show in place, so only what failed gets a notification.
async function refreshPreviews(sparks: readonly Spark[]): Promise<void> {
  if (refreshing) return
  const wanted = sparks.filter((item) => originOf(item.url))
  if (!wanted.length) {
    notify('No website to take a preview of')
    return
  }
  // The access is asked for by the click that starts it: the menu's, or the question's.
  let access: Promise<boolean> = Promise.resolve(false)
  const ask = (): void => {
    access = browser.permissions.request(allSites()).catch(() => false)
  }
  if (wanted.length >= MANY_TABS) {
    const question = {
      title: 'Refresh previews',
      text: `Refresh ${wanted.length} previews? Each page opens in a tab for a few seconds.`,
      button: 'Refresh',
      plain: true
    }
    if (!(await confirm.ask(question, ask))) return
  } else ask()
  if (!(await access)) {
    notify('Not refreshed: FireDial needs access to the sites to take previews')
    return
  }
  const cancel = new AbortController()
  refreshing = cancel
  const chosen = new Map<SparkId, ThumbId>()
  const images: Record<ThumbId, string> = {}
  let tried = 0
  const stopped = (): boolean => cancel.signal.aborted // read anew each time: Cancel comes in between
  try {
    for (const item of wanted) {
      if (stopped()) break
      showRefresh(tried, wanted.length)
      const note = wanted.length > 1 ? `Preview ${tried + 1} of ${wanted.length} taken. Close this tab to stop.` : null
      const src = await capturePage(item.url, cancel, note)
      if (stopped()) break
      tried += 1
      if (!src) continue
      const id = newThumbId()
      chosen.set(item.id, id)
      images[id] = src
      thumbs.set(id, src)
    }
  } finally {
    refreshCard.hidden = true
    document.title = pageTitle
    refreshing = null
  }
  let isSaved = true
  if (chosen.size) {
    isSaved = await change(
      (doc) => {
        for (const item of doc.sparks) {
          const thumb = chosen.get(item.id)
          if (thumb) item.thumb = thumb
        }
        return undefined
      },
      { thumbs: images }
    )
  }
  // The pages were just open: the browser has their icons now, and the sites let FireDial in.
  void findIcons(wanted, 'all')
  // Cancelled ones aren't failures: they aren't counted.
  if (!isSaved || !tried) return
  if (chosen.size) tell(`${chosen.size} refreshed`)
  if (chosen.size < tried) notify(chosen.size ? `Refreshed ${chosen.size} of ${plural(tried, 'preview')}` : 'No preview could be taken')
}

// The labels of all marked sparks at once, those they have as chips. One only some of them have says
// so, and stays as it is until a click gives it to all. Or Unlabeled's sparks one after the other.
const labelModal = new Modal($('#labelModal', HTMLDialogElement), 'Edit labels')
let labelBatch: LabelBatch | null = null
function hasLabelChanges(): boolean {
  if (!labelBatch) return false
  const { added, removed } = labelChanges(labelBatch, labelPick.picked.include, labelPick.some)
  return added.length + removed.length > 0
}

// One only some have: a click gives it to all.
function partialChip(label: LabelName, batch: LabelBatch): HTMLElement {
  const count = onHowMany(batch, label)
  return el(
    'button',
    {
      type: 'button',
      class: 'Chip SearchChip',
      'data-label': label,
      style: chipStyle(label),
      title: plainText(['Add ', userText(label), ' to all']) // the name is the text on it, this says what a click does
    },
    icon('plus'),
    el('span', {}, label),
    el('small', {}, count)
  )
}
const labelSave = $('#labelSave', HTMLButtonElement)
const labelPick: LabelPick = new LabelPick(html('#labelPick'), {
  ...labelsToPick,
  name: 'labelPick',
  count: (label) => (labelBatch && labelBatch.size > 1 ? onHowMany(labelBatch, label) : labelsToPick.count(label)),
  chip: ({ label }, _, isPartial) => (labelBatch && isPartial ? partialChip(label, labelBatch) : plainChip(label))
})

// Text that couldn't be taken keeps it open. Registered before the modal's listener.
labelModal.form.addEventListener('submit', (event) => {
  if (!labeling) {
    labelPick.commit()
    if (hasLabelChanges() || !labelPick.hasText) return
  }
  event.preventDefault()
  event.stopImmediatePropagation()
  if (labeling) void goLabeling(1)
  else labelPick.focus()
})

async function openLabelModal(of: Iterable<SparkId> = selection): Promise<void> {
  const ids = new Set(of)
  if (!ids.size) return
  html('#labelCount').textContent = plural(ids.size, 'spark')
  const closed = labelModal.open()
  const batch = batchOf(store.doc.sparks.filter((spark) => ids.has(spark.id)))
  labelBatch = batch
  labelPick.set({ include: [...batch.counts.keys()] }, [], onSome(batch))
  labelPick.focus()
  const answer = await closed
  labelBatch = null
  if (answer !== 'save') return
  const { added, removed } = labelChanges(batch, labelPick.picked.include, labelPick.some)
  if (!added.length && !removed.length) return
  let count = 0
  const isSaved = await change((doc) => {
    const marked = doc.sparks.filter((spark) => ids.has(spark.id))
    const before = marked.map((spark) => spark.labels)
    removeLabels(marked, removed) // first: a spark has room for only so many
    addLabels(marked, added)
    count = marked.filter((spark, index) => spark.labels !== before[index]).length
    return undefined
  })
  if (!isSaved) return
  if (isOnEntry('unlabeled')) {
    clearMarks()
    showLabeled(ids)
    return
  }
  tell(`${count} edited`)
}

// Unlabeled: its sparks one after the other, in one dialog. Going on or back keeps what was picked;
// each spark is its own step to undo.
interface Labeling {
  ids: SparkId[]
  at: number
  seen: Set<SparkId> // these can be gone back to, with their labels now
  done: Set<SparkId>
}
let labeling: Labeling | null = null
let isLabelBusy = false // a second Enter meanwhile goes no further
const labelPrevious = $('#labelPrevious', HTMLButtonElement)
const labelSpark = html('#labelSpark')
html('.Modal__head', labelModal.form).after(labelSpark) // it stays in sight while the list scrolls

// The next one that way; one that got its labels in another tab meanwhile is passed over.
function labelStep({ ids, at, seen }: Labeling, by: 1 | -1): number | null {
  for (let next = at + by; next >= 0 && next < ids.length; next += by) {
    const spark = sparkById(ids[next] ?? null)
    if (spark && (seen.has(spark.id) || !spark.labels.length)) return next
  }
  return null
}

function showLabelStep(): void {
  const spark = sparkById(labeling?.ids[labeling.at] ?? null)
  if (!labeling || !spark) {
    labelModal.close()
    return
  }
  labeling.seen.add(spark.id)
  labelSpark.replaceChildren(
    thumbBox(spark, iconOf(spark), null),
    el('div', { class: 'Text' }, el('div', { class: 'Title' }, shownName(spark)), el('div', { class: 'Host' }, shortUrl(spark.url, true))),
    el('small', {}, `${labeling.at + 1} of ${labeling.ids.length}`)
  )
  labelPrevious.disabled = labelStep(labeling, -1) === null
  labelSave.textContent = labelStep(labeling, 1) === null ? 'Done' : 'Next'
  labelPick.set({ include: spark.labels })
  labelPick.focus()
}

// The spark gets exactly what's picked; false when that couldn't be saved.
async function saveLabels(): Promise<boolean> {
  const spark = sparkById(labeling?.ids[labeling.at] ?? null)
  if (!labeling || !spark) return true
  const { include } = labelPick.picked
  const added = include.filter((label) => !hasLabel(spark.labels, label))
  const removed = spark.labels.filter((label) => !hasLabel(include, label))
  if (!added.length && !removed.length) return true
  const { done } = labeling
  const isSaved = await change((doc) => {
    const these = doc.sparks.filter((each) => each.id === spark.id)
    addLabels(these, added)
    removeLabels(these, removed)
    return undefined
  })
  if (isSaved && include.length) done.add(spark.id)
  else if (isSaved) done.delete(spark.id)
  return isSaved
}

async function goLabeling(by: 1 | -1): Promise<void> {
  const now = labeling
  if (!labeling || isLabelBusy) return
  isLabelBusy = true
  labelPick.commit()
  const isSaved = await saveLabels()
  isLabelBusy = false
  if (!isSaved || labeling !== now || !labelModal.dialog.open) return // closed meanwhile
  const next = labelStep(labeling, by)
  if (next === null) labelModal.close()
  else {
    labeling.at = next
    showLabelStep()
  }
}
labelPrevious.addEventListener('click', () => void goLabeling(-1))

function showLabeling(isOn: boolean): void {
  labelModal.title = isOn ? 'Label all' : 'Edit labels'
  html('#labelCount').hidden = isOn
  labelSpark.hidden = !isOn
  labelPrevious.hidden = !isOn
  if (!isOn) labelSave.textContent = 'Save'
}

async function labelEach(): Promise<void> {
  const all: Labeling = { ids: visibleSparks().map((spark) => spark.id), at: 0, seen: new Set(), done: new Set() }
  labeling = all
  showLabeling(true)
  const closed = labelModal.open()
  showLabelStep()
  await closed
  labeling = null
  showLabeling(false)
  showLabeled(all.done)
}

// A view's filter: the sparks with all or any of its labels and words, without those it excludes. The
// view's own label is one of them. The grid shows the result while the dialog is open.
const ruleModal = new Modal($('#ruleModal', HTMLDialogElement), 'Edit view')
const viewNameField = $('[name=title]', HTMLInputElement, ruleModal.form)
const refreshViewNameClear = clearable(viewNameField)
const viewNameError = html('#viewNameError')
const markViewName = (problem: string | null): void => {
  markField(viewNameField, viewNameError, problem)
}
let ruleView: ViewId | null = null
let ruleBefore: Rule | null = null // what the dialog opened with

const labelCount = (label: LabelName): number => store.doc.sparks.filter((spark) => carries(spark, label)).length
// The same chips and the same Enter as in the search; below them every label, to include or exclude.
const ruleMatch = html('#ruleMatch')
let matchesAll = false // Match all, else Match any
const rulePick: LabelPick = new LabelPick(html('#rulePick'), {
  name: 'rule',
  title: 'Filter',
  placeholder: 'Search labels or add text',
  plus: ['Include', 'included'],
  minus: ['Exclude', 'excluded'],
  canExclude: () => true,
  labels: () => knownLabels(store.doc),
  count: (label) => String(labelCount(label)),
  chip: searchChip,
  texts: { count: (text) => String(store.doc.sparks.filter((spark) => mentions(spark, text)).length), chip: searchWord },
  onChange: (what) => {
    if (what === 'chips') showRule()
  }
})

function showRule(): void {
  previewRule()
  for (const button of $$('button', HTMLButtonElement, ruleMatch))
    button.setAttribute('aria-pressed', String((button.dataset['value'] === 'on') === matchesAll))
  const view = ruleView === null ? undefined : shownDoc().views.find((each) => each.id === ruleView)
  html('#ruleCount').textContent = view ? plural(membersOf(shownDoc(), view).length, 'spark') : ''
}
ruleMatch.addEventListener('click', (event) => {
  const button = closest(event, 'button')
  if (!button) return
  matchesAll = button.dataset['value'] === 'on'
  showRule()
})

// The grid follows the dialog; nothing is saved yet.
function previewRule(): void {
  const view = ruleView === null ? undefined : viewById(ruleView)
  if (!view || !ruleBefore) return
  const { include, exclude, words } = rulePick.picked
  const picked = { all: matchesAll, include: [...include], exclude: [...exclude], words: [...words], order: [...rulePick.order] }
  draftRule = { view: view.id, rule: savedRule(ruleBefore, picked) }
  renderViews()
  void renderSparks()
}

async function openRuleModal(view: View): Promise<void> {
  if (view.kind !== 'normal') return
  if (view.id !== active || searching()) openView(view.id)
  ruleView = null // no preview while the fields are filled
  viewNameField.value = view.title
  markViewName(null)
  refreshViewNameClear()
  matchesAll = view.rule.all
  ruleBefore = view.rule
  const { include, exclude, words, order } = openedRule(view.rule)
  rulePick.set({ include, exclude, words }, order)
  ruleView = view.id
  showRule()
  const closed = ruleModal.open()
  viewNameField.focus()
  const saved = (await closed) === 'save'
  if (saved) rulePick.commit()
  previewRule()
  const rule = draftRule?.rule
  draftRule = null
  ruleView = null
  if (!saved || !rule) {
    void render()
    return
  }
  const text = viewNameField.value.trim()
  const isRenamed = text !== view.title
  const before = knownLabels(store.doc)
  let id: ViewId | undefined
  const isSaved = await change(
    (doc) => {
      const target = findView(view, doc.views) // a sync may have given it another id meanwhile
      if (!target) return undefined
      // the label stays when it's only taken out of the filter
      keepingLabels(doc, [], () => {
        target.rule = rule
      })
      if (isRenamed) renameView(doc, target, text)
      id = target.id
      return undefined
    },
    { gone: isRenamed ? [view.title] : [] }
  )
  if (!isSaved || !isRenamed || id === undefined) return
  revealViews([id])
  tellLabelsMerged(before, view.title, text)
}

// No usable name, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
ruleModal.form.addEventListener('submit', (event) => {
  const problem = labelProblem(viewNameField.value)
  if (!problem) return
  event.preventDefault()
  event.stopImmediatePropagation()
  markViewName(problem)
  viewNameField.focus()
})
viewNameField.addEventListener('input', () => {
  markViewName(null)
})

// Deleting views: the views alone, their labels staying on the sparks, or their sparks with them.
const deleteViewModal = new Modal($('#deleteViewModal', HTMLDialogElement), 'Delete')
let deleteChoice = ''
deleteViewModal.form.addEventListener('submit', (event) => {
  deleteChoice = event.submitter instanceof HTMLButtonElement ? event.submitter.value : ''
})

// marked: the sparks that go either way. The views' own are those on top.
async function askDeleteViews(views: readonly View[], labels: number, marked: readonly SparkId[]): Promise<'view' | 'sparks' | null> {
  const isOne = views.length === 1 && !labels && !marked.length
  const counts = [plural(views.length, 'view'), ...(labels ? [plural(labels, 'label')] : []), ...(marked.length ? [plural(marked.length, 'spark')] : [])]
  const last = counts.pop() ?? ''
  const names = isOne ? userText(views[0]?.title ?? '') : counts.length ? `${counts.join(', ')} and ${last}` : last
  const own = store.doc.sparks.filter((spark) => !marked.includes(spark.id) && views.some((view) => shows(view, spark))).length
  const what = isOne ? 'Delete view' : labels || marked.length ? 'Delete' : 'Delete views'
  const whose = views.length === 1 ? 'its' : 'their'
  deleteViewModal.title = what
  html('#deleteViewText').replaceChildren('Delete ', names, own ? ` only, or with ${whose} ${own === 1 ? 'spark' : plural(own, 'spark')}?` : '?')
  const [alone, along] = [$('#deleteViewModal [value=view]', HTMLButtonElement), $('#deleteViewModal [value=sparks]', HTMLButtonElement)]
  alone.textContent = what
  along.textContent = `${what} and sparks`
  along.hidden = !own
  deleteChoice = ''
  const closed = deleteViewModal.open()
  alone.focus() // as in every question that's easy to take back
  if ((await closed) !== 'save') return null
  return deleteChoice === 'sparks' ? 'sparks' : 'view'
}

// "FireDial's bookmark folder": the bookmarks FireDial keeps in step with the sparks.
const IMPORT: Question = {
  title: 'Restore',
  text: "This will replace all sparks, views and labels, and FireDial's bookmark folder.",
  button: 'Restore'
}
const DELETE_EVERYTHING: Question = {
  title: 'Delete all',
  text: "This will delete all sparks, views and labels, and FireDial's bookmark folder.",
  button: 'Delete all'
}
const START_OVER: Question = {
  title: 'Start over',
  text: "This will delete all sparks, views and labels, and FireDial's bookmark folder, and reset the settings.",
  button: 'Start over'
}
const LOAD_EXAMPLES: Question = {
  title: 'Load examples',
  text: "This will replace all sparks, views and labels, and FireDial's bookmark folder.",
  button: 'Load examples'
}
const RESET_SETTINGS: Question = {
  title: 'Reset settings',
  text: 'This will reset all settings to their defaults.',
  button: 'Reset settings'
}

async function askThen(question: Question, run: () => Promise<void>): Promise<void> {
  if (await confirm.ask(question)) await run()
}

async function resetSettings(): Promise<void> {
  // Merging is on by default: with duplicates there, it stays as it is, or they'd be merged unasked.
  const kept = duplicateGroups(store.doc.sparks).length ? { mergeDuplicates: store.doc.prefs.mergeDuplicates } : {}
  const saved = await withProgress('Reset settings', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('reset')
    await changePrefs((prefs) => {
      Object.assign(prefs, defaultPrefs(), kept)
    })
    return backedUp
  })
  if (saved !== null && saved !== 'nowhere') notify(backupSaved(saved))
}

// The bookmarks in the FireDial folder go too: left there, they would come back as sparks.
async function deleteEverything(): Promise<void> {
  const saved = await withProgress('Delete all', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('deleted')
    showImport('Deleting')
    await replaceData({ views: [], sparks: [], labels: [], arranged: [], prefs: store.doc.prefs })
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
  void welcome()
}

const backupSaved = (to: SavedTo): string => `Backup saved to Downloads${to === 'both' ? ` and ${cloudName()}` : ''}`

// The examples in defaults.json. The settings stay.
const demoSparks = async (): Promise<ImportedData> => ({
  ...readBackup(await (await fetch(browser.runtime.getURL('defaults.json'))).text()),
  prefs: store.doc.prefs
})
// Nothing they would replace: no spark, view or label.
const isBare = (): boolean => isVanilla({ ...store.doc, prefs: defaultPrefs() })

// As a fresh install: empty, the default settings and the welcome.
async function startOver(): Promise<void> {
  const saved = await withProgress('Start over', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('deleted')
    showImport('Starting over')
    await replaceData({ views: [], sparks: [], labels: [], arranged: [], prefs: defaultPrefs() })
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
  void welcome()
}

// Without a single spark, every new tab asks: import bookmarks, load the examples or skip (for
// this tab). A fresh install, Start over and Delete all lead here. Once there's a spark, from
// wherever, it closes. welcomeOff is for tests, whose profiles bring their own sparks.
const welcomeModal = new Modal($('#welcomeModal', HTMLDialogElement), 'Welcome to FireDial!')
let welcomeChoice = ''
let welcomeHeight = 0
welcomeModal.form.addEventListener('submit', (event) => {
  welcomeChoice = event.submitter instanceof HTMLButtonElement ? event.submitter.value : ''
  welcomeHeight = welcomeModal.form.offsetHeight
})

// The welcome and its question, one after the other, as tall as each other: nothing jumps between them.
function asTallAsWelcome(form: HTMLFormElement): void {
  const height = `${Math.max(welcomeHeight, form.offsetHeight)}px`
  form.style.minHeight = height
  welcomeModal.form.style.minHeight = height
}

async function askWelcome(): Promise<string> {
  welcomeChoice = ''
  html('#welcomeExamples').classList.toggle('Button--warn', !isBare()) // it asks only then
  return (await welcomeModal.open()) === 'save' ? welcomeChoice : ''
}

// Import bookmarks or Load examples that leave FireDial without a spark (cancelled, nothing to
// import) go back to the welcome.
async function answerWelcome(): Promise<void> {
  for (;;) {
    const choice = await askWelcome()
    if (choice === 'bookmarks') await importBookmarks(true)
    else if (choice === 'examples') await loadExamples(true)
    else if (choice === 'sync') showSync()
    if (store.doc.sparks.length || (choice !== 'bookmarks' && choice !== 'examples')) return
  }
}

// The settings at Sync, its section marked like a revealed spark: its buttons start it.
function showSync(): void {
  setEditing(true)
  const section = html('#syncSection')
  section.scrollIntoView({ block: 'center' })
  section.classList.add('Section--reveal')
  section.addEventListener('animationend', () => section.classList.remove('Section--reveal'), { once: true })
}

async function welcome(): Promise<void> {
  if (store.doc.sparks.length || welcomeModal.dialog.open) return
  const { welcomeOff } = await browserKeyValue.get('welcomeOff')
  if (welcomeOff !== true) await answerWelcome()
}

// Over what's there only with a backup first, as Start over. False when that's cancelled.
async function loadExamples(fromWelcome: boolean): Promise<boolean> {
  if (isBare()) {
    await replaceData(await demoSparks())
    await afterChange()
    return true
  }
  const asked = confirm.ask(acrossBrowsers(LOAD_EXAMPLES))
  if (fromWelcome) asTallAsWelcome(confirm.form)
  const sure = await asked
  confirm.form.style.minHeight = ''
  if (!sure) return false
  const saved = await withProgress('Load examples', async () => {
    const examples = await demoSparks()
    showImport('Saving a backup')
    const backedUp = await autoBackup('replaced')
    showImport('Loading examples')
    await replaceData(examples)
    return backedUp
  })
  if (saved === null) return true
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
  return true
}

// The view list, the Edit panel and every dialog show when they scroll on; the view list without
// the chevron: always in sight, it would keep nudging.
groupsNav.addEventListener('scroll', () => {
  if (drawnSide === null || lent) return
  listScroll[drawnSide] = groupsNav.scrollTop
  clearTimeout(scrollSaver)
  scrollSaver = window.setTimeout(() => {
    const next = JSON.stringify(listScroll)
    if (next === savedScroll) return
    savedScroll = next
    void browserKeyValue.set({ listScroll })
  }, 200)
})
scrollHints(html('#groups'))
addScrollbar(html('#groups'))
addScrollbar(main)
scrollHints($('.Options__body', HTMLElement), 'options')
addScrollbar($('.Options__body', HTMLElement))

async function start(): Promise<void> {
  if (!('browser' in globalThis)) throw new Error('browser API missing')
  const [, { activeView: last, reveal, side: lastSide, listScroll: lastScroll }, stored] = await Promise.all([
    store.load(),
    browserKeyValue.get(['activeView', 'reveal', 'side', 'listScroll']),
    store.colors()
  ])
  revealing = isSparkId(reveal) ? reveal : null
  // Back from a site: this tab's own view, not the one last opened anywhere.
  const back = Entry.safeParse(history.state)
  const here = back.success && revealing === null ? back.data : null
  const lastOpen = isViewId(last) ? keptView(last) : KeptView.safeParse(last).data // the background gives an id
  const listed = [here?.view, lastOpen].map((kept) => kept && findView(kept)?.id).map((id) => (id !== undefined && isListed(id) ? id : undefined))
  active = listed.find((id) => id !== undefined) ?? firstViewId()
  arrival = here && listed[0] === active ? here : { view: keptView(active), scroll: 0 }
  bringSearch(arrival)
  if (lastSide === 'labels') side = 'labels'
  listScroll = ListScroll.parse(lastScroll)
  savedScroll = JSON.stringify(listScroll)
  seenViews = store.doc.views
  keepEntry()
  for (const [id, color] of stored) colors.set(id, color)
}

// Shows the stored data once it's read, however long that takes. No timeout, no automatic
// reload, no placeholder data: if reading fails, the page says so and shows nothing else.
async function init(): Promise<void> {
  try {
    await start()
  } catch (error) {
    console.error('FireDial start failed:', error)
    html('#bootError').hidden = false
    document.documentElement.classList.remove('Booting')
    return
  }
  applyNarrow()
  await render()
  document.documentElement.classList.remove('Booting')
  if (revealing !== null) {
    void browserKeyValue.remove('reveal') // opened from the toast of a spark just added
    revealSpark(revealing)
  }
  if (revealing === null && document.activeElement === document.body) searchInput.focus() // in case the page loaded without focus
  void welcome()
  store.watch(() => void followStore())
  void loadEngines()
  initSync(
    confirm,
    askThen,
    {
      open: (title, detail) => void openWork(title, detail),
      show: showImport,
      close: () => importModal.close()
    },
    notify
  )
}

void init()
