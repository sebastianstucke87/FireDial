// The sparks on the phone page, as tiles: those near the screen have their previews, the others
// give theirs back, so thousands don't fill the phone's memory.

import { hostOf, letterOf } from '../contents.ts'
import { originOf } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import { accentOf, isBlocked } from '../model.ts'
import type { Prefs, Spark, SparkId } from '../model.ts'
import { textOn } from '../color.ts'
import { el } from '../ui/dom.ts'
import { readFill, showFill, SMALL_IMAGE } from '../ui/preview.ts'
import { showToast } from '../ui/toast.ts'
import { Queue } from './queue.ts'
import type { Reader, Synced } from './reader.ts'

type Previews = Pick<Reader, 'keptPreview' | 'preview'>

const TOAST_TIME = 6000 // ms

interface Tile {
  spark: Spark
  node: HTMLElement
  box: HTMLElement
  key: string // all it shows: the same key, the same tile
  icon: string
  isNear: boolean
  isFilled: boolean
}

export class Grid {
  readonly node = el('div', { class: 'Sparks' })
  private readonly previews: Previews
  private tiles = new Map<SparkId, Tile>() // of every spark, on the page or not
  private readonly byBox = new Map<Element, Tile>()
  private readonly queue = new Queue<Tile>({
    read: (tile) => this.load(tile),
    isWanted: (tile) => tile.isNear && !tile.isFilled,
    isFirst: (tile) => isOnScreen(tile.node)
  })
  private readonly watcher = new IntersectionObserver(
    (entries) => {
      // those on the screen are asked for first
      const sorted = entries.toSorted((a, b) => Number(isOnScreen(b.target)) - Number(isOnScreen(a.target)))
      for (const { target, isIntersecting } of sorted) this.moved(target, isIntersecting)
    },
    { rootMargin: '100% 0px' } // a screen ahead and one behind
  )

  constructor(previews: Previews) {
    this.previews = previews
  }

  // The sparks there are. What's the same as before keeps its tile, and with it its preview.
  show({ doc, icons }: Synced): void {
    const before = new Map([...this.tiles.values()].map((tile) => [tile.key, tile]))
    const tileOf = (spark: Spark): Tile => {
      const icon = icons.get(originOf(spark.url) ?? '') ?? ''
      const shown = doc.prefs.showIcons ? { ...spark, thumb: null } : spark
      const key = JSON.stringify([shown.id, shown.title, shown.url, shown.thumb, icon.length])
      const same = before.get(key)
      before.delete(key)
      if (!same) return this.tile(shown, icon, key, doc.prefs)
      same.spark = shown // its labels may be others
      return same
    }
    this.tiles = new Map(doc.sparks.map((spark) => [spark.id, tileOf(spark)]))
    for (const tile of before.values()) {
      const { node } = tile
      tile.isNear = false // not read any more
      this.watcher.unobserve(node)
      this.byBox.delete(node)
    }
  }

  // Only these are on the page, in this order. One that was there before keeps its preview; the
  // watcher sees the others leave, and they give theirs back.
  list(sparks: readonly Spark[]): void {
    const nodes = sparks.flatMap(({ id }) => this.tiles.get(id)?.node ?? [])
    const { children } = this.node
    if (nodes.length === children.length && nodes.every((node, at) => node === children[at])) return // the focus stays
    this.node.replaceChildren(...nodes)
  }

  // Previews that couldn't be read before, now that the cloud answers again.
  retry(): void {
    for (const tile of this.tiles.values()) if (tile.isNear && !tile.isFilled) this.ask(tile)
  }

  private tile(spark: Spark, icon: string, key: string, prefs: Prefs): Tile {
    const box = el('div', { class: 'Thumb' })
    const parts = [box, el('div', { class: 'Text' }, el('div', { class: 'Title' }, spark.title || hostOf(spark.url) || spark.url))]
    const node = isBlocked(spark.url) ? copyButton(spark.url, prefs, parts) : el('a', { class: 'Spark', href: spark.url }, ...parts)
    const tile: Tile = { spark, node, box, key, icon, isNear: false, isFilled: false }
    this.byBox.set(node, tile)
    this.watcher.observe(node)
    return tile
  }

  private moved(target: Element, isNear: boolean): void {
    const tile = this.byBox.get(target)
    if (!tile) return
    tile.isNear = isNear
    if (isNear) this.ask(tile)
    else {
      tile.isFilled = false
      tile.box.replaceChildren()
    }
  }

  // What the phone has doesn't wait in line behind what the cloud has to send.
  private ask(tile: Tile): void {
    const { thumb } = tile.spark
    if (thumb === null) {
      this.fill(tile, '')
      return
    }
    void this.previews.keptPreview(thumb).then((src) => {
      if (!tile.isNear) return
      if (src) this.fill(tile, src)
      else this.queue.add(tile)
    })
  }

  // Failed, the icon or letter stands in; the page's status says why.
  private async load(tile: Tile): Promise<void> {
    const { thumb } = tile.spark
    let src = ''
    try {
      if (thumb !== null) src = await this.previews.preview(thumb)
    } finally {
      if (tile.isNear) this.fill(tile, src)
    }
  }

  private fill(tile: Tile, src: string): void {
    tile.isFilled = tile.spark.thumb === null || src !== ''
    showImage(tile.box, src || tile.icon, tile.spark)
  }
}

function isOnScreen(node: Element): boolean {
  const { top, bottom } = node.getBoundingClientRect()
  return bottom > 0 && top < innerHeight
}

// Without an image, the first letter stands in, as in FireDial.
function showImage(box: HTMLElement, src: string, spark: Spark): void {
  const letter = el('span', { class: 'Letter', 'aria-hidden': 'true' }, letterOf(spark))
  if (!isStoredImage(src)) {
    box.replaceChildren(letter)
    return
  }
  const img = el('img', { src, alt: '', draggable: false })
  img.addEventListener('error', () => {
    img.replaceWith(letter)
  })
  img.addEventListener('load', () => {
    box.classList.toggle('Thumb--small', img.naturalWidth < SMALL_IMAGE)
    const fill = readFill(img)
    if (fill) showFill(box, fill)
  })
  box.replaceChildren(img)
}

// Browsers open no file: and the like from a web page.
function copyButton(url: string, prefs: Prefs, parts: HTMLElement[]): HTMLElement {
  const button = el('button', { type: 'button', class: 'Spark' }, ...parts)
  button.addEventListener('click', () => {
    const accent = accentOf(prefs)
    const tell = (text: string): void => {
      showToast(text, TOAST_TIME, accent, textOn(accent), null, 'browser')
    }
    navigator.clipboard.writeText(url).then(
      () => {
        tell('URL copied: paste it in the address bar')
      },
      () => {
        tell('URL not copied')
      }
    )
  })
  return button
}
