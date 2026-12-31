// Sync as the user sees it: starting it, the first sync's question, its status, a sign-in that ran
// out, stopping and deleting, with the clouds of clouds.ts. FireDial itself runs unchanged.

import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'
import * as z from 'zod/mini'
import { backups, cloud, EMAIL, inCloud, inSync, release, resetCloud, save, startClouds, stopClouds, titlesIn } from './clouds.ts'
import { click, driver, edit, is, js, press, ready, seed, stored, texts, tile, tiles, toasts, told, undo, until, visible } from './seeded.ts'
import type { Seed } from './seeded.ts'
import { checkSmallPreviews, smallImages } from './small.ts'

// ---- What the tests share ----

const status = async (): Promise<string> => (await texts('#syncStatus')).join()
const dialog = (): Promise<string> => js("return document.querySelector('dialog[open]')?.getAttribute('aria-label') ?? ''")
const real = async (selector: string): Promise<void> => {
  const button = await driver.findElement(By.css(selector))
  await js('arguments[0].scrollIntoView({ block: "center" })', button)
  await button.click()
}
const inDialog = (selector: string): Promise<void> => real(`dialog[open] ${selector}`)
const isOff = (): Promise<boolean> => visible('#syncOff')
const signInShown = async (): Promise<string[]> => {
  const shown: string[] = []
  for (const button of await driver.findElements(By.css('#syncOn [data-sync]'))) if (await button.isDisplayed()) shown.push(await button.getText())
  return shown
}

const GOOGLE = '#syncOff [data-cloud=google-drive]'
const ONEDRIVE = '#syncOff [data-cloud=onedrive]'
const HERE: NonNullable<Seed['sparks']> = [
  ['Alpha', 'alpha'],
  ['Beta', 'beta'],
  ['Gamma', 'gamma']
]

const synced = (): Promise<void> => is('synced', status, 'Synced just now')
async function start(button = GOOGLE): Promise<void> {
  await real(button)
  await until('sync on', async () => !(await isOff()))
  await synced()
}

const stateJson = () => inSync().find((file) => file.name === 'state.json')
const Written = z.object({ doc: z.looseObject({ sparks: z.array(z.unknown()) }) })

// What an older FireDial writes: no mark, and the number after the one there.
function olderSaves(
  doc: Record<string, unknown> & { sparks: unknown[] },
  { version = Number(stateJson()?.props['version'] ?? 6) + 1, minutes = 0 } = {}
): void {
  const device = 'Chrome on macOS'
  const savedAt = Date.now() - minutes * 60_000 - 5000
  const props = { version: String(version), device, savedAt: String(savedAt), sparks: String(doc.sparks.length) }
  save('state.json', JSON.stringify({ version, device, savedAt, doc }), props, 'sync')
}
const spark = (id: number, title: string) => ({ id, title, url: `https://example.com/${title}`, labels: [], thumb: null })
// It adds a spark to what's there.
function olderAdds(title: string): void {
  const { doc } = Written.parse(JSON.parse(stateJson()?.content ?? ''))
  olderSaves({ ...doc, sparks: [...doc.sparks, spark(70 + doc.sparks.length, title)] })
}

// What another browser left in the cloud: a FireDial like this one, with these sparks.
async function cloudHas(titles: string[]): Promise<void> {
  const [views, labels, prefs] = [await stored('views'), await stored('labels'), await stored('prefs')]
  const sparks = titles.map((title, id) => spark(id + 50, title))
  olderSaves({ views, labels, prefs, sparks, nextIds: { view: 90, spark: 90 } }, { minutes: 5 })
  cloud.log.length = 0
}

// Changes made here without a click: by the keyboard.
async function onSpark(title: string, key: string): Promise<void> {
  await js(`${tile(title)}.focus()`)
  if (key === Key.DELETE) await press(Key.SPACE)
  await press(key)
}
async function rename(title: string, to: string): Promise<void> {
  await onSpark(title, Key.F2)
  await is('Edit spark', dialog, 'Edit spark')
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await press(to, Key.ENTER)
  await is('closed', dialog, '')
}
const ctrlZ = (): Promise<void> => driver.actions().keyDown(Key.CONTROL).sendKeys('z').keyUp(Key.CONTROL).perform()
const sorted = async (): Promise<string[]> => (await tiles()).toSorted()
// The files of sync's own that were written.
const written = (): string[] => cloud.log.filter((each) => each.startsWith('sync sync-')).map((each) => each.replace(/(?<=sync sync-)[\da-f-]{36}/, 'uuid'))

before(async () => {
  const port = await startClouds()
  await ready
  await driver.setContext(firefox.Context.CHROME)
  await js(
    `const numbers = { 'network.proxy.http_port': arguments[0], 'network.proxy.ssl_port': arguments[0], 'security.cert_pinning.enforcement_level': 0, 'network.proxy.type': 1 }
    const flags = { 'network.proxy.failover_direct': false, 'network.stricttransportsecurity.preloadlist': false }
    for (const name of ['http', 'ssl']) Services.prefs.setStringPref('network.proxy.' + name, '127.0.0.1')
    for (const [name, value] of Object.entries(flags)) Services.prefs.setBoolPref(name, value)
    for (const [name, value] of Object.entries(numbers)) Services.prefs.setIntPref(name, value)
    Cc['@mozilla.org/security/certoverride;1'].getService(Ci.nsICertOverrideService).setDisableAllSecurityChecksAndLetAttackersInterceptMyData(true)`,
    port
  )
  await driver.setContext(firefox.Context.CONTENT)
})

after(stopClouds)

beforeEach(async () => {
  resetCloud()
  // The last test's sync may still be at work: stopped first, or it writes into the next test's cloud.
  await driver.executeAsyncScript("const done = arguments[0]; browser.runtime.sendMessage({ sync: 'stop' }).then(() => done(), () => done())")
  await until('the last sync stopped', async () => (await stored<{ on?: boolean } | undefined>('sync'))?.on !== true)
  resetCloud()
  await driver.executeAsyncScript(`const done = arguments[0]
    Promise.all([
      browser.storage.local.remove([
        ...['sync', 'syncBase', 'syncIcons', 'syncChecks', 'syncProgress'],
        ...['syncLink', 'syncAll', 'syncNew', 'syncServed', 'syncVersions', 'syncEdits', 'syncKept']
      ]),
      browser.storage.session.remove('syncToken')
    ]).then(() => done())`)
  await seed({ sparks: HERE })
  await edit()
  await until('Sync is off', isOff)
})

// ---- Starting ----

for (const { name, button, host } of [
  { name: 'Google Drive', button: GOOGLE, host: 'accounts.google.com' },
  { name: 'OneDrive', button: ONEDRIVE, host: 'login.microsoftonline.com' }
]) {
  test(`${name}, empty: one click and a sign-in, and this browser's sparks go up without a question`, async () => {
    assert.equal(await driver.findElement(By.css(button)).getText(), `Sync with ${name}`)
    await start(button)
    assert.equal(inCloud(), 'Alpha,Beta,Gamma')
    assert.ok(!(await texts('#syncSection')).join().includes(EMAIL), 'the account is not shown')
    assert.deepEqual(await texts('#syncDeleteLabel'), [`Delete from ${name}`])
    assert.equal(await dialog(), '')
    assert.equal(await toasts(), '', 'in sight, so no notification')
    assert.deepEqual(backups(), [], 'nothing was replaced')
    assert.ok(cloud.log.includes(`sign-in ${host} asking`))
    assert.deepEqual(await signInShown(), ['Sync now', 'Stop sync', `Delete from ${name}`])
  })
}

test('the sign-in closed by the user: sync stays off, both buttons are still there', async () => {
  cloud.closesWindow = true
  const page = await driver.getWindowHandle()
  await real(GOOGLE)
  await until('the sign-in', async () => (await driver.getAllWindowHandles()).length === 2)
  for (const handle of await driver.getAllWindowHandles()) {
    if (handle === page) continue
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(page)
  assert.ok(await visible(GOOGLE))
  assert.ok(await visible(ONEDRIVE))
  assert.equal(inCloud(), '')
  cloud.closesWindow = false
  await start() // and works the next time
})

test('the first sync of many previews shows how far it is', async () => {
  const many: NonNullable<Seed['sparks']> = Array.from({ length: 12 }, (_, id) => [`Spark ${id}`, `page-${id}`])
  await seed({ sparks: many, previews: true })
  await edit()
  cloud.held = []
  await real(GOOGLE)
  await until('the card', () => visible('#syncCard'))
  await is('its text', () => texts('#syncCardText'), ['Syncing'])
  assert.equal(await js("return document.querySelector('#syncCard progress').hasAttribute('value')"), false, 'a running bar')
  assert.equal(await status(), 'Syncing…')
  await until('previews on their way', () => Promise.resolve((cloud.held?.length ?? 0) > 1))
  // One after the other: the card moves at most every 250 ms.
  await until('the card moving', async () => {
    cloud.held?.shift()?.()
    return /^Syncing [1-9]\d?%$/.test((await texts('#syncCardText')).join())
  })
  release()
  await synced()
  await until('the card gone', async () => !(await visible('#syncCard')))
  assert.equal(inSync().filter((file) => file.name.startsWith('thumb-')).length, 12)
  await until('the small previews', () => Promise.resolve(smallImages().size === 12)) // written after the sync: not into the next test
})

for (const { name, id } of [
  { name: 'Google Drive', id: 'google-drive' },
  { name: 'OneDrive', id: 'onedrive' }
] as const) {
  test(`small previews for the phone go to ${name}, also where there were none yet`, () => checkSmallPreviews(driver, until, id))
}

// ---- Both sides have sparks ----

for (const { name, button } of [
  { name: 'Google Drive', button: GOOGLE },
  { name: 'OneDrive', button: ONEDRIVE }
]) {
  const ask = async (): Promise<void> => {
    await cloudHas(['Omega', 'Zeta'])
    await real(button)
    await is('the question', dialog, 'Which sparks to keep?')
  }

  test(`${name} and this browser have sparks: the question says where each side's come from and what goes`, async () => {
    await ask()
    assert.deepEqual(await texts('#syncModal .SyncOption b'), [`From ${name}`, 'From this browser'])
    assert.deepEqual(await texts('#syncModal .SyncOption small'), ['2 sparks · Chrome on macOS · 5 min ago', '3 sparks'])
    assert.deepEqual(await texts('#syncOutcome'), ['Replaces the views, labels, settings and 3 sparks in this browser.'])
    await inDialog('[value=local]')
    assert.deepEqual(await texts('#syncOutcome'), [`Replaces the views, labels, settings and 2 sparks on ${name} and in your other browsers.`])
    assert.equal(inCloud(), 'Omega,Zeta', 'nothing happens before the answer')
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
  })

  test(`From ${name}: this browser's sparks go into a backup there, then the others come`, async () => {
    await ask()
    await inDialog('[type=submit]')
    await synced()
    await is('the sparks', tiles, ['Omega', 'Zeta'])
    assert.equal(inCloud(), 'Omega,Zeta')
    assert.deepEqual(
      backups().map((file) => titlesIn(file.content).join()),
      ['Alpha,Beta,Gamma']
    )
  })

  test(`From this browser: the sparks on ${name} go into a backup first, then these replace them`, async () => {
    await ask()
    await inDialog('[value=local]')
    await inDialog('[type=submit]')
    await synced()
    assert.equal(inCloud(), 'Alpha,Beta,Gamma')
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    assert.deepEqual(
      backups().map((file) => titlesIn(file.content).join()),
      ['Omega,Zeta']
    )
    const wrote = cloud.log.filter((each) => each.startsWith('backup') || each === 'sync state.json')
    assert.deepEqual(
      wrote.map((each) => each.split(' ')[0]),
      ['backup', 'sync']
    )
  })

  test(`the backup on ${name} fails: nothing is replaced, sync is off, a notification says so`, async () => {
    await ask()
    cloud.failsBackup = true
    await inDialog('[type=submit]')
    await told('Sync not started: the backup failed')
    await until('Sync is off', isOff)
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    assert.equal(inCloud(), 'Omega,Zeta')
  })
}

for (const { how, leave } of [
  { how: 'Cancel', leave: () => inDialog('.Modal__actions [data-close]') },
  { how: 'Esc', leave: () => press(Key.ESCAPE) }
]) {
  test(`the question left with ${how}: sync is off and both sides keep their sparks`, async () => {
    await cloudHas(['Omega', 'Zeta'])
    await real(GOOGLE)
    await is('the question', dialog, 'Which sparks to keep?')
    await leave()
    await is('sync', async () => (await stored<{ on: boolean }>('sync')).on, false)
    await until('Sync is off', isOff)
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    assert.equal(inCloud(), 'Omega,Zeta')
    assert.deepEqual(backups(), [])
  })
}

test('a browser without sparks takes those of the cloud without a question', async () => {
  await cloudHas(['Omega', 'Zeta'])
  await seed({ sparks: [] })
  await edit()
  await real(GOOGLE)
  await synced()
  await is('the sparks', tiles, ['Omega', 'Zeta'])
  assert.equal(await dialog(), '')
  assert.deepEqual(backups(), [])
})

// ---- While it's on ----

test('Sync now brings what another browser changed, as one step to undo', async () => {
  await start()
  await cloudHas(['Omega', 'Zeta'])
  await real('[data-sync=now]')
  await is('the sparks', tiles, ['Omega', 'Zeta'])
  await synced()
  await undo()
  await is('undone', tiles, ['Alpha', 'Beta', 'Gamma'])
  await until('up again', () => Promise.resolve(inCloud() === 'Alpha,Beta,Gamma'))
})

test('a change made here after the pull is undone first, on its own: the other browser’s stays', async () => {
  await start()
  await cloudHas(['Omega', 'Zeta'])
  await real('[data-sync=now]')
  await is('the sparks', tiles, ['Omega', 'Zeta'])
  await synced()
  await onSpark('Zeta', Key.DELETE)
  await is('deleted here', tiles, ['Omega'])
  await until('up', () => Promise.resolve(inCloud() === 'Omega'))
  await ctrlZ()
  await is('only that undone', sorted, ['Omega', 'Zeta'])
  await until('up again', () => Promise.resolve(inCloud() === 'Omega,Zeta'))
})

test('a change made here reaches the cloud about a second later without a click, as one file', async () => {
  await start()
  assert.deepEqual(written(), ['sync sync-uuid-all'], 'the first time: everything')
  await driver.sleep(1500) // nothing of the start is left to send
  cloud.log.length = 0
  const at = Date.now()
  await onSpark('Beta', Key.DELETE)
  await until('the file', () => Promise.resolve(written().length > 0))
  const passed = Date.now() - at
  assert.ok(passed < 5000, `after ${passed} ms`)
  await until('state.json', () => Promise.resolve(inCloud() === 'Alpha,Gamma'))
  await driver.sleep(1500)
  assert.deepEqual(written(), ['sync sync-uuid-new'])
  assert.ok(cloud.log.indexOf('sync state.json') > cloud.log.findIndex((each) => each.startsWith('sync sync-')), cloud.log.join())
})

test('a change by an older FireDial arrives by itself while the page is looked at', async () => {
  await start()
  olderAdds('Zeta')
  await is('the sparks', sorted, ['Alpha', 'Beta', 'Gamma', 'Zeta'])
})

for (const { name, button } of [
  { name: 'Google Drive', button: GOOGLE },
  { name: 'OneDrive', button: ONEDRIVE }
]) {
  test(`${name}: state.json's versions are read by their start, and whole ones do where that's ignored`, async () => {
    await start(button)
    cloud.ranges.length = 0
    olderAdds('Zeta')
    await real('[data-sync=now]')
    await is('the sparks', sorted, ['Alpha', 'Beta', 'Gamma', 'Zeta'])
    await synced()
    assert.ok(
      cloud.ranges.some((each) => each.endsWith(' bytes=0-299')),
      cloud.ranges.join()
    )
    cloud.ignoresRange = true
    olderAdds('Omega')
    await real('[data-sync=now]')
    await is('the sparks', sorted, ['Alpha', 'Beta', 'Gamma', 'Omega', 'Zeta'])
    await synced()
  })
}

test('updating from the old sync: one backup, and both the cloud’s and this browser’s changes are there', async () => {
  await seed({ sparks: HERE, previews: true })
  await edit()
  // What both had when the old sync last ran: in state.json, and here as syncBase.
  const [views, labels, prefs, sparks] = [await stored('views'), await stored('labels'), await stored('prefs'), await stored<unknown[]>('sparks')]
  const base = { views, labels, prefs, sparks, nextIds: { view: 90, spark: 90 } }
  olderSaves(base, { version: 7 })
  olderAdds('Zeta') // another browser, since
  await rename('Gamma', 'Delta') // this one, since
  cloud.log.length = 0
  await driver.executeAsyncScript(
    `const [email, base, done] = arguments
    const sync = { on: true, status: 'ok', email, device: 'Firefox on Windows', version: 7, last: { device: 'Firefox on Windows', at: Date.now() - 60000 } }
    browser.storage.local.set({ sync, syncBase: base }).then(() => done())`,
    EMAIL,
    base
  )
  const both = ['Alpha', 'Beta', 'Delta', 'Zeta']
  await is('the sparks', sorted, both)
  await synced()
  await until('state.json', () => Promise.resolve(inCloud() === both.join()))
  const [backup] = backups()
  assert.equal(backups().length, 1)
  assert.equal(titlesIn(backup?.content).join(), 'Alpha,Beta,Delta')
  assert.ok(backup?.content.includes('data:image/png;base64,'), 'with previews')
  cloud.log.length = 0
  await real('[data-sync=now]')
  await synced()
  await driver.sleep(1500)
  assert.equal(backups().length, 1)
  assert.deepEqual(await sorted(), both)
})

test('the status says when it last synced', async () => {
  await start()
  // A look that has just begun would end in the middle: one more, waited for, and none follows by itself for a while.
  await real('[data-sync=now]')
  await until('no look under way', async () => {
    const seen = cloud.log.length
    await driver.sleep(1500)
    return cloud.log.length === seen && (await status()) === 'Synced just now'
  })
  // A page asks the cloud by itself once the last look is old: held, so the time stands.
  cloud.holdsAll = true
  cloud.held = []
  for (const [passed, says] of [
    [5, 'Synced 5 min ago'],
    [3 * 60, 'Synced 3 h ago'],
    [2 * 24 * 60, 'Synced 2 d ago']
  ] satisfies [number, string][]) {
    await driver.executeAsyncScript(
      `const [passed, done] = arguments
      browser.storage.local.get('sync').then(({ sync }) => browser.storage.local.set({ sync: { ...sync, lastPull: Date.now() - passed * 60000 - 5000 } })).then(() => done())`,
      passed
    )
    await is(says, status, says)
  }
  cloud.holdsAll = false
  release()
  await real('[data-sync=now]')
  await synced()
})

test('no connection: the status says so and that it tries again; Sync now works once it is back', async () => {
  await start()
  cloud.isDown = true
  await real('[data-sync=now]')
  await is('offline', status, 'Offline · retrying')
  assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
  cloud.isDown = false
  await real('[data-sync=now]')
  await synced()
})

const signOut = async (): Promise<void> => {
  cloud.signedIn = false
  cloud.token = 'none'
  await real('[data-sync=now]')
  await is('signed out', status, 'Paused · sign in again')
}
const dot = (): Promise<boolean> => js("return getComputedStyle(document.querySelector('#editToggle'), '::after').content === '\"\"'")

test('the sign-in ran out: a dot on Edit, also in words, and Sign in instead of Sync now', async () => {
  await start()
  assert.equal(await dot(), false)
  await signOut()
  assert.deepEqual(await signInShown(), ['Sign in', 'Stop sync', 'Delete from Google Drive'])
  await click('#editToggle')
  assert.equal(await dot(), true, 'in sight outside Edit too')
  assert.equal(await driver.findElement(By.id('editToggle')).getAttribute('aria-description'), 'Sync paused: sign in to Google Drive')
  await edit()
  cloud.log.length = 0
  await real('[data-sync=signin]')
  await synced()
  assert.equal(await dot(), false)
  assert.ok(cloud.log.includes(`sign-in accounts.google.com asking ${EMAIL}`), 'for the same account')
  assert.deepEqual(await signInShown(), ['Sync now', 'Stop sync', 'Delete from Google Drive'])
})

test('signing in again with another account: sync stays paused, and nothing goes there', async () => {
  await start()
  await signOut()
  cloud.email = 'other@example.com'
  cloud.log.length = 0
  await real('[data-sync=signin]')
  await until('signed in', () => Promise.resolve(cloud.log.length > 0))
  await driver.sleep(1000)
  assert.equal(await status(), 'Paused · sign in again')
  assert.deepEqual(cloud.log, [`sign-in accounts.google.com asking ${EMAIL}`], 'nothing written, and no silent try')
  cloud.email = EMAIL
  await real('[data-sync=signin]')
  await synced()
})

test('a token that ran out is renewed without the user', async () => {
  await start()
  cloud.token = 'none'
  cloud.log.length = 0
  await real('[data-sync=now]')
  await until('renewed', () => Promise.resolve(cloud.log.includes(`sign-in accounts.google.com silent ${EMAIL}`)))
  await synced()
  assert.equal(await dot(), false)
})

const deleteAll = async (): Promise<void> => {
  await real('[data-action=ask-delete-everything]')
  await is('the question', dialog, 'Delete all')
}

test('with sync on, Delete all saves a backup in the cloud too and says so', async () => {
  await start()
  await deleteAll()
  await inDialog('.Confirm input')
  await inDialog('.Button--primary')
  await told('Backup saved to Downloads and Google Drive')
  assert.deepEqual(
    backups().map((file) => titlesIn(file.content).join()),
    ['Alpha,Beta,Gamma']
  )
})

test('Delete all, the backup in the cloud fails: no notification says it is there', async () => {
  await start()
  cloud.failsBackup = true
  await deleteAll()
  await inDialog('.Confirm input')
  await inDialog('.Button--primary')
  await told('Backup not saved to Google Drive')
  await told('Backup saved to Downloads')
  assert.ok(!(await toasts()).includes('Backup saved to Downloads and Google Drive'), await toasts())
})

test('with sync on, the questions of Reset settings and Merge say that the other browsers follow', async () => {
  await seed({
    sparks: [
      ['Alpha', 'alpha'],
      ['Alpha', 'alpha']
    ]
  })
  await edit()
  await start()
  for (const [selector, question] of [
    ['[data-action=ask-reset-settings]', 'This will reset all settings to their defaults.'],
    ['[data-setting=duplicates] [data-value=merge]', 'Merge 2 sparks that share a URL into 1, and new ones as they come.']
  ] as const) {
    await real(selector)
    await is('the question', () => texts('dialog[open] .Modal__text'), [`${question} Your other synced browsers follow.`])
    await inDialog('[data-close].Button')
    await is('closed', dialog, '')
  }
})

// ---- Stopping and deleting ----

test('Stop sync: a plain question, and both sides keep their sparks', async () => {
  await start()
  await real('[data-sync=stop]')
  await is('the question', dialog, 'Stop sync')
  assert.equal(await visible('dialog[open] .Confirm'), false, 'easy to take back: no checkbox')
  assert.equal(await driver.findElement(By.css('dialog[open] .Button--primary')).getText(), 'Stop sync')
  await inDialog('[data-close].Button')
  await is('closed', dialog, '')
  assert.equal(await isOff(), false, 'cancelled: still on')
  await real('[data-sync=stop]')
  await inDialog('.Button--primary')
  await until('Sync is off', isOff)
  assert.ok((await visible(GOOGLE)) && (await visible(ONEDRIVE)))
  assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
  assert.equal(inCloud(), 'Alpha,Beta,Gamma')
  assert.equal(await toasts(), '', 'in sight, so no notification')
})

test("Stop sync's question leads to Delete from Google Drive", async () => {
  await start()
  await real('[data-sync=stop]')
  await is('the question', dialog, 'Stop sync')
  await inDialog('.Modal__text .TextLink')
  await is('the other question', dialog, 'Delete from Google Drive')
  assert.equal(inCloud(), 'Alpha,Beta,Gamma', 'only asked so far')
})

for (const { name, button, goes } of [
  { name: 'Google Drive', button: GOOGLE, goes: true },
  { name: 'OneDrive', button: ONEDRIVE, goes: false } // Microsoft lets only the user take the access back
]) {
  test(`Delete from ${name}: asked with a checkbox, then sync's files go; sparks and backups stay`, async () => {
    await start(button)
    save('firedial-backup.json', '{}', {}, 'backup')
    await real('[data-sync=delete]')
    await is('the question', dialog, `Delete from ${name}`)
    const yes = await driver.findElement(By.css('dialog[open] .Button--primary'))
    assert.equal(await yes.getText(), `Delete from ${name}`)
    assert.equal(await yes.isEnabled(), false, 'waits for the checkbox')
    await inDialog('.Confirm input')
    cloud.held = []
    await yes.click()
    await is('its progress', () => texts('#importDetail'), ['Deleting'])
    assert.equal(await dialog(), `Delete from ${name}`)
    assert.equal(await visible('#syncCard'), false, 'shown once, in the dialog')
    release()
    await is('closed', dialog, '')
    await until('Sync is off', isOff)
    assert.deepEqual(inSync(), [])
    assert.equal(backups().length, 1)
    assert.deepEqual(await tiles(), ['Alpha', 'Beta', 'Gamma'])
    if (goes) await until("FireDial's access gone", () => Promise.resolve(cloud.log.includes('revoked')))
  })
}

test('Delete from Google Drive without a connection: the dialog closes, sync stays on and nothing is gone', async () => {
  await start()
  cloud.isDown = true
  await real('[data-sync=delete]')
  await inDialog('.Confirm input')
  await inDialog('.Button--primary')
  await is('offline', status, 'Offline · retrying')
  await is('closed', dialog, '')
  assert.equal(await isOff(), false)
  assert.equal(inCloud(), 'Alpha,Beta,Gamma')
})

// ---- What the section shows ----

test('the account is nowhere in the Sync section, in text or attribute: on, offline, signed out', async () => {
  const absent = async (when: string): Promise<void> => {
    const html = await js<string>("return document.querySelector('#syncSection').outerHTML")
    assert.ok(!html.toLowerCase().includes(EMAIL), `the account is in the section ${when}`)
  }
  await absent('while off')
  await start()
  await absent('while on')
  cloud.isDown = true
  await real('[data-sync=now]')
  await is('offline', status, 'Offline · retrying')
  await absent('while offline')
  cloud.isDown = false
  await signOut()
  await absent('while paused')
})

test('the status and the buttons are in one group', async () => {
  await start()
  const [inGroup, all] = await js<[number, number]>(
    "return [document.querySelector('#syncStatus').parentElement, document.querySelector('#syncSection #syncOn')].map((each) => each.querySelectorAll('button').length)"
  )
  assert.equal(inGroup, 4)
  assert.equal(all, 4)
})
