// The rules of spec/menus.md.

import assert from 'node:assert/strict'
import { By, Key } from 'selenium-webdriver'
import { inDialog, NAME, NAMES, namesIn, runRules, show } from './rules.ts'
import * as page from './seeded.ts'
import { base, driver, is, js, press, row, tile, until } from './seeded.ts'

const rightClick = async (element: string): Promise<void> => {
  await driver
    .actions()
    .contextClick(await js<never>(`return ${element}`))
    .perform()
  await until('the menu', () => page.visible('.ContextMenu'))
}

// With the mouse, as the user does.
async function pick(name: string): Promise<void> {
  for (const item of await driver.findElements(By.css('.ContextMenu__item'))) if ((await item.getText()).trim() === name) return item.click()
  assert.fail(`no ${name} in the menu`)
}

// A view or a label shown as a tile, as in the search.
const viewTile = (kind: string, name: string): string => `document.querySelector('#sparks .ViewTile[aria-label="${name}, ${kind}"]')`

const entries = (): Promise<string[]> =>
  js("return [...document.querySelectorAll('.ContextMenu__item')].map((item) => item.textContent.trim() + (item.disabled ? ' (off)' : ''))")

// All that is stored and could be changed by a yes.
const snapshot = async (): Promise<string> => {
  const found: unknown[] = []
  for (const key of ['sparks', 'views', 'labels', 'prefs']) found.push(await page.stored<unknown>(key))
  return JSON.stringify(found)
}
let before = ''
// How the last question was asked, to ask it once more.
let askAgain: () => Promise<void> = () => Promise.resolve()

const questionOpen = (): Promise<boolean> => js(`return ${inDialog} !== null`)
const button = (): Promise<{ text: string; warns: boolean; box: boolean }> =>
  js(
    `const dialog = ${inDialog}
    const found = [...dialog.querySelectorAll('.Modal__actions button')].filter((each) => !each.matches('[data-close]') && each.checkVisibility()).at(-1)
    return {
      text: found.textContent.trim(),
      warns: found.querySelector('use[href="#i-alert"]')?.closest('svg').checkVisibility() === true,
      box: dialog.querySelector('input[type=checkbox]')?.checkVisibility() === true
    }`
  )
const closed = (): Promise<void> => until('the question closed', async () => !(await questionOpen()))
const cancel = async (): Promise<void> => {
  await driver.findElement(By.css('dialog[open] .Modal__actions [data-close]')).click()
  await closed()
}

async function asked(warns: boolean, text: string): Promise<void> {
  await until('a question', questionOpen)
  assert.deepEqual(await button(), { text, warns, box: warns })
}

// The buttons of the settings, and Merge of Duplicates.
const control = (name: string): string =>
  name === 'Merge'
    ? `document.querySelector('[data-setting=duplicates] [data-value=merge]')`
    : `[...document.querySelectorAll('button')].find((each) => each.textContent.trim() === ${JSON.stringify(name)} && each.closest('.Section') !== null)`

async function useControl(name: string): Promise<void> {
  before = await snapshot()
  askAgain = async () => {
    await driver.findElement(By.js(`return ${control(name)}`)).click()
  }
  await askAgain()
}

runRules('menus.md', {
  given: [
    [
      'two sparks share a URL',
      () =>
        page.seed({
          sparks: [
            ['One', 'same'],
            ['Two', 'same']
          ]
        })
    ],
    // shows what only sync shows; the question is the same without an account
    ['sync looks on', () => js("document.querySelector('#syncOn').hidden = false")],
    [
      `15 sparks have the label ${NAME}`,
      (label = '') => page.seed({ views: [label], sparks: Array.from({ length: 15 }, (_, at) => [`S${at}`, `s${at}`, label]) })
    ]
  ],
  do: [
    [
      `mark the (view|label) tile ${NAME}`,
      async (kind = '', name = '') => {
        await until(`the tile ${name}`, () => js(`return ${viewTile(kind, name)} !== null`))
        await js(`${viewTile(kind, name)}.click()`)
      }
    ],
    [`right-click the (view|label) tile ${NAME}`, (kind = '', name = '') => rightClick(viewTile(kind, name))],
    [`right-click the spark ${NAME}`, (name = '') => rightClick(tile(name))],
    [
      `right-click the (?:view|label) ${NAME}`,
      async (name = '') => {
        await rightClick(row(name))
      }
    ],
    [
      `pick ${NAME}`,
      async (name = '') => {
        before = await snapshot()
        const open = await js<string>("return document.querySelector('.Rail .Group--active .Name')?.textContent ?? ''")
        askAgain = async () => {
          await show(open)
          await rightClick(row(open))
          await pick(name)
        }
        await pick(name)
      }
    ],
    [
      `give the label ${NAME}`,
      async (label = '') => {
        await until('Edit labels', () => page.visible('#labelModal[open]'))
        await driver.findElement(By.css('#labelPickText')).click()
        await press(label, Key.ENTER)
        await driver.findElement(By.css('#labelSave')).click()
        await closed()
      }
    ],
    [
      `name it ${NAME}`,
      async (name = '') => {
        await until('the name field', () => js("return document.activeElement?.matches('.NameInput') === true"))
        await page.type(name)
      }
    ],
    ['click Cancel in the question', cancel],
    [`use the control ${NAME}`, (name = '') => useControl(name)],
    ['right-click the page', () => rightClick("document.querySelector('#main')")],
    [
      `search ${NAME}`,
      async (text = '') => {
        await driver.findElement(By.css('#search')).click()
        await press(text, Key.ENTER)
      }
    ],
    // the sidebar's + is called Add view too
    [
      'add a view from the search',
      async () => {
        await until('Add view', () => js("return document.querySelector('#viewFilter').textContent === 'Add view'"))
        await page.click('#viewFilter')
      }
    ]
  ],
  then: [
    [`the menu is ${NAMES}`, (names = '') => is('the menu', entries, namesIn(names))],
    [
      `tabs open of ${NAMES}`,
      async (names = '') => {
        const wanted = namesIn(names).map((name) => `${base}/${name.toLowerCase()}`)
        const [current] = await driver.getAllWindowHandles()
        assert.ok(current)
        await until('the tabs', async () => (await driver.getAllWindowHandles()).length === wanted.length + 1)
        const found: string[] = []
        for (const handle of (await driver.getAllWindowHandles()).filter((each) => each !== current)) {
          await driver.switchTo().window(handle)
          await until('the page of the tab', async () => (await driver.getCurrentUrl()).startsWith(base))
          found.push(await driver.getCurrentUrl())
          await driver.close()
        }
        await driver.switchTo().window(current)
        assert.deepEqual(found.toSorted(), wanted.toSorted())
      }
    ],
    ['Edit is (on|off)', (state) => is('Edit', () => js("return document.body.classList.contains('editing')"), state === 'on')],
    ['no tab opens', async () => assert.equal((await driver.getAllWindowHandles()).length, 1)],
    [`the open view shows ${NAMES}`, (names = '') => is('the sparks shown', async () => (await page.tiles()).toSorted(), namesIn(names).toSorted())],
    [`there is no label ${NAME}`, (name = '') => until(`${name} gone`, async () => !(await page.rows()).includes(name))],
    ['nothing changed', async () => assert.equal(await snapshot(), before)],
    [`the question is plain, its button reads ${NAME}`, (text = '') => asked(false, text)],
    [`the question has a "!", its button reads ${NAME}`, (text = '') => asked(true, text)],
    [
      'Cancel and Esc change nothing',
      async () => {
        await cancel()
        assert.equal(await snapshot(), before, 'after Cancel')
        await askAgain()
        await until('the question again', questionOpen)
        await press(Key.ESCAPE)
        await closed()
        assert.equal(await snapshot(), before, 'after Esc')
      }
    ],
    [
      'the controls with a "!" are (.*)',
      (names = '') =>
        is(
          'what has a "!"',
          () =>
            js<string[]>(
              `return [...document.querySelectorAll('use[href="#i-alert"]')].flatMap((use) => use.closest('button')?.closest('.Section') ? [use.closest('button').textContent.trim()] : [])`
            ),
          namesIn(names)
        )
    ]
  ]
})
