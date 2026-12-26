// The dialog for a view's name and filter.

import { openedRule, savedRule } from '../dialogs.ts'
import { carries, keepingLabels, knownLabels, LabelName, labelProblem, membersOf, mentions, plural, renameView, ViewId } from '../model.ts'
import type { Rule, View } from '../model.ts'
import { clearable } from '../ui/clearable.ts'
import { $, $$, closest, html } from '../ui/dom.ts'
import { LabelPick } from '../ui/labelpick.ts'
import { Modal } from '../ui/modal.ts'
import { change, findView } from './changes.ts'
import { searchChip, searchWord } from './searchbox.ts'
import { renderViews, shownDoc } from './sidebar.ts'
import { markField } from './sparkdialog.ts'
import { openView, revealViews } from './sparks.ts'
import { searching, state, store, viewById } from './state.ts'
import { render, renderSparks } from './tiles.ts'
import { tellLabelsMerged } from './views.ts'

// A view's filter: the sparks with all or any of its labels and words, without those it excludes. The
// view's own label is one of them. The grid shows the result while the dialog is open.
const ruleModal = new Modal($('#ruleModal', HTMLDialogElement), 'Edit view')
const viewNameField = $('[name=title]', HTMLInputElement, ruleModal.form)
const refreshViewNameClear = clearable(viewNameField)
const viewNameError = html('#viewNameError')
const markViewName = (problem: string | null): void => {
  markField(viewNameField, viewNameError, problem)
}
let ruleView: ViewId | null = null
let ruleBefore: Rule | null = null // what the dialog opened with

export const labelCount = (label: LabelName): number => store.doc.sparks.filter((spark) => carries(spark, label)).length
// The same chips and the same Enter as in the search; below them every label, to include or exclude.
const ruleMatch = html('#ruleMatch')
let matchesAll = false // Match all, else Match any
const rulePick: LabelPick = new LabelPick(html('#rulePick'), {
  name: 'rule',
  title: 'Filter',
  placeholder: 'Search labels or add text',
  plus: ['Include', 'included'],
  minus: ['Exclude', 'excluded'],
  canExclude: () => true,
  labels: () => knownLabels(store.doc),
  count: (label) => String(labelCount(label)),
  chip: searchChip,
  texts: { count: (text) => String(store.doc.sparks.filter((spark) => mentions(spark, text)).length), chip: searchWord },
  onChange: (what) => {
    if (what === 'chips') showRule()
  }
})

function showRule(): void {
  previewRule()
  for (const button of $$('button', HTMLButtonElement, ruleMatch))
    button.setAttribute('aria-pressed', String((button.dataset['value'] === 'on') === matchesAll))
  const view = ruleView === null ? undefined : shownDoc().views.find((each) => each.id === ruleView)
  html('#ruleCount').textContent = view ? plural(membersOf(shownDoc(), view).length, 'spark') : ''
}

// The grid follows the dialog; nothing is saved yet.
function previewRule(): void {
  const view = ruleView === null ? undefined : viewById(ruleView)
  if (!view || !ruleBefore) return
  const { include, exclude, words } = rulePick.picked
  const picked = { all: matchesAll, include: [...include], exclude: [...exclude], words: [...words], order: [...rulePick.order] }
  state.draftRule = { view: view.id, rule: savedRule(ruleBefore, picked) }
  renderViews()
  void renderSparks()
}

export async function openRuleModal(view: View): Promise<void> {
  if (view.kind !== 'normal') return
  if (view.id !== state.active || searching()) openView(view.id)
  ruleView = null // no preview while the fields are filled
  viewNameField.value = view.title
  markViewName(null)
  refreshViewNameClear()
  matchesAll = view.rule.all
  ruleBefore = view.rule
  const { include, exclude, words, order } = openedRule(view.rule)
  rulePick.set({ include, exclude, words }, order)
  ruleView = view.id
  showRule()
  const closed = ruleModal.open()
  viewNameField.focus()
  const saved = (await closed) === 'save'
  if (saved) rulePick.commit()
  previewRule()
  const rule = state.draftRule?.rule
  state.draftRule = null
  ruleView = null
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
  ruleMatch.addEventListener('click', (event) => {
    const button = closest(event, 'button')
    if (!button) return
    matchesAll = button.dataset['value'] === 'on'
    showRule()
  })
  // No usable name, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
  ruleModal.form.addEventListener('submit', (event) => {
    const problem = labelProblem(viewNameField.value)
    if (!problem) return
    event.preventDefault()
    event.stopImmediatePropagation()
    markViewName(problem)
    viewNameField.focus()
  })
  viewNameField.addEventListener('input', () => {
    markViewName(null)
  })
}
