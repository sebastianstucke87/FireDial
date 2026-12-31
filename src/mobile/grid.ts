// The sparks on the phone page, as tiles: those near the screen have their previews, the others
// give theirs back, so thousands don't fill the phone's memory.

import { hostOf, letterOf } from '../contents.ts'
import { originOf } from '../icons.ts'
import { isStoredImage } from '../images.ts'
import { accentOf, isBlocked } from '../model.ts'
import type { Prefs, Spark, SparkId, ThumbId } from '../model.ts'
import { textOn } from '../color.ts'
import { el } from '../ui/dom.ts'
import { readFill, showFill, SMALL_IMAGE } from '../ui/preview.ts'
import { showToast } from '../ui/toast.ts'
import { Queue } from './queue.ts'
import type { Reader, Synced } from './reader.ts'

type Previews = Pick<Reader, 'keptPreview' | 'preview' | 'smallFile' | 'hasSmall' | 'readSmall' | 'isReadingSmall'>

const TOAST_TIME = 6000 // ms
const ENOUGH = 4 // previews wanted of one file, so that reading all of it pays off: a view may have its sparks from anywhere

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
  private readonly ahead = new Set<Tile>() // those the user may soon scroll to: files of small previews are read for them
  private asked: Promise<unknown> = Promise.resolve() // what the phone has was looked up for all tiles so far
  private readonly queue = new Queue<Tile>({
    read: (tile) => this.load(tile),
    isWanted: (tile) => (tile.isNear ? !tile.isFilled : this.isSmallWorth(tile)),
    isFirst: (tile) => isOnScreen(tile.node),
    isComing: (tile) => this.previews.isReadingSmall(tile.spark.id)
  })
  private readonly watcher = new IntersectionObserver(
    (entries) => {
      this.ask(entries.flatMap(({ target, isIntersecting }) => this.moved(target, isIntersecting) ?? []))
    },
    { rootMargin: '100% 0px' } // a screen ahead and one behind
  )
  private readonly farWatcher = new IntersectionObserver(
    (entries) => {
      const tiles = entries.flatMap(({ target, isIntersecting }) => {
        const tile = this.byBox.get(target)
        if (tile && isIntersecting) return tile
        if (tile) this.ahead.delete(tile)
        return []
      })
      for (const tile of tiles) this.ahead.add(tile)
      this.ask(tiles.filter((tile) => !tile.isNear && this.isSmallWorth(tile)))
    },
    { rootMargin: '500% 0px' } // a file takes about a second, and a quick finger 4 screens in it
  )

  constructor(previews: Previews) {
    this.previews = previews
  }

  // The sparks there are. What's the same as before keeps its tile, and with it its preview.
  show({ doc, icons }: Synced, hasPreviews: boolean): void {
    const before = new Map([...this.tiles.values()].map((tile) => [tile.key, tile]))
    const tileOf = (spark: Spark): Tile => {
      const icon = icons.get(originOf(spark.url) ?? '') ?? ''
      const shown = hasPreviews ? spark : { ...spark, thumb: null }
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
      this.ahead.delete(tile)
      this.watcher.unobserve(node)
      this.farWatcher.unobserve(node)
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
    this.ask([...this.ahead].filter((tile) => !tile.isFilled))
  }

  private tile(spark: Spark, icon: string, key: string, prefs: Prefs): Tile {
    const box = el('div', { class: 'Thumb' })
    const parts = [box, el('div', { class: 'Text' }, el('div', { class: 'Title' }, spark.title || hostOf(spark.url) || spark.url))]
    const node = isBlocked(spark.url) ? copyButton(spark.url, prefs, parts) : el('a', { class: 'Spark', href: spark.url }, ...parts)
    const tile: Tile = { spark, node, box, key, icon, isNear: false, isFilled: false }
    this.byBox.set(node, tile)
    this.watcher.observe(node)
    this.farWatcher.observe(node)
    return tile
  }

  // The tile, if it needs its preview now.
  private moved(target: Element, isNear: boolean): Tile | undefined {
    const tile = this.byBox.get(target)
    if (!tile) return undefined
    tile.isNear = isNear
    if (isNear) return tile
    tile.isFilled = false
    tile.box.replaceChildren()
    return undefined
  }

  // What the phone has doesn't wait in line behind what the cloud has to send.
  // The others line up, those on the screen first: else a file would be read before them. The phone, and the two
  // watchers, answer in any order.
  private ask(asked: readonly Tile[]): void {
    const tiles = asked.toSorted((a, b) => Number(isOnScreen(b.node)) - Number(isOnScreen(a.node)))
    const kept = Promise.all(tiles.map((tile) => this.fillKept(tile)))
    this.asked = this.asked.then(async () => {
      const isKept = await kept
      for (const [at, tile] of tiles.entries()) if (!isKept[at]) this.queue.add(tile)
    })
  }

  // false: the phone doesn't have its preview.
  private async fillKept(tile: Tile): Promise<boolean> {
    const { thumb } = tile.spark
    const src = thumb === null ? '' : await this.previews.keptPreview(thumb)
    if (thumb !== null && !src) return false
    if (tile.isNear) this.fill(tile, src)
    return true
  }

  // The tiles whose small previews are in the same file.
  private sharing({ spark }: Tile): Tile[] {
    const name = this.previews.smallFile(spark.id)
    return [...this.ahead].filter((other) => other.spark.thumb !== null && this.previews.smallFile(other.spark.id) === name)
  }

  private isSmallWorth(tile: Tile): boolean {
    return this.previews.hasSmall(tile.spark.id) && this.sharing(tile).length >= ENOUGH
  }

  private async loadSmall(tile: Tile, thumb: ThumbId): Promise<void> {
    try {
      await this.previews.readSmall(tile.spark.id, thumb)
      this.queue.next()
    } catch (error) {
      for (const other of this.sharing(tile)) if (other.isNear && !other.isFilled) this.fill(other, '') // they waited for it too
      throw error
    }
  }

  // On the screen already, a preview is read by itself, the fastest way to one; else with those of its file.
  // Failed, the icon or letter stands in; the page's status says why.
  private async load(tile: Tile): Promise<void> {
    const { thumb } = tile.spark
    let src = ''
    try {
      if (thumb !== null) {
        if (!isOnScreen(tile.node) && this.isSmallWorth(tile)) await this.loadSmall(tile, thumb)
        if (tile.isNear) src = await this.previews.preview(thumb)
      }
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
