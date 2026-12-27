// What stands beside Undo: how many are marked, or what was just done.

import { $, html } from '../ui/dom.ts'
import { markCount } from './marking.ts'
import { narrow, notify, selectionTrail, state, store } from './state.ts'

export function renderHistory(): void {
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
const hasHistory = (): boolean => state.editing || (state.hasChanged && !narrow.matches)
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

export function setDone(words: string): void {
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
export function tell(words: string): void {
  if (hasHistory()) setDone(words)
  else notify(words)
}
