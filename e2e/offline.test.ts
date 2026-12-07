// Offline in a real Firefox: Check asks for site access in its click and finds the sparks whose
// page is gone or whose site doesn't answer; opening a spark checks it again; without a
// connection nothing is marked. The tests build on each other.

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
const server = createServer((request, response) => {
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
const shownUrls = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id]')].map((tile) => tile.href)")
const viewNames = (): Promise<string[]> => js("return [...document.querySelectorAll('.Group .Name')].map((name) => name.textContent)")
const countOf = (name: string): Promise<string> =>
  js(
    "return [...document.querySelectorAll('.Group')].find((row) => row.querySelector('.Name').textContent === arguments[0])?.querySelector('small').textContent",
    name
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
  await js('document.querySelectorAll(".Group")[arguments[0]].click()', index)
  await until(name, () => js("return document.querySelector('.Group--active .Name').textContent === arguments[0]", name))
}

async function setEditing(on: boolean): Promise<void> {
  if ((await editing()) !== on) await click('#editToggle')
}

// Check, clicked for real: the click itself may ask for site access.
async function pressCheck(): Promise<void> {
  await setEditing(true)
  const button = await driver.findElement(By.css('#checkOffline'))
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" })', button)
  await button.click()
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

test('a fresh FireDial lists Offline, empty, after All and Unlabeled', async () => {
  assert.deepEqual(await viewNames(), ['All', 'Unlabeled', 'Offline'])
  assert.equal(await countOf('Offline'), '0')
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
  assert.equal(await notification(), '3 sparks offline')
  assert.ok(await hasAccess(), 'asked in the click')
  assert.ok(
    (await js<string[]>('return window.checkTexts')).some((text) => text.startsWith('Checking sparks')),
    'progress shown'
  )
  assert.equal(await js('return document.querySelector("#checkCard").hidden'), true, 'and gone at the end')
  assert.equal(await js('return document.querySelector("#checkOffline").disabled'), false)
  await setEditing(false)
  await showView('Offline')
  assert.deepEqual((await shownUrls()).toSorted(), [`${base}/gone`, `${base}/removed`, down].toSorted())
  assert.equal(await countOf('Offline'), '3')
  assert.equal((await stored<{ offline: boolean }>(`check:${base}/busy`)).offline, false, 'a busy server is there')
  assert.equal((await stored<{ offline: boolean }>(`check:${base}/gone`)).offline, true)
})

test('a page back online leaves Offline when its spark is opened', async () => {
  answers.set('/gone', 200)
  await open(`${base}/gone`)
  await waitFor('the page out of Offline', async () => (await countOf('Offline')) === '2')
  await showView('Offline')
  assert.deepEqual((await shownUrls()).toSorted(), [`${base}/removed`, down].toSorted())
})

test('a page that went away is found when its spark is opened, after a second try', async () => {
  answers.set('/busy', 404)
  await store({ [`check:${base}/busy`]: { at: 0, offline: false } }) // checked long ago
  await open(`${base}/busy`)
  await waitFor('the page in Offline', async () => (await countOf('Offline')) === '3') // the second try comes 10 s after the first
})

test('a spark checked lately is not checked again when opened', async () => {
  answers.set('/ok', 404)
  await open(`${base}/ok`)
  await driver.sleep(1500)
  assert.equal((await stored<{ offline: boolean }>(`check:${base}/ok`)).offline, false)
  answers.set('/ok', 200)
})

test('Hide takes Offline out of the sidebar and turns Check off', async () => {
  await setEditing(true)
  await click('[data-setting="offline"] [data-value="off"]')
  await until('no Offline', async () => !(await viewNames()).includes('Offline'))
  assert.equal(await js('return document.querySelector("#checkOffline").disabled'), true)
  await click('[data-setting="offline"] [data-value="on"]')
  await until('Offline back', async () => (await viewNames()).includes('Offline'))
  assert.equal(await js('return document.querySelector("#checkOffline").disabled'), false)
})

test('Check without a connection says so and marks nothing', async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await clearNotifications()
  await pressCheck()
  assert.equal(await notification(), 'No connection')
  await setEditing(false)
  assert.equal(await countOf('Offline'), '3')
})
