// The welcome, the examples and the first import.

import { browserKeyValue } from '../store.ts'
import { $, html } from '../ui/dom.ts'
import { Modal } from '../ui/modal.ts'
import { addScrollbar } from '../ui/scrollbar.ts'
import { scrollHints } from '../ui/scrollhint.ts'
import { acrossBrowsers } from '../ui/sync.ts'
import { main } from './box.ts'
import { afterChange } from './changes.ts'
import { setEditing } from './marking.ts'
import { backupSaved, demoSparks, isBare, LOAD_EXAMPLES } from './questions.ts'
import { importBookmarks } from './siteicons.ts'
import { confirm } from './start.ts'
import { notify, store } from './state.ts'
import { autoBackup, replaceData, showImport, withProgress } from './transfer.ts'

// Without a single spark, every new tab asks: import bookmarks, load the examples or skip (for
// this tab). A fresh install, Start over and Delete all lead here. Once there's a spark, from
// wherever, it closes. welcomeOff is for tests, whose profiles bring their own sparks.
export const welcomeModal = new Modal($('#welcomeModal', HTMLDialogElement), 'Welcome to FireDial!')
let welcomeChoice = ''
let welcomeHeight = 0

// The welcome and its question, one after the other, as tall as each other: nothing jumps between them.
export function asTallAsWelcome(form: HTMLFormElement): void {
  const height = `${Math.max(welcomeHeight, form.offsetHeight)}px`
  form.style.minHeight = height
  welcomeModal.form.style.minHeight = height
}

async function askWelcome(): Promise<string> {
  welcomeChoice = ''
  html('#welcomeExamples').classList.toggle('Button--warn', !isBare()) // it asks only then
  return (await welcomeModal.open()) === 'save' ? welcomeChoice : ''
}

// Import bookmarks or Load examples that leave FireDial without a spark (cancelled, nothing to
// import) go back to the welcome.
async function answerWelcome(): Promise<void> {
  for (;;) {
    const choice = await askWelcome()
    if (choice === 'bookmarks') await importBookmarks(true)
    else if (choice === 'examples') await loadExamples(true)
    else if (choice === 'sync') showSync()
    if (store.doc.sparks.length || (choice !== 'bookmarks' && choice !== 'examples')) return
  }
}

// The settings at Sync, its section marked like a revealed spark: its buttons start it.
function showSync(): void {
  setEditing(true)
  const section = html('#syncSection')
  section.scrollIntoView({ block: 'center' })
  section.classList.add('Section--reveal')
  section.addEventListener('animationend', () => section.classList.remove('Section--reveal'), { once: true })
}

export async function welcome(): Promise<void> {
  if (store.doc.sparks.length || welcomeModal.dialog.open) return
  const { welcomeOff } = await browserKeyValue.get('welcomeOff')
  if (welcomeOff !== true) await answerWelcome()
}

// Over what's there only with a backup first, as Start over. False when that's cancelled.
export async function loadExamples(fromWelcome: boolean): Promise<boolean> {
  if (isBare()) {
    await replaceData(await demoSparks())
    await afterChange()
    return true
  }
  const asked = confirm.ask(acrossBrowsers(LOAD_EXAMPLES))
  if (fromWelcome) asTallAsWelcome(confirm.form)
  const sure = await asked
  confirm.form.style.minHeight = ''
  if (!sure) return false
  const saved = await withProgress('Load examples', async () => {
    const examples = await demoSparks()
    showImport('Saving a backup')
    const backedUp = await autoBackup('replaced')
    showImport('Loading examples')
    await replaceData(examples)
    return backedUp
  })
  if (saved === null) return true
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
  return true
}

export function setUpWelcome(): void {
  welcomeModal.form.addEventListener('submit', (event) => {
    welcomeChoice = event.submitter instanceof HTMLButtonElement ? event.submitter.value : ''
    welcomeHeight = welcomeModal.form.offsetHeight
  })
  scrollHints(html('#groups'))
  addScrollbar(html('#groups'))
  addScrollbar(main)
  scrollHints($('.Options__body', HTMLElement), 'options')
  addScrollbar($('.Options__body', HTMLElement))
}
