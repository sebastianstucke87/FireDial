// The row of buttons at the bottom in Edit.

import { addViewTakes, barButtons, deleteHeld } from '../held.ts'
import type { BarAction } from '../held.ts'
import type { Marks } from '../marks.ts'
import { previewEntries } from '../menus.ts'
import type { Spark } from '../model.ts'
import { $, html, targetOf } from '../ui/dom.ts'
import { ButtonMenu } from '../ui/dropdown.ts'
import { dropHints, markHint } from '../ui/modal.ts'
import { run } from './contextmenu.ts'
import { endDrag } from './dragging.ts'
import { openLabelModal } from './labeldialog.ts'
import { heldPage, renderBar } from './marking.ts'
import { clearSearch } from './searchbox.ts'
import { deleteItems, merge, removeFromPage } from './sparks.ts'
import { notify, searching, selection, state, store } from './state.ts'
import { viewFromLabels } from './views.ts'

// The buttons of the row at the bottom, by data-action. What they're on for, held.ts says.
export const bar: Readonly<Record<BarAction, HTMLButtonElement>> = {
  trash: $('#trash', HTMLButtonElement),
  merge: $('#merge', HTMLButtonElement),
  'label-bulk': $('#labelBulk', HTMLButtonElement),
  'preview-bulk': $('#previewBulk', HTMLButtonElement),
  'remove-from-view': $('#removeFromView', HTMLButtonElement)
}

export const isBarAction = (name: string): name is BarAction => name in bar
export const barActions = Object.keys(bar).filter(isBarAction)

export const barStart = html('#barStart')
const markedSparks = (): Spark[] => store.doc.sparks.filter((spark) => selection.has(spark.id))

const previewMenu = new ButtonMenu(html('#previewMenu'), bar['preview-bulk'], () =>
  previewEntries(markedSparks()).map(({ icon: iconName, label, does, off = false }) => ({
    icon: iconName,
    name: label,
    label: label.split(' ')[0] ?? '',
    isOff: off,
    run: () => {
      run(does)
    }
  }))
)

// What a button of the row does, with what's marked or dropped on it.
function runBar(action: BarAction, held: Marks): void {
  switch (action) {
    case 'trash':
      state.spent = true
      void deleteItems(held)
      return
    case 'merge':
      void merge(held)
      return
    case 'label-bulk':
      void openLabelModal()
      return
    case 'preview-bulk':
      previewMenu.toggle()
      return
    case 'remove-from-view':
      void removeFromPage(held.sparks)
      return
    default:
      action satisfies never
  }
}

// Armed, a click does something, else it says what to do first.
export function press(action: BarAction): void {
  const page = heldPage()
  const { isArmed, hint } = barButtons(page)[action]
  if (isArmed) {
    runBar(action, action === 'trash' ? deleteHeld(page) : page.marks)
    return
  }
  const text = hint()
  dropHints(text)
  notify(text)
  markHint()
}

// Delete, Merge and Add view take what's dragged there; Merge only what it can make one.
function takesDrops(button: HTMLButtonElement, takes: (held: Marks) => boolean, run: (held: Marks) => void): void {
  button.addEventListener('dragover', (event) => {
    if (!state.drag || !takes(state.drag.held)) return
    event.preventDefault()
    button.classList.add('BarButton--over')
  })
  button.addEventListener('dragleave', (event) => {
    if (!(event.relatedTarget instanceof Node) || !button.contains(event.relatedTarget)) button.classList.remove('BarButton--over')
  })
  button.addEventListener('drop', (event) => {
    if (!state.drag || !takes(state.drag.held)) return
    event.preventDefault()
    const { held } = state.drag
    endDrag()
    button.classList.add('BarButton--gulp')
    run(held)
  })
  button.addEventListener('animationend', () => {
    button.classList.remove('BarButton--gulp')
  })
}

// The same for a button of the row: takes() asks about what's dragged right now.
function barTakesDrops(action: 'trash' | 'merge'): void {
  takesDrops(
    bar[action],
    () => barButtons(heldPage())[action].takes,
    (held) => {
      runBar(action, held)
    }
  )
}

// Delete just used takes the open view or label only once something else was done: the pointer left
// the button, something else was clicked or another key pressed.
function rearm(event: Event): void {
  if (!state.spent || (event instanceof KeyboardEvent && event.key === 'Delete')) return
  if (bar.trash.contains(targetOf(event))) return
  state.spent = false
  renderBar()
}

export function setUpBar(): void {
  for (const type of ['pointermove', 'click', 'keydown']) document.addEventListener(type, rearm, true)
  // Beside a wide sidebar the icons take two lines: the page keeps clear of both.
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--bars', `${Math.max(barStart.offsetHeight, 40) + 20}px`)
  }).observe(barStart)
  barTakesDrops('trash')
  takesDrops(
    $('#viewFilter', HTMLButtonElement),
    (held) => addViewTakes(heldPage(), held),
    ({ sparks, labels }) => {
      if (searching()) clearSearch(false)
      void viewFromLabels(labels, sparks)
    }
  )
  barTakesDrops('merge')
}
