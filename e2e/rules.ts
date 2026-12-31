// Runs the rules of a spec/*.md in a real Firefox. A rule is a row: Given (what's there), Do (what the
// user does) and Then (what's to be seen), each a list of phrases with ; between them, names in backticks.
// The phrases every area shares are here, so the same thing is said the same way everywhere; an area adds
// its own. A phrase nobody knows fails.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { rightClickOn, tallyText } from './checks.ts'
import * as page from './seeded.ts'
import { click, driver, is, js, mouse, press, tile, until } from './seeded.ts'
import { cellPhrases, rowsOf } from './spec.ts'

// Its names are the groups of the pattern. A name in backticks: NAME; several, with commas: NAMES.
export type Phrase = readonly [pattern: string, run: (...names: string[]) => Promise<unknown>]
export const NAME = '`([^`]*)`'
export const NAMES = '(nothing|`[^`]*`(?:, `[^`]*`)*)'
export const namesIn = (names: string): string[] => [...names.matchAll(/`([^`]*)`/g)].map(([, name = '']) => name)
const sorted = (names: readonly string[]): string[] => names.toSorted()

// The one in sight: the welcome steps aside for a question over it.
export const inDialog = "([...document.querySelectorAll('dialog[open]')].find((each) => each.checkVisibility({ visibilityProperty: true })) ?? null)"
const visibleText = (selector: string): Promise<string[]> =>
  js('return [...document.querySelectorAll(arguments[0])].filter((node) => node.checkVisibility()).map((node) => node.textContent.trim())', selector)

export async function show(name: string): Promise<void> {
  if ((await page.openView()) !== name) await page.open(name)
  await until(`${name} open`, async () => (await page.openView()) === name)
}

// A button by its name, in the dialog that's open, else on the page.
async function pressButton(name: string): Promise<void> {
  await until(`the button ${name}`, () =>
    js(
      `const node = [...(${inDialog} ?? document).querySelectorAll('button')].find((each) =>
        each.checkVisibility() && !each.disabled && [each.textContent.trim(), each.getAttribute('aria-label')].includes(arguments[0]))
      node?.click()
      return node !== undefined`,
      name
    )
  )
}
async function menuOf(element: string, entry: string): Promise<void> {
  await rightClickOn(driver, element)
  await until('the menu', () => page.visible('.ContextMenu'))
  const has = await js<boolean>(
    `const item = [...document.querySelectorAll('.ContextMenu__item')].find((each) => each.textContent.trim() === arguments[0] && !each.disabled)
    item?.click()
    return item !== undefined`,
    entry
  )
  assert.ok(has, `no ${entry} in the menu`)
}

const sortPart = (which: string): string => `#viewSort [aria-label=${which === 'views' ? 'Views' : 'Labels'}]`
const addToList: Phrase = [
  `add the (?:view|label) ${NAME}`,
  async (name = '') => {
    await click('#addRow')
    await press(name, Key.ENTER)
  }
]
const DRAGS: readonly Phrase[] = [
  [`drag the spark ${NAME} onto (?:the (?:view|label) )?${NAME}`, (name = '', to = '') => page.drag(tile(name), page.row(to))],
  [`drag the (?:view|label) ${NAME} onto (?:the (?:view|label) )?${NAME}`, (name = '', to = '') => page.drag(page.row(name), page.row(to))]
]

const GIVEN: readonly Phrase[] = [
  addToList,
  ...DRAGS,
  ['Edit is on', () => page.edit()],
  [`${NAME} is open`, (name) => show(name)],
  ['the labels are listed', () => page.switchTo('Labels')]
]
const KEYS: Readonly<Record<string, string>> = { Enter: Key.ENTER, Esc: Key.ESCAPE, Del: Key.DELETE, Backspace: Key.BACK_SPACE }
const DO: readonly Phrase[] = [
  [`open ${NAME}`, (name = '') => show(name)],
  ['list the (views|labels)', (which) => page.switchTo(which === 'views' ? 'Views' : 'Labels')],
  ['turn Edit (?:on|off)', () => page.edit()],
  [
    `mark (?:the )?sparks? ${NAMES}`,
    async (names = '') => {
      for (const name of namesIn(names)) await js(`${tile(name)}.click()`)
    }
  ],
  [
    `mark (?:the )?(?:views?|labels?) ${NAMES}`,
    async (names = '') => {
      for (const name of namesIn(names)) await page.open(name, Key.CONTROL)
    }
  ],
  [
    `mark both sparks ${NAME}`,
    async (name = '') => {
      for (const at of [0, 1]) await js(`${page.tile(name, at)}.click()`)
    }
  ],
  [`click ${NAME}`, (name = '') => pressButton(name)],
  ['click the \\+ of the sidebar', () => mouse.click(['#addRow', null])],
  [`in the menu of the spark ${NAME} pick ${NAME}`, (name = '', entry = '') => menuOf(tile(name), entry)],
  [`in the menu of (?:the )?(?:view|label|entry) ${NAME} pick ${NAME}`, (name = '', entry = '') => menuOf(page.row(name), entry)],
  [`type ${NAME}`, (text = '') => press(text)],
  ['press (Enter|Esc|Del|Backspace)', (key = '') => press(KEYS[key] ?? '')],
  addToList,
  [
    `sort the (views|labels) by ${NAME}`,
    async (which = '', by = '') => {
      await driver.findElement(By.css('#viewSort .Dropdown__button')).click()
      for (const option of await driver.findElements(By.css(`${sortPart(which)} .Dropdown__option`))) if ((await option.getText()) === by) return option.click()
      assert.fail(`no ${by}`)
    }
  ],
  // Its name is a field in Edit once it's open.
  [
    `rename ${NAME} to ${NAME}`,
    async (name = '', to = '') => {
      await show(name)
      await mouse.click(['#rows .Row', name, '.NameInput'])
      await until('the field', () => js("return document.activeElement?.matches('#rows .NameInput') === true"))
      await page.type(to)
    }
  ],
  ...DRAGS,
  ['undo', () => page.undo()],
  ['redo', () => page.redo()],
  ['reload', () => page.home()]
]
const THEN: readonly Phrase[] = [
  [`the list is ${NAMES}`, (names = '') => is('the list of the sidebar', page.rows, namesIn(names))],
  [
    `the (views|labels) are sorted ${NAME}`,
    (which = '', by = '') =>
      is(`how the ${which} are sorted`, () => js('return document.querySelector(arguments[0])?.textContent', `${sortPart(which)} [aria-selected=true]`), by)
  ],
  [`${NAME} is open`, (name = '') => is('what is open', page.openView, name)],
  // in any order: how they are sorted is a rule of its own
  [`it shows ${NAMES}`, (names = '') => is('the sparks shown', async () => sorted(await page.tiles()), sorted(namesIn(names)))],
  [`it shows in this order ${NAMES}`, (names = '') => is('the sparks shown, in order', page.tiles, namesIn(names))],
  [
    `${NAME} has the labels ${NAMES}`,
    (name = '', labels = '') =>
      is(`the labels of ${name}`, async () => (await page.sparks()).filter((each) => each.startsWith(`${name}: `)), [
        `${name}: ${sorted(namesIn(labels)).join()}`
      ])
  ],
  [
    `the sparks are ${NAMES}`,
    (names = '') => is('all sparks', async () => sorted((await page.stored<{ title: string }[]>('sparks')).map(({ title }) => title)), sorted(namesIn(names)))
  ],
  [
    `marked are ${NAMES}`,
    (names = '') => is('what is marked', async () => sorted([...(await page.markedSparks()), ...(await page.marked())]), sorted(namesIn(names)))
  ],
  [`the new row asks for ${NAME}`, (text = '') => is('the hint', () => js("return document.querySelector('.AddRowInput')?.placeholder ?? ''"), text)],
  [`the notification says ${NAME}`, (text = '') => page.told(text)],
  [
    'no notification',
    async () => {
      assert.equal(await page.toasts(), '')
    }
  ],
  [`beside Undo it says ${NAME}`, (text = '') => is('beside Undo', () => tallyText(driver), text)],
  ['beside Undo it says nothing', () => is('beside Undo', () => tallyText(driver), '')],
  [
    "the sparks can't be sorted",
    () => is('the choices for sparks', () => js("return document.querySelectorAll('#viewSort [aria-label=Sparks] .Dropdown__option:not(:disabled)').length"), 0)
  ],
  // the button beside the search
  [
    `${NAME} is off`,
    (name = '') =>
      is(`${name} off`, () => js("const button = document.querySelector('#viewFilter'); return button.disabled ? button.textContent.trim() : ''"), name)
  ],
  [`it asks ${NAME}`, (text = '') => until(`the question ${text}`, async () => (await visibleText('dialog[open] .Modal__text')).includes(text))],
  [`the dialog is ${NAME}`, (name = '') => is('the dialog', () => js(`return ${inDialog}?.getAttribute('aria-label') ?? ''`), name)],
  ['no dialog', () => is('no dialog', () => js(`return ${inDialog} === null`), true)]
]

// The page and what's stored stay the same for a moment: the last step is done. Each look waits for
// the changes under way (the store's lock), and for the page to draw them.
async function settled(): Promise<void> {
  const state = (): Promise<string> =>
    driver.executeAsyncScript(
      `const done = arguments[0]
      setTimeout(async () => {
        await navigator.locks.request('firedial', () => undefined)
        const stored = await browser.storage.local.get(['sparks', 'views', 'labels', 'arranged', 'prefs'])
        setTimeout(() => done(JSON.stringify(stored) + document.body.innerHTML), 20)
      }, 20)`
    )
  let before = await state()
  await until('the page to settle', async () => {
    const now = await state()
    const isSame = now === before
    before = now
    return isSame
  })
}

async function say(cell: string | undefined, phrases: readonly Phrase[], isStep = false): Promise<void> {
  for (const phrase of cellPhrases(cell)) {
    const known = phrases.flatMap(([pattern, run]) => {
      const match = new RegExp(`^${pattern}$`).exec(phrase)
      return match ? [() => run(...match.slice(1))] : []
    })
    assert.equal(known.length, 1, `${known.length ? 'said in more than one way' : 'nobody knows how to'}: ${phrase}`)
    await known[0]?.()
    if (isStep) await settled()
  }
}

export interface Own {
  given?: readonly Phrase[]
  do?: readonly Phrase[]
  then?: readonly Phrase[]
  seed?: page.Seed // besides the sparks, views and labels of the file's own tables
}

// Every rule of the file, each from the start: with the sparks (Spark | Labels), views (View) and labels
// without a spark (Label) of the file's tables.
export function runRules(file: string, own: Own = {}): void {
  const rows = rowsOf(file)
  const column = (name: string): string[] => rows.flatMap((row) => (row[name] !== undefined && row['Rule'] === undefined ? [row[name]] : []))
  const sparks = rows.flatMap(({ Spark, Labels, URL: address }): NonNullable<page.Seed['sparks']> =>
    Spark === undefined ? [] : [[Spark, address || Spark.toLowerCase().replaceAll(' ', '-'), ...(Labels ? Labels.split(', ') : [])]]
  )
  for (const { Rule, Given, Do, Then } of rows) {
    if (Rule === undefined) continue
    test(`${Rule}: ${[Given, Do].filter(Boolean).join(' · ')}`, async () => {
      await page.seed({ sparks, views: column('View'), labels: column('Label'), ...own.seed })
      await js("document.querySelector('#firedial-toasts')?.remove()")
      await say(Given, [...(own.given ?? []), ...GIVEN], true)
      await say(Do, [...(own.do ?? []), ...DO], true)
      await say(Then, [...(own.then ?? []), ...THEN])
    })
  }
}
