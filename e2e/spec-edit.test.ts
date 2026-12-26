// The rules of spec/edit.md.

import { By, Key } from 'selenium-webdriver'
import { armedButtons, tallyText } from './checks.ts'
import { NAME, NAMES, namesIn, runRules } from './rules.ts'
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

const spark = (name: string, key?: string): Promise<void> => mouse.click(['#sparks .Spark', name], key ? { key } : {})
const search = (): Promise<string> => js("return document.querySelector('#search').value")
const isEditing = (): Promise<boolean> => js("return document.querySelector('#editToggle').getAttribute('aria-pressed') === 'true'")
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

runRules('edit.md', {
  // the list shown is kept from the rule before
  given: [['the views are listed', () => page.switchTo('Views')]],
  do: [
    [`click the spark ${NAME}`, (name = '') => clickSpark(name)],
    [`Shift-click the spark ${NAME}`, (name = '') => spark(name, Key.SHIFT)],
    [`click the view ${NAME}`, (name = '') => page.open(name)],
    [`Ctrl-click the view ${NAME}`, (name = '') => page.open(name, Key.CONTROL)],
    [`Shift-click the view ${NAME}`, (name = '') => page.open(name, Key.SHIFT)],
    [
      `press Space on the spark ${NAME}`,
      async (name = '') => {
        await js(`${tile(name)}.focus()`)
        await press(Key.SPACE)
      }
    ],
    [
      `mark both sparks ${NAME}`,
      async (name = '') => {
        for (const at of [0, 1]) await js(`${tile(name, at)}.click()`)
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
    [`see ${NAME}`, (text = '') => is('beside Undo', () => tallyText(driver), text)],
    ['leave the search field', () => js("document.querySelector('#search').blur()")]
  ],
  then: [
    ['Edit is (on|off)', (state = '') => is('Edit', isEditing, state === 'on')],
    [`the button reads ${NAME}`, (text = '') => is('the button', () => js("return document.querySelector('#editToggle span').textContent"), text)],
    [`the page ${NAME} opens`, (path = '') => is('the page opened', () => Promise.resolve(opened), `${page.base}/${path}`)],
    [`armed are ${NAMES}`, (names = '') => is('the armed buttons', armed, namesIn(names))],
    [`${NAME} is armed`, (name = '') => until(`${name} armed`, async () => (await armed()).includes(name))],
    [`${NAME} is not armed`, (name = '') => until(`${name} not armed`, async () => !(await armed()).includes(name))],
    // said here: the table's check takes this text's last noun for an old word
    ['the notification is the Merge hint of Duplicates', () => page.told('Select multiple sparks in a group to merge them')],
    ['the Undo block shows', () => is('the Undo block', undoShows, true)],
    ['the Undo block is hidden', () => is('the Undo block', undoShows, false)],
    ['the list is closed', () => is('the list below the search', () => page.visible('#suggest'), false)],
    [`the search is ${NAME}`, (text = '') => is('the search', search, text)],
    ['the search is empty', () => is('the search', search, '')]
  ]
})
