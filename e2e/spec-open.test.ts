// The rules of spec/open.md. No real website is reached: everything but the local server goes to a
// proxy that isn't there, and a search is read off the URL the tab went to.

import assert from 'node:assert/strict'
import { beforeEach } from 'node:test'
import { Button, By, Key } from 'selenium-webdriver'
import type { WebElement } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'
import { restore } from './checks.ts'
import { NEWTAB } from './firefox.ts'
import { NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, press, row, tile, until } from './seeded.ts'

// Where the tab went in the last step, if it left FireDial.
let went = ''
let typed = ''

const element = (code: string): Promise<WebElement> => js(`return ${code}`)
const handles = (): Promise<string[]> => driver.getAllWindowHandles()

// Does it, waits for anything to come of it, and brings the tab back to FireDial.
async function act(run: () => Promise<unknown>): Promise<void> {
  went = ''
  await run()
  await until('something to happen', async () => {
    if (![NEWTAB, 'about:blank'].includes(await driver.getCurrentUrl()) || (await handles()).length > 1) return true
    return (await page.toasts()) !== '' || js("return document.querySelector('dialog[open], .Spark--selected') !== null")
  })
  const url = await driver.getCurrentUrl()
  if (url === NEWTAB) return
  went = url
  // the error page of a site, as there's no net here, may come up only on the way back: then once more
  await page.home().catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith('Reached error page')) return page.home()
    throw error
  })
}

const middle = async (code: string): Promise<void> => {
  const at = await element(code)
  await driver.actions().move({ origin: at }).press(Button.MIDDLE).release(Button.MIDDLE).perform()
}
const clickOn = async (selector: string): Promise<void> => {
  const at = await driver.findElement(By.css(selector))
  await driver.actions().move({ origin: at }).click().perform()
}

// The paths of the tabs that opened, in order of the alphabet; they're closed again.
async function newTabs(count: number): Promise<string[]> {
  const current = await driver.getWindowHandle()
  await until(`${count} new tabs`, async () => (await handles()).length === count + 1).catch(async () => {
    assert.equal((await handles()).length - 1, count, 'new tabs')
  })
  const paths: string[] = []
  for (const handle of (await handles()).filter((each) => each !== current)) {
    await driver.switchTo().window(handle)
    await until('the page', async () => (await driver.getCurrentUrl()).startsWith('http'))
    paths.push((await driver.getCurrentUrl()).replace(`${page.base}/`, ''))
    await driver.close()
  }
  await driver.switchTo().window(current)
  return paths.toSorted()
}

async function closeOthers(): Promise<void> {
  const [first = '', ...others] = await handles()
  for (const handle of others) {
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(first)
}

// What a paste gives, in the search.
async function pasted(): Promise<string> {
  await js("document.querySelector('#search').focus()")
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').sendKeys('v').keyUp(Key.CONTROL).perform()
  return js("return document.querySelector('#search').value")
}

async function searchedInNewTab(engine: string, terms: string): Promise<void> {
  const current = await driver.getWindowHandle()
  await until('a new tab', async () => (await handles()).length === 2)
  assert.equal(await js('return document.visibilityState'), 'visible', 'the new tab is in the background')
  await driver.switchTo().window((await handles()).find((each) => each !== current) ?? '')
  await until('the page', async () => (await driver.getCurrentUrl()).startsWith('http'))
  const url = await driver.getCurrentUrl()
  await driver.close()
  await driver.switchTo().window(current)
  await searched(engine, terms, url)
}

async function searched(engine: string, terms: string, at = went): Promise<void> {
  const url = new URL(at)
  assert.ok(url.hostname.includes(engine), `${engine} in ${at}`)
  assert.ok([...url.searchParams.values()].includes(terms), `${terms} in ${at}`)
}

const defaultEngine = async (): Promise<string> => {
  const name = await driver.executeAsyncScript<string>(
    'const done = arguments[0]; browser.search.get().then((all) => done(all.find((each) => each.isDefault).name))'
  )
  return name.split(' ')[0]?.toLowerCase() ?? ''
}
let standard = ''

// Once, and after the browser is there: a before() of this file would run beside the one that starts it.
async function cutOff(): Promise<void> {
  if (standard) return
  await driver.setContext(firefox.Context.CHROME)
  await driver.executeScript(`
    const set = Services.prefs
    for (const kind of ['http', 'ssl']) {
      set.setStringPref('network.proxy.' + kind, '127.0.0.1')
      set.setIntPref('network.proxy.' + kind + '_port', 1)
    }
    set.setBoolPref('network.proxy.failover_direct', false)
    set.setIntPref('network.proxy.type', 1)`)
  await driver.setContext(firefox.Context.CONTENT)
  await page.home()
  standard = await defaultEngine()
}

beforeEach(async () => {
  if (standard) await closeOthers()
  await cutOff()
})

const KEYS: Readonly<Record<string, string>> = { Down: Key.ARROW_DOWN, Up: Key.ARROW_UP, Left: Key.ARROW_LEFT, Right: Key.ARROW_RIGHT }

runRules('open.md', {
  given: [
    [
      `a view of ${NAME} sparks`,
      async (count = '') => {
        const sparks = Array.from({ length: Number(count) }, (_, at): [string, string, string] => [`S${at + 1}`, `s${at + 1}`, 'many'])
        await page.seed({ sparks, views: ['many'] })
      }
    ],
    [
      `(\`[^\`]*\`(?: and \`[^\`]*\`)*) (?:has|have) the URL ${NAME}`,
      // by a backup: seed() knows https and paths of the local server only
      async (names = '', url = '') => {
        const of: Readonly<Record<string, string[]>> = { Alpha: ['news'], Beta: ['web'], Gamma: ['news', 'web'], Delta: [], Epsilon: ['extra'] }
        await restore(driver, until, {
          prefs: { mergeDuplicates: false },
          views: ['news', 'web', 'extra'].map((title, id) => ({ id: id + 10, kind: 'normal', title, sort: 'name' })),
          sparks: Object.entries(of).map(([title, labels], id) => ({
            id,
            title,
            url: namesIn(names).includes(title) ? url : `${page.base}/${title.toLowerCase()}`,
            labels
          }))
        })
        await page.open('All')
        await is('the sparks', async () => (await page.tiles()).length, Object.keys(of).length)
      }
    ],
    // copied by hand: a page's script may not write the clipboard unasked
    [
      `the clipboard holds ${NAME}`,
      async (text = '') => {
        await (await driver.findElement(By.id('search'))).click()
        await press(text)
        await driver.actions().keyDown(Key.CONTROL).sendKeys('a').sendKeys('c').keyUp(Key.CONTROL).perform()
        await press(Key.BACK_SPACE)
      }
    ]
  ],
  do: [
    [`click the spark ${NAME}`, (name = '') => act(async () => (await element(tile(name))).click())],
    [`press Enter on the spark ${NAME}`, (name = '') => act(async () => (await element(tile(name))).sendKeys(Key.ENTER))],
    [
      `Ctrl\\+click the spark ${NAME}`,
      (name = '') =>
        act(async () =>
          driver
            .actions()
            .keyDown(Key.CONTROL)
            .click(await element(tile(name)))
            .keyUp(Key.CONTROL)
            .perform()
        )
    ],
    [`middle click the spark ${NAME}`, (name = '') => act(() => middle(tile(name)))],
    [`middle click the (?:view|label) ${NAME}`, (name = '') => act(() => middle(row(name)))],
    ['press Ctrl\\+A', () => driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()],
    [
      `type the URL of ${NAME}`,
      async (path = '') => {
        typed = `${page.base}/${path}`
        await (await driver.findElement(By.id('search'))).click()
        await press(typed)
      }
    ],
    ['click the web suggestion', () => act(() => clickOn('.SuggestItem:last-child'))],
    [
      'Ctrl\\+click the web suggestion',
      () =>
        act(async () => {
          await driver.actions().keyDown(Key.CONTROL).perform()
          await clickOn('.SuggestItem:last-child')
          await driver.actions().keyUp(Key.CONTROL).perform()
        })
    ],
    ['take it with Ctrl\\+Enter', () => act(() => driver.actions().keyDown(Key.CONTROL).sendKeys(Key.ENTER).keyUp(Key.CONTROL).perform())],
    ['click Go to', () => act(() => clickOn('.SuggestItem[data-url]'))],
    [
      'press (Down|Up|Left|Right)',
      async (key = '') => {
        await press(KEYS[key] ?? '')
      }
    ],
    // / jumps to the search from elsewhere, and the search has the focus from the start
    [
      `press ${NAME}`,
      async (key = '') => {
        if (key === '/') await js("if (document.activeElement.id === 'search') document.activeElement.blur()")
        await press(key)
      }
    ],
    // Enter in the search: the tab may leave.
    [
      'take it with Enter',
      async () => {
        const item = await js<string>("return document.querySelector('.SuggestItem--active')?.textContent ?? ''")
        assert.notEqual(item, '', 'a suggestion is lit')
        await act(() => press(Key.ENTER))
      }
    ],
    [
      `type in the search ${NAME}`,
      async (text = '') => {
        await (await driver.findElement(By.id('search'))).click()
        await press(text)
      }
    ]
  ],
  then: [
    [`this tab goes to ${NAME}`, async (path = '') => assert.equal(went, `${page.base}/${path}`)],
    [`this tab goes to the URL ${NAME}`, async (url = '') => assert.equal(went, url)],
    [
      `offered first are ${NAMES}`,
      (names = '') =>
        is(
          'the first suggestions',
          async () =>
            (await js<string[]>("return [...document.querySelectorAll('.SuggestItem span')].map((name) => name.textContent)")).slice(0, namesIn(names).length),
          namesIn(names)
        )
    ],
    ['FireDial stays', async () => assert.equal(went, '')],
    ['no new tab', async () => assert.equal((await handles()).length, 1, 'new tabs')],
    [`new tabs open on ${NAMES}`, async (paths = '') => assert.deepEqual(await newTabs(namesIn(paths).length), namesIn(paths))],
    [`${NAME} new tabs open`, async (count = '') => assert.equal((await newTabs(Number(count))).length, Number(count))],
    [
      `copied is ${NAME}`,
      async (url = '') => {
        await page.told('URL copied')
        await is('what a paste gives', pasted, url)
      }
    ],
    [
      `the clipboard still holds ${NAME}`,
      async (text = '') => {
        await is('what a paste gives', pasted, text)
      }
    ],
    ['the default engine searches for `([^`]*)`', (terms = '') => searched(standard, terms)],
    ['in a new tab the default engine searches for `([^`]*)`', (terms = '') => searchedInNewTab(standard, terms)],
    [`the search says ${NAME}`, (text = '') => is('the search', () => js("return document.querySelector('#search').value"), text)],
    ['the search is empty', () => is('the search', () => js("return document.querySelector('#search').value"), '')],
    [`${NAME} searches for ${NAME}`, searched],
    [`the focus is on the spark ${NAME}`, (name = '') => is('the focus', () => js("return document.activeElement.querySelector('.Title')?.textContent"), name)],
    ['the focus is on the search', () => is('the focus', () => js('return document.activeElement.id'), 'search')]
  ]
})
