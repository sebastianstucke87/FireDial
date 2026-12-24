// Highlights what just landed somewhere: scrolled to if it's out of sight, lit up for a while. Every
// redraw makes new rows, e.g. for an icon that comes late: redraw() lights up the new ones too,
// their animation going on where the old ones' was.

export interface Shown {
  list: HTMLElement // what scrolls
  rows: HTMLElement[]
}

interface Current {
  find: () => Shown[]
  since: number
  found: Set<HTMLElement> // the lists that scrolled there already
}

// In a list, less the room it keeps free at its ends, where the bars lie.
function inSight(row: HTMLElement, list: HTMLElement): boolean {
  const [at, box, style] = [row.getBoundingClientRect(), list.getBoundingClientRect(), getComputedStyle(list)]
  return at.top >= box.top + Number.parseFloat(style.paddingTop) && at.bottom <= box.bottom - Number.parseFloat(style.paddingBottom)
}

export class Reveal {
  private readonly time: number
  private readonly look: string
  private current: Current | null = null
  private lit: HTMLElement[] = []

  // time: ms, as long as the animation of the class look
  constructor(time: number, look = 'Reveal') {
    this.time = time
    this.look = look
  }

  show(find: () => Shown[]): void {
    this.clear()
    const mine: Current = { find, since: performance.now(), found: new Set() }
    this.current = mine
    this.redraw()
    setTimeout(() => {
      if (this.current === mine) this.clear() // else something newer is lit by now
    }, this.time)
  }

  redraw(): void {
    if (!this.current) return
    const { find, since, found } = this.current
    for (const { list, rows } of find()) {
      const [first] = rows
      if (!first) continue
      if (!found.has(list) && !rows.some((row) => inSight(row, list))) first.scrollIntoView({ block: 'center' })
      found.add(list)
      for (const row of rows) {
        row.style.animationDelay = `${since - performance.now()}ms`
        row.classList.add(this.look)
      }
      this.lit.push(...rows)
    }
  }

  private clear(): void {
    this.current = null
    for (const row of this.lit) {
      row.classList.remove(this.look)
      row.style.animationDelay = ''
    }
    this.lit = []
  }
}
