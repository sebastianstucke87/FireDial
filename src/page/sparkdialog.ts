// The dialog that adds or edits a spark.

import { allSites } from '../browser/index.ts'
import { hostOf } from '../contents.ts'
import { originOf } from '../icons.ts'
import { blobToDataUrl, isStoredImage, readImage, siteAccess } from '../images.ts'
import { nothingElse } from '../marks.ts'
import { allocSpark, knownLabels, LabelName, labelProblem, LimitError, LIMITS, newThumbId, normalizeUrl, toLabel, toSparkUrl, viewsOfLabel } from '../model.ts'
import type { Spark, SparkId, View } from '../model.ts'
import { hasLabel } from '../search.ts'
import type { Search } from '../search.ts'
import { clearable } from '../ui/clearable.ts'
import { $, el, html, icon } from '../ui/dom.ts'
import { LabelPick } from '../ui/labelpick.ts'
import { Modal } from '../ui/modal.ts'
import { plainText, userText } from '../ui/usertext.ts'
import { capturePage } from './captures.ts'
import { change } from './changes.ts'
import { tiles } from './marking.ts'
import { chipStyle } from './sidebar.ts'
import { deleteItems, urlProblem } from './sparks.ts'
import { byLabel, listing, notify, pageLabel, readFile, shrinkImage, sparkIdOf, store, thumbs } from './state.ts'
import { loadThumbs, thumbBox, thumbOf } from './tiles.ts'
import { labelCount } from './viewdialog.ts'

// What the Labels dialog and the spark dialog have in common; those picked are listed too, known or not.
export function labelsToPick() {
  return {
    title: 'Labels',
    placeholder: 'Search or add labels',
    plus: ['Add', 'added'],
    minus: ['Remove', 'removed'],
    labels: ({ include }: Search): LabelName[] => {
      const known = knownLabels(store.doc)
      return [...known, ...include.filter((label) => !hasLabel(known, label))].sort(byLabel)
    },
    count: (label: LabelName): string => String(labelCount(label))
  } as const
}
// One that can't be excluded: a click does nothing. views: those it puts the spark into, named in its tooltip.
export function plainChip(label: LabelName, views: readonly View[] = []): HTMLElement {
  const named = userText(views.map((view) => view.title).join(', '))
  const note = views.length ? plainText([views.length === 1 ? 'View: ' : 'Views: ', named]) : ''
  return el('span', { class: 'Chip SearchChip', 'data-label': label, style: chipStyle(label), title: note || label }, icon('plus'), el('span', {}, label))
}

const sparkModal = new Modal($('#sparkModal', HTMLDialogElement), 'Edit')
const sparkForm = sparkModal.form
const sparkDrop = html('.Drop', sparkForm)
const titleField = $('[name=title]', HTMLInputElement, sparkForm)
const urlField = $('[name=url]', HTMLInputElement, sparkForm)
const refreshTitleClear = clearable(titleField)
const refreshUrlClear = clearable(urlField)
export const fileField = $('[name=file]', HTMLInputElement, sparkForm)
const fieldOf = (input: HTMLInputElement): HTMLElement => {
  const node = input.closest('.Field')
  if (!(node instanceof HTMLElement)) throw new Error('Input outside a field')
  return node
}
const clearThumb = $('[data-action="clear-thumb"]', HTMLButtonElement, sparkForm)
const deleteButton = html('#sparkDelete', sparkForm)
const refreshThumb = $('[data-action="refresh-thumb"]', HTMLButtonElement, sparkForm)
const sparkLabelError = html('#sparkLabelError')
const tooMany = (): boolean => sparkPick.picked.include.length > LIMITS.labelsPerSpark
const sparkPick: LabelPick = new LabelPick(html('#sparkPick'), {
  ...labelsToPick(),
  name: 'sparkPick',
  chip: ({ label }, { include }) =>
    plainChip(label, viewsOfLabel(listing(store.doc.views).own, { title: titleField.value, url: urlField.value, labels: include }, label)),
  onChange: () => {
    sparkLabelError.textContent = tooMany() ? `A spark has at most ${LIMITS.labelsPerSpark} labels` : ''
    sparkLabelError.hidden = !tooMany()
  }
})
let draftSrc = ''
// An image dragged from a web page comes as its address: loaded once, on request, then kept.
let draftLink = ''
let capturing = false

function draftHint(): HTMLElement[] {
  if (draftSrc) return []
  const host = draftLink ? hostOf(draftLink) : ''
  if (!host) return [el('div', { class: 'Drop__hint' }, 'Paste or drop a preview')]
  const load = el('button', { type: 'button', class: 'Button' }, el('span', {}, 'Load image from ', userText(host)))
  load.addEventListener('click', () => void loadDraftLink())
  return [el('div', { class: 'Drop__hint' }, load)]
}

// The preview and the clear buttons follow the draft and the fields.
function renderPreview(): void {
  const preview = { title: titleField.value, url: urlField.value }
  sparkDrop.classList.toggle('Drop--empty', !draftSrc)
  sparkDrop.replaceChildren(thumbBox(preview, draftSrc, null), ...draftHint())
  clearThumb.disabled = !draftSrc && !draftLink
  refreshThumb.disabled = capturing || !originOf(normalizeUrl(preview.url))
  refreshTitleClear()
  refreshUrlClear()
}

export function clearDraft(): void {
  draftSrc = ''
  draftLink = ''
  renderPreview()
}

async function setDraftImage(file: File | undefined): Promise<void> {
  if (!file?.type.startsWith('image/')) return
  if (file.size > LIMITS.imageBytes) {
    notify(`Previews can't be over ${LIMITS.imageBytes / 1024 ** 2} MB`)
    return
  }
  draftLink = ''
  draftSrc = await shrinkImage(await readFile(file))
  renderPreview()
}

// A new preview of the page in the URL field. Access to all sites (what a capture needs) is asked
// for by the click itself, and kept; saved with the spark like any other preview.
export async function refreshDraft(): Promise<void> {
  const url = normalizeUrl(urlField.value)
  if (!originOf(url)) return
  if (!(await browser.permissions.request(allSites()).catch(() => false))) {
    notify('Not refreshed: FireDial needs access to the site to take a preview')
    return
  }
  capturing = true
  renderPreview()
  try {
    const src = await capturePage(url, new AbortController())
    if (src) {
      draftLink = ''
      draftSrc = src
    } else notify('No preview could be taken')
  } finally {
    capturing = false
    renderPreview()
  }
}

// Access to the image's site is asked for by the click itself, and kept until the browser closes.
async function loadDraftLink(): Promise<void> {
  const link = draftLink
  const origin = originOf(link)
  if (!origin) return
  const access = siteAccess([origin])
  if (!(await browser.permissions.request(access).catch(() => false))) {
    notify('Not loaded: FireDial needs access to the site')
    return
  }
  try {
    const response = await fetch(link, { credentials: 'omit' })
    const blob = response.ok ? await readImage(response) : null
    if (!blob?.type.startsWith('image/')) {
      notify('Not loaded: no image at that URL')
      return
    }
    const src = await shrinkImage(await blobToDataUrl(blob))
    if (draftLink !== link) return
    draftLink = ''
    draftSrc = src
    renderPreview()
  } catch (error) {
    notify(error instanceof LimitError ? error.message : "Not loaded: the site didn't answer")
  }
}

let edited: SparkId | null = null // none: it's a new one

function fillFields(spark: Spark | undefined): void {
  edited = spark?.id ?? null
  sparkModal.title = spark ? 'Edit spark' : 'Add spark'
  html('#sparkSave', sparkForm).textContent = spark ? 'Save' : 'Add'
  deleteButton.hidden = !spark
  titleField.value = spark?.title ?? ''
  urlField.value = spark?.url ?? ''
  urlBefore = urlField.value
  markTitle(null)
  markUrl(null)
}

// label: what a new spark starts with.
export async function openSparkModal(spark?: Spark): Promise<void> {
  const label = pageLabel()
  fillFields(spark)
  if (spark) await loadThumbs([spark])
  const srcBefore = spark ? thumbOf(spark) : ''
  draftSrc = srcBefore
  draftLink = ''
  sparkPick.set({ include: spark ? spark.labels : label === null ? [] : [label] })
  renderPreview()

  const closed = sparkModal.open()
  ;(spark ? titleField : urlField).focus()
  titleField.scrollLeft = 0 // Chrome shows the end of a long one
  if ((await closed) !== 'save') return

  const url = toSparkUrl(normalizeUrl(urlField.value))
  if (!url) return
  const title = toLabel(titleField.value)
  const src = draftSrc
  const newThumb = src && src !== srcBefore ? newThumbId() : null
  const thumb = src === srcBefore ? (spark?.thumb ?? null) : newThumb
  if (newThumb) thumbs.set(newThumb, src)
  const labels = [...sparkPick.picked.include]
  let kept: SparkId | undefined // merging duplicates: this one keeps the name just given
  await change(
    (doc) => {
      const target = doc.sparks.find((item) => item.id === spark?.id)
      if (target) Object.assign(target, { title, url, thumb, labels })
      kept = (target ?? allocSpark(doc, { title, url, thumb, labels })).id
      return undefined
    },
    { ...(newThumb ? { thumbs: { [newThumb]: src } } : {}), keep: () => kept }
  )
  if (document.activeElement === document.body)
    tiles()
      .find((tile) => sparkIdOf(tile) === kept)
      ?.focus({ preventScroll: true })
}

// What can't be saved: the field marked, and why in words under it.
export function markField(field: HTMLInputElement, error: HTMLElement, problem: string | null): void {
  fieldOf(field).classList.toggle('Field--invalid', problem !== null)
  field.toggleAttribute('aria-invalid', problem !== null)
  error.hidden = problem === null
  html('span', error).textContent = problem ?? ''
}

let urlBefore = ''
const urlError = html('#sparkUrlError')
const markUrl = (problem: string | null): void => {
  markField(urlField, urlError, problem)
}
const titleError = html('#sparkNameError')
const markTitle = (problem: string | null): void => {
  markField(titleField, titleError, problem)
}
// Without a name a spark is fine.
const titleProblem = (text: string): string | null => (text.trim() ? labelProblem(text) : null)

export function setUpSparkdialog(): void {
  // No usable name or URL, no save: mark the field instead of a browser tooltip. Registered before the modal's listener.
  sparkForm.addEventListener('submit', (event) => {
    sparkPick.commit()
    if (tooMany()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      sparkPick.focus()
      return
    }
    const badTitle = titleProblem(titleField.value)
    const badUrl = urlField.value === urlBefore && urlBefore ? null : urlProblem(urlField.value) // one it had can stay
    if (badTitle === null && badUrl === null) return
    event.preventDefault()
    event.stopImmediatePropagation()
    markTitle(badTitle)
    markUrl(badUrl)
    if (badTitle === null) urlField.focus()
    else titleField.focus()
  })
  deleteButton.addEventListener('click', () => {
    sparkModal.close()
    if (edited !== null) void deleteItems(nothingElse({ sparks: [edited] }))
  })
  // Only title and URL change the preview: redrawing it for other fields makes the image flash.
  sparkForm.addEventListener('input', (event) => {
    if (event.target === urlField) markUrl(null)
    if (event.target === titleField) markTitle(null)
    if (event.target === urlField || event.target === titleField) renderPreview()
  })
  fileField.addEventListener('change', () => {
    void setDraftImage(fileField.files?.[0])
    fileField.value = ''
  })
  sparkForm.addEventListener('paste', (event) => {
    const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'))
    if (!file) return
    event.preventDefault()
    void setDraftImage(file)
  })
  // Drop an image file, or an image dragged from a web page (its link).
  sparkDrop.addEventListener('dragover', (event) => {
    event.preventDefault()
    event.stopPropagation()
    sparkDrop.classList.add('Drop--over')
  })
  sparkDrop.addEventListener('dragleave', () => {
    sparkDrop.classList.remove('Drop--over')
  })
  sparkDrop.addEventListener('drop', (event) => {
    event.preventDefault()
    event.stopPropagation()
    sparkDrop.classList.remove('Drop--over')
    const file = [...(event.dataTransfer?.files ?? [])].find((item) => item.type.startsWith('image/'))
    if (file) {
      void setDraftImage(file)
      return
    }
    const link = event.dataTransfer
      ?.getData('text/uri-list')
      .split('\n')
      .find((line) => line && !line.startsWith('#'))
    if (!link) return
    if (isStoredImage(link.trim())) {
      draftLink = ''
      draftSrc = link.trim()
    } else {
      draftLink = link.trim()
      draftSrc = ''
    }
    renderPreview()
  })
}
