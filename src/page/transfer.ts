// Export, import and automatic backups.

import { backupName, exportParts, importSummary, readBackup } from '../backup.ts'
import { allSites } from '../browser/index.ts'
import { saveFile } from '../download.ts'
import { addIcons, readIcons, sitesOf } from '../icons.ts'
import { isVanilla, LimitError, LIMITS } from '../model.ts'
import { percent } from '../said.ts'
import { addChecks, readChecks } from '../offline.ts'
import type { ImportedData } from '../store.ts'
import { $, html } from '../ui/dom.ts'
import { Modal } from '../ui/modal.ts'
import { acrossBrowsers, cloudName, isSyncing, saveToDrive } from '../ui/sync.ts'
import { swapView } from './back.ts'
import { afterChange } from './changes.ts'
import { clearMarks } from './marking.ts'
import { IMPORT } from './questions.ts'
import { askIconAccess } from './siteicons.ts'
import { confirm } from './start.ts'
import { errorText, fills, notify, shrinkImage, store, thumbs } from './state.ts'
import { isTour, keyValue } from './touring.ts'

export const importModal = new Modal($('#importModal', HTMLDialogElement), 'Importing', false)
const importProgress = $('#importProgress', HTMLProgressElement)
const importDetail = html('#importDetail')
const importDone = html('#importDone')

// Resolves once the file is saved.
async function writeBackup(auto: boolean): Promise<{ name: string; blob: Blob }> {
  const ids = store.doc.sparks.map((spark) => spark.thumb).filter((thumb) => thumb !== null)
  const icons = await readIcons(keyValue, sitesOf(store.doc.sparks.map((spark) => spark.url)))
  const checked = await readChecks(
    keyValue,
    store.doc.sparks.map((spark) => spark.url)
  )
  const blob = new Blob(exportParts(store.doc, await store.thumbs(ids), icons, checked), { type: 'application/json' })
  if (blob.size > LIMITS.backupBytes) throw new LimitError('The backup would be larger than 1 GB')
  const name = backupName(new Date(), auto)
  const url = URL.createObjectURL(blob)
  try {
    await saveFile(browser.downloads, url, name, auto)
  } finally {
    URL.revokeObjectURL(url)
  }
  return { name, blob }
}

// What may not happen without a backup of what it replaces. outcome: what didn't happen, if that fails.
// 'nowhere' when there was nothing to keep, so no file.
// With sync on, a copy goes to the FireDial folder in Google Drive or OneDrive too: the change reaches every
// browser, so the downloads folder of this one may not be where it's missed. The file here is
// what counts: without Drive, the change still goes ahead.
export type SavedTo = 'nowhere' | 'downloads' | 'both'
export async function autoBackup(outcome: string): Promise<SavedTo> {
  if (isTour || isVanilla(store.doc)) return 'nowhere' // the tour's examples are never saved
  let backup: { name: string; blob: Blob }
  try {
    backup = await writeBackup(true)
  } catch (error) {
    throw new Error(`The backup failed, so nothing was ${outcome}: ${errorText(error)}`, { cause: error })
  }
  try {
    await saveToDrive(backup.name, backup.blob)
  } catch (error) {
    console.warn('FireDial backup to Drive:', error)
    notify(`Backup not saved to ${cloudName()}`)
    return 'downloads'
  }
  return isSyncing() ? 'both' : 'downloads'
}

export async function exportData(): Promise<void> {
  try {
    await writeBackup(false)
    notify('Backup exported')
  } catch (error) {
    notify(`Export failed: ${errorText(error)}`)
  }
}

export async function replaceData(data: ImportedData): Promise<void> {
  swapView(await store.replaceAll(data))
  thumbs.clear()
  fills.clear()
  clearMarks()
}

// Without a share done, the bar just shows that something is going on.
export function showImport(detail: string, share?: number): void {
  importDetail.textContent = detail
  if (share === undefined) importProgress.removeAttribute('value')
  else importProgress.value = share
}

function endImport(title: string, detail: string, button: string): void {
  importModal.title = title
  importDone.textContent = button
  importModal.dismissible = true
  importDetail.textContent = detail
  importProgress.hidden = true
  importDone.hidden = false
}

// Cancel works until the sparks are saved: nothing has changed before that, but the backup.
class Cancelled extends Error {}
const importCancel = $('#importCancel', HTMLButtonElement)
let importing: AbortController | null = null

async function importFile(file: File, cancel: AbortSignal): Promise<string> {
  if (file.size > LIMITS.backupBytes) throw new LimitError('The file is larger than 1 GB')
  const go = (): void => {
    if (cancel.aborted) throw new Cancelled()
  }
  showImport('Reading the file')
  const backup = readBackup(await file.text(), store.doc.prefs.mergeDuplicates)
  go()
  showImport('Saving a backup')
  await autoBackup('restored')
  let done = 0
  const sparks = []
  const stored = await store.images() // as they are: shrunk, they'd count as new and sync again
  for (const spark of backup.sparks) {
    go()
    const shrink = spark.src.startsWith('data:') && !stored.has(spark.src)
    sparks.push({ ...spark, src: shrink ? await shrinkImage(spark.src) : spark.src })
    showImport(percent('Restoring', ++done, backup.sparks.length), done / backup.sparks.length)
  }
  go()
  importCancel.hidden = true
  showImport('Saving')
  await replaceData({ ...backup, sparks })
  await addIcons(keyValue, backup.icons)
  await addChecks(keyValue, backup.checks)
  const merged = sparks.length - store.doc.sparks.length
  return importSummary(backup.views.filter((view) => view.kind === 'normal').length, store.doc.sparks.length, backup.skipped, merged)
}

// Steps that can take a while (the backup goes to Drive too) behind the import modal, which closes
// by itself when they're done. A failure stays in it with its reason: null.
export async function withProgress<T>(title: string, run: () => Promise<T>): Promise<T | null> {
  const closed = openWork(title, '')
  try {
    const result = await run()
    importModal.close()
    await closed
    return result
  } catch (error) {
    endImport(`${title} failed`, errorText(error), 'Close')
    await closed
    return null
  }
}

// The import modal with a running bar and what's going on: closed by its caller.
export function openWork(title: string, detail: string): Promise<string> {
  importModal.title = title
  importModal.dismissible = false
  importProgress.hidden = false
  importDone.hidden = true
  showImport(detail)
  return importModal.open()
}

// The page follows after Done, so the modal keeps its look until then.
async function runImport(file: File): Promise<void> {
  importCancel.hidden = false
  importing = new AbortController()
  const closed = openWork('Restoring', '')
  try {
    const summary = await importFile(file, importing.signal)
    const ask = !(await browser.permissions.contains(allSites()).catch(() => false))
    importDone.dataset['ask'] = ask ? 'sites' : ''
    endImport('Backup restored', ask ? `${summary}. New sites need site access for their icons.` : summary, ask ? 'Allow site access' : 'Done')
  } catch (error) {
    importDone.dataset['ask'] = ''
    if (error instanceof Cancelled) importModal.close()
    else endImport('Restore failed', errorText(error), 'Close')
  } finally {
    importing = null
    importCancel.hidden = true
  }
  await afterChange() // behind the result, so it's there to see before Done
  await closed
}

const importInput = $('#importFile', HTMLInputElement)

// Asks first, then picks the file: the click on the answer still counts as the user's for the picker.
export async function askImport(): Promise<void> {
  if (await confirm.ask(acrossBrowsers(IMPORT))) importInput.click()
}

export function setUpTransfer(): void {
  importCancel.addEventListener('click', () => {
    importing?.abort()
  })
  // After an import, Done asks for the site access this browser lacks: the click itself has to.
  importDone.addEventListener('click', () => {
    if (importDone.dataset['ask'] !== 'sites') return
    importDone.dataset['ask'] = ''
    void askIconAccess()
  })
  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0]
    importInput.value = ''
    if (file) void runImport(file)
  })
}
