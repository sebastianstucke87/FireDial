// FireDial new tab page.

import './start.ts'
import { allSites, currentBrowser } from './browser/index.ts'

import { backupName, exportParts, importSummary, readBackup } from './backup.ts'
import { parseMap } from './bookmarks.ts'
import { honeycomb, labelColor, mainColor, markOn, textOn } from './color.ts'
import { saveFile } from './download.ts'
import { loadIcons } from './favicons.ts'
import { addIcons, iconWidth, isSmallIcon, originOf, originOfKey, readIcons, SiteIcons, SMALL_ICON, sitesOf } from './icons.ts'
import { blobToDataUrl, isStoredImage, readImage, siteAccess } from './images.ts'
import { addChecks, checkAll, Checks, isCheckable, readChecks, urlOfKey } from './offline.ts'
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
  deleteView,
  isColor,
  isLabelColor,
  isLayout,
  isSparkId,
  isTheme,
  isVanilla,
  isViewId,
  knownLabels,
  labelKey,
  labelOrder,
  LimitError,
  LIMITS,
  MAX_COLUMNS,
  MAX_GROUP_WIDTH,
  membersOf,
  MIN_COLUMNS,
  MIN_GROUP_WIDTH,
  moveInView,
  moveViews,
  newThumbId,
  isBlocked,
  labelProblem,
  nextViewName,
  normalizeUrl,
  percent,
  plural,
  removeFrom,
  removeLabels,
  renameView,
  sameLabel,
  searchUrl,
  toHexColor,
  toLabel,
  toSparkUrl,
  ViewId,
  viewTitled
} from './model.ts'
import type { LabelName, Prefs, Rule, Sort, Spark, SparkId, ThumbId, View, ViewSort } from './model.ts'
import { browserKeyValue, Store, webLock } from './store.ts'
import { FRAME_KEY, THEME_KEY } from './theme-key.ts'
import type { CommitOptions, ImportedData, Mutate } from './store.ts'
import { sameItems, SelectionTrail } from './trail.ts'
import { clearable } from './ui/clearable.ts'
import { ChipField } from './ui/chipfield.ts'
import { Confirm } from './ui/confirm.ts'
import type { Question } from './ui/confirm.ts'
import { $, $$, closest, el, html, icon, targetOf } from './ui/dom.ts'
import { Dropdown, part } from './ui/dropdown.ts'
import type { Choice } from './ui/dropdown.ts'
import { editable } from './ui/editable.ts'
import { Modal, raiseToasts } from './ui/modal.ts'
import { rememberNudges, scrollHints } from './ui/scrollhint.ts'
import { acrossBrowsers, cloudName, initSync, isSyncing, saveToDrive } from './ui/sync.ts'
import { showToast, toastArgs } from './ui/toast.ts'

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
const REVEAL_TIME = 3000 // ms, as long as .Spark--reveal's animation
const MAIN_PADDING = 48 // px, both sides, as in newtab.css
const DENSITIES: readonly (readonly [string, number])[] = [
  ['Tight', 6],
  ['Compact', 12],
  ['Cozy', 18],
  ['Roomy', 26],
  ['Airy', 36]
]
const RESIZE_STEP = 10 // px per arrow key, five times that with Shift
const MAX_HITS = 5
const MAX_LABEL_HITS = 3
const byLabel = labelOrder() // made once: making a comparer is slow
const darkScheme = matchMedia('(prefers-color-scheme: dark)')
const narrow = matchMedia('(max-width: 700px)') // read-only view; the same width as in newtab.css

const store = new Store(browserKeyValue, webLock)
const thumbs = new Map<ThumbId, string>() // images never change, so this never goes stale
const colors = new Map<ThumbId, string>()
const selection = new Set<SparkId>()
const markedViews = new Set<ViewId>()

interface Marks {
  sparks: SparkId[]
  views: ViewId[]
}

const selectionTrail = new SelectionTrail<Marks>((a, b) => sameItems(a.sparks, b.sparks) && sameItems(a.views, b.views))

type Drag = { type: 'spark'; ids: Set<SparkId> } | { type: 'view'; id: ViewId }

let active = ViewId.parse(0)
let draftRule: { view: ViewId; rule: Rule } | null = null // a rule being edited, shown live
let query = ''
let pickedLabel: LabelName | null = null // a label picked in the search: its sparks, exactly
let editing = false
let drag: Drag | null = null
let lastSelected = -1
let renderToken = 0
let stale = false
let revealing: SparkId | null = null
let revealed: { id: SparkId; since: number; found: boolean } | null = null // the spark highlighted right now
const checks = new Checks(browserKeyValue)
let offlineUrls: ReadonlySet<string> = new Set() // the sparks' URLs found offline
let checking = false // Check is running

// Helpers

const sparkIdOf = (node: HTMLElement): SparkId | null => {
  const id = Number(node.dataset['id'] ?? NaN)
  return isSparkId(id) ? id : null
}

const viewIdOf = (node: HTMLElement): ViewId | null => {
  const id = Number(node.dataset['id'] ?? NaN)
  return isViewId(id) ? id : null
}

const sparkById = (id: SparkId | null): Spark | undefined => store.doc.sparks.find((spark) => spark.id === id)
const viewById = (id: ViewId | null): View | undefined => store.doc.views.find((view) => view.id === id)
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
// The views the sidebar lists: All, Unlabeled and Offline only when shown; All and Unlabeled also
// when there's no other view.
function listedViews(views: readonly View[]): View[] {
  const { showAll, showUnlabeled, showOffline, viewSort } = store.doc.prefs
  const arranged = arrangeViews(views, viewSort)
  const shown: Readonly<Record<View['kind'], boolean>> = { normal: true, all: showAll, unlabeled: showUnlabeled, offline: showOffline }
  const listed = arranged.filter((view) => shown[view.kind])
  const fallback = arranged.filter((view) => view.kind !== 'offline' || showOffline)
  return listed.some((view) => view.kind === 'normal') || (showAll && showUnlabeled) ? listed : fallback
}
const isListed = (id: ViewId): boolean => listedViews(store.doc.views).some((view) => view.id === id)
const firstViewId = (): ViewId => listedViews(store.doc.views)[0]?.id ?? active
const activeView = (): View | undefined => viewById(active)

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

const notify = (text: string): void => {
  showToast(...toastArgs(text, store.doc.prefs))
  raiseToasts()
}

// Opening sparks

async function copyBlocked(url: string): Promise<void> {
  await navigator.clipboard.writeText(url)
  notify('URL copied: paste it in the address bar')
}

// The background looks whether a spark just opened is offline; nothing here waits for it.
function sparkOpened(url: string): void {
  void browser.runtime.sendMessage({ opened: url }).catch(() => undefined)
}

function openTab(url: string): void {
  if (isBlocked(url)) {
    void copyBlocked(url)
    return
  }
  sparkOpened(url)
  void browser.tabs.create({ url, active: false })
}

function openUrl(url: string, newTab: boolean): void {
  if (newTab) openTab(url)
  else if (isBlocked(url)) void copyBlocked(url)
  else {
    sparkOpened(url)
    location.href = url
  }
}

// Changes: every change goes through the store, so all of them are undoable and reach all tabs.

async function change(mutate: Mutate, options: Omit<CommitOptions, 'active'> = {}): Promise<void> {
  try {
    await store.commit(
      (doc) => {
        const shown = mutate(doc)
        if (shown !== undefined) active = shown
        return shown
      },
      { ...options, active }
    )
  } catch (error) {
    if (!(error instanceof LimitError)) throw error
    notify(error.message)
  }
  await afterChange()
}

async function afterChange(): Promise<void> {
  selectionTrail.clear()
  if (store.doc.sparks.length) welcomeModal.close()
  if (!isListed(active)) active = firstViewId()
  const known = new Set(store.doc.sparks.map((spark) => spark.id))
  for (const id of selection) {
    if (!known.has(id)) selection.delete(id)
  }
  for (const id of markedViews) {
    if (!viewById(id)) markedViews.delete(id)
  }
  void browserKeyValue.set({ activeView: active })
  await render()
}

async function travel(step: Promise<ViewId | null>): Promise<void> {
  const shown = await step
  if (shown !== null && viewById(shown)) active = shown
  await afterChange()
}

function undo(): Promise<void> {
  const step = selectionTrail.undo(marks())
  if (!step) return travel(store.undo())
  setSelection(step.sparks, step.views)
  return Promise.resolve()
}

function redo(): Promise<void> {
  const step = selectionTrail.redo(marks())
  if (!step) return travel(store.redo())
  setSelection(step.sparks, step.views)
  return Promise.resolve()
}

async function loadThumbs(sparks: readonly Spark[]): Promise<void> {
  const missing = sparks
    .map((spark) => spark.thumb)
    .filter((thumb) => thumb !== null)
    .filter((thumb) => !thumbs.has(thumb))
  for (const [id, src] of await store.thumbs(missing)) thumbs.set(id, src)
}

const thumbOf = (spark: Spark): string => (spark.thumb ? (thumbs.get(spark.thumb) ?? '') : '')

// Rendering

function render(): Promise<void> {
  applyPrefs()
  renderViews()
  renderSelection()
  const shown = renderSparks()
  redrawOffline()
  return shown
}

// Offline once the checks of new sparks are read: drawn again only if it changed.
function redrawOffline(): void {
  const before = offlineUrls
  void refreshOffline().then(() => (offlineUrls === before ? undefined : renderSparks()))
}

// What Offline shows: the sparks' URLs found offline, read for the URLs not read yet.
async function refreshOffline(): Promise<void> {
  const urls = [...new Set(store.doc.sparks.map((spark) => spark.url))]
  await checks.load(urls)
  const next = checks.offline(urls)
  if (next.size === offlineUrls.size && [...next].every((url) => offlineUrls.has(url))) return
  offlineUrls = next
  renderViews()
}

function settingValue(prefs: Prefs, name: string | undefined): string {
  if (name === 'titles') return prefs.showTitle ? 'on' : 'off'
  if (name === 'previews') return prefs.showIcons ? 'icon' : 'shot'
  if (name === 'counts') return prefs.showCounts ? 'on' : 'off'
  if (name === 'theme') return prefs.theme
  if (name === 'color') return prefs.color
  if (name === 'labels') return prefs.showLabels ? prefs.labelColor : 'hide'
  if (name === 'all') return prefs.showAll ? 'on' : 'off'
  if (name === 'unlabeled') return prefs.showUnlabeled ? 'on' : 'off'
  if (name === 'offline') return prefs.showOffline ? 'on' : 'off'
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

function applyPrefs(): void {
  const root = document.documentElement
  const { prefs } = store.doc
  root.dataset['theme'] = prefs.theme === 'system' ? (darkScheme.matches ? 'dark' : 'light') : prefs.theme
  rememberTheme(root.dataset['theme'], prefs)
  root.dataset['color'] = prefs.color
  root.style.setProperty('--custom', prefs.customColor)
  applyAccent(accentOf(prefs))
  root.dataset['titles'] = prefs.showTitle ? 'on' : 'off'
  root.dataset['counts'] = prefs.showCounts ? 'on' : 'off'
  root.dataset['layout'] = prefs.layout
  root.dataset['labels'] = prefs.showLabels ? 'on' : 'off'
  root.dataset['labelColor'] = prefs.labelColor
  applyDensity(prefs.density)
  applyGroupWidth(prefs.groupWidth)
  applyColumns(prefs.columns)
  if (document.activeElement !== customInput) customInput.value = prefs.customColor.toUpperCase()
  for (const cell of $$('.Hex', HTMLElement)) cell.setAttribute('aria-pressed', String(prefs.color === 'custom' && cell.dataset['hex'] === prefs.customColor))
  html('#app').classList.toggle('App--options', editing)
  html('#options').hidden = !editing
  html('#history').hidden = !editing
  html('#trash').hidden = !editing
  renderBulk()
  for (const button of $$('[data-setting] > button', HTMLButtonElement)) {
    const name = button.parentElement?.dataset['setting']
    button.setAttribute('aria-pressed', String(settingValue(prefs, name) === button.dataset['value']))
    button.disabled = isBlank(prefs, name, button.dataset['value'])
  }
  checkButton.disabled = !prefs.showOffline || checking
  renderRenamed()
}

// The settings name the built-in views as they came: a new name shows in the sidebar only.
const BUILT_IN_NAMES: Readonly<Record<Exclude<View['kind'], 'normal'>, string>> = { all: 'All', unlabeled: 'Unlabeled', offline: 'Offline' }
function renderRenamed(): void {
  for (const note of $$('[data-renamed]', HTMLElement)) {
    const view = store.doc.views.find((each) => each.kind === note.dataset['renamed'])
    note.hidden = !view || view.kind === 'normal' || view.title === BUILT_IN_NAMES[view.kind]
  }
}

// The most columns the current layout and spacing fit, without the options next to the grid.
function columnLimit(): number {
  const style = getComputedStyle(grid)
  const gap = Number.parseFloat(style.columnGap) || 0
  const tile = Number.parseFloat(style.getPropertyValue('--tile-min'))
  const width = innerWidth - html('.Rail').offsetWidth - MAIN_PADDING - (main.offsetWidth - main.clientWidth)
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

let groupWidth = defaultPrefs().groupWidth // px, as shown: ahead of the prefs while dragging

function applyGroupWidth(width: number): void {
  groupWidth = clamp(Math.round(width), MIN_GROUP_WIDTH, MAX_GROUP_WIDTH)
  document.documentElement.style.setProperty('--rail', `${groupWidth}px`)
  railResize.setAttribute('aria-valuenow', String(groupWidth))
}

function renderHistory(): void {
  $('#undo', HTMLButtonElement).disabled = !store.canUndo && !selectionTrail.canUndo
  $('#redo', HTMLButtonElement).disabled = !store.canRedo && !selectionTrail.canRedo
}

const SORT_CHOICES: Choice<Sort>[] = [
  { value: 'manual', label: 'Custom' },
  { value: 'date', label: 'Date added' },
  { value: 'name', label: 'Name' },
  { value: 'address', label: 'URL' }
]
const VIEW_SORT_CHOICES: Choice<ViewSort>[] = [
  { value: 'manual', label: 'Custom' },
  { value: 'date', label: 'Date added' },
  { value: 'name', label: 'Name' }
]

// The doc as shown: with the rule being edited in place of the stored one.
function shownDoc(): { views: View[]; sparks: Spark[]; offline: ReadonlySet<string> } {
  const { views, sparks } = store.doc
  const draft = draftRule
  if (!draft) return { views, sparks, offline: offlineUrls }
  return { views: views.map((view) => (view.id === draft.view ? { ...view, rule: draft.rule } : view)), sparks, offline: offlineUrls }
}

function renderViews(): void {
  const shelf = shownDoc()
  groupsNav.replaceChildren(...listedViews(shelf.views).map((view) => viewItem(view, membersOf(shelf, view).length)))
  viewPick.setParts([part('Views', viewChoices(), active, setActive)])
  sortPick.setParts([
    part('Sparks', SORT_CHOICES, activeView()?.sort ?? 'manual', setSort),
    part('Views', VIEW_SORT_CHOICES, store.doc.prefs.viewSort, setViewSort)
  ])
}

function chipStyle(label: LabelName): string {
  if (store.doc.prefs.labelColor !== 'colorful') return ''
  const color = labelColor(label.toLocaleLowerCase(), accentOf(store.doc.prefs))
  return `--chip: ${color}; --on-chip: ${textOn(color)}`
}

const labelChip = (label: LabelName, remove = false): HTMLElement =>
  el(
    'span',
    { class: 'Chip', 'data-label': label, style: chipStyle(label), title: label },
    label,
    remove && el('button', { type: 'button', class: 'Chip__remove', 'data-remove': label, 'aria-label': `Remove ${label}` }, icon('x'))
  )

const viewChoices = (): Choice<ViewId>[] => listedViews(store.doc.views).map((view) => ({ value: view.id, label: view.title }))

// The built-in views' icons; views of the user's own have none.
const VIEW_ICONS: Readonly<Record<View['kind'], string>> = { all: 'grid', unlabeled: 'tag-off', offline: 'globe-off', normal: '' }

// Not a link, so Firefox's context menu shows no link items for views. The name is the row's button;
// the row itself is no button, as it holds the field to rename the view in Edit.
function viewItem(view: View, count: number): HTMLElement {
  const isActive = view.id === active && !query
  const input = el('input', { class: 'NameInput', maxlength: LIMITS.label, 'aria-label': 'View name' })
  input.value = view.title
  editable(
    input,
    () => {
      if (input.value.trim() && input.value.trim() !== view.title) void renameViewTo(view.id, input.value)
      else input.value = view.title
    },
    () => {
      input.value = view.title
    }
  )
  return el(
    'div',
    {
      class: `Group${isActive ? ' Group--active' : ''}${markedViews.has(view.id) ? ' Group--marked' : ''}`,
      'data-id': view.id,
      'data-kind': view.kind
    },
    // in Edit, the built-in views keep their icon as their handle: renamed, they still show what they are
    el('span', { class: 'Handle', draggable: true }, icon(VIEW_ICONS[view.kind] || 'grip')),
    el('span', { class: 'Group__icon', 'aria-hidden': 'true' }, ...(VIEW_ICONS[view.kind] ? [icon(VIEW_ICONS[view.kind])] : [])),
    el('button', { type: 'button', class: 'Name', ...(isActive ? { 'aria-current': 'true' } : {}) }, view.title),
    input,
    el('small', {}, String(count))
  )
}

function visibleSparks(): Spark[] {
  if (!query) {
    const view = activeView()
    const shelf = shownDoc()
    const shown = view ? shelf.views.find((each) => each.id === view.id) : undefined
    return shown ? arrange(shelf, shown) : store.doc.sparks
  }
  const picked = pickedLabel
  if (picked) return store.doc.sparks.filter((spark) => carries(spark, picked))
  const needle = query.toLocaleLowerCase()
  return store.doc.sparks.filter(
    (spark) =>
      spark.title.toLocaleLowerCase().includes(needle) ||
      spark.url.toLocaleLowerCase().includes(needle) ||
      spark.labels.some((label) => label.toLocaleLowerCase().includes(needle))
  )
}

async function renderSparks(): Promise<void> {
  const token = ++renderToken
  const sparks = visibleSparks()
  await loadThumbs(sparks)
  await siteIcons.load(originsOf(sparks.filter(wantsIcon)))
  if (token !== renderToken) return
  void findIcons(sparks)
  grid.replaceChildren(...sparks.map(sparkTile), ...(query || narrow.matches ? [] : [addTile()]))
  highlightRevealed()
  alignBars()
}

// The bars and notifications line up with the sparks, scrollbar or not.
function alignBars(): void {
  document.documentElement.style.setProperty('--scrollbar', `${main.offsetWidth - main.clientWidth}px`)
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
      'data-id': spark.id
    },
    store.doc.prefs.showIcons ? thumbBox(spark, iconOf(spark), null) : thumbBox(spark, thumbOf(spark) || iconOf(spark), spark.thumb),
    el(
      'div',
      { class: 'Text' },
      el('div', { class: 'Title' }, spark.title || host),
      el('div', { class: 'Host' }, host || spark.url),
      spark.labels.length > 0 && el('div', { class: 'Chips' }, ...[...spark.labels].sort(byLabel).map((label) => labelChip(label)))
    ),
    el('button', { type: 'button', class: 'Strip EditSpark', 'aria-label': 'Edit', tabindex: -1 }, icon('edit'))
  )
}

// A div, not a button: Firefox doesn't let an input inside a button take clicks.
function addTile(): HTMLElement {
  return el(
    'div',
    { class: 'Spark AddSpark Skeleton', role: 'button', tabindex: 0, 'aria-label': 'Add spark' },
    el('div', { class: 'Thumb' }),
    // a stand-in label: laid out like a spark with labels, so it's as high as one
    el('div', { class: 'Text' }, el('div', { class: 'Title' }, ' '), el('div', { class: 'Chips' }, el('span', { class: 'Chip' }, ' '))),
    el('span', { class: 'Plus' }, icon('plus'))
  )
}

function openAddTile(tile: HTMLElement): void {
  if (tile.classList.contains('AddSpark--editing')) return
  tile.classList.add('AddSpark--editing')
  const input = el('input', { placeholder: 'Add URL', autocomplete: 'off', spellcheck: false, maxlength: LIMITS.url, 'aria-label': 'URL' })
  html('.Plus', tile).replaceWith(input)
  // Later, not at once: a click may be on its way to what's under the mouse.
  const close = (): void => {
    setTimeout(() => void renderSparks(), 100)
  }
  editable(
    input,
    () => {
      if (input.value.trim()) void addSparkFromUrl(input.value)
      else close()
    },
    () => {
      input.value = ''
    }
  )
  input.focus()
}

async function addSparkFromUrl(text: string): Promise<void> {
  const url = toSparkUrl(normalizeUrl(text))
  if (!url) {
    notify('Not added: the URL is too long')
    return renderSparks()
  }
  const viewId = active
  let known: SparkId | undefined // merging duplicates: the spark with this address, which keeps its name
  await change(
    (doc) => {
      known = doc.prefs.mergeDuplicates ? findByAddress(doc.sparks, url)?.id : undefined
      const spark = allocSpark(doc, { title: toLabel(titleFromUrl(url)), url, thumb: null })
      const view = doc.views.find((each) => each.id === viewId)
      if (view) addTo([spark], view)
      return undefined
    },
    { keep: () => known }
  )
  if (known !== undefined) revealSpark(known)
}

// Selection and edit mode

const tiles = (): HTMLElement[] => $$('#sparks .Spark[data-id]', HTMLElement)

function renderSelection(): void {
  for (const tile of tiles()) {
    const id = sparkIdOf(tile)
    tile.classList.toggle('Spark--selected', id !== null && selection.has(id))
  }
  for (const row of $$('.Group', HTMLElement)) {
    const id = viewIdOf(row)
    row.classList.toggle('Group--marked', id !== null && markedViews.has(id))
  }
  renderTrash()
  renderHistory()
}

const marks = (): Marks => ({ sparks: [...selection], views: [...markedViews] })
const markCount = (): number => selection.size + markedViews.size

function renderTrash(): void {
  const count = markCount()
  trash.classList.toggle('Trash--armed', count > 0)
  html('span', trash).textContent = drag ? 'Drop to delete' : count ? `Delete ${count}` : 'Delete'
  renderBulk()
}

// What the band offers for marked sparks: labels, new previews, and taking them out of the open view.
function renderBulk(): void {
  const view = activeView()
  labelBulk.hidden = !editing || !selection.size
  refreshBulk.hidden = !editing || !selection.size
  html('span', refreshBulk).textContent = selection.size > 1 ? 'Refresh previews' : 'Refresh preview'
  const withPreview = store.doc.sparks.filter((spark) => selection.has(spark.id) && spark.thumb).length
  clearBulk.hidden = !editing || !selection.size
  clearBulk.disabled = !withPreview
  html('span', clearBulk).textContent = selection.size > 1 ? 'Clear previews' : 'Clear preview'
  removeButton.hidden = !editing || !selection.size || view?.kind !== 'normal' || Boolean(query)
  html('span', removeButton).textContent = view ? `Remove from ${view.title}` : 'Remove'
  // the same place in every view while editing: off where a view has no rule to edit
  const editView = $('#viewFilter', HTMLButtonElement)
  editView.hidden = !editing
  editView.disabled = view?.kind !== 'normal' || Boolean(query)
}

function setSelection(ids: Iterable<SparkId>, views: Iterable<ViewId> = markedViews): void {
  const [nextSparks, nextViews] = [[...ids], [...views]]
  selection.clear()
  markedViews.clear()
  nextSparks.forEach((id) => selection.add(id))
  nextViews.forEach((id) => markedViews.add(id))
  if (!selection.size) lastSelected = -1
  renderSelection()
}

const clearSelection = (): void => {
  setSelection([], [])
}

// The user's own changes: these can be undone.
function changeSelection(ids: Iterable<SparkId>, views: Iterable<ViewId> = markedViews): void {
  const next = { sparks: [...new Set(ids)], views: [...new Set(views)] }
  selectionTrail.record(marks(), next)
  setSelection(next.sparks, next.views)
}

function toggleTile(tile: HTMLElement, range: boolean): void {
  const all = tiles()
  const index = all.indexOf(tile)
  const id = sparkIdOf(tile)
  const ids = new Set(selection)
  if (range && lastSelected >= 0) {
    for (const item of all.slice(Math.min(lastSelected, index), Math.max(lastSelected, index) + 1)) {
      const itemId = sparkIdOf(item)
      if (itemId !== null) ids.add(itemId)
    }
  } else if (id !== null && ids.has(id)) {
    ids.delete(id)
  } else if (id !== null) {
    ids.add(id)
  }
  changeSelection(ids)
  lastSelected = index
}

function setEditing(on: boolean): void {
  editing = on
  document.body.classList.toggle('editing', on)
  const toggle = html('#editToggle')
  toggle.setAttribute('aria-pressed', String(on))
  html('span', toggle).textContent = on ? 'Done' : 'Edit'
  if (!on) {
    selectionTrail.clear()
    clearSelection()
  } else void showSiteAccess()
  applyPrefs()
  renderViews()
  void renderSparks()
}

// Changes to sparks and views

// All deleting ends here: what's marked, or the one item from a menu or the trash. Views ask
// whether their sparks go too; All and Unlabeled stay.
async function deleteItems(sparks: ReadonlySet<SparkId>, views: ReadonlySet<ViewId>): Promise<boolean> {
  const doomed = store.doc.views.filter((view) => views.has(view.id) && view.kind === 'normal')
  let withSparks = false
  if (doomed.length) {
    const answer = await askDeleteViews(doomed)
    if (!answer) return false
    withSparks = answer === 'sparks'
  }
  await change((doc) => {
    doc.sparks = doc.sparks.filter((spark) => !sparks.has(spark.id))
    for (const view of doc.views.filter((each) => views.has(each.id))) deleteView(doc, view, withSparks)
    return undefined
  })
  return true
}

const deleteSpark = (spark: Spark): Promise<boolean> => deleteItems(new Set([spark.id]), new Set())
const deleteOneView = (view: View): Promise<boolean> => deleteItems(new Set(), new Set([view.id]))

async function deleteMarked(): Promise<void> {
  if (markCount() && (await deleteItems(new Set(selection), new Set(markedViews)))) clearSelection()
}

// A drop on a view adds the sparks to it: they stay where they are too.
async function addSparksTo(ids: ReadonlySet<SparkId>, viewId: ViewId): Promise<void> {
  const view = viewById(viewId)
  if (view?.kind !== 'normal') {
    notify(`${view?.title ?? 'This view'} shows sparks by itself: drop them on a view of your own`)
    return
  }
  let count = 0
  await change((doc) => {
    const target = doc.views.find((each) => each.id === viewId)
    if (target)
      count = addTo(
        doc.sparks.filter((spark) => ids.has(spark.id)),
        target
      )
    return undefined
  })
  notify(count ? `Added ${plural(count, 'spark')} to ${view.title}` : `In ${view.title} already`)
}

async function removeFromActive(ids: ReadonlySet<SparkId>): Promise<void> {
  const view = activeView()
  if (view?.kind !== 'normal') return
  let result = { changed: 0, stillShown: 0 }
  await change((doc) => {
    const target = doc.views.find((each) => each.id === view.id)
    if (target)
      result = removeFrom(
        target,
        doc.sparks.filter((spark) => ids.has(spark.id))
      )
    return undefined
  })
  clearSelection()
  if (result.stillShown) notify(`${plural(result.stillShown, 'spark')} still shown: the view picks them`)
}

// The previews go, as one step to undo: the sparks show their site's icon instead.
async function clearPreviews(sparks: readonly Spark[]): Promise<void> {
  const access = askIconAccess() // first of all: only the click itself may ask
  const ids = new Set(sparks.map((spark) => spark.id))
  await change((doc) => {
    for (const spark of doc.sparks) if (ids.has(spark.id)) spark.thumb = null
    return undefined
  })
  await access
  await findIcons(
    store.doc.sparks.filter((spark) => ids.has(spark.id)),
    'all'
  )
}

// Puts the sparks before or after the target spark in the open view's order; without a target, at its end.
function reorderSparks(ids: ReadonlySet<SparkId>, targetId: SparkId | null, after: boolean): Promise<void> {
  const viewId = active
  return change((doc) => {
    const view = doc.views.find((each) => each.id === viewId)
    // Offline's sparks aren't in the doc: the shelf brings them. All moves the doc's sparks themselves.
    if (view) moveInView(view.kind === 'offline' ? { views: doc.views, sparks: doc.sparks, offline: offlineUrls } : doc, view, [...ids], targetId, after)
    return undefined
  })
}

function createView(text: string, ids: ReadonlySet<SparkId> = new Set()): Promise<void> {
  return change((doc) => {
    const view = allocView(doc, text)
    addTo(
      doc.sparks.filter((spark) => ids.has(spark.id)),
      view
    )
    return view.id
  })
}

function renameViewTo(id: ViewId, text: string): Promise<void> {
  return change((doc) => {
    const view = doc.views.find((item) => item.id === id)
    return view ? renameView(doc, view, text).id : undefined
  })
}

// A marked view takes the other marked ones along.
function reorderView(id: ViewId, targetId: ViewId, after: boolean): Promise<void> {
  const ids = markedViews.has(id) ? [...markedViews] : [id]
  return change((doc) => {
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

function setViewSort(sort: ViewSort): void {
  void changePrefs((prefs) => {
    prefs.viewSort = sort
  })
}

function setActive(id: ViewId): void {
  lastSelected = -1
  active = id
  void browserKeyValue.set({ activeView: id })
  clearSearch(false)
  void render()
}

// Views in the rail: rename inline (edit mode), new view

function focusViewName(id: ViewId): void {
  const input = document.querySelector(`.Group[data-id="${id}"] .NameInput`)
  if (!(input instanceof HTMLInputElement)) return
  input.focus()
  input.select()
}

const groupsNav = html('#groups')
const grid = html('#sparks')

const viewPick = new Dropdown(html('#groupPick'), 'View')
const sortPick = new Dropdown(html('#viewSort'), 'Sort', 'sort')

function startNewGroup(): void {
  const button = html('#newGroup')
  if (!button.isConnected) return
  const input = el('input', { class: 'NewGroupInput', placeholder: 'Add name', maxlength: LIMITS.label, 'aria-label': 'View name' })
  button.replaceWith(input)
  input.focus()
  editable(
    input,
    () => {
      input.replaceWith(button)
      if (!input.value.trim()) return
      clearSearch(false)
      void createView(input.value)
    },
    () => {
      input.value = ''
    }
  )
}

// Search: filters sparks by title, URL and labels; suggestions are the matching labels, then the
// matching sparks, plus a web search. A label picked shows exactly its sparks. "@keyword " or an
// engine's alias picks the search engine.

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
const refreshSearchClear = clearable(searchInput)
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

function webSearch({ engine, terms }: ParsedQuery): void {
  if (!terms) return
  void thisBrowser.searchWeb(browser.search, terms, engine?.name)
}

const suggestItems = (): HTMLElement[] => $$('.SuggestItem', HTMLElement, suggestBox)

function renderSuggest(): void {
  if (!query || document.activeElement !== searchInput) {
    suggestBox.hidden = true
    return
  }
  const parsed = parseQuery(query)
  const hits = parsed.explicit ? [] : visibleSparks().slice(0, MAX_HITS)
  const needle = labelKey(query)
  const labelHits =
    parsed.explicit || pickedLabel
      ? []
      : knownLabels(store.doc)
          .filter((label) => labelKey(label).includes(needle))
          .slice(0, MAX_LABEL_HITS)
  const url = searchUrl(query)
  const items = !url
    ? []
    : [
        el(
          'div',
          { class: 'SuggestItem', role: 'option', 'data-url': url },
          icon(isBlocked(url) ? 'copy' : 'open'),
          el('span', {}, `${isBlocked(url) ? 'Copy' : 'Go to'} ${url}`),
          el('kbd', {}, 'Enter')
        )
      ]
  items.push(
    ...labelHits.map((label) =>
      el(
        'div',
        { class: 'SuggestItem', role: 'option', 'data-label': label },
        icon('tag'),
        el('span', {}, label),
        el('small', {}, plural(store.doc.sparks.filter((spark) => carries(spark, label)).length, 'spark')),
        el('kbd', {}, 'Enter')
      )
    ),
    ...hits.map((spark) => {
      const host = hostOf(spark.url)
      const title = spark.title || host
      return el(
        'div',
        { class: 'SuggestItem', role: 'option', 'data-id': spark.id },
        icon('flame'),
        el('span', {}, title),
        host !== title && el('small', {}, host),
        el('kbd', {}, 'Enter')
      )
    })
  )
  items.push(
    el(
      'div',
      { class: 'SuggestItem', role: 'option' },
      icon('globe'),
      el('span', {}, parsed.engine?.name ? `${parsed.engine.name}: ${parsed.terms}` : parsed.terms),
      el('kbd', {}, 'Enter')
    )
  )
  suggestBox.replaceChildren(...items)
  suggestBox.hidden = false
  highlight(0)
}

// The highlighted suggestion is the one a screen reader reads out, the focus staying in the field.
function highlight(index: number): void {
  const items = suggestItems()
  suggestIndex = (index + items.length) % items.length
  items.forEach((item, i) => {
    item.id = `suggest-${i}`
    item.classList.toggle('SuggestItem--active', i === suggestIndex)
    item.setAttribute('aria-selected', String(i === suggestIndex))
  })
  searchInput.setAttribute('aria-activedescendant', items[suggestIndex]?.id ?? '')
}

// The field says whether its list is open, however the list opens or closes.
new MutationObserver(() => {
  searchInput.setAttribute('aria-expanded', String(!suggestBox.hidden))
  if (suggestBox.hidden) searchInput.removeAttribute('aria-activedescendant')
}).observe(suggestBox, { attributes: true, attributeFilter: ['hidden'] })

function runSuggestion(item: HTMLElement | null | undefined, newTab: boolean): void {
  if (!item) return
  const { id, url, label } = item.dataset
  const known = label === undefined ? undefined : knownLabels(store.doc).find((each) => sameLabel(each, label))
  if (known) {
    pickLabel(known)
  } else if (url) {
    openUrl(url, newTab)
  } else if (id) {
    const spark = sparkById(sparkIdOf(item))
    if (spark) openUrl(spark.url, newTab)
  } else {
    webSearch(parseQuery(query))
  }
}

// The search shows exactly the sparks with this label.
function pickLabel(label: LabelName): void {
  searchInput.value = label
  refreshSearchClear()
  query = label
  pickedLabel = label
  suggestBox.hidden = true
  void render()
}

function clearSearch(rerender = true): void {
  pickedLabel = null
  searchInput.value = ''
  refreshSearchClear()
  suggestBox.hidden = true
  if (!query) return
  query = ''
  if (rerender) void render()
}

const focusFirstSpark = (): void => {
  $$('#sparks .Spark', HTMLElement)[0]?.focus()
}

searchInput.addEventListener('input', () => {
  query = searchInput.value.trim()
  pickedLabel = null
  renderViews()
  renderBulk()
  void renderSparks()
  renderSuggest()
})

searchInput.addEventListener('keydown', (event) => {
  const open = !suggestBox.hidden
  // Nothing typed yet (the box has the focus from the start): / stays out, and the page's keys work
  if (searchInput.value === '' && event.key === '/') event.preventDefault()
  if (searchInput.value === '' && !open && (event.key === 'Escape' || event.key === 'Delete' || event.ctrlKey || event.metaKey)) return
  event.stopPropagation()
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!open || suggestIndex === suggestItems().length - 1) {
      suggestBox.hidden = true
      focusFirstSpark()
    } else highlight(suggestIndex + 1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (open) highlight(suggestIndex - 1)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (open) runSuggestion(suggestItems()[suggestIndex], event.altKey || event.ctrlKey || event.metaKey)
    else focusFirstSpark()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    if (open)
      suggestBox.hidden = true // first the list, so the sparks it filters show
    else if (searchInput.value) clearSearch()
    else searchInput.blur()
  }
})

searchInput.addEventListener('focus', renderSuggest)
searchInput.addEventListener('blur', () => {
  setTimeout(() => {
    suggestBox.hidden = document.activeElement !== searchInput || suggestBox.hidden
  }, 150)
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
    const text = `Merge ${groups.flat().length} sparks that share a URL into ${groups.length}, and new ones as they come. A backup is saved to Downloads first.`
    if (!(await confirm.ask({ title: 'Merge duplicates', text, button: 'Merge' }))) return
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
}

// A list row of only its preview says nothing: in the list, titles and labels can't both be hidden.
function isBlank(prefs: Prefs, name: string | undefined, value: string | undefined): boolean {
  if (prefs.layout !== 'list') return false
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
  else if (name === 'unlabeled') prefs.showUnlabeled = value === 'on'
  else if (name === 'offline') prefs.showOffline = value === 'on'
  else if (name === 'duplicates') prefs.mergeDuplicates = value === 'merge'
  if (prefs.layout === 'list' && !prefs.showTitle && !prefs.showLabels) prefs.showTitle = true // into the list with both hidden
}

function changePrefs(edit: (prefs: Prefs) => void): Promise<void> {
  return change((doc) => {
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

// In Edit, the group sidebar's right edge is dragged to resize it, or moved with the arrow keys.
const railResize = html('#railResize')
let resizeFrom: { x: number; width: number } | null = null

function resizeRail(width: number): void {
  applyGroupWidth(width)
  applyColumns(store.doc.prefs.columns)
}

function saveGroupWidth(): void {
  const width = groupWidth
  if (width === store.doc.prefs.groupWidth) return
  void changePrefs((prefs) => {
    prefs.groupWidth = width
  })
}

railResize.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  event.preventDefault()
  railResize.setPointerCapture(event.pointerId)
  resizeFrom = { x: event.clientX, width: groupWidth }
  document.body.classList.add('resizing')
})
railResize.addEventListener('pointermove', (event) => {
  if (resizeFrom) resizeRail(resizeFrom.width + event.clientX - resizeFrom.x)
})
railResize.addEventListener('lostpointercapture', () => {
  resizeFrom = null
  document.body.classList.remove('resizing')
  saveGroupWidth()
})
railResize.addEventListener('dblclick', () => {
  resizeRail(defaultPrefs().groupWidth)
  saveGroupWidth()
})
railResize.addEventListener('keydown', (event) => {
  const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
  if (!direction) return
  event.preventDefault()
  event.stopPropagation() // not the page's arrow keys, which move between sparks
  resizeRail(groupWidth + direction * RESIZE_STEP * (event.shiftKey ? 5 : 1))
  saveGroupWidth()
})

darkScheme.addEventListener('change', applyPrefs)
window.addEventListener('resize', () => {
  applyColumns(store.doc.prefs.columns)
  alignBars()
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
  searchInput.placeholder = narrow.matches ? 'Search' : 'Search or enter URL'
  viewPick.close()
  sortPick.close()
  if (narrow.matches && editing) setEditing(false)
  else void renderSparks()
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
// False when there was nothing to keep, so no file.
// With sync on, a copy goes to the FireDial folder in Google Drive or OneDrive too: the change reaches every
// browser, so the downloads folder of this one may not be where it's missed. The file here is
// what counts: without Drive, the change still goes ahead.
async function autoBackup(outcome: string): Promise<boolean> {
  if (isVanilla(store.doc)) return false
  let backup: { name: string; blob: Blob }
  try {
    backup = await writeBackup(true)
  } catch (error) {
    throw new Error(`The backup failed, so nothing was ${outcome}: ${errorText(error)}`, { cause: error })
  }
  await saveToDrive(backup.name, backup.blob).catch((error: unknown) => {
    console.warn('FireDial backup to Drive:', error)
    notify(`Backup not saved to ${cloudName()}`)
  })
  return true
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
  active = await store.replaceAll(data)
  thumbs.clear()
  colors.clear()
  selection.clear()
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
  importModal.title = 'Restoring'
  importModal.dismissible = false
  importProgress.hidden = false
  importDone.hidden = true
  importCancel.hidden = false
  importing = new AbortController()
  const closed = importModal.open()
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
  label: string
  run: () => void
  disabled?: boolean // there, but nothing to do: menus keep their places
}

async function copyUrl(spark: Spark): Promise<void> {
  await navigator.clipboard.writeText(spark.url)
  notify('URL copied')
}

const MANY_TABS = 15 // from here on, opening (or refreshing) that many pages asks first

async function openAll(view: View): Promise<void> {
  const urls = arrange(shownDoc(), view).map((spark) => spark.url)
  if (!urls.length) {
    notify(`${view.title} has no sparks`)
    return
  }
  await openUrls(urls, 'Open all')
}

async function openUrls(urls: readonly string[], title = 'Open'): Promise<void> {
  if (urls.length >= MANY_TABS && !(await confirm.ask({ title, text: `Open ${urls.length} tabs?`, button: 'Open', plain: true }))) return
  urls.forEach(openTab)
  notify(`Opened ${plural(urls.length, 'tab')}`)
}

// A new view with the marked sparks, or this one; named automatically, ready to rename.
async function newViewFrom(spark: Spark): Promise<void> {
  const ids = selection.has(spark.id) ? new Set(selection) : new Set([spark.id])
  await createView(nextViewName(store.doc.views), ids)
  clearSelection()
  focusViewName(active)
}

// Like a file manager: a right-click on a marked spark acts on all marked ones; on any other spark,
// it becomes the only marked one and the menu acts on it alone.
function sparkMenu(spark: Spark): MenuEntry[] {
  if (selection.size && !selection.has(spark.id)) changeSelection([spark.id])
  const marked = selection.size > 1 ? store.doc.sparks.filter((item) => selection.has(item.id)) : []
  return marked.length > 1 ? markedMenu(marked) : oneSparkMenu(spark)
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
    label: 'Labels',
    run: () => {
      if (!selection.has(spark.id)) changeSelection([spark.id])
      void openLabelModal()
    }
  }
  const fromThis = { icon: 'plus', label: 'New view from this', run: () => void newViewFrom(spark) }
  // In Edit, arranging comes first: Copy URL makes room for Labels and New view.
  return [
    open,
    { icon: 'edit', label: 'Edit spark', run: () => void openSparkModal(spark) },
    ...(editing ? [labels, fromThis] : []),
    { icon: 'image', label: 'Refresh preview', run: () => void refreshPreviews([spark]) },
    { icon: 'image-off', label: 'Clear preview', run: () => void clearPreviews([spark]), disabled: !spark.thumb },
    ...(editing ? [] : [copy]),
    { icon: 'trash', label: 'Delete', run: () => void deleteSpark(spark) }
  ]
}

// Everything here acts on all marked sparks, and says how many.
function markedMenu(sparks: readonly Spark[]): MenuEntry[] {
  const count = sparks.length
  const open = { icon: 'open', label: 'Open in new tabs', run: () => void openUrls(sparks.map((spark) => spark.url)) }
  if (narrow.matches) return [open]
  const [first] = sparks
  return [
    open,
    { icon: 'tag', label: 'Labels', run: () => void openLabelModal() },
    ...(first ? [{ icon: 'plus', label: 'New view from these', run: () => void newViewFrom(first) }] : []),
    { icon: 'image', label: 'Refresh previews', run: () => void refreshPreviews(sparks) },
    { icon: 'image-off', label: 'Clear previews', run: () => void clearPreviews(sparks), disabled: !sparks.some((spark) => spark.thumb) },
    { icon: 'trash', label: `Delete ${count}`, run: () => void deleteItems(new Set(sparks.map((spark) => spark.id)), new Set()) }
  ]
}

function viewMenu(view: View): MenuEntry[] {
  const own =
    view.kind === 'normal'
      ? [
          { icon: 'funnel', label: 'Edit view', run: () => void openRuleModal(view) },
          { icon: 'trash', label: 'Delete', run: () => void deleteOneView(view) }
        ]
      : []
  return [
    {
      icon: 'open',
      label: 'Open all',
      run: () => void openAll(view)
    },
    ...own
  ]
}

function pageMenu(): MenuEntry[] {
  const view = activeView()
  return [
    { icon: 'plus', label: 'Add spark', run: () => void openSparkModal() },
    { icon: 'plus', label: 'Add view', run: startNewGroup },
    ...(editing && view?.kind === 'normal' && !query ? [{ icon: 'funnel', label: 'Edit view', run: () => void openRuleModal(view) }] : []),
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
  const viewEl = node.closest('.Group')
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
      const entry = el('button', { type: 'button', class: 'ContextMenu__item', role: 'menuitem' }, icon(iconName), label)
      entry.disabled = disabled
      entry.addEventListener('click', () => {
        closeMenu()
        run()
      })
      return entry
    })
  )
  menu.hidden = false
  const { width, height } = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(0, Math.min(event.clientX, innerWidth - width - 4))}px`
  menu.style.top = `${Math.max(0, Math.min(event.clientY, innerHeight - height - 4))}px`
}

function closeMenu(): void {
  menu.hidden = true
}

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
})
document.addEventListener('scroll', closeMenu, true)
window.addEventListener('blur', closeMenu)

// Edit dialog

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
const knownNow = (): LabelName[] => knownLabels(store.doc)
const tooMany = (): boolean => sparkLabels.values.length > LIMITS.labelsPerSpark
const sparkLabels = new ChipField(html('#sparkLabels'), {
  known: knownNow,
  chip: (label, remove) => labelChip(label, remove),
  label: 'Labels',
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
  const load = el('button', { type: 'button', class: 'Button' }, `Load image from ${host}`)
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
    } else notify(`No preview could be taken of ${hostOf(url)}`)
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
    notify(`Not loaded: FireDial needs access to ${hostOf(link)}`)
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
    notify(error instanceof LimitError ? error.message : `Not loaded: ${hostOf(link)} didn't answer`)
  }
}

async function openSparkModal(spark?: Spark): Promise<void> {
  sparkModal.title = spark ? 'Edit spark' : 'Add spark'
  html('#sparkSave', sparkForm).textContent = spark ? 'Save' : 'Add'
  titleField.value = spark?.title ?? ''
  urlField.value = spark?.url ?? ''
  markUrl(null)
  const view = activeView()
  if (spark) await loadThumbs([spark])
  const srcBefore = spark ? thumbOf(spark) : ''
  draftSrc = srcBefore
  draftLink = ''
  sparkLabels.set(spark ? spark.labels : view?.kind === 'normal' ? [view.title] : [])
  renderPreview()

  if ((await sparkModal.open()) !== 'save') return

  const url = toSparkUrl(normalizeUrl(urlField.value))
  if (!url) return
  const title = toLabel(titleField.value)
  const src = draftSrc
  const newThumb = src && src !== srcBefore ? newThumbId() : null
  const thumb = src === srcBefore ? (spark?.thumb ?? null) : newThumb
  if (newThumb) thumbs.set(newThumb, src)
  const labels = [...sparkLabels.values]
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
}

// A URL that can't be saved: the field marked, and why in words under it.
const urlError = html('#sparkUrlError')
function markUrl(problem: string | null): void {
  fieldOf(urlField).classList.toggle('Field--invalid', problem !== null)
  urlField.toggleAttribute('aria-invalid', problem !== null)
  urlError.hidden = problem === null
  html('span', urlError).textContent = problem ?? ''
}

// No usable URL, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
sparkForm.addEventListener('submit', (event) => {
  sparkLabels.commit()
  if (tooMany()) {
    event.preventDefault()
    event.stopImmediatePropagation()
    sparkLabels.input.focus()
    return
  }
  if (urlField.value.trim() && toSparkUrl(normalizeUrl(urlField.value))) return
  event.preventDefault()
  event.stopImmediatePropagation()
  markUrl(urlField.value.trim() ? `URLs can't be over ${LIMITS.url} characters` : 'Add a URL')
  urlField.focus()
})

// Only title and URL change the preview: redrawing it for other fields makes the image flash.
sparkForm.addEventListener('input', (event) => {
  if (event.target === urlField) markUrl(null)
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
  renderTrash()
}

const DROP_MARKS = ['Spark--drop', 'Spark--dropAfter', 'Group--drop', 'Group--dropBefore', 'Group--dropAfter']

function clearDropMarks(): void {
  for (const node of $$(DROP_MARKS.map((mark) => `.${mark}`).join(', '), Element)) node.classList.remove(...DROP_MARKS)
}

function afterHalf(node: Element, event: MouseEvent, vertical: boolean): boolean {
  const rect = node.getBoundingClientRect()
  return vertical ? event.clientY > rect.top + rect.height / 2 : event.clientX > rect.left + rect.width / 2
}

grid.addEventListener('dragstart', (event) => {
  const tile = closest(event, '.Spark[data-id]')
  const id = tile ? sparkIdOf(tile) : null
  if (!tile || id === null || !editing) {
    event.preventDefault()
    return
  }
  const ids = selection.has(id) ? new Set(selection) : new Set([id])
  startDrag({ type: 'spark', ids })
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
      node.classList.toggle('Spark--dragging', drag?.type === 'spark' && nodeId !== null && drag.ids.has(nodeId))
    }
  })
})

grid.addEventListener('dragover', (event) => {
  if (drag?.type !== 'spark' || query) return
  const over = closest(event, '.Spark')
  if (!over) return
  const overId = sparkIdOf(over)
  if (overId !== null && drag.ids.has(overId)) return
  event.preventDefault()
  const after = overId !== null && afterHalf(over, event, false)
  clearDropMarks()
  over.classList.add(after ? 'Spark--dropAfter' : 'Spark--drop')
})

grid.addEventListener('drop', (event) => {
  const over = closest(event, '.Spark')
  if (drag?.type !== 'spark' || !over || query) return
  event.preventDefault()
  const { ids } = drag
  const targetId = sparkIdOf(over)
  const after = targetId !== null && afterHalf(over, event, false)
  endDrag()
  void reorderSparks(ids, targetId, after)
})

groupsNav.addEventListener('dragstart', (event) => {
  const viewEl = closest(event, '.Group')
  const id = viewEl ? viewIdOf(viewEl) : null
  if (!viewEl || id === null || closest(event, '.NameInput')) {
    event.preventDefault()
    return
  }
  startDrag({ type: 'view', id })
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', viewById(id)?.title ?? '')
    event.dataTransfer.setDragImage(viewEl, 16, viewEl.offsetHeight / 2)
  }
  requestAnimationFrame(() => {
    viewEl.classList.add('Group--dragging')
    if (markedViews.has(id)) for (const row of $$('.Group--marked', Element)) row.classList.add('Group--dragging')
  })
})

groupsNav.addEventListener('dragover', (event) => {
  const over = closest(event, '.Group')
  if (!drag || !over) return
  const overId = viewIdOf(over)
  if (drag.type === 'view' && (overId === drag.id || (overId !== null && markedViews.has(drag.id) && markedViews.has(overId)))) return
  event.preventDefault()
  clearDropMarks()
  if (drag.type === 'spark') over.classList.add('Group--drop')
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
  endDrag()
  if (current.type === 'spark') {
    clearSelection()
    void addSparksTo(current.ids, target)
  } else {
    void reorderView(current.id, target, after)
  }
})

function endDrag(): void {
  drag = null
  clearDropMarks()
  document.body.classList.remove('dragging')
  trash.classList.remove('Trash--over')
  renderTrash()
  for (const node of $$('.Spark--dragging, .Group--dragging', Element)) {
    node.classList.remove('Spark--dragging', 'Group--dragging')
  }
}

document.addEventListener('dragend', endDrag)

// The trash: anything dragged here is deleted, and an item that's marked takes all marks along.

const labelBulk = $('#labelBulk', HTMLButtonElement)
const removeButton = $('#removeFromView', HTMLButtonElement)
const refreshBulk = $('#refreshBulk', HTMLButtonElement)
const clearBulk = $('#clearBulk', HTMLButtonElement)
const trash = html('#trash')

async function throwAway(dragged: Drag): Promise<void> {
  const marked = dragged.type === 'spark' ? [...dragged.ids].some((id) => selection.has(id)) : markedViews.has(dragged.id)
  if (marked) await deleteMarked()
  else if (dragged.type === 'spark') await deleteItems(dragged.ids, new Set())
  else await deleteItems(new Set(), new Set([dragged.id]))
}

trash.addEventListener('dragover', (event) => {
  if (!drag) return
  event.preventDefault()
  trash.classList.add('Trash--over')
})

trash.addEventListener('dragleave', (event) => {
  if (!(event.relatedTarget instanceof Node) || !trash.contains(event.relatedTarget)) trash.classList.remove('Trash--over')
})

trash.addEventListener('drop', (event) => {
  if (!drag) return
  event.preventDefault()
  const dragged = drag
  endDrag()
  trash.classList.add('Trash--gulp')
  void throwAway(dragged)
})

trash.addEventListener('animationend', () => {
  trash.classList.remove('Trash--gulp')
})

// Edit mode: drag a box to select sparks and views (Shift adds to it). It starts on empty space,
// or on a view: there it waits for the mouse to move, because a click shows the view.

const main = html('#main')
let band: { x: number; y: number; sparks: Set<SparkId>; views: Set<ViewId>; before: Marks; box: HTMLElement | null } | null = null
let bandDrawn = false

function startBand(event: PointerEvent): void {
  const adding = event.shiftKey
  closeMenu()
  band = {
    x: event.clientX,
    y: event.clientY,
    sparks: new Set(adding ? selection : []),
    views: new Set(adding ? markedViews : []),
    before: marks(),
    box: null
  }
}

main.addEventListener('pointerdown', (event) => {
  if (!editing || event.button !== 0 || closest(event, '.Spark')) return
  if (event.target === main && event.offsetX >= main.clientWidth) return // scrollbar
  event.preventDefault()
  startBand(event)
  if (!event.shiftKey) clearSelection()
})

// Above the sparks too: the space around the search and the sort, not their controls.
html('.Top').addEventListener('pointerdown', (event) => {
  if (!editing || event.button !== 0 || closest(event, 'input, button, label, a, [role], .Suggest')) return
  event.preventDefault()
  startBand(event)
  if (!event.shiftKey) clearSelection()
})

html('.Rail').addEventListener('pointerdown', (event) => {
  if (!editing || event.button !== 0 || closest(event, '.Handle, .NameInput, .NewGroup, .NewGroupInput, .Rail__resize')) return
  if (event.target === groupsNav && event.offsetX >= groupsNav.clientWidth) return // scrollbar
  startBand(event)
})

document.addEventListener('pointermove', (event) => {
  if (!band) return
  const left = Math.min(band.x, event.clientX)
  const top = Math.min(band.y, event.clientY)
  const width = Math.abs(event.clientX - band.x)
  const height = Math.abs(event.clientY - band.y)
  if (!band.box) {
    if (width < 4 && height < 4) return
    band.box = document.body.appendChild(el('div', { class: 'Band' }))
  }
  Object.assign(band.box.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
  const inBox = (node: Element): boolean => {
    const rect = node.getBoundingClientRect()
    return rect.left < left + width && rect.right > left && rect.top < top + height && rect.bottom > top
  }
  const sparks = new Set(band.sparks)
  const views = new Set(band.views)
  for (const tile of tiles().filter(inBox)) {
    const id = sparkIdOf(tile)
    if (id !== null) sparks.add(id)
  }
  for (const row of $$('.Group', HTMLElement).filter(inBox)) {
    const id = viewIdOf(row)
    if (id !== null) views.add(id)
  }
  setSelection(sparks, views)
})

const endBand = (): void => {
  if (band?.box) {
    selectionTrail.record(band.before, marks())
    band.box.remove()
    bandDrawn = true // the click that ends a box is no click on what's under it
    setTimeout(() => {
      bandDrawn = false
    }, 0)
  }
  band = null
  renderHistory()
}
document.addEventListener('pointerup', endBand)
document.addEventListener('pointercancel', endBand)

// Clicks and keyboard

const actions: Readonly<Record<string, (event: Event) => void>> = {
  undo: () => void undo(),
  redo: () => void redo(),
  'toggle-edit': () => {
    setEditing(!editing)
  },
  'new-group': startNewGroup,
  trash: () => {
    if (markCount()) void deleteMarked()
    else notify('Drag sparks or views here to delete them')
  },
  'label-bulk': () => void openLabelModal(),
  'remove-from-view': () => void removeFromActive(new Set(selection)),
  'cancel-refresh': () => {
    refreshing?.abort()
  },
  'refresh-bulk': () => void refreshPreviews(store.doc.sparks.filter((spark) => selection.has(spark.id))),
  'clear-bulk': () => void clearPreviews(store.doc.sparks.filter((spark) => selection.has(spark.id))),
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
  'ask-reset-settings': () => void askThen(RESET_SETTINGS, resetSettings),
  'allow-sites': () => void askIconAccess().then(showSiteAccess),
  'check-offline': () => void checkOffline(askIconAccess()), // only the click itself may ask
  'ask-start-over': () => void askThen(acrossBrowsers(START_OVER), startOver),
  'load-examples': () => void loadExamples(false),
  'filter-view': () => {
    const view = activeView()
    if (view) void openRuleModal(view)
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
    const offline = name === 'offline' && value === 'on' // sparks opened are checked: that asks the sites
    const access = icons || offline ? askIconAccess() : Promise.resolve(false) // only the click itself may ask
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
    if (chipView && isListed(chipView.id)) setActive(chipView.id)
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
    } else sparkOpened(spark.url)
    return // the link opens the spark
  }

  const viewEl = closest(event, '.Group')
  const view = viewEl ? viewById(viewIdOf(viewEl)) : undefined
  if (view && !bandDrawn && !closest(event, '.NameInput')) setActive(view.id)
})

// A middle click on a view opens all its sparks, like a middle click on a spark opens that one.
document.addEventListener('mousedown', (event) => {
  if (event.button === 1 && closest(event, '.Group')) event.preventDefault() // no autoscroll
})

document.addEventListener('auxclick', (event) => {
  if (event.button !== 1) return
  const viewEl = closest(event, '.Group')
  if (viewEl) {
    event.preventDefault()
    const view = viewById(viewIdOf(viewEl))
    if (view && !closest(event, '.NameInput')) void openAll(view)
    return
  }
  const tile = closest(event, '#sparks .Spark[data-id]')
  if (!tile) return
  const url = sparkById(sparkIdOf(tile))?.url ?? ''
  if (editing || isBlocked(url)) event.preventDefault()
  if (!editing && isBlocked(url)) void copyBlocked(url)
  else if (!editing && url) sparkOpened(url)
})

const ARROW_STEPS: Readonly<Record<string, number | 'down' | 'up'>> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'down', ArrowUp: 'up' }

document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || isTyping()) return

  const key = event.key.toLowerCase()
  const mod = event.ctrlKey || event.metaKey
  if (event.key === 'Escape') {
    closeMenu()
    if (markCount()) changeSelection([], [])
    else if (editing) setEditing(false)
    else if (query) clearSearch()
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
    changeSelection([...selection, ...visibleSparks().map((spark) => spark.id)])
    return
  }

  const focused = document.activeElement
  const viewEl = focused?.closest('.Group')
  if (viewEl instanceof HTMLElement && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    const id = viewIdOf(viewEl)
    if (id !== null) setActive(id)
    return
  }
  if (focused instanceof HTMLElement && focused.matches('.AddSpark') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    openAddTile(focused)
    return
  }

  if (event.key === 'Delete' && markCount()) {
    event.preventDefault()
    void deleteMarked()
    return
  }

  const tile = focused?.closest('#sparks .Spark')
  // Enter on a link clicks it; a spark without href (see sparkTile) gets that click here.
  if (event.key === 'Enter' && tile instanceof HTMLAnchorElement && tile === focused && !tile.hasAttribute('href')) {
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
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
    const offset = step === 'down' ? columns : step === 'up' ? -columns : step
    const index = all.indexOf(tile) + offset
    if (index < 0) searchInput.focus()
    else all[Math.min(index, all.length - 1)]?.focus()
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
const wantsIcon = (spark: Spark): boolean => !spark.thumb || store.doc.prefs.showIcons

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

// Icons found: kept, and the sparks drawn anew with them. Nothing found draws nothing.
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

// Check: every spark's URL, to find the offline ones. Results show as they come in; the end says
// how many are offline, as the Edit panel covers the sparks.
const checkCard = html('#checkCard')
const checkBar = $('#checkBar', HTMLProgressElement)
const checkButton = $('#checkOffline', HTMLButtonElement)

async function checkOffline(access: Promise<boolean>): Promise<void> {
  if (checking) return
  if (!(await access)) {
    notify('Check needs site access')
    return
  }
  const urls = [...new Set(store.doc.sparks.map((spark) => spark.url))].filter((url) => {
    const origin = originOf(url)
    return isCheckable(url) && origin !== null && !thisBrowser.closedSites.has(origin)
  })
  checking = true
  applyPrefs()
  let batch = new Map<string, boolean>()
  const show = async (): Promise<void> => {
    const shown = batch
    if (!shown.size) return // nothing new: the grid stays as it is
    batch = new Map()
    await checks.save(shown)
    await refreshOffline()
    await renderSparks()
  }
  const timer = setInterval(() => void show(), ICON_BATCH)
  try {
    showCheckCard(0, urls.length)
    const { found, connected } = await checkAll(urls, {
      onDone: showCheckCard,
      onFound: (url, offline) => batch.set(url, offline)
    })
    clearInterval(timer)
    batch = found
    await show()
    const offline = store.doc.sparks.filter((spark) => offlineUrls.has(spark.url)).length
    if (urls.length && !connected) notify('No connection')
    else notify(offline ? `${plural(offline, 'spark')} offline` : 'No sparks offline')
    if (isSyncing()) void browser.runtime.sendMessage({ sync: 'now' }).catch(() => undefined)
  } finally {
    clearInterval(timer)
    checking = false
    checkCard.hidden = true
    applyPrefs()
  }
}

function showCheckCard(done: number, total: number): void {
  html('#checkCardText').textContent = percent('Checking sparks', done, total)
  checkBar.value = total ? done / total : 0
  checkCard.hidden = false
}

// Checks another tab or the background made: read again, and shown if Offline changes.
browserKeyValue.onChanged((keys) => {
  const urls = [...keys].map(urlOfKey).filter((url) => url !== null)
  if (!urls.length) return
  checks.forget(urls)
  redrawOffline()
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

// Once the tab has loaded, after PAGE_WAIT, or on a cancel.
function tabLoaded(tabId: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      browser.tabs.onUpdated.removeListener(listen)
      signal.removeEventListener('abort', done)
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', done)
    const listen = (id: number, info: browser.tabs._OnUpdatedChangeInfo): void => {
      if (id === tabId && info.status === 'complete') done()
    }
    const timer = setTimeout(done, PAGE_WAIT)
    browser.tabs.onUpdated.addListener(listen)
    // It may have loaded before the listener was there.
    void browser.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === 'complete') done()
      },
      () => {
        done()
      }
    )
  })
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
      src = await shrinkImage(await thisBrowser.capture(tab))
    } catch {
      // the browser doesn't let this page be captured
    }
    const stopped = (): boolean => cancel.signal.aborted // read anew: closing the tab cancels meanwhile
    if (note && !stopped()) {
      await thisBrowser.noteOnPage(async () => {
        await browser.scripting.executeScript({ target: { tabId }, func: showToast, args: toastArgs(note, store.doc.prefs) }).catch(() => undefined)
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
  if (chosen.size) {
    await change(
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
  // Cancelled ones aren't failures: the card going away says enough.
  if (chosen.size < tried) notify(chosen.size ? `Refreshed ${chosen.size} of ${plural(tried, 'preview')}` : 'No preview could be taken')
}

// Labels for every marked spark: add some, or remove some.
const labelModal = new Modal($('#labelModal', HTMLDialogElement), 'Labels')
const bulkLabels = new ChipField(html('#bulkLabels'), {
  known: knownNow,
  chip: (label, remove) => labelChip(label, remove),
  label: 'Labels'
})
let bulkMode: 'add' | 'remove' = 'add'

// No label, no closing. Registered before the modal's listener.
labelModal.form.addEventListener('submit', (event) => {
  bulkMode = event.submitter instanceof HTMLButtonElement && event.submitter.value === 'remove' ? 'remove' : 'add'
  bulkLabels.commit()
  if (bulkLabels.values.length) return
  event.preventDefault()
  event.stopImmediatePropagation()
  bulkLabels.input.focus()
})

async function openLabelModal(): Promise<void> {
  const ids = new Set(selection)
  if (!ids.size) return
  html('#labelModalText').textContent = `Add or remove these labels on ${plural(ids.size, 'spark')}.`
  bulkLabels.set([])
  if ((await labelModal.open()) !== 'save') return
  const labels = [...bulkLabels.values]
  const mode = bulkMode
  await change((doc) => {
    const marked = doc.sparks.filter((spark) => ids.has(spark.id))
    if (mode === 'add') addLabels(marked, labels)
    else removeLabels(marked, labels)
    return undefined
  })
}

// A view's filter: it starts with all sparks or with its own (those with its label, which always
// show), includes the sparks with some labels and excludes those with others. The grid shows the
// result while the dialog is open, and the dialog how many that is.
const ruleModal = new Modal($('#ruleModal', HTMLDialogElement), 'Edit view')
const ruleAll = html('#ruleAll')
const viewNameField = $('[name=title]', HTMLInputElement, ruleModal.form)
const refreshViewNameClear = clearable(viewNameField)
const viewNameError = html('#viewNameError')
const viewNameProblem = (text: string): string | null => (text.trim() ? labelProblem(text) : 'Add a name')

// A name that can't be saved: the field marked, and why in words under it.
function markViewName(problem: string | null): void {
  fieldOf(viewNameField).classList.toggle('Field--invalid', problem !== null)
  viewNameField.toggleAttribute('aria-invalid', problem !== null)
  viewNameError.hidden = problem === null
  html('span', viewNameError).textContent = problem ?? ''
}
// From all sparks the labels narrow the view down (Require), from its own they add to it (Include).
const INCLUDE_WORDS = {
  all: ['Require all of', '#i-funnel'],
  none: ['Include any of', '#i-plus']
} as const
let ruleView: ViewId | null = null

// The labels a filter can pick: all but the view's own, and none that's in the other field already.
const ruleLabels = (other: () => readonly LabelName[]): LabelName[] => {
  const view = ruleView === null ? undefined : viewById(ruleView)
  return knownLabels(store.doc).filter((label) => !(view && sameLabel(label, view.title)) && !other().some((each) => sameLabel(each, label)))
}
const labelCount = (label: LabelName): number => store.doc.sparks.filter((spark) => carries(spark, label)).length
const ruleField = (id: string, label: string, other: () => readonly LabelName[]): ChipField =>
  new ChipField(html(id), {
    known: () => ruleLabels(other),
    chip: (name, remove) => labelChip(name, remove),
    label,
    count: labelCount,
    onChange: () => {
      previewRule()
    }
  })
const ruleInclude: ChipField = ruleField('#ruleInclude', 'Include', () => ruleExclude.values)
const ruleExclude: ChipField = ruleField('#ruleExclude', 'Exclude', () => ruleInclude.values)

const ruleBaseAll = (): boolean =>
  $$('button', HTMLButtonElement, ruleAll).some((button) => button.dataset['value'] === 'on' && button.getAttribute('aria-pressed') === 'true')

function renderRuleAll(on: boolean): void {
  for (const button of $$('button', HTMLButtonElement, ruleAll)) button.setAttribute('aria-pressed', String((button.dataset['value'] === 'on') === on))
  const [head, symbol] = on ? INCLUDE_WORDS.all : INCLUDE_WORDS.none
  $('#ruleIncludeIcon use', SVGUseElement).setAttribute('href', symbol)
  html('#ruleIncludeHead').textContent = head
  ruleInclude.input.setAttribute('aria-label', head)
}

// The grid follows the dialog; nothing is saved yet.
function previewRule(): void {
  if (ruleView === null) return
  draftRule = { view: ruleView, rule: { all: ruleBaseAll(), include: [...ruleInclude.values], exclude: [...ruleExclude.values] } }
  renderViews()
  void renderSparks()
}

async function openRuleModal(view: View): Promise<void> {
  if (view.kind !== 'normal') return
  setActive(view.id)
  ruleView = null // no preview while the fields are filled
  viewNameField.value = view.title
  markViewName(null)
  refreshViewNameClear()
  renderRuleAll(view.rule.all)
  ruleInclude.set(view.rule.include)
  ruleExclude.set(view.rule.exclude)
  ruleView = view.id
  previewRule()
  const saved = (await ruleModal.open()) === 'save'
  ruleInclude.commit()
  ruleExclude.commit()
  previewRule()
  const rule = draftRule?.rule
  draftRule = null
  ruleView = null
  if (!saved || !rule) {
    void render()
    return
  }
  const title = viewNameField.value
  await change((doc) => {
    const target = doc.views.find((each) => each.id === view.id)
    if (!target) return undefined
    target.rule = rule
    return title.trim() === target.title ? undefined : renameView(doc, target, title).id
  })
}

// No usable name, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
ruleModal.form.addEventListener('submit', (event) => {
  const problem = viewNameProblem(viewNameField.value)
  if (!problem) return
  event.preventDefault()
  event.stopImmediatePropagation()
  markViewName(problem)
  viewNameField.focus()
})
viewNameField.addEventListener('input', () => {
  markViewName(null)
})

ruleAll.addEventListener('click', (event) => {
  const button = closest(event, 'button')
  if (!button) return
  renderRuleAll(button.dataset['value'] === 'on')
  previewRule()
})

// Deleting views: the views alone, their labels staying on the sparks, or their sparks with them.
const deleteViewModal = new Modal($('#deleteViewModal', HTMLDialogElement), 'Delete')
let deleteChoice = ''
deleteViewModal.form.addEventListener('submit', (event) => {
  deleteChoice = event.submitter instanceof HTMLButtonElement ? event.submitter.value : ''
})

async function askDeleteViews(views: readonly View[]): Promise<'view' | 'sparks' | null> {
  const names = views.length === 1 ? (views[0]?.title ?? '') : plural(views.length, 'view')
  const own = store.doc.sparks.filter((spark) => views.some((view) => spark.labels.some((label) => sameLabel(label, view.title)))).length
  deleteViewModal.title = `Delete ${names}`
  html('#deleteViewText').textContent = own ? `Delete ${names} only, or with ${own === 1 ? 'its spark' : `its ${plural(own, 'spark')}`}?` : `Delete ${names}?`
  $('#deleteViewModal [value=sparks]', HTMLButtonElement).hidden = !own
  deleteChoice = ''
  if ((await deleteViewModal.open()) !== 'save') return null
  return deleteChoice === 'sparks' ? 'sparks' : 'view'
}

// "FireDial's bookmark folder": the bookmarks FireDial keeps in step with the sparks.
const IMPORT: Question = {
  title: 'Restore backup',
  text: "Restore a backup. This will replace all sparks and views, and FireDial's bookmark folder.",
  button: 'Restore'
}
const DELETE_EVERYTHING: Question = {
  title: 'Delete all',
  text: "Delete all. This will delete all sparks and views, and FireDial's bookmark folder.",
  button: 'Delete all'
}
const START_OVER: Question = {
  title: 'Start over',
  text: "Start over as a fresh install. This will delete all sparks and views, and FireDial's bookmark folder, and reset the settings.",
  button: 'Start over'
}
const LOAD_EXAMPLES: Question = {
  title: 'Load examples',
  text: "Load the examples. This will replace all sparks and views, and FireDial's bookmark folder.",
  button: 'Load examples'
}
const RESET_SETTINGS: Question = {
  title: 'Reset settings',
  text: 'Reset settings back to their defaults. This is safe for sparks and views.',
  button: 'Reset settings'
}

async function askThen(question: Question, run: () => Promise<void>): Promise<void> {
  if (await confirm.ask(question)) await run()
}

async function resetSettings(): Promise<void> {
  await changePrefs((prefs) => {
    Object.assign(prefs, defaultPrefs())
  })
}

// The bookmarks in the FireDial folder go too: left there, they would come back as sparks.
async function deleteEverything(): Promise<void> {
  const saved = await withProgress('Delete all', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('deleted')
    showImport('Deleting')
    await replaceData({ views: [], sparks: [], prefs: defaultPrefs() })
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved) notify(backupSaved())
  void welcome()
}

// Where the backup before a change went: the downloads folder, and the cloud with sync on.
const backupSaved = (): string => `Backup saved to Downloads${isSyncing() ? ` and ${cloudName()}` : ''}`

// The examples in defaults.json, with the default settings.
const demoSparks = async (): Promise<ImportedData> => readBackup(await (await fetch(browser.runtime.getURL('defaults.json'))).text())

// As a fresh install: empty, the default settings and the welcome.
async function startOver(): Promise<void> {
  const saved = await withProgress('Start over', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('replaced')
    showImport('Starting over')
    await replaceData({ views: [], sparks: [], prefs: defaultPrefs() })
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved) notify(backupSaved())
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
  if (isVanilla(store.doc)) {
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
  if (saved) notify(backupSaved())
  return true
}

// The view list, the Edit panel and every dialog show when they scroll on; the view list without
// the chevron: always in sight, it would keep nudging.
scrollHints(html('#groups'))
scrollHints($('.Options__body', HTMLElement), 'options')

async function start(): Promise<void> {
  if (!('browser' in globalThis)) throw new Error('browser API missing')
  const [, { activeView: last, reveal }, stored] = await Promise.all([store.load(), browserKeyValue.get(['activeView', 'reveal']), store.colors()])
  active = isViewId(last) && isListed(last) ? last : firstViewId()
  revealing = isSparkId(reveal) ? reveal : null
  for (const [id, color] of stored) colors.set(id, color)
}

// Opened from the toast of a spark just added: shows it, without entering edit mode.
function revealSpark(id: SparkId): void {
  void browserKeyValue.remove('reveal')
  const reveal = { id, since: performance.now(), found: false }
  revealed = reveal
  highlightRevealed()
  setTimeout(() => {
    if (revealed !== reveal) return // another spark by now
    revealed = null
    for (const tile of $$('#sparks .Spark--reveal', HTMLElement)) tile.classList.remove('Spark--reveal')
  }, REVEAL_TIME)
}

// Every redraw makes new tiles, e.g. for an icon that comes late: the new one is highlighted too,
// its animation going on where the old one's was.
function highlightRevealed(): void {
  if (!revealed) return
  const { id, since, found } = revealed
  const tile = tiles().find((each) => each.dataset['id'] === String(id))
  if (!tile) return
  if (!found) tile.scrollIntoView({ block: 'center' })
  revealed.found = true
  tile.style.animationDelay = `${since - performance.now()}ms`
  tile.classList.add('Spark--reveal')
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
  if (revealing !== null) revealSpark(revealing)
  else if (document.activeElement === document.body) searchInput.focus() // in case the page loaded without focus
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
