// Every shortcut in the About dialog, tried in a real Firefox with a throwaway profile. The list
// comes from the dialog itself: a shortcut without a test here fails, and so does a test without
// a shortcut. Run with `npm run e2e`.

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { Button, By, Key } from 'selenium-webdriver'
import type { WebElement } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'
import { installFireDial, NEWTAB, startFirefox, until as untilIn } from './firefox.ts'

const SPARKS = 7

const server = createServer((request, response) => {
  response.setHeader('content-type', 'text/html')
  response.end(`<!doctype html><title>${request.url ?? ''}</title>`)
}).listen(0, '127.0.0.1')

let driver: firefox.Driver
let base = ''

const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
const press = (...keys: string[]): Promise<void> =>
  driver
    .actions()
    .sendKeys(...keys)
    .perform()
const chord = (modifier: string, key: string): Promise<void> => driver.actions().keyDown(modifier).sendKeys(key).keyUp(modifier).perform()
const clickWith = (modifier: string, element: WebElement): Promise<void> => driver.actions().keyDown(modifier).click(element).keyUp(modifier).perform()
const tile = (index: number): Promise<WebElement> => driver.findElement(By.css(`#sparks .Spark[data-id]:nth-child(${index + 1})`))
const sparkCount = (): Promise<number> => js("return document.querySelectorAll('#sparks .Spark[data-id]').length")
const selectedCount = (): Promise<number> => js("return document.querySelectorAll('.Spark--selected').length")
const focusedIndex = (): Promise<number> => js("return [...document.querySelectorAll('#sparks .Spark')].indexOf(document.activeElement)")
const focusSpark = (index: number): Promise<void> => js(`document.querySelectorAll('#sparks .Spark')[${index}].focus()`)
const clickEdit = async (): Promise<void> => {
  await (await driver.findElement(By.id('editToggle'))).click()
}

const until = (what: string, check: () => Promise<boolean>): Promise<void> => untilIn(driver, what, check)
const sparksAre = (count: number): Promise<void> => until(`${count} sparks`, async () => (await sparkCount()) === count)

async function home(): Promise<void> {
  await driver.get(NEWTAB)
  await until('the sparks', async () => (await sparkCount()) > 0)
}

// Runs the click, expects a new tab with the spark's page, and closes it again.
async function expectNewTab(click: () => Promise<void>, index: number): Promise<void> {
  const before = await driver.getAllWindowHandles()
  await click()
  await until('a new tab', async () => (await driver.getAllWindowHandles()).length === before.length + 1)
  const handles = await driver.getAllWindowHandles()
  const opened = handles.find((handle) => !before.includes(handle))
  assert.ok(opened)
  const [current] = before
  assert.ok(current)
  await driver.switchTo().window(opened)
  await until('the page', async () => (await driver.getCurrentUrl()) === `${base}/${index}`)
  await driver.close()
  await driver.switchTo().window(current)
}

// A middle click on a row of the sidebar opens a tab per spark; they're closed again.
async function expectTabs(selector: string, count: number): Promise<void> {
  const [current, ...others] = await driver.getAllWindowHandles()
  assert.ok(current)
  assert.equal(others.length, 0)
  const row = await driver.findElement(By.css(selector))
  await driver.actions().move({ origin: row }).press(Button.MIDDLE).release(Button.MIDDLE).perform()
  await until('a tab per spark', async () => (await driver.getAllWindowHandles()).length === count + 1)
  for (const handle of (await driver.getAllWindowHandles()).filter((handle) => handle !== current)) {
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(current)
}

// / jumps to the search from elsewhere; in the search, where the focus is at first, it's typed.
async function toSearch(): Promise<void> {
  await js('document.activeElement.blur()')
  await press('/')
}

const shortcuts: Record<string, () => Promise<void>> = {
  '/': async () => {
    await toSearch()
    assert.equal(await js('return document.activeElement.id'), 'search')
  },
  Enter: async () => {
    await focusSpark(1)
    await press(Key.ENTER)
    await until('the spark', async () => (await driver.getCurrentUrl()) === `${base}/1`)
    await home()
    await toSearch()
    await press(`${base}/2`)
    await until('the suggestion', () => js("return document.querySelector('.SuggestItem--active') !== null"))
    await press(Key.ENTER)
    await until('the suggested spark', async () => (await driver.getCurrentUrl()) === `${base}/2`)
  },
  Backspace: async () => {
    const chips = (): Promise<number> => js("return document.querySelectorAll('#searchChips .SearchChip').length")
    await toSearch()
    await press('+127', Key.ENTER) // kept as a filter
    await until('the filter', async () => (await chips()) === 1)
    await press(Key.BACK_SPACE)
    await until('the filter gone', async () => (await chips()) === 0)
    await sparksAre(SPARKS)
  },
  'Tab, →': async () => {
    await (await driver.findElement(By.css('.Side [data-side=labels]'))).click()
    await (await driver.findElement(By.id('newGroup'))).click()
    await press('Later', Key.ENTER)
    await until('the label', () => js("return document.querySelector('#groups .Group--active .Name')?.textContent === 'Later'"))
    for (const key of [Key.TAB, Key.ARROW_RIGHT]) {
      await toSearch()
      await press('+la', key)
      assert.equal(await js("return document.querySelector('#search').value"), '+Later')
      assert.equal(await js('return document.activeElement.id'), 'search')
      await press(Key.ESCAPE, Key.ESCAPE)
    }
    await chord(Key.CONTROL, 'z')
    await until('the label gone', () => js("return document.querySelector('#groups .Group:not(.Group--fixed)') === null"))
    await (await driver.findElement(By.css('.Side [data-side=views]'))).click()
  },
  Esc: async () => {
    await toSearch()
    await press(`${base}/2`)
    await sparksAre(1)
    await press(Key.ESCAPE)
    await until('the list closed', () => js("return document.querySelector('#suggest').hidden"))
    await sparksAre(1) // the first Esc closes the list, the filtered sparks stay
    await press(Key.ESCAPE)
    await sparksAre(SPARKS)
    await clickEdit()
    await (await tile(0)).click()
    assert.equal(await selectedCount(), 1)
    await press(Key.ESCAPE)
    assert.equal(await selectedCount(), 0)
    assert.ok(await js("return document.body.classList.contains('editing')"))
    await press(Key.ESCAPE)
    assert.ok(await js("return !document.body.classList.contains('editing')"))
  },
  '← ↑ → ↓': async () => {
    const columns = await js<number>("return getComputedStyle(document.querySelector('#sparks')).gridTemplateColumns.split(' ').length")
    await focusSpark(0)
    await press(Key.ARROW_RIGHT)
    assert.equal(await focusedIndex(), 1)
    await press(Key.ARROW_LEFT)
    assert.equal(await focusedIndex(), 0)
    await press(Key.ARROW_DOWN)
    assert.equal(await focusedIndex(), columns)
    await press(Key.ARROW_UP)
    assert.equal(await focusedIndex(), 0)
  },
  'Ctrl Z': async () => {
    await (await driver.findElement(By.css('#sparks .AddSpark'))).click()
    await press(`${base}/temporary`, Key.ENTER)
    await sparksAre(SPARKS + 1)
    await js('document.activeElement.blur()')
    await chord(Key.CONTROL, 'z') // outside Edit too
    await sparksAre(SPARKS)
  },
  'Ctrl Y, Ctrl Shift Z': async () => {
    await chord(Key.CONTROL, 'y')
    await sparksAre(SPARKS + 1)
    await clickEdit()
    await chord(Key.CONTROL, 'z')
    await sparksAre(SPARKS)
    await driver.actions().keyDown(Key.CONTROL).keyDown(Key.SHIFT).sendKeys('z').keyUp(Key.SHIFT).keyUp(Key.CONTROL).perform()
    await sparksAre(SPARKS + 1)
    await chord(Key.CONTROL, 'z')
    await sparksAre(SPARKS)
  },
  'Ctrl + click, middle click': async () => {
    const element = await tile(3)
    await expectNewTab(() => clickWith(Key.CONTROL, element), 3)
    assert.equal(await selectedCount(), 0)
    const other = await tile(4)
    await expectNewTab(() => driver.actions().move({ origin: other }).press(Button.MIDDLE).release(Button.MIDDLE).perform(), 4)
  },
  F2: async () => {
    await focusSpark(0)
    await press(Key.F2)
    await until('Edit spark', () => js("return document.querySelector('#sparkModal').open"))
    await press(Key.ESCAPE)
    await until('closed', () => js("return !document.querySelector('#sparkModal').open"))
  },
  'Middle click on a view or label': async () => {
    await focusSpark(0)
    await press(Key.F2)
    await until('Edit spark', () => js("return document.querySelector('#sparkModal').open"))
    await (await driver.findElement(By.css('#sparkPick input'))).click()
    await press('tagged', Key.ENTER)
    await (await driver.findElement(By.id('sparkSave'))).click()
    await until('the label', () => js("return document.querySelector('#sparks [data-label=tagged]') !== null"))
    await expectTabs('#entries .Group[data-kind=all]', SPARKS)
    await (await driver.findElement(By.css('.Side [data-side=labels]'))).click()
    await expectTabs('#groups .Group:not(.Group--fixed)', 1)
    await chord(Key.CONTROL, 'z')
    await until('the label gone', () => js("return document.querySelector('#sparks [data-label=tagged]') === null"))
  },
  'Ctrl A': async () => {
    await js('document.activeElement.blur()')
    await chord(Key.CONTROL, 'a')
    assert.equal(await selectedCount(), 0, "normal mode doesn't select")
    await clickEdit()
    await chord(Key.CONTROL, 'a')
    assert.equal(await selectedCount(), SPARKS)
    await press(Key.ESCAPE)
  },
  'Shift + click': async () => {
    await clickEdit()
    await (await tile(1)).click()
    await clickWith(Key.SHIFT, await tile(3))
    assert.equal(await selectedCount(), 3)
    await press(Key.ESCAPE)
  },
  Del: async () => {
    await focusSpark(0)
    await press(Key.DELETE)
    assert.equal(await sparkCount(), SPARKS, "normal mode doesn't remove")
    await clickEdit()
    await (await tile(1)).click()
    await (await tile(2)).click()
    await press(Key.DELETE)
    await sparksAre(SPARKS - 2)
    await chord(Key.CONTROL, 'z')
    await sparksAre(SPARKS)
  },
  // last: it ends in an empty view of its own
  'Ctrl + click, Space': async () => {
    const marked = (): Promise<number> => js("return document.querySelectorAll('.Group--marked').length")
    await clickEdit()
    await clickWith(Key.CONTROL, await tile(1))
    await focusSpark(2)
    await press(' ')
    assert.equal(await selectedCount(), 2)
    await press(Key.ESCAPE)
    // a view and a label of their own to select
    for (const [side, name] of [
      ['views', 'Mine'],
      ['labels', 'Tag']
    ] as const) {
      await (await driver.findElement(By.css(`.Side [data-side=${side}]`))).click()
      await (await driver.findElement(By.id('newGroup'))).click()
      await press(name, Key.ENTER)
      const row = '#groups .Group--active'
      await until(name, () => js('return document.querySelector(arguments[0])?.querySelector(".Name").textContent === arguments[1]', row, name))
      await clickWith(Key.CONTROL, await driver.findElement(By.css(`${row} small`)))
      assert.equal(await marked(), 1, `${name} by click`)
      await js('document.querySelector(arguments[0]).focus()', row)
      await press(' ')
      assert.equal(await marked(), 0, `${name} by Space`)
    }
  }
}

before(async () => {
  await new Promise((resolve) => server.once('listening', resolve))
  const address: string | AddressInfo | null = server.address()
  assert.ok(address !== null && typeof address === 'object')
  base = `http://127.0.0.1:${address.port}`
  driver = startFirefox()
  await installFireDial(driver)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await driver.get(NEWTAB)
  await until('the page', () => js("return document.querySelector('#sparks .AddSpark') !== null"))
  for (let index = 0; index < SPARKS; index++) {
    await (await driver.findElement(By.css('#sparks .AddSpark'))).click()
    await press(`${base}/${index}`, Key.ENTER)
    await sparksAre(index + 1)
  }
})

after(async () => {
  await driver.quit()
  server.close()
})

test('the search box opens a typed address', async () => {
  await home()
  await toSearch()
  await press(base.replace('http://', ''), '/5')
  await until('the Go to item', () => js("return document.querySelector('.SuggestItem--active')?.textContent.startsWith('Go to')"))
  await press(Key.ENTER)
  await until('the page', async () => (await driver.getCurrentUrl()) === `${base}/5`)
})

test('the dialog lists exactly the shortcuts tested here', async () => {
  await home()
  await clickEdit()
  await (await driver.findElement(By.css('[data-action="about"]'))).click()
  await until('the About dialog', () => js('return document.getElementById("aboutModal").open'))
  const documented = await js<string[]>("return [...document.querySelectorAll('.Keys dt')].map((node) => node.textContent.replace(/\\s+/g, ' ').trim())")
  assert.deepEqual([...documented].sort(), Object.keys(shortcuts).sort())
})

for (const [name, run] of Object.entries(shortcuts)) {
  test(`shortcut: ${name}`, async () => {
    await home()
    await run()
  })
}
