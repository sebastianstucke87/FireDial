// The start of the page, and what comes from other tabs.

import { allSites } from '../browser/index.ts'
import { duplicateGroups, isSparkId, isViewId, normalizePrefs } from '../model.ts'
import { Confirm } from '../ui/confirm.ts'
import { $, html } from '../ui/dom.ts'
import { Modal } from '../ui/modal.ts'
import { clickDone } from '../ui/press.ts'
import { initSync } from '../ui/sync.ts'
import { bringSearch, Entry, keepEntry } from './back.ts'
import { afterChange, findView, keptView, KeptView } from './changes.ts'
import { applyNarrow } from './options.ts'
import { askThen } from './questions.ts'
import { loadEngines, searchInput } from './searchbox.ts'
import { ListScroll } from './sidebar.ts'
import { revealSpark } from './sparks.ts'
import { fills, firstViewId, isListed, isTyping, notify, state, store } from './state.ts'
import { render } from './tiles.ts'
import { loadTour, runTour } from './tour.ts'
import { isTour, isTourOver, keyValue, tourPrefs } from './touring.ts'
import { importModal, openWork, showImport } from './transfer.ts'
import { welcome } from './welcome.ts'

// Other tabs and the background change the store too. Tabs follow along, except while hidden
// or while the user is typing here: then the change waits so it doesn't take the input away.

async function followStore(): Promise<void> {
  if (document.hidden || isTyping()) {
    state.stale = true
    return
  }
  state.stale = false
  await clickDone() // a click under way means what it's on now
  if (await store.refresh()) await afterChange()
}

export function openAbout(): void {
  html('#aboutVersion').textContent = `FireDial ${browser.runtime.getManifest().version}`
  void aboutModal.open()
}

// In words, not colours: whether FireDial may reach the sites, for their icons and previews. The
// button says it, as its verb's result once given.
export async function showSiteAccess(): Promise<void> {
  const allowed = await browser.permissions.contains(allSites()).catch(() => false)
  const button = $('#allowSites', HTMLButtonElement)
  button.textContent = allowed ? 'Site access allowed' : 'Allow site access'
  button.disabled = allowed
}

const aboutModal = new Modal($('#aboutModal', HTMLDialogElement), 'About FireDial')
export const confirm = new Confirm()

async function start(): Promise<void> {
  if (!('browser' in globalThis)) throw new Error('browser API missing')
  const [, { activeView: last, reveal, side: lastSide, listScroll: lastScroll }, stored] = await Promise.all([
    isTour ? loadTour() : store.load(),
    keyValue.get(['activeView', 'reveal', 'side', 'listScroll']),
    store.fills()
  ])
  if (Object.keys(tourPrefs).length)
    await store.commit((doc) => {
      // Merge picked on the examples mustn't merge the user's own duplicates unasked.
      const merging = duplicateGroups(doc.sparks).length ? { mergeDuplicates: doc.prefs.mergeDuplicates } : {}
      doc.prefs = normalizePrefs({ ...doc.prefs, ...tourPrefs, ...merging })
      return undefined
    })
  state.revealing = isSparkId(reveal) ? reveal : null
  // Back from a site: this tab's own view, not the one last opened anywhere.
  const back = Entry.safeParse(history.state)
  const here = back.success && state.revealing === null ? back.data : null
  const lastOpen = isViewId(last) ? keptView(last) : KeptView.safeParse(last).data // the background gives an id
  const listed = [here?.view, lastOpen].map((kept) => kept && findView(kept)?.id).map((id) => (id !== undefined && isListed(id) ? id : undefined))
  state.active = listed.find((id) => id !== undefined) ?? firstViewId()
  state.arrival = here && listed[0] === state.active ? here : { view: keptView(state.active), scroll: 0 }
  bringSearch(state.arrival)
  if (lastSide === 'labels') state.side = 'labels'
  state.listScroll = ListScroll.parse(lastScroll)
  state.savedScroll = JSON.stringify(state.listScroll)
  state.seenViews = store.doc.views
  keepEntry()
  for (const [id, fill] of stored) fills.set(id, fill)
}

// Shows the stored data once it's read, however long that takes. No timeout, no automatic
// reload, no placeholder data: if reading fails, the page says so and shows nothing else.
export async function init(): Promise<void> {
  try {
    await start()
  } catch (error) {
    console.error('FireDial start failed:', error)
    html('#bootError').hidden = false
    document.documentElement.classList.remove('Booting')
    return
  }
  applyNarrow()
  await render()
  document.documentElement.classList.remove('Booting')
  if (state.revealing !== null) {
    void keyValue.remove('reveal') // opened from the toast of a spark just added
    revealSpark(state.revealing)
  }
  if (state.revealing === null && document.activeElement === document.body) searchInput.focus() // in case the page loaded without focus
  if (isTour) {
    runTour()
    return
  }
  void welcome(isTourOver ? 'second' : 'first')
  store.watch(() => void followStore())
  void loadEngines()
  initSync(
    confirm,
    askThen,
    {
      isFree: () => !store.doc.sparks.length && !importModal.dialog.open,
      open: (title, detail) => void openWork(title, detail),
      show: showImport,
      close: () => importModal.close()
    },
    notify
  )
}

export function setUpStart(): void {
  document.addEventListener('visibilitychange', () => {
    if (state.stale) void followStore()
  })
  document.addEventListener('focusout', () => {
    if (state.stale) setTimeout(() => void followStore(), 0)
  })
  browser.permissions.onAdded.addListener(() => void showSiteAccess())
  browser.permissions.onRemoved.addListener(() => void showSiteAccess())
  html('.Modal__title', aboutModal.dialog).replaceChildren($('.Logo', SVGElement).cloneNode(true))
  html('.Modal__body', aboutModal.dialog).tabIndex = 0 // it has nothing to focus, so keys couldn't scroll it
}
