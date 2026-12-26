// Dragging sparks, views and labels, and dropping them.

import {
  afterHalf,
  droppedOn,
  newViewDrop,
  newViewTakes,
  overSwitch,
  rowDrop,
  rowMark,
  sparkDrag,
  sparkDrop as dropOnSpark,
  sparkMark,
  switchTakes,
  viewDrag
} from '../drops.ts'
import type { Drag, RowMark, SparkMark } from '../drops.ts'
import { mergeGroups } from '../held.ts'
import type { Side } from '../lists.ts'
import { ViewId } from '../model.ts'
import type { SparkId } from '../model.ts'
import { $$, closest } from '../ui/dom.ts'
import { rememberView } from './back.ts'
import { isRows } from './look.ts'
import { clearMarks, heldPage, marks, renderBar, renderSelection, tiles } from './marking.ts'
import { grid, groupsNav, newGroup, renderViews, setSide, sideSwitch } from './sidebar.ts'
import { addSparksTo, includeIn, mergeHeldSparks, reorderLabels, reorderSparks, reorderViews } from './sparks.ts'
import { hostOf, isOnEntry, markedLabels, markedViews, searching, sparkIdOf, state, store, viewById, viewIdOf } from './state.ts'
import { startNewGroup, viewFromLabels } from './views.ts'

// Held over the switch, what's dragged opens the other list, until it's dropped.
export let dragRow: HTMLElement | null = null
export let lent: Side | null = null // the side to go back to
let rest = 0
const HOLD = 250 // ms
export function sideAt(event: Event): Side | null {
  const to = closest(event, '[data-side]')?.dataset['side']
  return to === 'views' || to === 'labels' ? to : null
}
function overSide(to: Side | null): void {
  for (const button of $$('button', HTMLButtonElement, sideSwitch)) button.classList.toggle('Side--over', button.dataset['side'] === to)
}

// Drag and drop: reorder sparks and views, drop sparks onto a view to add them there too.

// All of it works in edit mode only: elsewhere sparks are just links.

function startDrag(next: Drag): void {
  state.drag = next
  document.body.classList.add('dragging')
  newGroup.classList.toggle('Skeleton--target', newViewTakes(next, state.side, store.doc.views))
  sideSwitch.classList.toggle('Side--takes', switchTakes(next))
  renderBar()
}

// Where the mark goes, on a spark and on a row.
const SPARK_MARKS: Readonly<Record<SparkMark, string>> = { before: 'Spark--drop', after: 'Spark--dropAfter', twin: 'Spark--twin' }
const ROW_MARKS: Readonly<Record<RowMark, string>> = { before: 'Group--dropBefore', after: 'Group--dropAfter', into: 'Group--drop' }
const DROP_MARKS = [...Object.values(SPARK_MARKS), ...Object.values(ROW_MARKS)]

function clearDropMarks(): void {
  for (const node of $$(DROP_MARKS.map((mark) => `.${mark}`).join(', '), Element)) node.classList.remove(...DROP_MARKS)
}

// As its row in the sidebar.
function dragViewTile(tile: HTMLElement, id: ViewId, event: DragEvent): void {
  const next = viewDrag(viewById(id), marks())
  if (!next) {
    event.preventDefault()
    return
  }
  startDrag(next)
  if (event.dataTransfer) {
    const rect = tile.getBoundingClientRect()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', viewById(id)?.title ?? '')
    event.dataTransfer.setDragImage(tile, event.clientX - rect.left, event.clientY - rect.top)
  }
  requestAnimationFrame(() => {
    if (state.drag)
      for (const node of tile.matches('.Spark--selected') ? $$('.ViewTile.Spark--selected', Element) : [tile]) node.classList.add('Spark--dragging')
  })
}

const sparkPage = (): { active: ViewId; searching: boolean } => ({ active: state.active, searching: searching() })

// What a drop on the spark would merge: only Duplicates has any.
const mergedOn = (target: SparkId | null, current: Drag): SparkId[][] =>
  current.type === 'spark' && isOnEntry('duplicates') ? mergeGroups(heldPage(), droppedOn(target, current).sparks) : []

const isAfter = (node: Element, event: MouseEvent, vertical: boolean): boolean => afterHalf(node.getBoundingClientRect(), event, vertical)

export function endDrag(): void {
  state.drag = null
  dragRow = null
  clearTimeout(rest)
  rest = 0
  if (lent) {
    state.side = lent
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

export function setUpDragging(): void {
  sideSwitch.addEventListener('dragover', (event) => {
    const to = sideAt(event)
    if (!state.drag || !to) return
    const over = overSwitch(state.drag, to, state.side, lent)
    if (!over) return
    event.preventDefault() // the pointer says so too
    overSide(to)
    if (rest || over === 'over') return
    rest = window.setTimeout(() => {
      rest = 0
      if (!state.drag) return
      lent ??= state.side
      state.side = to // only until the drop: marks stay
      renderViews()
      newGroup.classList.toggle('Skeleton--target', newViewTakes(state.drag, state.side, store.doc.views))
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
    if (!state.drag || !to || !switchTakes(state.drag)) return
    event.preventDefault()
    if (lent) state.side = lent
    lent = null
    endDrag()
    setTimeout(() => {
      setSide(to)
      state.sidedFor = state.active
      rememberView()
      renderViews()
      renderSelection()
    })
  })
  grid.addEventListener('dragstart', (event) => {
    const without = closest(event, '.ViewTile')
    const withoutId = without && state.editing ? viewIdOf(without) : null
    if (without && withoutId !== null) {
      dragViewTile(without, withoutId, event)
      return
    }
    const tile = closest(event, '.Spark[data-id]')
    const id = tile ? sparkIdOf(tile) : null
    if (!tile || id === null || !state.editing) {
      event.preventDefault()
      return
    }
    const next = sparkDrag(id, marks())
    const ids = new Set(next.held.sparks)
    startDrag(next)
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
        node.classList.toggle('Spark--dragging', state.drag?.type === 'spark' && nodeId !== null && ids.has(nodeId))
      }
    })
  })
  grid.addEventListener('dragover', (event) => {
    const over = closest(event, '.Spark')
    if (!state.drag || !over) return
    const target = sparkIdOf(over)
    const mark = sparkMark(state.drag, target, sparkPage(), mergedOn(target, state.drag), isAfter(over, event, isRows()))
    if (!mark) return
    event.preventDefault()
    clearDropMarks()
    over.classList.add(SPARK_MARKS[mark])
  })
  grid.addEventListener('drop', (event) => {
    const over = closest(event, '.Spark')
    if (!state.drag || !over) return
    const target = sparkIdOf(over)
    const action = dropOnSpark(state.drag, target, sparkPage(), mergedOn(target, state.drag), isAfter(over, event, isRows()))
    if (!action) return
    event.preventDefault()
    endDrag()
    switch (action.do) {
      case 'merge':
        void mergeHeldSparks(action.groups, 'Merge')
        return
      case 'reorder':
        void reorderSparks(action.sparks, action.target, action.after)
        return
      default:
        action satisfies never
    }
  })
  groupsNav.addEventListener('dragstart', (event) => {
    const viewEl = closest(event, '.Group')
    const id = viewEl ? viewIdOf(viewEl) : null
    if (!viewEl || id === null || closest(event, '.NameInput')) {
      event.preventDefault()
      return
    }
    const view = viewById(id)
    const next = viewDrag(view, marks())
    if (!next) {
      event.preventDefault()
      return
    }
    startDrag(next)
    dragRow = viewEl
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', view?.title ?? '')
      event.dataTransfer.setDragImage(viewEl, 16, viewEl.offsetHeight / 2)
    }
    requestAnimationFrame(() => {
      viewEl.classList.add('Group--dragging')
      if (viewEl.matches('.Group--marked')) for (const row of $$('.Group--marked', Element)) row.classList.add('Group--dragging')
    })
  })
  groupsNav.addEventListener('dragover', (event) => {
    const over = closest(event, '.Group')
    const overId = over ? viewIdOf(over) : null
    if (!state.drag || !over || overId === null) return
    const mark = rowMark(state.drag, viewById(overId), isAfter(over, event, true))
    if (mark) event.preventDefault()
    clearDropMarks()
    if (mark) over.classList.add(ROW_MARKS[mark])
  })
  groupsNav.addEventListener('dragleave', (event) => {
    if (!(event.relatedTarget instanceof Node) || !groupsNav.contains(event.relatedTarget)) clearDropMarks()
  })
  groupsNav.addEventListener('drop', (event) => {
    const over = closest(event, '.Group')
    const target = over ? viewIdOf(over) : null
    if (!state.drag || !over || target === null) return
    event.preventDefault()
    const action = rowDrop(state.drag, viewById(target), isAfter(over, event, true))
    endDrag()
    if (!action) return
    switch (action.do) {
      case 'addSparks':
        clearMarks()
        void addSparksTo(action.sparks, action.view)
        return
      case 'include':
        void includeIn(action.view, action.labels)
        return
      case 'orderViews':
        void reorderViews(action.views, action.target, action.after)
        return
      case 'orderLabels':
        void reorderLabels(action.labels, action.target, action.after)
        return
      default:
        action satisfies never
    }
  })
  document.addEventListener('dragend', endDrag)
  // Sparks dropped on the + get a view or a label of their own: only its name is missing.

  newGroup.addEventListener('dragover', (event) => {
    if (!state.drag || !newViewTakes(state.drag, state.side, store.doc.views)) return
    event.preventDefault()
    newGroup.classList.add('Group--drop')
  })
  newGroup.addEventListener('dragleave', clearDropMarks)
  newGroup.addEventListener('drop', (event) => {
    const action = state.drag && newViewDrop(state.drag, state.side, lent, store.doc.views)
    if (!action) return
    event.preventDefault()
    if (action.do === 'name') startNewGroup(action.sparks)
    if (action.unmark) {
      const gone = action.unmark === 'views' ? markedViews : markedLabels
      gone.clear()
      lent = null // the list lent stays open: it shows what's made
      state.sidedFor = state.active
      rememberView()
      setTimeout(renderViews)
    }
    endDrag()
    if (action.do !== 'name') void viewFromLabels(action.labels)
  })
}
