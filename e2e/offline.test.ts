// Offline in a real Firefox, listed in Organize: Check asks for site access in its click and finds
// the sparks whose page is gone or whose site doesn't answer; opening a spark checks nothing;
// without a connection nothing is marked. The tests build on each other.

import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type firefox from 'selenium-webdriver/firefox.js'
import { installFireDial, NEWTAB, startFirefox, until as untilIn } from './firefox.ts'

// What each page answers; a test changes it to bring a page back or take it away.
const answers = new Map([
  ['/ok', 200],
  ['/gone', 404],
  ['/removed', 410],
  ['/busy', 503]
])
let isSilent = false // no page answers
const server = createServer((request, response) => {
  if (isSilent) return
  response.statusCode = answers.get(request.url ?? '') ?? 200
  response.setHeader('content-type', 'text/html')
  response.end(`<!doctype html><title>Page ${request.url ?? ''}</title>`)
}).listen(0, '127.0.0.1')

function portOf(listening: Server): number {
  const address: string | AddressInfo | null = listening.address()
  assert.ok(address !== null && typeof address === 'object')
  return address.port
}

// A port nothing listens on: a site that doesn't answer at all.
async function closedPort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => probe.once('listening', resolve))
  const port = portOf(probe)
  await new Promise((resolve) => probe.close(resolve))
  return port
}

let driver: firefox.Driver
let base = ''
let down = ''

const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
const press = (...keys: string[]): Promise<void> =>
  driver
    .actions()
    .sendKeys(...keys)
    .perform()
const until = (what: string, check: () => Promise<boolean>): Promise<void> => untilIn(driver, what, check)
// Longer than until: a site that doesn't answer takes Windows a few seconds to refuse, twice.
async function waitFor(what: string, check: () => Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`Timed out waiting for: ${what}`)
    await driver.sleep(200)
  }
}
const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
const sparkCount = (): Promise<number> => js("return document.querySelectorAll('#sparks .Spark[data-id]').length")
const listedUrls = (): Promise<string[]> => js("return [...document.querySelectorAll('.Board .Line')].map((line) => line.href)")
const viewNames = (): Promise<string[]> => js("return [...document.querySelectorAll('#groups .Group .Name')].map((name) => name.textContent)")
const countOf = (): Promise<string> =>
  js(
    "return [...document.querySelectorAll('.Board__special')].find((entry) => entry.querySelector('span:not(.Group__icon)').textContent === 'Offline').querySelector('small')?.textContent ?? ''"
  )
// The placeholder: its words, and whether they're a link.
const note = (): Promise<string> =>
  js(
    "const note = document.querySelector('.Empty'); return note?.checkVisibility() ? note.textContent + (note.querySelector('button, a') ? ' [link]' : '') : ''"
  )
const editing = (): Promise<boolean> => js("return document.querySelector('#app').classList.contains('App--options')")
const stored = <T>(key: string): Promise<T> =>
  driver.executeAsyncScript<T>('const [key, done] = arguments; browser.storage.local.get(key).then((found) => done(found[key]))', key)
const store = (items: Record<string, unknown>): Promise<void> =>
  driver.executeAsyncScript('const [items, done] = arguments; browser.storage.local.set(items).then(() => done())', items)
const hasAccess = (): Promise<boolean> => js('return browser.permissions.contains({ origins: ["<all_urls>"] })')

async function notification(): Promise<string> {
  await waitFor('a notification', () => js("return document.querySelector('#firedial-toasts') !== null"))
  const host = await driver.findElement(By.css('#firedial-toasts > :last-child'))
  return (await (await host.getShadowRoot()).findElement(By.css('span'))).getText()
}
const clearNotifications = (): Promise<void> => js("document.querySelector('#firedial-toasts')?.remove()")

async function addSpark(url: string): Promise<void> {
  const before = await sparkCount()
  await driver.findElement(By.css('#sparks .AddSpark')).click()
  await press(url, Key.ENTER)
  await until('the spark', async () => (await sparkCount()) === before + 1)
}

async function showView(name: string): Promise<void> {
  const index = (await viewNames()).indexOf(name)
  assert.ok(index >= 0, name)
  await js("document.querySelectorAll('#groups .Group')[arguments[0]].click()", index)
  await until(name, () => js("return document.querySelector('#groups .Group--active .Name').textContent === arguments[0]", name))
}

async function showOffline(): Promise<void> {
  await showView('Organize')
  await js("[...document.querySelectorAll('.Board__special')].find((entry) => entry.querySelector('span:not(.Group__icon)').textContent === 'Offline').click()")
}

async function setEditing(on: boolean): Promise<void> {
  if ((await editing()) !== on) await click('#editToggle')
}

// Check is done: its progress gone and this many listed.
const checked = (count: string): Promise<void> =>
  waitFor(`${count} offline`, async () => (await countOf()) === count && (await js<boolean>("return document.querySelector('#checkCard').hidden")))

// Check, clicked for real: the click itself may ask for site access.
async function pressCheck(): Promise<void> {
  await setEditing(true)
  await showOffline()
  await driver.findElement(By.css('#checkOffline')).click()
}

// Opens the spark with this URL from the grid, as a click does, and comes back.
async function open(url: string): Promise<void> {
  await setEditing(false)
  await showView('All')
  await driver.findElement(By.css(`#sparks .Spark[href="${url}"]`)).click()
  await until('the page', async () => (await driver.getCurrentUrl()) === url)
  await driver.get(NEWTAB)
  await until('FireDial', () => js("return document.querySelector('#sparks .AddSpark') !== null"))
}

before(async () => {
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${portOf(server)}`
  down = `http://127.0.0.1:${await closedPort()}/`
  driver = startFirefox({ 'extensions.webextOptionalPermissionPrompts': false }) // site access granted when asked
  await installFireDial(driver)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await driver.get(NEWTAB)
  await until('the page', () => js("return document.querySelector('#sparks .AddSpark') !== null"))
  for (const path of ['/ok', '/gone', '/removed', '/busy']) await addSpark(`${base}${path}`)
  await addSpark(down)
})

after(async () => {
  await driver.quit()
  server.close(() => undefined) // closed already by the last test
})

test('a fresh FireDial lists Offline in Organize, empty and without a count, the same in Edit and outside', async () => {
  assert.deepEqual(await viewNames(), ['All', 'Organize'])
  await showOffline()
  assert.equal(await countOf(), '')
  assert.deepEqual(await listedUrls(), [])
  assert.equal(await note(), 'Not checked yet')
  assert.equal(await js("return document.querySelector('#checkOffline')?.checkVisibility() === true"), false)
  await setEditing(true)
  await until('the button in Edit', () => js("return document.querySelector('#checkOffline')?.checkVisibility() === true"))
  assert.equal(await note(), 'Not checked yet')
  await setEditing(false)
})

test('Check asks for site access in its click, shows how far it is, and finds the gone pages and the site that does not answer', async () => {
  await js('return browser.permissions.remove({ origins: ["<all_urls>"] })')
  await js(`window.checkTexts = []
    new MutationObserver(() => {
      const card = document.querySelector('#checkCard')
      if (!card.hidden) window.checkTexts.push(document.querySelector('#checkCardText').textContent)
    }).observe(document.querySelector('#checkCard'), { attributes: true, childList: true, subtree: true })`)
  await clearNotifications()
  await pressCheck()
  await checked('3')
  assert.equal(await js("return document.querySelector('#firedial-toasts')"), null, 'in sight: no notification')
  assert.ok(await hasAccess(), 'asked in the click')
  assert.ok(
    (await js<string[]>('return window.checkTexts')).some((text) => text.startsWith('Checking sparks')),
    'progress shown'
  )
  assert.equal(await js("return document.querySelector('#checkOffline').title"), 'Check', 'ready again')
  await setEditing(false)
  await showOffline()
  assert.deepEqual((await listedUrls()).toSorted(), [`${base}/gone`, `${base}/removed`, down].toSorted())
  assert.equal(await countOf(), '3')
  assert.equal((await stored<{ offline: boolean }>(`check:${base}/busy`)).offline, false, 'a busy server is there')
  assert.equal((await stored<{ offline: boolean }>(`check:${base}/gone`)).offline, true)
})

test('opening a spark checks nothing, however long ago it was checked', async () => {
  answers.set('/gone', 200)
  answers.set('/ok', 404)
  await store({ [`check:${base}/gone`]: { at: 0, offline: true }, [`check:${base}/ok`]: { at: 0, offline: false } })
  await open(`${base}/gone`)
  await open(`${base}/ok`)
  await driver.sleep(1500) // nothing to wait for: a check would have been done by now
  assert.deepEqual(await stored(`check:${base}/gone`), { at: 0, offline: true })
  assert.deepEqual(await stored(`check:${base}/ok`), { at: 0, offline: false })
  answers.set('/ok', 200)
})

test('a second click on Check cancels it: what was found stays, nothing else is marked', async () => {
  const before = await stored(`check:${base}/removed`)
  const button = (): Promise<string> => js("return document.querySelector('#checkOffline').title")
  isSilent = true
  await clearNotifications()
  await pressCheck()
  await until('Cancel', async () => (await button()) === 'Cancel')
  await driver.findElement(By.css('#checkOffline')).click()
  await until('Check again', async () => (await button()) === 'Check')
  isSilent = false
  server.closeAllConnections()
  assert.ok(await js("return document.querySelector('#checkCard').hidden"))
  assert.equal(await js("return document.querySelector('#firedial-toasts')"), null)
  assert.deepEqual(await stored(`check:${base}/removed`), before)
})

test('a page back online leaves Offline with the next Check', async () => {
  await pressCheck()
  await checked('2')
  await setEditing(false)
  await showOffline()
  assert.deepEqual((await listedUrls()).toSorted(), [`${base}/removed`, down].toSorted())
  assert.equal(await countOf(), '2')
})

test('Check without a connection says so and marks nothing', async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await clearNotifications()
  await pressCheck()
  assert.equal(await notification(), 'No connection')
  await setEditing(false)
  await showOffline()
  assert.equal(await countOf(), '2')
})

test('an Offline emptied says so, in Edit and outside', async () => {
  await setEditing(true)
  await showOffline()
  for (let left = (await listedUrls()).length; left; left--) {
    await js("document.querySelector('.Board .Line').click()")
    await click('#trash')
    await until('one less', async () => (await listedUrls()).length === left - 1)
  }
  await until('nothing offline', async () => (await note()) === 'No offline sparks')
  await setEditing(false)
  await until('the same outside', async () => (await note()) === 'No offline sparks')
})
