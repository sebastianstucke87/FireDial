// The dialogs for labels: of what is marked, and of the unlabeled one by one.

import { shortUrl } from '../contents.ts'
import { batchOf, labelChanges, onHowMany, onSome } from '../dialogs.ts'
import type { LabelBatch } from '../dialogs.ts'
import { addLabels, LabelName, plural, removeLabels, shownName } from '../model.ts'
import type { SparkId } from '../model.ts'
import { hasLabel } from '../search.ts'
import { $, el, html, icon } from '../ui/dom.ts'
import { LabelPick } from '../ui/labelpick.ts'
import { Modal } from '../ui/modal.ts'
import { plainText, userText } from '../ui/usertext.ts'
import { change } from './changes.ts'
import { tell } from './done.ts'
import { clearMarks } from './marking.ts'
import { chipStyle, visibleSparks } from './sidebar.ts'
import { iconOf } from './siteicons.ts'
import { labelsToPick, plainChip } from './sparkdialog.ts'
import { showLabeled } from './sparks.ts'
import { isOnEntry, selection, sparkById, store } from './state.ts'
import { thumbBox } from './tiles.ts'

// The labels of all marked sparks at once, those they have as chips. One only some of them have says
// so, and stays as it is until a click gives it to all. Or Unlabeled's sparks one after the other.
const labelModal = new Modal($('#labelModal', HTMLDialogElement), 'Edit labels')
let labelBatch: LabelBatch | null = null
function hasLabelChanges(): boolean {
  if (!labelBatch) return false
  const { added, removed } = labelChanges(labelBatch, labelPick.picked.include, labelPick.some)
  return added.length + removed.length > 0
}

// One only some have: a click gives it to all.
function partialChip(label: LabelName, batch: LabelBatch): HTMLElement {
  const count = onHowMany(batch, label)
  return el(
    'button',
    {
      type: 'button',
      class: 'Chip SearchChip',
      'data-label': label,
      style: chipStyle(label),
      title: plainText(['Add ', userText(label), ' to all']) // the name is the text on it, this says what a click does
    },
    icon('plus'),
    el('span', {}, label),
    el('small', {}, count)
  )
}
const labelSave = $('#labelSave', HTMLButtonElement)
const labelPick: LabelPick = new LabelPick(html('#labelPick'), {
  ...labelsToPick(),
  name: 'labelPick',
  count: (label) => (labelBatch && labelBatch.size > 1 ? onHowMany(labelBatch, label) : labelsToPick().count(label)),
  chip: ({ label }, _, isPartial) => (labelBatch && isPartial ? partialChip(label, labelBatch) : plainChip(label))
})

export async function openLabelModal(of: Iterable<SparkId> = selection): Promise<void> {
  const ids = new Set(of)
  if (!ids.size) return
  html('#labelCount').textContent = plural(ids.size, 'spark')
  const closed = labelModal.open()
  const batch = batchOf(store.doc.sparks.filter((spark) => ids.has(spark.id)))
  labelBatch = batch
  labelPick.set({ include: [...batch.counts.keys()] }, [], onSome(batch))
  labelPick.focus()
  const answer = await closed
  labelBatch = null
  if (answer !== 'save') return
  const { added, removed } = labelChanges(batch, labelPick.picked.include, labelPick.some)
  if (!added.length && !removed.length) return
  let count = 0
  const isSaved = await change((doc) => {
    const marked = doc.sparks.filter((spark) => ids.has(spark.id))
    const before = marked.map((spark) => spark.labels)
    removeLabels(marked, removed) // first: a spark has room for only so many
    addLabels(marked, added)
    count = marked.filter((spark, index) => spark.labels !== before[index]).length
    return undefined
  })
  if (!isSaved) return
  if (isOnEntry('unlabeled')) {
    clearMarks()
    showLabeled(ids)
    return
  }
  tell(`${count} edited`)
}

// Unlabeled: its sparks one after the other, in one dialog. Going on or back keeps what was picked;
// each spark is its own step to undo.
interface Labeling {
  ids: SparkId[]
  at: number
  seen: Set<SparkId> // these can be gone back to, with their labels now
  done: Set<SparkId>
}
let labeling: Labeling | null = null
let isLabelBusy = false // a second Enter meanwhile goes no further
const labelPrevious = $('#labelPrevious', HTMLButtonElement)
const labelSpark = html('#labelSpark')

// The next one that way; one that got its labels in another tab meanwhile is passed over.
function labelStep({ ids, at, seen }: Labeling, by: 1 | -1): number | null {
  for (let next = at + by; next >= 0 && next < ids.length; next += by) {
    const spark = sparkById(ids[next] ?? null)
    if (spark && (seen.has(spark.id) || !spark.labels.length)) return next
  }
  return null
}

function showLabelStep(): void {
  const spark = sparkById(labeling?.ids[labeling.at] ?? null)
  if (!labeling || !spark) {
    labelModal.close()
    return
  }
  labeling.seen.add(spark.id)
  labelSpark.replaceChildren(
    thumbBox(spark, iconOf(spark), null),
    el('div', { class: 'Text' }, el('div', { class: 'Title' }, shownName(spark)), el('div', { class: 'Host' }, shortUrl(spark.url, true))),
    el('small', {}, `${labeling.at + 1} of ${labeling.ids.length}`)
  )
  labelPrevious.disabled = labelStep(labeling, -1) === null
  labelSave.textContent = labelStep(labeling, 1) === null ? 'Done' : 'Next'
  labelPick.set({ include: spark.labels })
  labelPick.focus()
}

// The spark gets exactly what's picked; false when that couldn't be saved.
async function saveLabels(): Promise<boolean> {
  const spark = sparkById(labeling?.ids[labeling.at] ?? null)
  if (!labeling || !spark) return true
  const { include } = labelPick.picked
  const added = include.filter((label) => !hasLabel(spark.labels, label))
  const removed = spark.labels.filter((label) => !hasLabel(include, label))
  if (!added.length && !removed.length) return true
  const { done } = labeling
  const isSaved = await change((doc) => {
    const these = doc.sparks.filter((each) => each.id === spark.id)
    addLabels(these, added)
    removeLabels(these, removed)
    return undefined
  })
  if (isSaved && include.length) done.add(spark.id)
  else if (isSaved) done.delete(spark.id)
  return isSaved
}

async function goLabeling(by: 1 | -1): Promise<void> {
  const now = labeling
  if (!labeling || isLabelBusy) return
  isLabelBusy = true
  labelPick.commit()
  const isSaved = await saveLabels()
  isLabelBusy = false
  if (!isSaved || labeling !== now || !labelModal.dialog.open) return // closed meanwhile
  const next = labelStep(labeling, by)
  if (next === null) labelModal.close()
  else {
    labeling.at = next
    showLabelStep()
  }
}

function showLabeling(isOn: boolean): void {
  labelModal.title = isOn ? 'Label all' : 'Edit labels'
  html('#labelCount').hidden = isOn
  labelSpark.hidden = !isOn
  labelPrevious.hidden = !isOn
  if (!isOn) labelSave.textContent = 'Save'
}

export async function labelEach(): Promise<void> {
  const all: Labeling = { ids: visibleSparks().map((spark) => spark.id), at: 0, seen: new Set(), done: new Set() }
  labeling = all
  showLabeling(true)
  const closed = labelModal.open()
  showLabelStep()
  await closed
  labeling = null
  showLabeling(false)
  showLabeled(all.done)
}

export function setUpLabeldialog(): void {
  // Text that couldn't be taken keeps it open. Registered before the modal's listener.
  labelModal.form.addEventListener('submit', (event) => {
    if (!labeling) {
      labelPick.commit()
      if (hasLabelChanges() || !labelPick.hasText) return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if (labeling) void goLabeling(1)
    else labelPick.focus()
  })
  html('.Modal__head', labelModal.form).after(labelSpark) // it stays in sight while the list scrolls
  labelPrevious.addEventListener('click', () => void goLabeling(-1))
}
