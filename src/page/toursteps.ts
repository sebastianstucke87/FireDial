// The steps of the tour: each happens by itself, at a person's pace.

import { isColor } from '../model.ts'
import type { SparkId, View, ViewId } from '../model.ts'
import { $$, html } from '../ui/dom.ts'
import { undo } from './changes.ts'
import { clearMarks, setEditing, setMarks, tiles, viewRows } from './marking.ts'
import { clearSearch, searchInput, suggestBox } from './searchbox.ts'
import { setSide, sparksOf } from './sidebar.ts'
import { addSparksTo, deleteItems, openView, revealSpark } from './sparks.ts'
import { firstViewId, sparkIdOf, state, store, viewIdOf } from './state.ts'
import { render } from './tiles.ts'
import { COMMON, KNOWN, tourColor } from './tourexamples.ts'
import { calm, go, lift, light, press, unlight } from './tourpointer.ts'
import type { Wait } from './tourpointer.ts'

export interface Step {
  text: string
  time: number // ms, how long it takes: a guess until it has run once
  ready: () => Promise<void> // where it starts from
  act: (wait: Wait, round: number, say: (text: string) => void) => Promise<void> // round: 0 for the first
}

const FROM = 'Journalism'
const TO = 'Human Rights'

function needed<T>(found: T | null | undefined, what: string): T {
  if (found === null || found === undefined) throw new Error(`The tour misses ${what}`)
  return found
}
const viewNamed = (title: string): View =>
  needed(
    store.doc.views.find((view) => view.title === title),
    title
  )
const rowOf = (view: View): HTMLElement => {
  const row = needed(
    viewRows().find((each) => viewIdOf(each) === view.id),
    view.title
  )
  row.scrollIntoView({ block: 'nearest' })
  return row
}
const open = (id: ViewId): void => {
  if (state.active !== id) openView(id)
}

// title: the view to start in, null for the first one.
async function startFrom(editing: boolean, title: string | null): Promise<void> {
  clearMarks()
  clearSearch(false)
  setSide('views')
  if (state.editing !== editing) setEditing(editing)
  open(title === null ? firstViewId() : viewNamed(title).id)
  await render()
}

let isPicking = false // the tour is about to pick a color
export const isPickingColor = (): boolean => isPicking
let turn = 0

export function cleanSteps(): void {
  isPicking = false
  for (const row of viewRows()) row.classList.remove('Row--drop')
}

// Types a label's name behind its sign, and picks what the search offers for it. typed: at the sign.
async function search(wait: Wait, text: string, typed?: () => void): Promise<void> {
  const box = html('.Search')
  light(box, suggestBox)
  await go(wait, box, 0.6)
  await press(wait)
  const before = document.activeElement
  searchInput.focus() // the labels are offered in the focused field only
  try {
    await wait(700)
    for (const [index, char] of (calm.matches ? [text] : text.split('')).entries()) {
      searchInput.value += char
      searchInput.dispatchEvent(new InputEvent('input', { bubbles: true }))
      if (index === 0) typed?.()
      await wait(index === 0 ? 900 : 260, 0.5)
    }
    await wait(900)
    const found = needed(suggestBox.querySelector<HTMLElement>('[aria-selected="true"]'), 'a suggestion')
    await go(wait, found, 0.88)
    await press(wait)
    found.click() // as the user's click would take it, but it pauses nothing
  } finally {
    // back to the card's button, unless the user has moved on
    if (document.activeElement === searchInput) {
      searchInput.blur()
      if (before instanceof HTMLElement) before.focus()
    }
  }
  await wait(700)
  light(box, html('#sparks')) // the chips are seen with what they leave
  await wait(3200)
}

export const STEPS: readonly Step[] = [
  {
    text: 'Open a view',
    time: 9500,
    ready: () => startFrom(false, null),
    act: async (wait) => {
      const view = viewNamed(FROM)
      light(html('#rows'))
      await wait(1300)
      await go(wait, rowOf(view), 0.45)
      await press(wait)
      openView(view.id)
      await wait(900)
      light(html('#rows'), html('#sparks'))
      await wait(3200)
    }
  },
  {
    text: 'Type + to search your labels',
    time: 15000,
    ready: () => startFrom(false, FROM),
    act: async (wait, round, say) => {
      light(html('.Search'), suggestBox)
      await wait(1200)
      await search(wait, '+linux')
      // every second time, the other sign too
      if (round % 2 === 1)
        await search(wait, '-desktop', () => {
          say('Type - to leave a label out')
        })
    }
  },
  {
    text: 'Edit to make it yours',
    time: 19000,
    ready: () => startFrom(false, FROM),
    act: async (wait) => {
      const toggle = html('#editToggle')
      const body = html('.Options__body')
      light(toggle)
      await wait(1200)
      await go(wait, toggle, 0.4)
      await press(wait)
      setEditing(true)
      body.scrollTop = 0
      await wait(700)
      light(html('#options'))
      await wait(1500)
      // a look at what else is there
      if (!calm.matches) {
        await go(wait, html('#options'), 0.55, 0.45)
        body.scrollTo({ top: 420, behavior: 'smooth' })
        await wait(1700)
        body.scrollTo({ top: 0, behavior: 'smooth' })
        await wait(1300)
      }
      isPicking = true
      const others = $$('.Swatch:not(.Swatch--custom)', HTMLElement).filter((each) => each.dataset['value'] !== store.doc.prefs.color)
      const pick = needed(others[(turn++ * 2 + 1) % others.length], 'a color')
      await go(wait, pick, 0.5, 0.35)
      await press(wait)
      const color = pick.dataset['value'] ?? ''
      if (isColor(color)) await tourColor(color)
      isPicking = false
      await wait(1700)
      light(toggle)
      await go(wait, toggle, 0.4)
      await press(wait)
      setEditing(false)
      await wait(500)
      unlight()
      await go(wait, html('#sparks'), 0.6, 0.75) // away from the button, to where it's calm
      await wait(2600)
    }
  },
  {
    text: 'Drag a spark onto a view',
    time: 17000,
    ready: () => startFrom(true, FROM),
    act: async (wait) => {
      const view = viewNamed(TO)
      const has = new Set(sparksOf(view).map((spark) => spark.id))
      const free = tiles().filter((each) => {
        const id = sparkIdOf(each)
        return id !== null && !has.has(id)
      })
      const tile = needed(free.find((each) => each.textContent.includes('Protect')) ?? free[0], 'a spark')
      const id = needed(sparkIdOf(tile), 'a spark')
      const row = rowOf(view)
      light(tile)
      await wait(1300)
      await go(wait, tile, 0.03, 0.4)
      await press(wait)
      const ghost = calm.matches ? undefined : lift(tile, html('#sparks').className)
      light(tile, html('#rows'))
      await wait(700)
      await go(wait, row, 0.73, 0.5, ghost) // beside the name
      row.classList.add('Row--drop')
      await wait(600)
      ghost?.remove()
      row.classList.remove('Row--drop')
      await addSparksTo([id], view.id)
      await wait(500)
      light(html('#rows'))
      await wait(1200)
      light(html('#tally'), html('#history')) // what was done
      await wait(1900)
      light(html('#rows'))
      await wait(700)
      // and there it is
      await press(wait)
      openView(view.id)
      await wait(800)
      light(
        html('#rows'),
        tiles().find((each) => sparkIdOf(each) === id)
      )
      revealSpark(id)
      await wait(3400)
    }
  },
  {
    text: 'Undo brings everything back',
    time: 18000,
    ready: () => startFrom(true, COMMON),
    act: async (wait) => {
      const going = tiles().filter((tile) => KNOWN.includes(html('.Title', tile).textContent))
      light(...going)
      await wait(1200)
      const marked: SparkId[] = []
      for (const tile of going) {
        await go(wait, tile, 0.35)
        await press(wait)
        marked.push(needed(sparkIdOf(tile), 'a spark'))
        setMarks({ sparks: marked, views: [], labels: [] })
      }
      await wait(1100)
      light(html('#trash'))
      await go(wait, html('#trash'))
      await press(wait)
      await deleteItems({ sparks: marked, views: [], labels: [] })
      light(html('#sparks'))
      await wait(2400) // gone
      light(html('#tally'), html('#history'))
      await go(wait, html('#undo'))
      await press(wait)
      await undo()
      light(html('#sparks'))
      await wait(3400)
    }
  }
]
