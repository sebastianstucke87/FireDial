// The Sync section in the settings, the first sync's question and the dot on Edit when sync waits
// for the user. The background does the syncing; this page asks it to and shows its status.

import * as z from 'zod/mini'

import { ago } from '../ago.ts'
import { currentBrowser } from '../browser/index.ts'
import { cloudFor } from '../cloud.ts'
import { cloudSchema } from '../drive.ts'
import type { CloudId } from '../drive.ts'
import { plural } from '../model.ts'
import { percent } from '../said.ts'
import { browserKeyValue } from '../store.ts'
import { Pace } from '../sync/pace.ts'
import { parseSyncState } from '../sync.ts'
import type { SyncCommand, SyncState } from '../sync.ts'
import type { Confirm, Question } from './confirm.ts'
import { $, html } from './dom.ts'
import { Modal } from './modal.ts'

// Easy to take back: both sides keep everything, so a plain question. cloud: Google Drive, OneDrive.
export const stopSync = (cloud: string): Question => ({
  title: 'Stop sync',
  text: `Stop syncing with ${cloud}. This browser and ${cloud} keep their sparks. To remove them: Delete from ${cloud}.`,
  button: 'Stop sync',
  plain: true,
  link: `Delete from ${cloud}`
})

export const deleteFromCloud = (cloud: string): Question => ({
  title: `Delete from ${cloud}`,
  text: `Delete from ${cloud}. This will delete all FireDial sparks, views, labels and previews from your ${cloud} and stop sync. This browser keeps them, as do the backups in the FireDial folder in ${cloud}. Other browsers with sync on put them back: stop sync there first.`,
  button: `Delete from ${cloud}`
})

export function statusText(state: SyncState, now = Date.now()): string {
  if (state.status === 'offline') return 'Offline · retrying'
  if (state.status === 'signin') return 'Paused · sign in again'
  if (state.status === 'syncing' || !state.lastPull) return 'Syncing…'
  return `Synced ${ago(state.lastPull, now)}` // the last time Drive and this browser were found the same
}

let syncing = false // sync is on: replacing everything here replaces it in the other browsers too

export const isSyncing = (): boolean => syncing

// A question about replacing all sparks, saying so when sync carries it on.
export const acrossBrowsers = (question: Question): Question =>
  syncing ? { ...question, text: `${question.text} Your other synced browsers follow.` } : question

let account = '' // the account sync uses
let cloud: CloudId = 'google-drive' // where it syncs

// Google Drive or OneDrive: the one sync uses, by the name the user knows.
export const cloudName = (): string => cloudFor(cloud).name

// A file in the FireDial folder of the user's Drive, when sync is on; nothing otherwise.
export async function saveToDrive(name: string, content: Blob): Promise<void> {
  if (!syncing) return
  await cloudFor(cloud)
    .drive(() => Promise.resolve(account))
    .backup(name, content)
}

const send = (command: SyncCommand, to?: CloudId): Promise<unknown> =>
  browser.runtime.sendMessage({ sync: command, ...(to ? { cloud: to } : {}) }).catch(() => undefined)

const Progress = z.catch(z.nullable(z.object({ done: z.number(), total: z.number(), deleting: z.catch(z.boolean(), false) })), null)

// The card of Refresh previews, during the first sync, while many previews move and while they go
// (Delete from Drive). The bar just runs while there is no number, and until the first of about ten
// steps of deleting is done.
// What Delete from Drive shows on the page that asked, and the first sync on a page without sparks,
// in place of the welcome: the same modal as Delete all.
export interface Work {
  isFree(): boolean // no spark here, and the modal shows nothing else
  open(title: string, detail: string): void
  show(detail: string, share?: number): void // without a share, the bar just runs
  close(): void
}

let work: Work | null = null
let deleteAsked: 'asked' | 'seen' | '' = '' // this page asked for Delete from Drive; its progress came
let isFirst = false // the modal shows the first sync

// The sparks are here: what's left of the first sync is the card's.
export async function sparksCame(): Promise<void> {
  if (!isFirst) return
  isFirst = false
  work?.close()
  await showProgress()
}

type Progress = NonNullable<z.infer<typeof Progress>>

function closeWork(progress: Progress | null): void {
  if (deleteAsked && progress?.deleting) deleteAsked = 'seen'
  else if (!progress && (deleteAsked === 'seen' || isFirst)) {
    deleteAsked = ''
    isFirst = false
    work?.close()
  }
}

async function showProgress(): Promise<void> {
  const stored = await browserKeyValue.get(['sync', 'syncProgress'])
  const progress = Progress.parse(stored['syncProgress'] ?? null)
  closeWork(progress)
  if (progress && !progress.deleting && !isFirst && work?.isFree()) {
    isFirst = true
    work.open(`Sync with ${cloudFor(parseSyncState(stored['sync']).cloud).name}`, 'Syncing')
  }
  html('#syncCard').hidden = !progress || deleteAsked !== '' || isFirst
  if (progress) drawProgress(progress)
}

function drawProgress({ done, total, deleting }: Progress): void {
  const isRunning = !total || (deleting && !done)
  const text = percent(deleting ? 'Deleting' : 'Syncing', done, total)
  html('#syncCardText').textContent = text
  const bar = $('#syncBar', HTMLProgressElement)
  if (isRunning) bar.removeAttribute('value')
  else bar.value = done / total
  if (isFirst || (deleting && deleteAsked)) work?.show(text, isRunning ? undefined : done / total)
}

// askFirst: asks the question, and runs what follows only on yes.
export function initSync(
  confirm: Confirm,
  askFirst: (question: Question, run: () => Promise<void>) => Promise<void>,
  progress: Work,
  notify: (text: string) => void
): void {
  work = progress
  const modal = new Modal($('#syncModal', HTMLDialogElement), 'Which sparks to keep?')
  const off = html('#syncOff')
  const on = html('#syncOn')
  const status = html('#syncStatus')
  const now = $('[data-sync="now"]', HTMLButtonElement)
  const login = $('[data-sync="signin"]', HTMLButtonElement)
  const editToggle = html('#editToggle')
  let state = parseSyncState(undefined)
  const pace = new Pace({
    now: () => Date.now(),
    after: (ms, run) => {
      const timer = setTimeout(run, ms)
      return () => {
        clearTimeout(timer)
      }
    },
    isVisible: () => document.visibilityState === 'visible',
    ask: () => void send('pull')
  })
  let starting = false // this page started sync, so it asks the first sync's question

  function render(): void {
    const running = state.on && state.status !== 'choose'
    off.hidden = running
    on.hidden = !running
    html('#welcomeSync').hidden = running // on already: the welcome's other ways are left
    status.textContent = statusText(state)
    const signin = running && state.status === 'signin'
    status.classList.toggle('SyncStatus--alert', signin)
    now.hidden = signin
    login.hidden = !signin
    const name = cloudName()
    html('#syncDeleteLabel').textContent = `Delete from ${name}`
    html('#syncFromCloud').textContent = `From ${name}`
    editToggle.classList.toggle('EditToggle--alert', signin)
    // The dot on Edit, in words too.
    if (signin) {
      editToggle.title = `Sync paused: sign in to ${name}`
      editToggle.setAttribute('aria-description', editToggle.title)
    } else {
      editToggle.removeAttribute('title')
      editToggle.removeAttribute('aria-description')
    }
  }

  // What the choice replaces, so nobody picks the wrong side by accident.
  function showOutcome(): void {
    const { choice } = state
    if (!choice) return
    html('#syncOutcome').textContent = $('input[value=local]', HTMLInputElement, modal.form).checked
      ? `Replaces the views, labels, settings and ${plural(choice.sparks, 'spark')} on ${cloudName()} and in your other browsers.`
      : `Replaces the views, labels, settings and ${plural(choice.local, 'spark')} in this browser.`
  }
  modal.form.addEventListener('change', showOutcome)

  async function ask(): Promise<void> {
    const { choice } = state
    if (!choice) return
    html('#syncDrive').textContent = `${plural(choice.sparks, 'spark')} · ${choice.device} · ${ago(choice.at)}`
    html('#syncLocal').textContent = plural(choice.local, 'spark')
    $('input[value=drive]', HTMLInputElement, modal.form).checked = true
    showOutcome()
    const answer = await modal.open()
    const from = $('input[value=local]', HTMLInputElement, modal.form).checked ? 'local' : 'drive'
    await send(answer === 'save' ? from : 'stop')
  }

  async function refresh(): Promise<void> {
    const was = state
    state = parseSyncState((await browserKeyValue.get('sync'))['sync'])
    if (was.on && !state.on && state.problem) notify(state.problem) // sync stopped itself
    syncing = state.on
    account = state.email
    cloud = state.cloud
    render()
    pace.changed(state)
    if (starting && state.status === 'choose') {
      starting = false
      await ask()
    }
  }

  // The click opens the cloud's sign-in; the background takes it from there.
  async function start(to: CloudId, hint = ''): Promise<boolean> {
    try {
      await cloudFor(to).signIn(true, hint)
      return true
    } catch {
      return false // closed, or no connection: the button is still there
    }
  }

  // button: the one clicked, which names the cloud for a start.
  const commands: Readonly<Record<string, (button?: HTMLElement) => Promise<unknown>>> = {
    start: async (button) => {
      const to = cloudSchema().parse(button?.dataset['cloud'])
      // One question by the click: access to the sites, so the sparks synced in get their icons,
      // and in Firefox whether FireDial may send sparks and previews off the computer.
      if (!(await currentBrowser().askSyncAccess())) return
      if (!(await start(to))) return
      starting = true
      await send('start', to)
    },
    now: () => send('now'),
    signin: async () => {
      if (await start(state.cloud, state.email)) await send('now')
    },
    stop: async () => {
      const answer = await confirm.answer(stopSync(cloudName()))
      if (answer === 'yes') await send('stop')
      if (answer === 'link') await commands['delete']?.()
    },
    delete: () =>
      askFirst(deleteFromCloud(cloudName()), async () => {
        deleteAsked = 'asked'
        progress.open(`Delete from ${cloudName()}`, 'Deleting')
        await send('delete')
      })
  }

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-sync]') : null
    const run = commands[button?.dataset['sync'] ?? '']
    if (button && run) void run(button)
  })
  browserKeyValue.onChanged((keys) => {
    if (keys.has('sync')) void refresh()
    if (keys.has('rev')) pace.edited()
    if (keys.has('syncProgress')) void showProgress()
  })
  // Newer changes from other browsers come while FireDial is looked at.
  const look = (): void => {
    pace.look()
  }
  document.addEventListener('visibilitychange', look)
  window.addEventListener('focus', look)
  setInterval(() => {
    if (!on.hidden && document.visibilityState === 'visible') render() // "5 min ago" moves on
  }, 60_000)
  void refresh().then(look)
  void showProgress()
}
