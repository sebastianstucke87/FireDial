// The rules of spec/views.md.

import assert from 'node:assert/strict'
import { By, Key } from 'selenium-webdriver'
import { rightClickOn } from './checks.ts'
import { inDialog, NAME, NAMES, namesIn, runRules, show } from './rules.ts'
import type { Phrase } from './rules.ts'
import { click, driver, is, js, mouse, press, row, type as typeName, until } from './seeded.ts'
import * as page from './seeded.ts'

const AT: Readonly<Record<string, number>> = { first: 0, second: 1 }
const rowAt = (name: string, at: string): string =>
  `[...document.querySelectorAll('.Rail .Row')].filter((each) => each.querySelector('.Name').textContent === ${JSON.stringify(name)})[${AT[at] ?? 0}]`

async function openAt(name: string, at: string): Promise<void> {
  await js(`${rowAt(name, at)}.click()`)
  await until(`the ${at} ${name} open`, () => js(`return ${rowAt(name, at)}.matches('.Row--active')`))
}

async function menuEntry(element: string, entry: string): Promise<void> {
  await rightClickOn(driver, element)
  await until(`${entry} in the menu`, () =>
    js(
      `const item = [...document.querySelectorAll('.ContextMenu__item')].find((each) => each.textContent.trim() === arguments[0])
      item?.click()
      return item !== undefined`,
      entry
    )
  )
}

// Opens Edit view from the menu, does it there and saves.
async function editView(element: string, change: () => Promise<unknown>): Promise<void> {
  await menuEntry(element, 'Edit view')
  await until('Edit view', () => js(`return ${inDialog}?.id === 'viewModal'`))
  await change()
  await click('#viewModal .Button--primary')
  await until('saved', () => js(`return ${inDialog} === null`))
}

async function addToFilter(text: string): Promise<void> {
  await driver.findElement(By.css('#filterText')).click()
  await press(text, Key.ENTER)
}

// The chips of Edit view's filter, as typed: +label, -label, text.
async function filterOf(name: string): Promise<string[]> {
  await press(Key.ESCAPE) // with rows marked, the menu is for all of them
  await menuEntry(row(name), 'Edit view')
  await until('Edit view', () => js(`return ${inDialog}?.id === 'viewModal'`))
  const chips = await js<string[]>(
    `return [...document.querySelectorAll('#filterBox .PickChip > .SearchChip')].map((chip) => {
      const sign = { '#i-plus': '+', '#i-minus': '-' }[chip.querySelector('use').getAttribute('href')] ?? ''
      return sign + (chip.dataset.label ?? chip.dataset.text)
    })`
  )
  await press(Key.ESCAPE)
  await until('closed', () => js(`return ${inDialog} === null`))
  return chips
}

const FILTERS: readonly Phrase[] = [
  [`${NAME} also filters ${NAME}`, (name = '', text = '') => editView(row(name), () => addToFilter(text))],
  [`the second ${NAME} also filters ${NAME}`, (name = '', text = '') => editView(rowAt(name, 'second'), () => addToFilter(text))],
  [`${NAME} filters no more ${NAME}`, (name = '', text = '') => editView(row(name), () => click(`#filterBox [data-remove="${text.slice(1)}"]`))],
  [`${NAME} matches all`, (name = '') => editView(row(name), () => click('#filterMatch [data-value="on"]'))]
]

// Into the name of a view or label, a field in Edit once it's open.
async function inName(name: string): Promise<void> {
  await show(name)
  await mouse.click(['#rows .Row', name, '.NameInput'])
  await until('the field', () => js("return document.activeElement?.matches('#rows .NameInput') === true"))
}
const NAMING: readonly Phrase[] = [
  [
    `empty the name of the (?:view|label) ${NAME}`,
    async (name = '') => {
      await inName(name)
      await page.type(Key.BACK_SPACE)
    }
  ],
  [
    `rename ${NAME} to a name of (\\d+) characters`,
    async (name = '', length = '') => {
      await inName(name)
      await page.type('x'.repeat(Number(length)))
    }
  ],
  [
    'add a view with a name of (\\d+) characters',
    async (length = '') => {
      await page.click('#addRow')
      await page.press('x'.repeat(Number(length)), Key.ENTER)
    }
  ]
]

async function inViewName(name: string, keys: string): Promise<void> {
  await menuEntry(row(name), 'Edit view')
  await until('Edit view', () => js(`return ${inDialog}?.id === 'viewModal'`))
  await driver.findElement(By.css('#viewModal [name=title]')).click()
  await page.retype(keys)
}

runRules('views.md', {
  given: FILTERS,
  do: [
    ...NAMING,
    [`in Edit view of ${NAME} type the name ${NAME}`, (name = '', to = '') => inViewName(name, to)],
    [`in Edit view of ${NAME} empty the name`, (name = '') => inViewName(name, Key.BACK_SPACE)],
    [`in Edit view of ${NAME} type a name of (\\d+) characters`, (name = '', length = '') => inViewName(name, 'x'.repeat(Number(length)))],
    [`open the (first|second) view ${NAME}`, (at = '', name = '') => openAt(name, at)],
    [`in the menu of the (first|second) view ${NAME} pick ${NAME}`, (at = '', name = '', entry = '') => menuEntry(rowAt(name, at), entry)],
    [
      `rename the (first|second) view ${NAME} to ${NAME}`,
      async (at = '', name = '', to = '') => {
        await openAt(name, at)
        await driver.findElement(By.css('#rows .Row--active .NameInput')).click()
        await until('the field', () => js("return document.activeElement?.matches('#rows .NameInput') === true"))
        await typeName(to)
      }
    ],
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
        await click('#viewFilter')
      }
    ]
  ],
  then: [
    [
      `Edit view says ${NAME}`,
      (text = '') => is('under the name', () => js("return document.querySelector('#viewNameError:not([hidden])')?.textContent.trim() ?? ''"), text)
    ],
    [
      `the filter of ${NAME} is ${NAMES}`,
      async (name = '', chips = '') => {
        await show(name)
        assert.deepEqual(await filterOf(name), namesIn(chips), `the filter of ${name}`)
      }
    ],
    [
      `there is the label ${NAME}`,
      async (name = '') => {
        await page.switchTo('Labels')
        await until(`the label ${name}`, async () => (await page.rows()).includes(name))
        await page.switchTo('Views') // the side is kept over the next rule's start
      }
    ],
    ['a notification comes', () => until('a notification', async () => (await page.toasts()) !== '')]
  ]
})
