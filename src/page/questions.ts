// What is asked before something big: deleting, importing, starting over.

import { readBackup } from '../backup.ts'
import { defaultPrefs, duplicateGroups, isVanilla } from '../model.ts'
import type { SparkId, View } from '../model.ts'
import { deleteQuestion } from '../said.ts'
import type { ImportedData } from '../store.ts'
import type { Question } from '../ui/confirm.ts'
import { $, html } from '../ui/dom.ts'
import { Modal } from '../ui/modal.ts'
import { cloudName } from '../ui/sync.ts'
import { partsOf } from '../ui/usertext.ts'
import { afterChange } from './changes.ts'
import { setEditing } from './marking.ts'
import { changePrefs } from './options.ts'
import { confirm } from './start.ts'
import { notify, store } from './state.ts'
import { autoBackup, replaceData, showImport, withProgress } from './transfer.ts'
import type { SavedTo } from './transfer.ts'
import { welcome } from './welcome.ts'

// Deleting views: the views alone, their labels staying on the sparks, or their sparks with them.
const deleteViewModal = new Modal($('#deleteViewModal', HTMLDialogElement), 'Delete')
let deleteChoice = ''

// marked: the sparks that go either way. The views' own are those on top.
export async function askDeleteViews(views: readonly View[], labels: number, marked: readonly SparkId[]): Promise<'view' | 'sparks' | null> {
  const question = deleteQuestion(views, labels, marked, store.doc.sparks)
  deleteViewModal.title = question.title
  html('#deleteViewText').replaceChildren(...partsOf(question.text))
  const [alone, along] = [$('#deleteViewModal [value=view]', HTMLButtonElement), $('#deleteViewModal [value=sparks]', HTMLButtonElement)]
  alone.textContent = question.alone
  along.textContent = question.along
  along.hidden = question.along === null
  deleteChoice = ''
  const closed = deleteViewModal.open()
  alone.focus() // as in every question that's easy to take back
  if ((await closed) !== 'save') return null
  return deleteChoice === 'sparks' ? 'sparks' : 'view'
}

// "FireDial's bookmark folder": the bookmarks FireDial keeps in step with the sparks.
export const IMPORT: Question = {
  title: 'Restore',
  text: "This will replace all sparks, views and labels, and FireDial's bookmark folder.",
  button: 'Restore'
}
export const DELETE_EVERYTHING: Question = {
  title: 'Delete all',
  text: "This will delete all sparks, views and labels, and FireDial's bookmark folder.",
  button: 'Delete all'
}
export const START_OVER: Question = {
  title: 'Start over',
  text: "This will delete all sparks, views and labels, and FireDial's bookmark folder, and reset the settings.",
  button: 'Start over'
}
export const LOAD_EXAMPLES: Question = {
  title: 'Load examples',
  text: "This will replace all sparks, views and labels, and FireDial's bookmark folder.",
  button: 'Load examples'
}
export const RESET_SETTINGS: Question = {
  title: 'Reset settings',
  text: 'This will reset all settings to their defaults.',
  button: 'Reset settings'
}

export async function askThen(question: Question, run: () => Promise<void>): Promise<void> {
  if (await confirm.ask(question)) await run()
}

export async function resetSettings(): Promise<void> {
  // Merging is on by default: with duplicates there, it stays as it is, or they'd be merged unasked.
  const kept = duplicateGroups(store.doc.sparks).length ? { mergeDuplicates: store.doc.prefs.mergeDuplicates } : {}
  const saved = await withProgress('Reset settings', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('reset')
    await changePrefs((prefs) => {
      Object.assign(prefs, defaultPrefs(), kept)
    })
    return backedUp
  })
  if (saved !== null && saved !== 'nowhere') notify(backupSaved(saved))
}

// The bookmarks in the FireDial folder go too: left there, they would come back as sparks.
export async function deleteEverything(): Promise<void> {
  const saved = await withProgress('Delete all', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('deleted')
    showImport('Deleting')
    await replaceData({ views: [], sparks: [], labels: [], arranged: [], prefs: store.doc.prefs })
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
  void welcome()
}

export const backupSaved = (to: SavedTo): string => `Backup saved to Downloads${to === 'both' ? ` and ${cloudName()}` : ''}`

// The examples in defaults.json. The settings stay.
export const demoSparks = async (): Promise<ImportedData> => ({
  ...readBackup(await (await fetch(browser.runtime.getURL('defaults.json'))).text()),
  prefs: store.doc.prefs
})
// Nothing they would replace: no spark, view or label.
export const isBare = (): boolean => isVanilla({ ...store.doc, prefs: defaultPrefs() })

// As a fresh install: empty, the default settings and the welcome.
export async function startOver(): Promise<void> {
  const saved = await withProgress('Start over', async () => {
    showImport('Saving a backup')
    const backedUp = await autoBackup('deleted')
    showImport('Starting over')
    await replaceData({ views: [], sparks: [], labels: [], arranged: [], prefs: defaultPrefs() })
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
  void welcome()
}

export function setUpQuestions(): void {
  deleteViewModal.form.addEventListener('submit', (event) => {
    deleteChoice = event.submitter instanceof HTMLButtonElement ? event.submitter.value : ''
  })
}
