// The tour keeps nothing: run on Firefox and Chrome, with the clouds of clouds.ts as the proxy of the
// browser, so they see every request. Only the settings changed in the tour stay.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { By, Key } from 'selenium-webdriver'
import type { WebDriver } from 'selenium-webdriver'
import * as z from 'zod/mini'

import { restore } from './checks.ts'
import { backups, cloud, inSync, resetCloud } from './clouds.ts'

export interface TourSession {
  driver: WebDriver
  newtab: string
  downloads: string
  until: (what: string, check: () => Promise<boolean>) => Promise<void>
}

const Examples = z.object({ sparks: z.array(z.object({ title: z.string(), url: z.string() })) })
const examples = Examples.parse(JSON.parse(readFileSync('src/defaults.json', 'utf8'))).sparks
const ADDED = 'tour-added.example'
const hosts = new Set([...examples.map((spark) => new URL(spark.url).host), ADDED])
const requested = (): string[] => cloud.requests.filter((each) => hosts.has(each.split(/[ /]/)[1] ?? ''))

const Stored = z.record(z.string(), z.unknown())
const Prefs = z.record(z.string(), z.unknown())

function on({ driver, newtab, downloads, until }: TourSession) {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const run = <T>(code: string): Promise<T> => driver.executeAsyncScript<T>(`const done = arguments[0]; ${code}`)
  const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
  const press = (...keys: string[]): Promise<void> =>
    driver
      .actions()
      .sendKeys(...keys)
      .perform()
  const titles = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((node) => node.textContent)")
  const storage = async (): Promise<Record<string, unknown>> => Stored.parse(await run('browser.storage.local.get(null).then(done)'))
  const bookmarks = async (): Promise<string> => JSON.stringify(await run('browser.bookmarks.getTree().then(done)'))
  const files = (): string => JSON.stringify(inSync().map(({ name, content, version }) => [name, version, content]))
  const isShown = (selector: string): Promise<boolean> => js('return document.querySelector(arguments[0])?.checkVisibility() === true', selector)
  const ready = (): Promise<void> => until('the page', () => js("return document.querySelector('.Rail .Row--active') !== null"))
  const open = async (): Promise<void> => {
    await driver.get('about:blank')
    await driver.get(newtab)
    await ready()
  }
  // Until it reads the same many times in a row: the background and sync are done then.
  async function settled<T>(what: string, read: () => Promise<T>): Promise<T> {
    let last = ''
    let same = 0
    let value = await read()
    await until(what, async () => {
      value = await read()
      const next = JSON.stringify(value)
      same = next === last ? same + 1 : 0
      last = next
      return same === 20
    })
    return value
  }
  // Sync's own keys move by themselves whenever a normal tab is looked at.
  const own = async (): Promise<Record<string, unknown>> => Object.fromEntries(Object.entries(await storage()).filter(([key]) => !key.startsWith('sync')))
  const saved = (): string[] => {
    try {
      return readdirSync(downloads)
    } catch {
      return [] // no folder: nothing was ever saved
    }
  }

  async function addSpark(url: string): Promise<void> {
    const before = (await titles()).length
    await driver.findElement(By.css('#sparks .AddSpark')).click()
    await press(url, Key.ENTER)
    await until('the spark', async () => (await titles()).length === before + 1)
  }

  // As its button does: the page's history entry says so, and it reloads. Paused, by a click of the user's, it does nothing itself.
  async function startTour(): Promise<void> {
    await js("history.replaceState({ tour: true }, ''); location.reload()")
    await until('the tour', () => js("return document.body.classList.contains('Touring') && document.querySelector('#sparks .Spark[data-id]') !== null"))
    assert.equal((await titles()).length, examples.length, 'the examples')
    const tourButton = (name: string): Promise<boolean> =>
      js("return [...document.querySelectorAll('.Tour button')].some((each) => each.textContent === arguments[0])", name)
    await until('Pause', () => tourButton('Pause'))
    await driver.findElement(By.xpath("//*[contains(@class, 'Tour')]//button[.='Pause']")).click()
    await until('paused', () => tourButton('Play'))
  }

  // byButton: End tour, not a reload.
  async function leaveTour(byButton: boolean): Promise<void> {
    await js('window.stillHere = true')
    if (byButton) await driver.findElement(By.css('.Tour__end')).click()
    else await driver.navigate().refresh()
    await until('after the tour', () => js("return window.stillHere !== true && document.querySelector('.Rail .Row--active') !== null"))
    assert.equal(await js("return document.body.classList.contains('Touring')"), false)
  }

  // Much of what can be done, on the examples.
  async function touringAbout(): Promise<void> {
    await click('#editToggle')
    // delete two sparks, then undo
    await js("for (const tile of [...document.querySelectorAll('#sparks .Spark[data-id]')].slice(0, 2)) tile.click()")
    await click('#trash')
    await until('deleted', async () => (await titles()).length === examples.length - 2)
    await click('#undo')
    await until('undone', async () => (await titles()).length === examples.length)
    await js("for (const tile of [...document.querySelectorAll('#sparks .Spark[data-id]')].slice(3, 5)) tile.click()")
    await click('#trash')
    await until('deleted again', async () => (await titles()).length === examples.length - 2)
    // rename a view
    await js("const name = document.querySelector('#rows .Row:not(.Row--fixed) .NameInput'); name.focus(); name.select()")
    await press('Renamed in the tour', Key.ENTER)
    await until('renamed', () =>
      js(
        "return [...document.querySelectorAll('#rows .Name')].some((node) => node.textContent === 'Renamed in the tour' || node.value === 'Renamed in the tour')"
      )
    )
    // open views, and scroll the list of labels
    await js("for (const row of [...document.querySelectorAll('#rows .Row:not(.Row--fixed)')].slice(1, 4)) row.querySelector('.Name').click()")
    await click('.Side [data-side=labels]')
    await until('the labels', () => js("return document.querySelector('.Side [data-side=labels]').getAttribute('aria-pressed') === 'true'"))
    await js("const rows = document.querySelector('#rows'); rows.scrollTop = rows.scrollHeight")
    await click('.Side [data-side=views]')
    await js("document.querySelector('.Rail .Row .Name').click()")
    // two sparks of one URL, then Merge: with sparks of the user's own it would save a backup first
    await click('[data-setting=duplicates] > [data-value=allow]')
    await until('duplicates allowed', () =>
      js("return document.querySelector('[data-setting=duplicates] > [data-value=allow]').getAttribute('aria-pressed') === 'true'")
    )
    const before = (await titles()).length
    await addSpark(`https://${ADDED}/one`)
    await addSpark(`https://${ADDED}/one`)
    await click('[data-setting=duplicates] > [data-value=merge]')
    await until('the question', () => isShown('dialog[open]'))
    await click('dialog[open] input[type=checkbox]')
    await click('dialog[open] .Button--primary')
    await until('merged', async () => (await titles()).length < before + 2) // the examples may have some too
    for (const setting of ['theme] > [data-value=dark', 'color] > [data-value=ocean', 'counts] > [data-value=off', 'previews] > [data-value=icon'])
      await click(`[data-setting=${setting}]`)
    await until('the settings', () =>
      js("return document.querySelector('[data-setting=previews] > [data-value=icon]').getAttribute('aria-pressed') === 'true'")
    )
  }

  return { js, run, click, press, titles, storage, own, bookmarks, files, isShown, ready, open, settled, saved, addSpark, startTour, leaveTour, touringAbout }
}

const CHANGED = { theme: 'dark', color: 'ocean', showCounts: false, showIcons: true }
// Kept in the tab, what the tour changes is in storage only once the page after it has drawn.
const changedKeys = new Set(['prefs', 'rev', 'history', 'bookmarkBase', 'syncedRev'])
const rest = (stored: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(stored).filter(([key]) => !changedKeys.has(key) && !key.startsWith('step:')))

// With sparks of the user's own, two of them duplicates left apart, sync on and site access.
export async function checkTour(session: TourSession): Promise<void> {
  const { driver, until } = session
  const page = on(session)
  resetCloud()
  await page.open()
  await restore(driver, until, {
    prefs: { mergeDuplicates: false, color: 'rose' },
    views: [{ id: 10, kind: 'normal', title: 'Mine', sort: 'name' }],
    sparks: [
      { id: 0, title: 'Alpha', url: 'https://own.example/a', labels: ['Mine'] },
      { id: 1, title: 'Beta', url: 'https://own.example/a', labels: [] }
    ]
  })
  const tab = await driver.getWindowHandle()
  await driver.switchTo().newWindow('tab')
  await page.open()
  const other = await driver.getWindowHandle()
  await driver.switchTo().window(tab)
  // a real click: the browser asks for access only then
  await page.click('#editToggle')
  const start = await driver.findElement(By.css('#syncOff [data-cloud=google-drive]'))
  await page.js('arguments[0].scrollIntoView({ block: "center" })', start)
  await start.click()
  await until('synced', () => page.js("return document.querySelector('#syncStatus').textContent === 'Synced just now'"))
  await page.click('#editToggle')
  await until('the bookmarks', async () => (await page.bookmarks()).includes('Beta'))
  await page.settled('quiet storage', page.own)
  await page.settled('a quiet cloud', () => Promise.resolve(page.files()))

  const [stored, marks, inCloud] = [await page.own(), await page.bookmarks(), page.files()]
  await page.startTour()
  await page.touringAbout()
  assert.deepEqual(await page.own(), stored, 'storage.local as before')
  assert.equal(await page.bookmarks(), marks, 'the bookmarks as before')
  assert.equal(page.files(), inCloud, 'the cloud as before')

  // The other tab is as ever, and what's added there is here after the tour.
  await driver.switchTo().window(other)
  assert.deepEqual((await page.titles()).toSorted(), ['Alpha', 'Beta'])
  await page.addSpark('https://own.example/later')
  await until('its bookmark', async () => (await page.bookmarks()).includes('own.example/later'))
  const meanwhile = await page.settled('quiet storage', page.own)
  await driver.switchTo().window(tab)
  await page.click('[data-setting=theme] > [data-value=light]')
  await page.click('[data-setting=theme] > [data-value=dark]')
  assert.ok(!(await page.titles()).includes('own.example'), 'the tour takes nothing from other tabs')
  assert.deepEqual(await page.own(), meanwhile, 'nothing written over what the other tab did')
  assert.deepEqual(page.saved(), [], 'no file was downloaded')
  assert.deepEqual(backups(), [], 'no backup in the cloud')
  assert.deepEqual(requested(), [], 'no request to an example’s site')

  await page.leaveTour(true)
  await until('the own sparks', async () => (await page.titles()).length === 3)
  const after = await page.settled('quiet storage', page.own)
  assert.deepEqual(rest(after), rest(meanwhile), 'sparks, views and labels as before')
  // Labels stay as the user had them, though the tour shows them colorful; Merge, with duplicates here, too.
  assert.deepEqual(Prefs.parse(after['prefs']), { ...Prefs.parse(meanwhile['prefs']), ...CHANGED })
  assert.deepEqual(page.saved(), [])

  // Undo takes the settings back, and leads to no example.
  await page.click('#editToggle')
  await page.click('#undo')
  await until('the settings undone', async () => Prefs.parse((await page.storage())['prefs'])['color'] === 'rose')
  assert.equal((await page.titles()).length, 3)
  assert.equal(await page.js("return document.querySelector('#undo').disabled && !document.querySelector('#redo').disabled"), false)

  // Back leads to what the tour's views left in the tab's history.
  await page.js("window.stillHere = true; window.addEventListener('popstate', () => { window.popped = true }); history.back()")
  await until('Back', () => page.js("return (window.popped === true || window.stillHere !== true) && document.querySelector('.Rail .Row--active') !== null"))
  assert.equal(await page.js("return document.querySelector('#bootError').hidden && !document.body.classList.contains('Touring')"), true)
  await until('the own sparks', async () => (await page.titles()).length === 3)

  // The clouds see this browser's requests: a site added now is asked.
  await page.open()
  await page.addSpark(examples[0]?.url ?? '')
  await until('the site asked', () => Promise.resolve(requested().length > 0))
  await driver.switchTo().window(other)
  await driver.close()
  await driver.switchTo().window(tab)
}

// A fresh install: empty, with the welcome.
export async function checkTourOnEmpty(session: TourSession): Promise<void> {
  const { driver, newtab, until } = session
  const page = on(session)
  resetCloud()
  const welcomed = (): Promise<void> => until('the welcome', () => page.isShown('#welcomeModal'))
  await driver.get(newtab)
  await page.ready()
  await welcomed()
  const marks = await page.settled('the bookmarks', page.bookmarks)
  const nothing = async (): Promise<void> => {
    await welcomed()
    assert.deepEqual(await page.titles(), [])
    assert.deepEqual((await page.storage())['sparks'], [])
    assert.equal(await page.bookmarks(), marks, 'the bookmarks as before')
  }

  // left by a reload, then by End tour
  for (const byButton of [false, true]) {
    const before = await page.settled('quiet storage', page.storage)
    await page.startTour()
    await page.touringAbout()
    assert.deepEqual(await page.storage(), before, 'storage.local as before')
    await page.leaveTour(byButton)
    await nothing()
    const after = await page.settled('quiet storage', page.storage)
    assert.deepEqual(rest(after), rest(before))
    assert.deepEqual(Prefs.parse(after['prefs']), { ...Prefs.parse(before['prefs']), ...CHANGED })
    // Undo, if there is a step, takes back settings only.
    await page.js("document.querySelector('#undo').click()")
    await page.settled('quiet storage', page.storage)
    assert.deepEqual(await page.titles(), [])
    assert.deepEqual((await page.storage())['sparks'], [])
  }

  // A spark added in another tab during the tour is there after it, and no welcome comes.
  await page.open()
  await welcomed()
  await page.startTour()
  const tab = await driver.getWindowHandle()
  await driver.switchTo().newWindow('tab')
  await driver.get(newtab)
  await page.ready()
  await welcomed()
  // the welcome's own tab stays out: the spark comes as the background writes one
  await page.run(`browser.storage.local.get(['sparks', 'rev', 'nextIds']).then(({ sparks, rev, nextIds }) => browser.storage.local.set({
    sparks: [...sparks, { id: nextIds.spark, title: 'Elsewhere', url: 'https://own.example/', labels: [], thumb: null }],
    nextIds: { ...nextIds, spark: nextIds.spark + 1 }, rev: rev + 1 })).then(() => done())`)
  await until('the spark there', async () => (await page.titles()).includes('Elsewhere'))
  await driver.close()
  await driver.switchTo().window(tab)
  await page.leaveTour(true)
  await until('the spark', async () => (await page.titles()).join() === 'Elsewhere')
  assert.equal(await page.isShown('#welcomeModal'), false)
  assert.deepEqual(page.saved(), [])
  assert.deepEqual(requested(), [])
}
