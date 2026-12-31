// Opening URLs, and changes to the store: made, followed, undone.

import { isLabelId, isListedId } from '../lists.ts'
import { isBlocked, keepingLabels, knownLabels, LabelName, LimitError, normalViews, sameLabel, ViewId, viewTitled } from '../model.ts'
import type { View } from '../model.ts'
import type { CommitOptions, Mutate } from '../store.ts'
import { clickDone } from '../ui/press.ts'
import { sparksCame } from '../ui/sync.ts'
import * as z from 'zod/mini'
import { enterView, keepSearch, nextView, rememberView, searchesAt, settle, swapView } from './back.ts'
import { setDone } from './done.ts'
import { marks, setMarks } from './marking.ts'
import { clearSearch, searchInput, suggestBox } from './searchbox.ts'
import { LABELED } from './sparks.ts'
import { lists, markedLabels, markedViews, notify, selection, selectionTrail, state, store, viewById } from './state.ts'
import { render } from './tiles.ts'
import { welcomeModal } from './welcome.ts'

export async function copyBlocked(url: string): Promise<void> {
  await navigator.clipboard.writeText(url)
  notify('URL copied: paste it in the address bar')
}

export function openTab(url: string): void {
  if (isBlocked(url)) {
    void copyBlocked(url)
    return
  }
  void browser.tabs.create({ url, active: false })
}

export function openUrl(url: string, newTab: boolean): void {
  if (newTab) openTab(url)
  else if (isBlocked(url)) void copyBlocked(url)
  else location.href = url
}

// Changes: every change goes through the store, so all of them are undoable and reach all tabs.

// The view a change under way is about to open. Chrome tells of the change before it's done here,
// and the view open until then may be gone already.
export let opening: ViewId | undefined

// Whether it was saved: beyond a limit it isn't, and a notification says so.
// gone: the labels it's to take away; any other stays, also without a spark.
export async function change(
  mutate: Mutate,
  { gone = [], ...options }: Omit<CommitOptions, 'active'> & { gone?: readonly LabelName[] } = {}
): Promise<boolean> {
  const before = state.opened
  const { revision } = store
  let isSaved = true
  setDone('') // Undo is about this one now
  keepSearch(state.leaving ?? undefined)
  state.leaving = null
  let shown: ViewId | undefined
  try {
    await store.commit(
      (doc) => {
        shown = keepingLabels(doc, gone, () => mutate(doc))
        opening = shown
        return shown
      },
      { ...options, active: state.active }
    )
  } catch (error) {
    if (!(error instanceof LimitError)) throw error
    shown = undefined
    isSaved = false
    notify(error.message)
  }
  followViews()
  opening = undefined
  if (shown !== undefined && state.opened === before) enterView(shown) // unless another one was opened meanwhile
  if (store.revision !== revision) state.hasChanged = true
  await afterChange()
  return isSaved
}

export async function afterChange(): Promise<void> {
  followViews()
  await clickDone()
  selectionTrail.clear()
  if (store.doc.sparks.length) welcomeModal.close()
  dropUnknownMarks()
  settle()
  rememberView()
  await render()
  if (store.doc.sparks.length) await sparksCame()
}

// What's gone isn't marked any more.
function dropUnknownMarks(): void {
  const sparks = new Set(store.doc.sparks.map((spark) => spark.id))
  const labels = new Set(markedLabels.size ? knownLabels(store.doc) : [])
  for (const id of selection) if (!sparks.has(id)) selection.delete(id)
  for (const name of markedLabels) if (!labels.has(name)) markedLabels.delete(name)
  if (!selection.size) state.lastSelected = -1
}

async function travel(step: () => Promise<ViewId | null>): Promise<void> {
  setDone('')
  keepSearch()
  const from = state.active // a view that's gone closes by itself
  const shown = await step()
  // labeled ones without labels again are back where they were
  if (state.search.among?.name === LABELED) {
    const ids = new Set([...state.search.among.ids].filter((id) => store.doc.sparks.some((spark) => spark.id === id && spark.labels.length > 0)))
    if (ids.size) state.search = { ...state.search, among: { name: LABELED, ids } }
    else clearSearch(false)
  }
  // the merge is undone: its duplicates are back
  const { among } = state.search
  if (among && lists.of(store.doc).similar.some((group) => group.some((spark) => among.ids.has(spark.id)))) clearSearch(false)
  followViews()
  const kept = searchesAt.get(store.position)
  if (shown !== null && shown !== state.active && viewById(shown) !== undefined) swapView(shown)
  if (kept && (state.active !== from || kept.search.among)) {
    state.search = kept.search
    state.searchOrder = kept.order
    searchInput.value = state.search.text
    suggestBox.hidden = true
  }
  state.hasChanged = true
  await afterChange()
}

export function undo(): Promise<void> {
  const step = selectionTrail.undo(marks())
  if (!step) return travel(() => store.undo())
  setMarks(step)
  return Promise.resolve()
}

export function redo(): Promise<void> {
  const step = selectionTrail.redo(marks())
  if (!step) return travel(() => store.redo())
  setMarks(step)
  return Promise.resolve()
}

// A sync may give views other ids, and their old ones to others. What's kept of a view while the doc
// changes finds it again: All by its kind, the others by name, or by id if they're called something
// else now.

export const KeptView = z.object({ id: ViewId, kind: z.string(), title: z.string() })
export type KeptView = z.infer<typeof KeptView>

export function keptView(id: ViewId): KeptView {
  const { kind, title } = viewById(id) ?? { kind: 'normal', title: '' }
  return { id, kind: isLabelId(id) ? 'label' : isListedId(id) ? 'entry' : kind, title }
}

// before: the views until now. One called the same among them is another one.
export function findView({ id, kind, title }: KeptView, views = store.doc.views, before: readonly View[] = []): View | undefined {
  if (kind === 'label') return lists.label(store.doc, title) ?? viewById(id)
  if (kind === 'entry') return lists.of(store.doc).entries.find((view) => view.title === title)
  if (kind !== 'normal') return views.find((view) => view.kind === kind)
  const same = normalViews(views).find((view) => view.id === id)
  if (same && sameLabel(same.title, title)) return same
  const others = views.filter((view) => !before.some((each) => each.id === view.id && sameLabel(each.title, view.title)))
  return viewTitled(others, title) ?? same
}

function followViews(): void {
  const before = state.seenViews
  state.seenViews = store.doc.views
  if (before === state.seenViews) return
  const now = (id: ViewId): View | undefined => findView(before.find((view) => view.id === id) ?? keptView(id), store.doc.views, before)
  const marked = [...markedViews].flatMap((id) => now(id)?.id ?? [])
  markedViews.clear()
  for (const id of marked) markedViews.add(id)
  const open = now(state.active)
  if (open) state.active = open.id
  else swapView(nextView())
}
