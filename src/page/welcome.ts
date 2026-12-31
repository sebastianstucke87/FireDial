// The welcome and the examples.

import { browserKeyValue } from '../store.ts'
import { $, $$, html } from '../ui/dom.ts'
import { Modal } from '../ui/modal.ts'
import { addScrollbar } from '../ui/scrollbar.ts'
import { scrollHints } from '../ui/scrollhint.ts'
import { acrossBrowsers } from '../ui/sync.ts'
import { main } from './box.ts'
import { afterChange } from './changes.ts'
import { setEditing } from './marking.ts'
import { backupSaved, demoSparks, isBare, LOAD_EXAMPLES } from './questions.ts'
import { confirm } from './start.ts'
import { narrow, notify, store } from './state.ts'
import { startTour } from './touring.ts'
import { autoBackup, replaceData, showImport, withProgress } from './transfer.ts'

// Without a single spark, every new tab shows the welcome, as does the Get started tile. It can't be
// closed: Start empty leaves it for this tab, and once there's a spark, from wherever, it closes.
// welcomeOff is for tests, whose profiles bring their own sparks.
export const welcomeModal = new Modal($('#welcomeModal', HTMLDialogElement), 'Welcome to FireDial!', false)

type Screen = 'first' | 'second'

export function showWelcome(screen: Screen): void {
  const first = screen === 'first'
  welcomeModal.title = first ? 'Welcome to FireDial!' : 'Get started'
  html('#welcomeFirst').hidden = !first
  html('#welcomeSecond').hidden = first
  $('.Modal__actions', HTMLElement, welcomeModal.form).hidden = first
  html('#welcomeTour').hidden = narrow.matches // the tour is about Edit
  if (!welcomeModal.dialog.open) void welcomeModal.open()
  // Never Back, so Enter leads on.
  const buttons = $$(`#${first ? 'welcomeFirst' : 'welcomeSecond'} .Button`, HTMLElement)
  buttons.find((button) => button.checkVisibility())?.focus()
}

export async function welcome(screen: Screen = 'first'): Promise<void> {
  if (store.doc.sparks.length || welcomeModal.dialog.open) return
  const { welcomeOff } = await browserKeyValue.get('welcomeOff')
  if (welcomeOff !== true) showWelcome(screen)
}

// Over what's there only with a backup first, as Start over. False when that's cancelled.
export async function loadExamples(): Promise<void> {
  if (isBare()) {
    await replaceData(await demoSparks())
    await afterChange()
    return
  }
  if (!(await confirm.ask(acrossBrowsers(LOAD_EXAMPLES)))) return
  const saved = await withProgress('Load examples', async () => {
    const examples = await demoSparks()
    showImport('Saving a backup')
    const backedUp = await autoBackup('replaced')
    showImport('Loading examples')
    await replaceData(examples)
    return backedUp
  })
  if (saved === null) return
  setEditing(false)
  await afterChange()
  if (saved !== 'nowhere') notify(backupSaved(saved))
}

export function setUpWelcome(): void {
  // Start empty only closes it. The other buttons are those of the settings, by their data-sync and data-action.
  html('.Modal__title', welcomeModal.dialog).replaceChildren($('.Logo', SVGElement).cloneNode(true))
  html('#welcomeStart').addEventListener('click', () => {
    showWelcome('second')
  })
  html('#welcomeBack').addEventListener('click', () => {
    showWelcome('first')
  })
  html('#welcomeTour').addEventListener('click', startTour)
  narrow.addEventListener('change', () => {
    html('#welcomeTour').hidden = narrow.matches
  })
  scrollHints(html('#rows'))
  addScrollbar(html('#rows'))
  addScrollbar(main)
  scrollHints($('.Options__body', HTMLElement), 'options')
  addScrollbar($('.Options__body', HTMLElement))
}
