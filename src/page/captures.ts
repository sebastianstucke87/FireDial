// Previews taken again, one page after the other.

import { allSites } from '../browser/index.ts'
import { originOf } from '../icons.ts'
import { newThumbId, plural } from '../model.ts'
import { percent } from '../said.ts'
import type { Spark, SparkId, ThumbId } from '../model.ts'
import { checkUrl, isCheckable, isErrorPage } from '../offline.ts'
import { $, html } from '../ui/dom.ts'
import { showToast, toastArgs } from '../ui/toast.ts'
import { change } from './changes.ts'
import { MANY_TABS } from './contextmenu.ts'
import { tell } from './done.ts'
import { findIcons } from './siteicons.ts'
import { confirm } from './start.ts'
import { notify, shrinkImage, store, thisBrowser, thumbs } from './state.ts'

// Previews, taken again: each page opens in a tab of its own, is captured once it has loaded, and
// the tab closes; FireDial's tab comes back. A page that can't be captured keeps what it had.

const PAGE_WAIT = 6000 // ms at most for a page to load; then it is captured as it is
const PAGE_SETTLE = 600 // ms after loading, for late images and fonts

// Once the tab has loaded, after PAGE_WAIT, or on a cancel. Until the site answers, the tab is an
// empty page that counts as loaded.
function tabLoaded(tabId: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      browser.tabs.onUpdated.removeListener(listen)
      signal.removeEventListener('abort', done)
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', done)
    const look = (tab: browser.tabs.Tab): void => {
      if (tab.status === 'complete' && isCheckable(tab.url ?? '')) done()
    }
    const listen = (id: number, _: browser.tabs._OnUpdatedChangeInfo, tab: browser.tabs.Tab): void => {
      if (id === tabId) look(tab)
    }
    const timer = setTimeout(done, PAGE_WAIT)
    browser.tabs.onUpdated.addListener(listen)
    // It may have loaded before the listener was there.
    void browser.tabs.get(tabId).then(look, done)
  })
}

// Whether the page itself is there: not an error page, the browser's or the site's, and not the
// empty tab a download leaves.
async function hasPage(tabId: number): Promise<boolean> {
  const { url = '' } = await browser.tabs.get(tabId)
  if (!isCheckable(url)) return false
  try {
    const [found] = await browser.scripting.executeScript({
      target: { tabId },
      injectImmediately: true, // it may never finish loading
      func: () => {
        const [entry] = performance.getEntriesByType('navigation')
        return entry && 'responseStatus' in entry ? entry.responseStatus : 0
      }
    })
    return typeof found?.result !== 'number' || !isErrorPage(found.result)
  } catch {
    // No script gets into the browser's error pages, nor into a few sites, like its own store.
    return (await checkUrl(url)) === 'online'
  }
}

const NOTE_TIME = 800 // ms the note on a captured page stays before its tab closes

// Needs access to all sites, which the caller asks for (kept once given). Closing the page's tab
// cancels the whole refresh, like the card's Cancel. Where the page has to be in front to be
// captured, note (if any) appears on it once it's captured.
export async function capturePage(url: string, cancel: AbortController, note: string | null = null): Promise<string> {
  const home = await browser.tabs.getCurrent()
  const tab = await browser.tabs.create({ url, active: thisBrowser.previewInFront, ...(home?.windowId === undefined ? {} : { windowId: home.windowId }) })
  let ending = false
  const closed = (id: number): void => {
    if (id === tab.id && !ending) cancel.abort()
  }
  browser.tabs.onRemoved.addListener(closed)
  try {
    if (tab.id === undefined) return ''
    const tabId = tab.id
    await tabLoaded(tabId, cancel.signal)
    await new Promise((resolve) => setTimeout(resolve, PAGE_SETTLE))
    if (cancel.signal.aborted) return ''
    let src = ''
    try {
      if (await hasPage(tabId)) src = await shrinkImage(await thisBrowser.capture(tab))
    } catch {
      // the browser doesn't let this page be captured
    }
    const stopped = (): boolean => cancel.signal.aborted // read anew: closing the tab cancels meanwhile
    if (note && !stopped()) {
      await thisBrowser.noteOnPage(async () => {
        await browser.scripting
          .executeScript({ target: { tabId }, injectImmediately: true, func: showToast, args: toastArgs(note, store.doc.prefs) })
          .catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, NOTE_TIME))
      })
    }
    return src
  } finally {
    ending = true
    browser.tabs.onRemoved.removeListener(closed)
    if (tab.id !== undefined) await browser.tabs.remove(tab.id).catch(() => undefined)
    await thisBrowser.backTo(home)
  }
}

// The card that stays while previews are taken: how far it is, and Cancel. One refresh at a time.
const refreshCard = html('#refreshCard')
const refreshBar = $('#refreshBar', HTMLProgressElement)
export let refreshing: AbortController | null = null

const pageTitle = document.title

// The card, and FireDial's tab title: in Chrome the page being captured is in front, the tab strip isn't.
function showRefresh(done: number, total: number): void {
  html('#refreshText').textContent = total > 1 ? percent('Refreshing previews', done, total) : 'Refreshing preview'
  refreshBar.value = done / total
  refreshCard.hidden = false
  document.title = total > 1 ? percent('Refreshing', done, total) : 'Refreshing preview'
}

// Each marked spark. The new previews show in place, so only what failed gets a notification.
export async function refreshPreviews(sparks: readonly Spark[]): Promise<void> {
  if (refreshing) return
  const wanted = sparks.filter((item) => originOf(item.url))
  if (!wanted.length) {
    notify('No website to take a preview of')
    return
  }
  // The access is asked for by the click that starts it: the menu's, or the question's.
  let access: Promise<boolean> = Promise.resolve(false)
  const ask = (): void => {
    access = browser.permissions.request(allSites()).catch(() => false)
  }
  if (wanted.length >= MANY_TABS) {
    const question = {
      title: 'Refresh previews',
      text: `Refresh ${wanted.length} previews? Each page opens in a tab for a few seconds.`,
      button: 'Refresh',
      plain: true
    }
    if (!(await confirm.ask(question, ask))) return
  } else ask()
  if (!(await access)) {
    notify('Not refreshed: FireDial needs access to the sites to take previews')
    return
  }
  const cancel = new AbortController()
  refreshing = cancel
  const chosen = new Map<SparkId, ThumbId>()
  const images: Record<ThumbId, string> = {}
  let tried = 0
  const stopped = (): boolean => cancel.signal.aborted // read anew each time: Cancel comes in between
  try {
    for (const item of wanted) {
      if (stopped()) break
      showRefresh(tried, wanted.length)
      const note = wanted.length > 1 ? `Preview ${tried + 1} of ${wanted.length} taken. Close this tab to stop.` : null
      const src = await capturePage(item.url, cancel, note)
      if (stopped()) break
      tried += 1
      if (!src) continue
      const id = newThumbId()
      chosen.set(item.id, id)
      images[id] = src
      thumbs.set(id, src)
    }
  } finally {
    refreshCard.hidden = true
    document.title = pageTitle
    refreshing = null
  }
  let isSaved = true
  if (chosen.size) {
    isSaved = await change(
      (doc) => {
        for (const item of doc.sparks) {
          const thumb = chosen.get(item.id)
          if (thumb) item.thumb = thumb
        }
        return undefined
      },
      { thumbs: images }
    )
  }
  // The pages were just open: the browser has their icons now, and the sites let FireDial in.
  void findIcons(wanted, 'all')
  // Cancelled ones aren't failures: they aren't counted.
  if (!isSaved || !tried) return
  if (chosen.size) tell(`${chosen.size} refreshed`)
  if (chosen.size < tried) notify(chosen.size ? `Refreshed ${chosen.size} of ${plural(tried, 'preview')}` : 'No preview could be taken')
}
