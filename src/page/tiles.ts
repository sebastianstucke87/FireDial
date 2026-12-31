// The sparks on the page, as tiles or rows, and the views and labels shown as tiles.

import { hostOf, letterOf, shortUrl } from '../contents.ts'
import type { Fill } from '../fill.ts'
import { SMALL_ICON } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import { entryOf, iconOfView, isLabelId } from '../lists.ts'
import type { Side } from '../lists.ts'
import { isBlocked, knownLabels, LabelName, plural } from '../model.ts'
import type { Spark, ThumbId, View } from '../model.ts'
import { keptChips, meant, namedLike } from '../search.ts'
import { ChipRuler } from '../ui/chipruler.ts'
import { $$, el, html, icon } from '../ui/dom.ts'
import { closedByKey } from '../ui/editable.ts'
import { emptyPage } from '../ui/empty.ts'
import { readFill, showFill, SMALL_IMAGE } from '../ui/preview.ts'
import { clickDone } from '../ui/press.ts'
import { urlField as openUrlField } from '../ui/urlfield.ts'
import { plainText, userText } from '../ui/usertext.ts'
import { isSearchKept, keepEntry } from './back.ts'
import { main } from './box.ts'
import { sparksIn } from './contextmenu.ts'
import { applyLayout, applyPrefs, isRows } from './look.ts'
import { renderBar, renderSelection, tiles, unmarkUnseen } from './marking.ts'
import { holdPlace, takePlace } from './place.ts'
import { renderChips, searchCount, searchInput } from './searchbox.ts'
import { grid, isMarkedRow, labelChip, renderViews, shownDoc, visibleSparks } from './sidebar.ts'
import { findIcons, iconOf, originsOf, siteIcons, wantsIcon } from './siteicons.ts'
import { addSparkFromUrl, sparkReveal, urlProblem } from './sparks.ts'
import {
  byLabel,
  checks,
  FILL_SAVE_DELAY,
  fills,
  isOnEntry,
  isTyping,
  listing,
  lists,
  narrow,
  pageLabel,
  searching,
  selection,
  state,
  store,
  thumbs,
  viewIdOf,
  thisBrowser
} from './state.ts'
import { isTour } from './touring.ts'
import { showWelcome } from './welcome.ts'

export async function loadThumbs(sparks: readonly Spark[]): Promise<void> {
  const missing = sparks
    .map((spark) => spark.thumb)
    .filter((thumb) => thumb !== null)
    .filter((thumb) => !thumbs.has(thumb))
  for (const [id, src] of await store.thumbs(missing)) thumbs.set(id, src)
}

export const thumbOf = (spark: Spark): string => (spark.thumb ? (thumbs.get(spark.thumb) ?? '') : '')

let labelsBefore: readonly LabelName[] = []
export function render(): Promise<void> {
  applyPrefs()
  const known = knownLabels(store.doc)
  state.search = keptChips(state.search, known, labelsBefore) // a label gone takes its chip along
  labelsBefore = known
  renderChips()
  renderViews()
  renderSelection()
  void refreshOffline()
  return renderSparks()
}

// What Offline lists, read for the URLs not read yet; drawn again only if it changed.
export async function refreshOffline(): Promise<void> {
  const urls = [...new Set(store.doc.sparks.map((spark) => spark.url))]
  await checks.load(urls)
  const [found, checked] = [checks.offline(urls), checks.checked(urls)]
  if (checked === state.offline.checked && found.size === state.offline.urls.size && found.isSubsetOf(state.offline.urls)) return
  state.offline = { urls: found, checked }
  if (!isTyping()) renderViews()
  if (isOnEntry('offline')) void renderSparks()
}

// The open view's sparks, or those the search finds.
export async function renderSparks(): Promise<void> {
  const token = ++state.renderToken
  const sparks = visibleSparks()
  searchCount.textContent = searching() ? plural(sparks.length, 'spark') : ''
  await loadThumbs(sparks)
  await siteIcons.load(originsOf(sparks.filter(wantsIcon)))
  await clickDone()
  if (token !== state.renderToken) return
  const tiled = tiledViews()
  unmarkUnseen(
    sparks.map((spark) => spark.id),
    tiled
  )
  void findIcons(sparks)
  const hasTile = !searching() && !narrow.matches && !entryOf(state.active)
  const empty = sparks.length || tiled.length ? null : emptyMain()
  applyLayout()
  const before = [...tiles(), ...viewTiles()]
  const focused = before.findIndex((tile) => tile.contains(document.activeElement))
  const focusedId = viewIdOf(before[focused] ?? grid)
  grid.replaceChildren(
    ...(searching() && !state.search.among && sparks.length ? [groupHead('flame', 'Sparks')] : []),
    ...sparks.map(sparkTile),
    ...viewGroup('views', tiled),
    ...viewGroup('labels', tiled),
    ...(hasTile ? lastTiles() : [])
  )
  grid.classList.toggle('Sparks--twins', isOnEntry('duplicates'))
  if (isOnEntry('duplicates')) showTwins(sparks)
  chipRows = tiles().flatMap((tile, index) => {
    const box = tile.querySelector<HTMLElement>('.Chips')
    const labels = [...(sparks[index]?.labels ?? [])].sort(byLabel)
    return box && labels.length ? [{ box, labels, shown: -1 }] : []
  })
  tileSizes.disconnect()
  tileSizes.observe(ruler.widest)
  if (chipRows[0]) tileSizes.observe(chipRows[0].box)
  const first = firstTile()
  if (first) tileSizes.observe(first)
  fitChips()
  keepTileHeight() // before the scroll place is set, which depends on it
  for (const old of $$('#main > .Empty', Element)) old.remove()
  if (empty) grid.after(empty)
  if (focused >= 0) {
    const all = [...tiles(), ...viewTiles()]
    ;(all.find((tile) => viewIdOf(tile) === focusedId) ?? all[Math.min(focused, all.length - 1)] ?? searchInput).focus({ preventScroll: true })
  }
  if (state.arrival) main.scrollTop = state.arrival.scroll // shown where it was left
  state.arrival = null
  holdPlace()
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
// The first tile is watched too: it's always laid out, those out of sight tell of no new size.
const tileSizes = new ResizeObserver(() => {
  fitChips()
  keepTileHeight()
  takePlace()
})

const firstTile = (): Element | null => grid.querySelector(':scope > a.Spark')

// Tiles out of sight aren't laid out (see newtab.css): they take the first one's height, so the
// scrollbar and the place Back goes back to are right.
function keepTileHeight(): void {
  const first = firstTile()
  if (!first) return
  const { height, paddingTop, paddingBottom } = getComputedStyle(first)
  const content = Number.parseFloat(height) - Number.parseFloat(paddingTop) - Number.parseFloat(paddingBottom)
  if (content > 0) grid.style.setProperty('--tile-height', `${content}px`)
}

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
  if (isOnEntry('offline')) return emptyPage(state.offline.checked || !store.doc.sparks.length ? 'No offline sparks' : 'Not checked yet')
  return narrow.matches ? emptyPage('No sparks') : null
}

let fillSave = 0

function rememberFill(id: ThumbId, fill: Fill): void {
  fills.set(id, fill)
  clearTimeout(fillSave)
  fillSave = window.setTimeout(() => void store.saveFills(fills), FILL_SAVE_DELAY)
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

// Marks the images drawn smaller than they are, by the screen's pixels, for the style to sharpen.
let sizes: ResizeObserver | null = null
function watchShrunk(img: HTMLImageElement): void {
  sizes ??= new ResizeObserver((entries) => {
    for (const { target, devicePixelContentBoxSize } of entries) {
      const box = devicePixelContentBoxSize[0]
      if (target instanceof HTMLImageElement && box)
        target.classList.toggle('Shrunk', target.naturalWidth > box.inlineSize || target.naturalHeight > box.blockSize)
    }
  })
  sizes.observe(img, { box: 'device-pixel-content-box' })
}

// thumb: the image's id, null for one that isn't stored yet.
export function thumbBox(preview: { title: string; url: string }, src: string, thumb: ThumbId | null): HTMLElement {
  const box = el('div', { class: 'Thumb' })
  const known = thumb ? fills.get(thumb) : undefined
  const letter = (): HTMLElement => el('span', { class: 'Letter', 'aria-hidden': 'true' }, letterOf(preview))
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
      if (thisBrowser.sharpensPreviews) watchShrunk(img)
      if (known === undefined) {
        const fill = readFill(img) ?? { wide: '', square: '' }
        showFill(box, fill)
        if (thumb) rememberFill(thumb, fill)
      }
      if (big === undefined && img.naturalWidth <= SMALL_ICON) {
        void upscaledOf(src, img).then((url) => {
          if (url) img.src = url
        })
      }
    },
    { once: true }
  )
  if (known) showFill(box, known)
  box.append(img)
  return box
}

// In Edit, sparks FireDial can't open have no href: Firefox starts no drag on a link to file: and
// the like, so they couldn't be moved. A tab stop keeps them in the arrow-key walk.
function sparkTile(spark: Spark): HTMLElement {
  const host = hostOf(spark.url)
  const linked = !state.editing || !isBlocked(spark.url)
  return el(
    'a',
    {
      class: `Spark${selection.has(spark.id) ? ' Spark--selected' : ''}`,
      href: linked ? spark.url : undefined,
      tabindex: linked ? undefined : 0,
      draggable: state.editing,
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

export const emptyOnes = (): View[] => lists.empty(store.doc, shownDoc().views)
// The views and labels the page shows as tiles, beside the sparks: those a search finds, or Empty's.
export function tiledViews(): View[] {
  if (!searching()) return isOnEntry('empty') ? emptyOnes() : []
  const { own, labels } = listing(store.doc.views)
  return namedLike(
    meant(state.search, knownLabels(store.doc), state.arrowed),
    [own, labels].flatMap((views) => views.toSorted((a, b) => byLabel(a.title, b.title)))
  )
}
export const viewTiles = (): HTMLElement[] => $$('#sparks .ViewTile', HTMLElement)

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
      draggable: state.editing,
      'data-view': view.id,
      title: view.title,
      'aria-label': plainText([userText(view.title), `, ${isLabelId(view.id) ? 'label' : 'view'}`]),
      'aria-description': isMarked ? 'Selected' : ''
    },
    el('div', { class: 'Thumb' }, icon(iconOfView(view))),
    el('div', { class: 'Text' }, el('div', { class: 'Title' }, view.title), searching() && el('div', { class: 'Host' }, plural(sparksIn(view).length, 'spark')))
  )
}

// The + tile, and after it, while there's no spark, the way back to the welcome.
const lastTiles = (): HTMLElement[] => (isTour || store.doc.sparks.length ? [addTile()] : [addTile(), getStartedTile()])

// The way back to the welcome while there's no spark: a button laid out as the + tile, no spark.
function getStartedTile(): HTMLElement {
  const tile = el(
    'button',
    { type: 'button', class: 'Spark AddSpark GetStarted Skeleton', title: 'Get started', 'aria-label': 'Get started' },
    ...addTile().childNodes
  )
  html('.Plus', tile).replaceChildren(icon('rocket'), 'Get started')
  tile.addEventListener('click', () => {
    showWelcome('first')
  })
  return tile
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

export function openAddTile(tile: HTMLElement): void {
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

export function setUpTiles(): void {
  html('#app').append(ruler.node)
}
