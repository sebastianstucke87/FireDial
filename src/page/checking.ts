// Check: which sparks are offline.

import { originOf, originOfKey } from '../icons.ts'
import { plural } from '../model.ts'
import { percent } from '../said.ts'
import { checkAll, checkUrl, isCheckable, urlOfKey } from '../offline.ts'
import { browserKeyValue } from '../store.ts'
import { $, html } from '../ui/dom.ts'
import { isSyncing } from '../ui/sync.ts'
import { renderBar } from './marking.ts'
import { askIconAccess, findIcons, ICON_BATCH, siteIcons } from './siteicons.ts'
import { checks, isOnEntry, notify, state, store, thisBrowser } from './state.ts'
import { refreshOffline, renderSparks } from './tiles.ts'

// Check: every spark's URL, to find the offline ones. Results show as they come in;
// the end says how many are offline, unless they're shown.
const checkCard = html('#checkCard')
const checkBar = $('#checkBar', HTMLProgressElement)

export async function checkOffline(): Promise<void> {
  if (state.checking) {
    state.checking.abort()
    return
  }
  if (!(await askIconAccess())) {
    notify('Not checked: FireDial needs access to the sites')
    return
  }
  const urls = [...new Set(store.doc.sparks.map((spark) => spark.url))].filter((url) => {
    const origin = originOf(url)
    return isCheckable(url) && origin !== null && !thisBrowser.closedSites.has(origin)
  })
  state.checking = new AbortController()
  const { signal } = state.checking
  renderBar()
  let batch = new Map<string, boolean>()
  const show = async (): Promise<void> => {
    const shown = batch
    if (!shown.size) return
    batch = new Map()
    await checks.save(shown)
    await refreshOffline()
  }
  const timer = setInterval(() => void show(), ICON_BATCH)
  try {
    showCheckCard(0, urls.length)
    const { found, connected } = await checkAll(urls, {
      check: (url) => checkUrl(url, { signal }), // cancelled, the rest is unknown: a first failure doesn't count
      onDone: showCheckCard,
      onFound: (url, offline) => batch.set(url, offline)
    })
    clearInterval(timer)
    batch = found
    await show()
    const count = store.doc.sparks.filter((spark) => state.offline.urls.has(spark.url)).length
    if (signal.aborted) return
    if (urls.length && !connected) notify('No connection')
    else if (!isOnEntry('offline')) notify(count ? plural(count, 'offline spark') : 'No offline sparks')
    if (isSyncing()) void browser.runtime.sendMessage({ sync: 'now' }).catch(() => undefined)
  } finally {
    clearInterval(timer)
    state.checking = null
    checkCard.hidden = true
    renderBar()
  }
}

function showCheckCard(done: number, total: number): void {
  html('#checkCardText').textContent = percent('Checking sparks', done, total)
  checkBar.value = total ? done / total : 0
  checkCard.hidden = false
}

export function setUpChecking(): void {
  // Checks another tab made, or sync brought: read again.
  browserKeyValue.onChanged((keys) => {
    const urls = [...keys].map(urlOfKey).filter((url) => url !== null)
    if (!urls.length) return
    checks.forget(urls)
    void refreshOffline()
  })
  // Back from another tab: sites visited meanwhile may be in the browser's copies now.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void findIcons(store.doc.sparks, 'browser')
  })
  // Site access just allowed: the sites found without an icon may have one after all.
  browser.permissions.onAdded.addListener(() => void findIcons(store.doc.sparks, 'all'))
  // Icons another tab found. This tab's own are known already, and a site without one changes nothing.
  browserKeyValue.onChanged((keys) => {
    const origins = [...keys].map(originOfKey).filter((origin) => origin !== null)
    if (!origins.length) return
    const before = origins.map((origin) => siteIcons.get(origin))
    siteIcons.forget(origins)
    void siteIcons.load(origins).then(() => (origins.some((origin, index) => siteIcons.get(origin) !== before[index]) ? renderSparks() : undefined))
  })
}
