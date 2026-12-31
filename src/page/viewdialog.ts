// The dialog for a view's name and filter.

import { openedFilter, savedFilter } from '../dialogs.ts'
import { asMarks } from '../marks.ts'
import { carries, keepingLabels, knownLabels, LabelName, labelProblem, membersOf, mentions, plural, renameView, ViewId } from '../model.ts'
import type { Filter, View } from '../model.ts'
import { clearable } from '../ui/clearable.ts'
import { $, $$, closest, html } from '../ui/dom.ts'
import { LabelPick } from '../ui/labelpick.ts'
import { Modal } from '../ui/modal.ts'
import { change, findView } from './changes.ts'
import { searchChip, searchText } from './searchbox.ts'
import { renderViews, shownDoc } from './sidebar.ts'
import { markField } from './sparkdialog.ts'
import { deleteItems, openView, revealViews } from './sparks.ts'
import { searching, state, store, viewById } from './state.ts'
import { render, renderSparks } from './tiles.ts'
import { tellLabelsMerged } from './views.ts'

// A view's filter: the sparks with all or any of its labels and texts, without those it excludes. The
// view's own label is one of them. The grid shows the result while the dialog is open.
const viewModal = new Modal($('#viewModal', HTMLDialogElement), 'Edit view')
const viewNameField = $('[name=title]', HTMLInputElement, viewModal.form)
const refreshViewNameClear = clearable(viewNameField)
const viewNameError = html('#viewNameError')
const markViewName = (problem: string | null): void => {
  markField(viewNameField, viewNameError, problem)
}
let filteredView: ViewId | null = null
let filterBefore: Filter | null = null // what the dialog opened with
let edited: View | null = null // the view Delete takes

export const labelCount = (label: LabelName): number => store.doc.sparks.filter((spark) => carries(spark, label)).length
// The same chips and the same Enter as in the search; below them every label, to include or exclude.
const filterMatch = html('#filterMatch')
let matchesAll = false // Match all, else Match any
const filterPick: LabelPick = new LabelPick(html('#filterPick'), {
  name: 'filter',
  title: 'Filter',
  placeholder: 'Search labels or add text',
  plus: ['Include', 'included'],
  minus: ['Exclude', 'excluded'],
  canExclude: () => true,
  labels: () => knownLabels(store.doc),
  count: (label) => String(labelCount(label)),
  chip: searchChip,
  texts: { count: (text) => String(store.doc.sparks.filter((spark) => mentions(spark, text)).length), chip: searchText },
  onChange: (what) => {
    if (what === 'chips') showFilter()
  }
})

function showFilter(): void {
  previewFilter()
  for (const button of $$('button', HTMLButtonElement, filterMatch))
    button.setAttribute('aria-pressed', String((button.dataset['value'] === 'on') === matchesAll))
  const view = filteredView === null ? undefined : shownDoc().views.find((each) => each.id === filteredView)
  html('#filterCount').textContent = view ? plural(membersOf(shownDoc(), view).length, 'spark') : ''
}

// The grid follows the dialog; nothing is saved yet.
function previewFilter(): void {
  const view = filteredView === null ? undefined : viewById(filteredView)
  if (!view || !filterBefore) return
  const { include, exclude, words } = filterPick.picked
  const picked = { all: matchesAll, include: [...include], exclude: [...exclude], words: [...words], order: [...filterPick.order] }
  state.draftFilter = { view: view.id, rule: savedFilter(filterBefore, picked) }
  renderViews()
  void renderSparks()
}

export async function openViewModal(view: View): Promise<void> {
  if (view.kind !== 'normal') return
  if (view.id !== state.active || searching()) openView(view.id)
  edited = view
  filteredView = null // no preview while the fields are filled
  viewNameField.value = view.title
  markViewName(null)
  refreshViewNameClear()
  matchesAll = view.rule.all
  filterBefore = view.rule
  const { include, exclude, words, order } = openedFilter(view.rule)
  filterPick.set({ include, exclude, words }, order)
  filteredView = view.id
  showFilter()
  const closed = viewModal.open()
  viewNameField.focus()
  viewNameField.scrollLeft = 0 // Chrome shows the end of a long one
  const saved = (await closed) === 'save'
  if (saved) filterPick.commit()
  previewFilter()
  const rule = state.draftFilter?.rule
  state.draftFilter = null
  filteredView = null
  if (!saved || !rule) {
    void render()
    return
  }
  const text = viewNameField.value.trim()
  const isRenamed = text !== view.title
  const before = knownLabels(store.doc)
  let id: ViewId | undefined
  const isSaved = await change(
    (doc) => {
      const target = findView(view, doc.views) // a sync may have given it another id meanwhile
      if (!target) return undefined
      // the label stays when it's only taken out of the filter
      keepingLabels(doc, [], () => {
        target.rule = rule
      })
      if (isRenamed) renameView(doc, target, text)
      id = target.id
      return undefined
    },
    { gone: isRenamed ? [view.title] : [] }
  )
  if (!isSaved || !isRenamed || id === undefined) return
  revealViews([id])
  tellLabelsMerged(before, view.title, text)
}

export function setUpViewdialog(): void {
  filterMatch.addEventListener('click', (event) => {
    const button = closest(event, 'button')
    if (!button) return
    matchesAll = button.dataset['value'] === 'on'
    showFilter()
  })
  // No usable name, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
  viewModal.form.addEventListener('submit', (event) => {
    const problem = labelProblem(viewNameField.value)
    if (!problem) return
    event.preventDefault()
    event.stopImmediatePropagation()
    markViewName(problem)
    viewNameField.focus()
  })
  // Closing first drops what was typed; from there it's the menu's Delete.
  html('#viewDelete', viewModal.form).addEventListener('click', () => {
    viewModal.close()
    if (edited) void deleteItems(asMarks([edited]))
  })
  viewNameField.addEventListener('input', () => {
    markViewName(null)
  })
}
