// The box dragged in Edit to mark what it touches.

import { isLabelId } from '../lists.ts'
import { asMarks, nothingElse } from '../marks.ts'
import { closest, html } from '../ui/dom.ts'
import { drawBox } from '../ui/pointerdrag.ts'
import { checkOffline } from './checking.ts'
import { closeMenu } from './contextmenu.ts'
import { renderHistory } from './done.ts'
import { labelEach } from './labeldialog.ts'
import { besideButton, clearMarks, heldPage, marks, setMarks, tiles, viewRows } from './marking.ts'
import { deleteItems, mergeHeldSparks } from './sparks.ts'
import { activeView, lists, selectionTrail, sparkIdOf, state, store, viewById, viewIdOf } from './state.ts'
import { emptyOnes } from './tiles.ts'
import { openRuleModal } from './viewdialog.ts'
import { addView } from './views.ts'

// Edit mode: drag a box to select sparks and views of the user's own (Shift adds to it). It starts on empty space,
// or on a view: there it waits for the mouse to move, because a click shows the view.

export const main = html('#main')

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

// What the button beside the search does.
export function pressBeside(): void {
  const { does } = besideButton(heldPage())
  switch (does) {
    case 'merge duplicates':
      void mergeHeldSparks(
        lists.of(store.doc).similar.map((group) => group.map((spark) => spark.id)),
        'Merge duplicates'
      )
      return
    case 'delete empty':
      void deleteItems(asMarks(emptyOnes()))
      return
    case 'label all':
      void labelEach()
      return
    case 'check offline':
      void checkOffline()
      return
    case 'add view':
      addView()
      return
    case 'edit view': {
      const view = activeView()
      if (view) void openRuleModal(view)
      return
    }
    default:
      does satisfies never
  }
}

export function setUpBox(): void {
  main.addEventListener('pointerdown', (event) => {
    if (!state.editing || event.button !== 0 || closest(event, '.Spark')) return
    event.preventDefault()
    startBox(event)
    if (!event.shiftKey) clearMarks()
  })
  // Above the sparks too: the space around the search and the sort, not their controls.
  html('.Top').addEventListener('pointerdown', (event) => {
    if (!state.editing || event.button !== 0 || closest(event, 'input, button, label, a, [role], .Suggest')) return
    event.preventDefault()
    startBox(event)
    if (!event.shiftKey) clearMarks()
  })
  html('.Rail').addEventListener('pointerdown', (event) => {
    if (!state.editing || event.button !== 0 || closest(event, '.Handle, .NameInput, .NewGroup, .NewGroupInput, .Side')) return
    startBox(event)
  })
}
