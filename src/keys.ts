// The keys of the page: what a key press does, given what's open, marked and focused. And where
// the arrows lead among the tiles.

import type { Spark, View, ViewId } from './model.ts'

// As a keyboard event has it, so the event itself will do.
export interface KeyPress {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat: boolean
}

// What has the focus: a view or label row of the sidebar, a tile among the sparks, or something
// else. A row has it too while something inside it does; a tile says with itself which it is.
export type KeyFocus =
  | { on: 'row'; id: ViewId | null; view: View | undefined; open: boolean } // open: its id is the open one
  // link: it has a URL to follow. spark: the one it stands for, none for a view tile or the + tile.
  | { on: 'spark' | 'viewTile' | 'addTile'; itself: boolean; link: boolean; spark: Spark | undefined }
  | { on: 'other' }

export interface KeyState {
  dialog: boolean // a dialog is open
  typing: boolean // in a field; the empty search box is waiting, not typing
  menu: boolean // the context menu is open
  marked: boolean // anything is
  searching: boolean
  editing: boolean
  narrow: boolean // read-only view
  focus: KeyFocus
}

export type Way = 1 | -1 | 'down' | 'up'

export type KeyAction =
  | { do: 'none' | 'closeMenu' | 'unmark' | 'clearSearch' | 'leaveEdit' | 'undo' | 'redo' | 'markAll' | 'delete' | 'focusSearch' }
  | { do: 'openAddTile' | 'clickTile' } // the focused one
  | { do: 'toggleRow'; view: View } // its mark
  | { do: 'editRow' | 'openRow'; id: ViewId } // editRow: its name
  | { do: 'editSpark'; spark: Spark }
  | { do: 'move'; to: Way } // the focus, see tileAt

export interface KeyAnswer {
  action: KeyAction
  prevent: boolean // the browser's own use of the key
}

function arrowSteps(): Readonly<Record<string, Way>> {
  return { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'down', ArrowUp: 'up' }
}

function withMod({ ctrlKey, metaKey }: KeyPress): boolean {
  return ctrlKey || metaKey
}

// Esc takes back one thing at a time.
function escape({ menu, marked, searching, editing }: KeyState): KeyAction {
  if (menu) return { do: 'closeMenu' }
  if (marked) return { do: 'unmark' }
  if (searching) return { do: 'clearSearch' }
  return { do: editing ? 'leaveEdit' : 'none' }
}

// What a key with Ctrl does wherever the focus is.
function anywhere(press: KeyPress, { editing, narrow }: KeyState): KeyAction | undefined {
  if (!withMod(press)) return undefined
  const key = press.key.toLowerCase()
  // Undo everywhere: dropping sparks on a view or an import changes things outside Edit too.
  if ((key === 'z' || key === 'y') && !narrow) return { do: key === 'y' || press.shiftKey ? 'redo' : 'undo' }
  return key === 'a' && editing ? { do: 'markAll' } : undefined
}

// Enter or Space on a row. In Edit, Space marks a view or label, and so does Enter with Ctrl;
// Enter on the open one renames it.
function onRow(press: KeyPress, { id, view, open }: KeyFocus & { on: 'row' }, editing: boolean): KeyAction {
  if (editing && view?.kind === 'normal' && (press.key === ' ' || withMod(press))) return { do: 'toggleRow', view }
  if (id === null) return { do: 'none' }
  return { do: editing && open ? 'editRow' : 'openRow', id }
}

// Enter on a link clicks it; a spark without one gets that click here. In Edit Space marks too,
// as in the sidebar. On a view or label in Empty it's a button's key.
function clicksTile(press: KeyPress, { focus, editing }: KeyState): boolean {
  if (!('itself' in focus && focus.itself)) return false
  if (press.key === 'Enter') return !focus.link
  return press.key === ' ' && !withMod(press) && (editing || focus.on === 'viewTile')
}

function onFocus(press: KeyPress, state: KeyState): KeyAction | undefined {
  const { focus, editing, narrow } = state
  const activates = press.key === 'Enter' || press.key === ' '
  if (focus.on === 'row' && activates) return onRow(press, focus, editing)
  if (focus.on === 'addTile' && focus.itself && activates) return { do: 'openAddTile' }
  // Held down, it deletes once: not the next view or label too.
  if (press.key === 'Delete' && editing && !press.repeat) return { do: 'delete' }
  if (clicksTile(press, state)) return { do: 'clickTile' }
  const plain = !withMod(press) && !press.altKey && !press.shiftKey
  if ('spark' in focus && press.key === 'F2' && plain && !narrow) return focus.spark && { do: 'editSpark', spark: focus.spark }
  const to = arrowSteps()[press.key]
  if ('itself' in focus && to !== undefined) return { do: 'move', to }
  return press.key === '/' && !withMod(press) ? { do: 'focusSearch' } : undefined
}

// In a dialog or a field the keys are theirs. Esc keeps the browser's own use, too.
export function keyAnswer(press: KeyPress, state: KeyState): KeyAnswer {
  const nothing: KeyAnswer = { action: { do: 'none' }, prevent: false }
  if (state.dialog || state.typing) return nothing
  if (press.key === 'Escape') return { action: escape(state), prevent: false }
  const action = anywhere(press, state) ?? onFocus(press, state)
  return action ? { action, prevent: true } : nothing
}

// Where a tile is on the page.
export interface Box {
  left: number
  top: number
  bottom: number
}

// The nearest in the next row that way: rows end early where a group does.
export function tileBeside(boxes: readonly Box[], from: number, way: 'down' | 'up'): number | undefined {
  const start = boxes[from]
  if (!start) return undefined
  const isAhead = (box: Box): boolean => (way === 'down' ? box.top >= start.bottom : box.bottom <= start.top)
  const next = way === 'down' ? boxes.find(isAhead) : boxes.findLast(isAhead)
  const row = [...boxes.entries()].filter(([, box]) => isAhead(box) && next && box.top < next.bottom && box.bottom > next.top)
  const off = (box: Box): number => Math.abs(box.left - start.left)
  return row.toSorted(([, a], [, b]) => off(a) - off(b))[0]?.[0]
}

// Where the focus goes from a tile: the search is before the first tile and above the first row,
// the last tile ends the way right and down.
// The tiles are measured only for up and down.
export function tileAt<Tile>(tiles: readonly Tile[], from: number, to: Way, boxOf: (tile: Tile) => Box): number | 'search' {
  const last = tiles.length - 1
  if (typeof to !== 'number') return tileBeside(tiles.map(boxOf), from, to) ?? (to === 'up' ? 'search' : last)
  const index = from + to
  return index < 0 ? 'search' : Math.min(index, last)
}
