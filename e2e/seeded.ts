// A real Firefox with sparks, views and labels of a test's own, and what the tests of the sidebar's
// lists share. Each test seeds first, so none depends on another.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type firefox from 'selenium-webdriver/firefox.js'
import { ICON, mouseOf, restore } from './checks.ts'
import type { Target } from './checks.ts'
import { installFireDial, NEWTAB, startFirefox, until as untilIn } from './firefox.ts'

const server = createServer((request, response) => {
  if (request.url === '/gone') response.statusCode = 404
  response.setHeader('content-type', 'text/html')
  response.end(`<!doctype html><title>Page ${request.url ?? ''}</title>`)
}).listen(0, '127.0.0.1')

const folder = mkdtempSync(join(tmpdir(), 'firedial-seeded-'))

export let driver: firefox.Driver
export let mouse: ReturnType<typeof mouseOf>
export let base = ''

export const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
export const press = (...keys: string[]): Promise<void> =>
  driver
    .actions()
    .sendKeys(...keys)
    .perform()
export const until = (what: string, check: () => Promise<boolean>): Promise<void> => untilIn(driver, what, check)
export const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
export const is = <T>(what: string, read: () => Promise<T>, wanted: T): Promise<void> =>
  until(what, async () => JSON.stringify(await read()) === JSON.stringify(wanted)).catch(async () => {
    assert.deepEqual(await read(), wanted, what)
  })
export const texts = (selector: string): Promise<string[]> =>
  js('return [...document.querySelectorAll(arguments[0])].map((node) => node.textContent)', selector)
export const count = (selector: string): Promise<number> => js('return document.querySelectorAll(arguments[0]).length', selector)
export const visible = (selector: string): Promise<boolean> => js('return document.querySelector(arguments[0])?.checkVisibility() === true', selector)
export const stored = <T>(key: string): Promise<T> =>
  driver.executeAsyncScript<T>('const [key, done] = arguments; browser.storage.local.get(key).then((found) => done(found[key]))', key)

// The rows of the sidebar's list: the views, or the labels. The built-in entries stand below, apart.
export const rows = (): Promise<string[]> => texts('#groups .Group:not(.Group--fixed) .Name')
// Each with its count.
export const counted = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('#groups .Group:not(.Group--fixed)')].map((row) => `${row.querySelector('.Name').textContent} ${row.querySelector('small').textContent}`)"
  )
export const marked = (): Promise<string[]> => texts('#groups .Group--marked .Name')
export const markedSparks = (): Promise<string[]> => texts('#sparks .Spark--selected .Title')
export const list = (): Promise<string> => js("return document.querySelector('.Side [aria-pressed=true]').textContent")
export const openView = (): Promise<string> => js("return document.querySelector('.Rail .Group--active .Name')?.textContent ?? ''")
export const tiles = (): Promise<string[]> => texts('#sparks .Spark[data-id] .Title')
export const sparks = async (): Promise<string[]> =>
  (await stored<{ title: string; labels: string[] }[]>('sparks')).map((spark) => `${spark.title}: ${spark.labels.toSorted().join()}`)

export const view = (name: string): Target => ['.Rail .Group', name]
export const open = async (name: string, key?: string): Promise<void> => mouse.click(view(name), { end: true, ...(key ? { key } : {}) })
export const undo = (): Promise<void> => click('#undo')
export const redo = (): Promise<void> => click('#redo')
export const edit = (): Promise<void> => click('#editToggle')
// Selenium can't drop in Firefox, so the page gets the events of a drag. from, to: elements, by code
// (tile, row). over: held there for a while on the way, e.g. over the switch.
export const tile = (title: string, at = 0): string =>
  `[...document.querySelectorAll('#sparks .Spark[data-id]')].filter((each) => each.querySelector('.Title').textContent === ${JSON.stringify(title)})[${at}]`
export const row = (name: string): string =>
  `[...document.querySelectorAll('.Rail .Group')].find((each) => each.querySelector('.Name').textContent === ${JSON.stringify(name)})`
export const node = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`
const send = (kind: string, to: string): Promise<boolean> =>
  js(`const at = ${to}
    const box = at.getBoundingClientRect()
    return !at.dispatchEvent(new DragEvent('${kind}', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientX: box.left + 4, clientY: box.top + 4 }))`)
export const hold = (from: string): Promise<boolean> => send('dragstart', from)
export const dragOver = (to: string): Promise<boolean> => send('dragover', to) // whether it takes what's held
export const letGo = (): Promise<boolean> => send('dragend', 'document.body')
export async function drag(from: string, to: string, over?: string): Promise<void> {
  await hold(from)
  if (over) {
    await dragOver(over)
    await driver.sleep(450)
  }
  if (await dragOver(to)) await send('drop', to)
  await letGo()
}
// Views or Labels, and what's listed then.
export const switchTo = async (to: 'Views' | 'Labels'): Promise<void> => {
  await click(`.Side [data-side=${to.toLowerCase()}]`)
  await until(to, async () => (await list()) === to)
}

export const home = async (): Promise<void> => {
  await driver.get('about:blank')
  await driver.get(NEWTAB)
  await until('the page', () => js("return document.querySelector('.Rail .Group--active') !== null"))
}

export interface Seed {
  views?: string[]
  sparks?: [title: string, path: string, ...labels: string[]][] // path: or a whole address
  labels?: string[]
  checks?: object // offline checks, by URL
  previews?: boolean // each spark has one
  icons?: Record<string, string> // by site
  merge?: boolean // one spark per address, as FireDial comes
  prefs?: object
}

export const SPARKS: NonNullable<Seed['sparks']> = [
  ['Alpha', 'alpha', 'news'],
  ['Beta', 'beta', 'web'],
  ['Gamma', 'gamma', 'news', 'web'],
  ['Delta', 'delta'],
  ['Docs', 'docs', 'wiki'],
  ['Docs', 'docs?from=mail', 'help']
]

// All, with these sparks, views (each shows the label of its name) and labels kept without a spark.
export async function seed({
  views = [],
  sparks = SPARKS,
  labels = [],
  checks = {},
  previews = false,
  icons = {},
  merge = false,
  prefs = {}
}: Seed = {}): Promise<void> {
  await home()
  await restore(driver, until, {
    prefs: { mergeDuplicates: merge, ...prefs },
    checks,
    icons,
    views: views.map((title, id) => ({ id: id + 10, kind: 'normal', title, sort: 'name' })),
    labels,
    sparks: sparks.map(([title, path, ...of], id) => ({
      id,
      title,
      url: path.startsWith('https:') ? path : `${base}/${path}`,
      labels: of,
      ...(previews ? { thumb: ICON } : {})
    }))
  })
  await open('All')
  await until('All', async () => (await openView()) === 'All')
  if ((await list()) !== 'Views') await switchTo('Views') // the last test may have left the labels there
}

// Replaces what's in the field: a click into a name puts the cursor there, selecting nothing.
export async function retype(text: string): Promise<void> {
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await press(text)
}

export async function type(text: string): Promise<void> {
  await retype(text)
  await press(Key.ENTER)
}

// Closes every tab a click opened, once there are this many.
export async function closeTabs(what: string, opened: number): Promise<void> {
  const [current] = await driver.getAllWindowHandles()
  assert.ok(current)
  await until(what, async () => (await driver.getAllWindowHandles()).length === opened + 1)
  for (const handle of (await driver.getAllWindowHandles()).filter((each) => each !== current)) {
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(current)
}

before(async () => {
  await new Promise((resolve) => server.once('listening', resolve))
  const address: string | AddressInfo | null = server.address()
  assert.ok(address !== null && typeof address === 'object')
  base = `http://127.0.0.1:${address.port}`
  driver = startFirefox({
    'extensions.webextOptionalPermissionPrompts': false, // site access granted when asked
    'browser.download.dir': folder,
    'browser.download.folderList': 2,
    'browser.download.useDownloadDir': true,
    'browser.download.alwaysOpenPanel': false
  })
  mouse = mouseOf(driver)
  await installFireDial(driver)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
})

after(async () => {
  await driver.quit()
  server.close()
  rmSync(folder, { recursive: true, force: true })
})

// What the notifications say now.
export async function toasts(): Promise<string> {
  const found: string[] = []
  for (const host of await driver.findElements(By.css('#firedial-toasts > *'))) {
    const root = await host.getShadowRoot()
    found.push(await (await root.findElement(By.css('span'))).getText())
  }
  return found.join()
}
export const told = (text: string): Promise<void> => until(text, async () => (await toasts()).includes(text))
