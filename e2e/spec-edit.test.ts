// The rules of spec/edit.md.

import assert from 'node:assert/strict'
import { By, Key } from 'selenium-webdriver'
import { armedButtons, tallyText } from './checks.ts'
import { NEWTAB } from './firefox.ts'
import { inDialog, NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, mouse, press, tile, until } from './seeded.ts'

const BUTTONS: Readonly<Record<string, string>> = {
  trash: 'Delete',
  merge: 'Merge',
  labelBulk: 'Edit labels',
  previewBulk: 'Previews',
  removeFromView: 'Remove'
}
const armed = async (): Promise<string[]> => (await armedButtons(driver)).map((id) => BUTTONS[id] ?? id)

const idOf = (button: string): string => Object.keys(BUTTONS).find((id) => BUTTONS[id] === button) ?? button
const DIMMED =
  "return [...document.querySelectorAll('#groups .Group.Doomed .Name')].filter((name) => getComputedStyle(name.closest('.Group')).opacity < 1).map((name) => name.textContent)"

const spark = (name: string, key?: string): Promise<void> => mouse.click(['#sparks .Spark', name], key ? { key } : {})
const search = (): Promise<string> => js("return document.querySelector('#search').value")
const isEditing = (): Promise<boolean> => js("return document.querySelector('#editToggle').getAttribute('aria-pressed') === 'true'")
const TRASH = "document.querySelector('#trash')"
const undoShows = (): Promise<boolean> => page.visible('#history')

// Outside Edit a click leaves the page: where to is kept, and FireDial is loaded again.
let opened = ''
async function clickSpark(name: string): Promise<void> {
  const leaves = !(await isEditing())
  await spark(name)
  if (!leaves) return
  await until('the page left', async () => (await driver.getCurrentUrl()).startsWith(page.base))
  opened = await driver.getCurrentUrl()
  await page.home()
}

// The URL of the one tab that opened; it's closed again.
async function newTab(): Promise<string> {
  const current = await driver.getWindowHandle()
  await until('a new tab', async () => (await driver.getAllWindowHandles()).length === 2)
  const [other = ''] = (await driver.getAllWindowHandles()).filter((each) => each !== current)
  await driver.switchTo().window(other)
  await until('its page', async () => (await driver.getCurrentUrl()).startsWith(page.base))
  const url = await driver.getCurrentUrl()
  await driver.close()
  await driver.switchTo().window(current)
  return url
}

// In Edit view, from the menu of the view.
async function alsoFilters(name: string, text: string): Promise<void> {
  await driver
    .actions()
    .contextClick(await js<never>(`return ${page.row(name)}`))
    .perform()
  await until('Edit view in the menu', () =>
    js(
      `const item = [...document.querySelectorAll('.ContextMenu__item')].find((each) => each.textContent.trim() === 'Edit view')
      item?.click()
      return item !== undefined`
    )
  )
  await until('Edit view', () => js(`return ${inDialog}?.id === 'ruleModal'`))
  await driver.findElement(By.css('#ruleText')).click()
  await press(text, Key.ENTER)
  await page.click('#ruleModal .Button--primary')
  await until('saved', () => js(`return ${inDialog} === null`))
}

// Each button of the row in sight: its place and size, its words and its icon.
const buttonLooks = (): Promise<string[]> =>
  js(
    `return [...document.querySelectorAll('#barStart .BarButton')].filter((each) => each.checkVisibility()).map((each) => {
      const { left, top, width, height } = each.getBoundingClientRect()
      return [left, top, width, height, each.textContent.trim(), each.querySelector('use')?.getAttribute('href')].join(' ')
    })`
  )
let noted: string[] = []
// A URL that long in all.
const urlOf = (length: string): string => 'https://a.example/'.padEnd(Number(length), 'x')

runRules('edit.md', {
  given: [
    // the list shown is kept from the rule before
    ['the views are listed', () => page.switchTo('Views')],
    [`${NAME} also filters ${NAME}`, (name = '', text = '') => alsoFilters(name, text)]
  ],
  do: [
    [
      'add a spark with a URL of (\\d+) characters',
      async (length = '') => {
        await page.click('#sparks .AddSpark')
        await until('the field', () => js("return document.activeElement?.matches('#sparks .AddSpark input') === true"))
        await press(urlOf(length), Key.ENTER)
      }
    ],
    [
      'type a URL of (\\d+) characters',
      async (length = '') => {
        await driver.findElement(By.css('#sparkModal [name=url]')).click()
        await page.retype(urlOf(length))
      }
    ],
    [`click the spark ${NAME}`, (name = '') => clickSpark(name)],
    [
      `Ctrl-click the spark ${NAME}`,
      async (name = '') => {
        await spark(name, Key.CONTROL)
        await until('a new tab', async () => (await driver.getAllWindowHandles()).length === 2)
      }
    ],
    [`Ctrl-click the label ${NAME}`, (name = '') => page.open(name, Key.CONTROL)],
    [`click the label ${NAME}`, (name = '') => page.open(name)],
    [`Shift-click the spark ${NAME}`, (name = '') => spark(name, Key.SHIFT)],
    [`click the view ${NAME}`, (name = '') => page.open(name)],
    [`Ctrl-click the view ${NAME}`, (name = '') => page.open(name, Key.CONTROL)],
    [`Shift-click the (?:view|label) ${NAME}`, (name = '') => page.open(name, Key.SHIFT)],
    [`drag the spark ${NAME} onto Delete`, (name = '') => page.drag(tile(name), TRASH)],
    [`drag the view ${NAME} onto Delete`, (name = '') => page.drag(page.row(name), TRASH)],
    [
      `press Space on the spark ${NAME}`,
      async (name = '') => {
        await js(`${tile(name)}.focus()`)
        await press(Key.SPACE)
      }
    ],
    [`click the pencil of ${NAME}`, (name = '') => js(`${tile(name)}.querySelector('.EditSpark').click()`)],
    [
      'click the notification',
      async () => {
        await until('a notification', async () => (await page.toasts()) !== '')
        const root = await (await driver.findElement(By.css('#firedial-toasts > *'))).getShadowRoot()
        await (await root.findElement(By.css('span'))).click()
      }
    ],
    ['press Ctrl\\+([ZY])', (key = '') => driver.actions().keyDown(Key.CONTROL).sendKeys(key.toLowerCase()).keyUp(Key.CONTROL).perform()],
    [
      `search ${NAME}`,
      async (text = '') => {
        await js("document.querySelector('#search').focus()")
        await press(text)
      }
    ],
    [
      `name the spark ${NAME}`,
      async (name = '') => {
        await driver.findElement(By.css('#sparkModal input[name=title]')).click()
        await page.retype(name)
      }
    ],
    [
      'give the spark a name of (\\d+) characters',
      async (length = '') => {
        await driver.findElement(By.css('#sparkModal input[name=title]')).click()
        await page.retype('x'.repeat(Number(length)))
      }
    ],
    [`see ${NAME}`, (text = '') => is('beside Undo', () => tallyText(driver), text)],
    [
      `point at ${NAME}`,
      async (name = '') =>
        driver
          .actions()
          .move({ origin: await driver.findElement(By.id(idOf(name))) })
          .perform()
    ],
    // a key held down: the events after the first one say so
    ['Del repeats', () => js("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', repeat: true, bubbles: true }))")],
    [
      'note the buttons at the bottom',
      async () => {
        noted = await buttonLooks()
      }
    ],
    ['leave the search field', () => js("document.querySelector('#search').blur()")],
    [`focus the chip ${NAME}`, (name = '') => js(`document.querySelector('#searchChips .SearchChip[data-word="${name}"]').focus()`)]
  ],
  then: [
    [
      `it says ${NAME}`,
      (text = '') =>
        until(text, () =>
          js('return [...document.querySelectorAll(".Field__error")].some((each) => each.checkVisibility() && each.textContent.trim() === arguments[0])', text)
        )
    ],
    [
      'no URL is stored over or near the limit',
      async () => {
        const stored = await page.stored<{ url: string }[]>('sparks')
        assert.deepEqual(
          stored.filter(({ url }) => url.length > 1000),
          []
        )
      }
    ],
    ['Edit is (on|off)', (state = '') => is('Edit', isEditing, state === 'on')],
    [`the button reads ${NAME}`, (text = '') => is('the button', () => js("return document.querySelector('#editToggle span').textContent"), text)],
    [`the page ${NAME} opens`, (path = '') => is('the page opened', () => Promise.resolve(opened), `${page.base}/${path}`)],
    [`armed are ${NAMES}`, (names = '') => is('the armed buttons', armed, namesIn(names))],
    [`${NAME} is armed`, (name = '') => until(`${name} armed`, async () => (await armed()).includes(name))],
    [`${NAME} is not armed`, (name = '') => until(`${name} not armed`, async () => !(await armed()).includes(name))],
    [`dimmed are ${NAMES}`, (names = '') => is('the dimmed rows', () => js(DIMMED), namesIn(names))],
    [`a spark is called ${NAME}`, (name = '') => until(`the spark ${name}`, async () => (await page.tiles()).includes(name))],
    ['the buttons at the bottom are as noted', () => is('the buttons at the bottom', buttonLooks, noted)],
    [
      `${NAME} has no "!"`,
      (name = '') =>
        is(`a "!" on ${name}`, () => js(`return document.getElementById(arguments[0]).querySelector('use[href="#i-alert"]') !== null`, idOf(name)), false)
    ],
    ['the Undo block shows', () => is('the Undo block', undoShows, true)],
    ['the Undo block is hidden', () => is('the Undo block', undoShows, false)],
    ['the list is closed', () => is('the list below the search', () => page.visible('#suggest'), false)],
    ['FireDial stays', () => is('the tab of FireDial', () => driver.getCurrentUrl(), NEWTAB)],
    [`new tabs open on ${NAME}`, async (path = '') => assert.equal(await newTab(), `${page.base}/${path}`)],
    [
      `the chips are ${NAMES}`,
      (names = '') =>
        is('the chips', () => js("return [...document.querySelectorAll('#searchChips .SearchChip')].map((chip) => chip.dataset.word)"), namesIn(names))
    ],
    [`the search is ${NAME}`, (text = '') => is('the search', search, text)],
    ['the search is empty', () => is('the search', search, '')]
  ]
})
