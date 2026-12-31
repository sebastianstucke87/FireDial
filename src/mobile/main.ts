// firedial.org/mobile: the sparks FireDial synced, on the phone, read-only.

import '../jitless.ts'

import { ago } from '../ago.ts'
import { OfflineError, SignInError } from '../drive.ts'
import type { CloudId } from '../drive.ts'
import { accentOf } from '../model.ts'
import type { Prefs, ViewId } from '../model.ts'
import { accentStyle } from '../ui/accent.ts'
import { clearable } from '../ui/clearable.ts'
import { $, $$, el, html } from '../ui/dom.ts'
import { emptyPage } from '../ui/empty.ts'
import { AccountMenu, ViewPick } from './bar.ts'
import { cloudOf } from './clouds.ts'
import { Copy } from './copy.ts'
import { handUp, visitInFrame } from './frame.ts'
import { Grid } from './grid.ts'
import { followKeyboard } from './keyboard.ts'
import { followSystemTheme, keepLook } from './look.ts'
import { Picker } from './pick.ts'
import { Reader } from './reader.ts'
import type { Synced } from './reader.ts'
import { dropOthers, PhoneShelf } from './shelf.ts'
import { accountIn, answerIn, keepAccount, Opening, PageAuth, signInUrl } from './signin.ts'
import type { Account, Answer } from './signin.ts'

const REDIRECT = `${location.origin}/mobile/`
const REFRESH_AFTER = 30_000 // ms: looked at again sooner, the page doesn't ask the cloud again
const MINUTE = 60_000 // ms
const PREVIEWS = 'previews' // on or off
const PATIENCE = 4000 // ms the hidden frame has while a trip can take over, and the connection to prove itself

// As picked on this phone; until then, as set in FireDial.
function hasPreviews(prefs: Prefs): boolean {
  const picked = localStorage.getItem(PREVIEWS)
  return picked ? picked === 'on' : !prefs.showIcons
}

function goToSignIn(cloud: CloudId, how: { silent?: boolean; hint?: string } = {}): void {
  location.assign(signInUrl(localStorage, REDIRECT, cloud, how))
}

// A trip without a connection would end on the browser's error page. Outside /mobile/, the worker doesn't answer.
function isConnected(): Promise<boolean> {
  return fetch('/icon.svg', { cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) }).then(
    () => true,
    () => false
  )
}

function showSignedOut(problem: string): void {
  html('#signedOut').hidden = false
  html('#problem').textContent = problem
  for (const button of $$('[data-cloud]', HTMLButtonElement))
    button.addEventListener('click', () => {
      goToSignIn(button.dataset['cloud'] === 'onedrive' ? 'onedrive' : 'google-drive')
    })
}

// The first time, until the cloud answers: tiles without content, more than any screen holds.
function showSkeletons(node: HTMLElement): void {
  html('#signedIn').hidden = false
  if (node.hasChildNodes()) return // they pulse on
  const skeleton = (): HTMLElement => el('div', { class: 'Spark PhoneSkeleton' }, el('div', { class: 'Thumb' }), el('div', { class: 'Text' }))
  node.append(...Array.from({ length: Math.ceil(innerWidth / 150) * Math.ceil(innerHeight / 120) }, skeleton))
}

// All of it goes from the phone. FireDial's access at Google stays: Sync in the browsers uses it too.
async function signOut(shelf: PhoneShelf): Promise<void> {
  if ('serviceWorker' in navigator) for (const worker of await navigator.serviceWorker.getRegistrations()) await worker.unregister()
  for (const name of await caches.keys()) await caches.delete(name)
  localStorage.clear() // other tabs hear it
  await shelf.destroy().catch(() => undefined) // didn't open: it goes when the page starts again
  localStorage.clear() // a renewal may have ended meanwhile
  location.reload()
}

type Status = 'syncing' | 'synced' | 'offline' | 'paused' | 'failed'

class Page {
  private readonly reader: Reader
  private readonly grid: Grid
  private readonly picker: Picker
  private readonly viewPick = new ViewPick((id) => {
    this.pick(id)
  })
  private readonly menu = new AccountMenu()
  private readonly search = $('#search', HTMLInputElement)
  private readonly empty = html('#empty')
  private readonly skeletons = html('#skeletons')
  private readonly viewName = el('h2', { class: 'ViewName', id: 'viewName' })
  private status: Status = 'syncing'
  private shown: Synced | null = null
  private askedAt = 0
  private busy = false
  private leaving = false // for a trip
  private readonly account: Account
  private readonly answer: Answer['kind']
  private readonly opening: Opening

  constructor(account: Account, answer: Answer['kind']) {
    this.account = account
    this.answer = answer
    this.opening = new Opening(answer, Date.now())
    const auth = new PageAuth(localStorage, account, REDIRECT, (url) => visitInFrame(url, this.mayLeave() ? PATIENCE : undefined))
    const shelf = new PhoneShelf(account.copy)
    this.reader = new Reader(cloudOf(account.cloud).drive(auth), new Copy(shelf))
    this.grid = new Grid(this.reader)
    this.picker = new Picker(localStorage, account.copy)
    html('#grid').replaceWith(this.viewName, this.grid.node)
    html('#signedIn').hidden = false
    html('#accountBox').inert = false
    clearable(this.search)
    followKeyboard(html('#bottom'), this.search)
    this.search.addEventListener('input', () => {
      this.find()
      scrollTo({ top: 0 })
    })
    this.search.addEventListener('keydown', ({ key }) => {
      if (key === 'Enter') this.search.blur() // the keyboard goes, the sparks found stay
    })
    html('#syncNow').addEventListener('click', () => {
      this.stay() // a screen reader's tap may send nothing but the click
      void this.refresh(true)
    })
    html('#previews').addEventListener('click', () => {
      this.stay()
      if (!this.shown) return
      localStorage.setItem(PREVIEWS, hasPreviews(this.shown.doc.prefs) ? 'off' : 'on')
      this.show(this.shown)
    })
    html('#signOut').addEventListener('click', () => void signOut(shelf))
    html('#signInAgain').addEventListener('click', () => {
      goToSignIn(account.cloud, { silent: account.email !== '', hint: account.email })
    })
    const look = (): void => {
      if (document.visibilityState === 'visible') void this.refresh()
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.opening.again(Date.now())
      look()
    })
    const stay = (): void => {
      this.stay()
    }
    for (const type of ['pointerdown', 'keydown', 'input', 'scroll']) document.addEventListener(type, stay, { capture: true, passive: true })
    window.addEventListener('focus', look)
    // Signed out, or in with another account, in another tab. No key: all was cleared.
    window.addEventListener('storage', ({ key }) => {
      if (key === null || key === 'account') location.reload()
    })
    window.addEventListener('online', () => void this.refresh(true))
    setInterval(() => {
      this.showStatus()
    }, MINUTE)
  }

  async open(): Promise<void> {
    const kept = await this.reader.kept().catch(() => null) // no storage, no copy
    if (kept) this.show(kept)
    else showSkeletons(this.skeletons)
    if (this.answer === 'paused') {
      this.askedAt = Date.now()
      this.showStatus('paused')
    } else await this.refresh(true)
  }

  // Opens a view or label as FireDial does: from its top, without a search.
  pick(id: ViewId): void {
    this.picker.pick(id)
    if (this.shown) this.viewPick.show(this.picker.choices(this.shown.doc))
    this.search.value = ''
    this.search.dispatchEvent(new Event('input')) // its Clear button goes, and the page is drawn
  }

  // Leaving loses what was searched and how far the page was scrolled.
  private mayLeave(): boolean {
    const isUntouched = this.opening.isOn(Date.now()) && this.search.value === '' && scrollY === 0
    return isUntouched && this.account.email !== '' && navigator.onLine && document.visibilityState === 'visible'
  }

  // The user does something: a trip under way stops.
  private stay(): void {
    this.opening.end()
    if (!this.leaving) return
    this.leaving = false
    stop()
    this.showStatus('paused')
  }

  // The hidden frame got no token: the page itself goes, where the cloud sees its own cookies.
  // The status if it stays; null: it leaves.
  private async trip(): Promise<Status | null> {
    if (!this.mayLeave()) return 'paused'
    if (!(await isConnected())) return 'offline'
    if (!this.mayLeave()) return 'paused'
    this.opening.end()
    this.leaving = true
    // In place of this page, so Back doesn't lead to it.
    location.replace(signInUrl(localStorage, REDIRECT, this.account.cloud, { silent: true, hint: this.account.email, isTrip: true }))
    return null
  }

  private async refresh(now = false): Promise<void> {
    if (this.busy || (!now && Date.now() - this.askedAt < REFRESH_AFTER)) return
    this.busy = true
    this.askedAt = Date.now()
    if (this.status !== 'paused') this.showStatus('syncing') // paused, it tries again without taking the button away
    try {
      this.show(await this.reader.refresh())
      this.grid.retry()
      this.showStatus('synced')
    } catch (error) {
      if (!(error instanceof OfflineError)) console.warn('FireDial:', error)
      const status = error instanceof SignInError ? await this.trip() : error instanceof OfflineError ? 'offline' : 'failed'
      if (status) this.showStatus(status)
    } finally {
      this.busy = false
    }
  }

  // null: nothing is synced.
  private show(synced: Synced | null): void {
    this.shown = synced
    this.skeletons.remove()
    html('#bar').hidden = !synced?.doc.sparks.length
    if (synced) {
      const { prefs } = synced.doc
      keepLook({ theme: prefs.theme, color: prefs.color, custom: prefs.customColor, accent: accentOf(prefs), style: accentStyle(prefs) })
      this.grid.show(synced, hasPreviews(prefs))
      html('#previews').textContent = hasPreviews(prefs) ? 'Hide previews' : 'Show previews'
      this.viewPick.show(this.picker.choices(synced.doc))
    }
    this.grid.node.hidden = !synced
    html('#previews').hidden = !synced
    this.find()
  }

  private find(): void {
    const { shown } = this
    const text = this.search.value
    const found = shown ? this.picker.found(shown.doc, text) : []
    this.grid.list(found)
    this.viewName.textContent = shown && !text ? this.picker.nameOfOpen(shown.doc) : ''
    const words = shown ? this.picker.emptyWords(shown.doc, text) : 'Nothing synced yet: turn on Sync in FireDial on your computer'
    if (found.length) this.empty.replaceChildren()
    else if (this.empty.textContent !== words) this.empty.replaceChildren(emptyPage(words))
  }

  private showStatus(status = this.status): void {
    this.status = status
    if (status !== 'syncing') this.skeletons.remove()
    const texts: Readonly<Record<Status, string>> = {
      syncing: 'Syncing…',
      synced: this.shown ? `Synced ${ago(this.shown.at)}` : '',
      offline: 'Offline',
      paused: 'Paused',
      failed: 'Sync failed'
    }
    const icons: Readonly<Record<Status, string>> = { syncing: 'sync', synced: 'sync', offline: 'globe-off', paused: 'lock', failed: 'alert' }
    this.menu.show(icons[status], texts[status])
    html('#signInAgain').hidden = status !== 'paused'
  }
}

async function signedIn(cloud: CloudId): Promise<void> {
  const before = accountIn(localStorage)
  const auth = new PageAuth(localStorage, { cloud, email: '' }, REDIRECT, visitInFrame)
  const email = await cloudOf(cloud)
    .drive(auth)
    .email()
    .catch(() => (before?.cloud === cloud ? before.email : ''))
  const isSame = before?.cloud === cloud && before.email === email // another account gets a copy of its own
  keepAccount(localStorage, { cloud, email, copy: isSame ? before.copy : crypto.randomUUID() })
}

async function start(): Promise<void> {
  const answer = answerIn(localStorage, location.hash.slice(1))
  if (location.hash) history.replaceState(null, '', location.pathname) // the token leaves the URL at once
  if (answer.kind === 'ask') {
    goToSignIn(answer.cloud, { hint: accountIn(localStorage)?.email ?? '' })
    return
  }
  followSystemTheme()
  if (answer.kind === 'in') {
    html('#accountBox').inert = true // its menu comes with the page
    // Signed in there before, there may be a copy: the page looks for it first.
    if (accountIn(localStorage)?.cloud !== answer.cloud) showSkeletons(html('#skeletons'))
    await signedIn(answer.cloud)
  }
  const account = accountIn(localStorage)
  void dropOthers(account?.copy ?? null)
  if (!account) {
    showSignedOut(answer.kind === 'failed' ? 'Sign-in failed' : '')
    return
  }
  if ('serviceWorker' in navigator)
    navigator.serviceWorker.register('worker.js').catch((error: unknown) => {
      console.warn('FireDial: not offline', error)
    })
  await new Page(account, answer.kind).open()
}

// Not in the browsers of older phones (iOS 17)
if (!('parse' in URL)) Object.assign(URL, { parse: (url: string) => (URL.canParse(url) ? new URL(url) : null) })
if (!handUp()) void start()
