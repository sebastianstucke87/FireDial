// The rules of spec/labels.md.

import assert from 'node:assert/strict'
import { By, Key } from 'selenium-webdriver'
import { inDialog, NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, node, press, row, until } from './seeded.ts'

const realClick = (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()
const viewsSide = node('.Side [data-side=views]')
// The field that picks labels, in Edit labels and in Edit spark.
const FIELD = 'dialog[open] .LabelText'
const BOX = 'dialog[open] .ChipField__box'
const KEYS: Readonly<Record<string, string>> = { Tab: Key.TAB, Right: Key.ARROW_RIGHT, Down: Key.ARROW_DOWN }
async function typeIn(...keys: string[]): Promise<void> {
  await until('the field', () => page.visible(FIELD))
  await realClick(FIELD)
  await press(...keys)
}

runRules('labels.md', {
  do: [
    [`drag the label ${NAME} onto Delete`, (name = '') => page.drag(row(name), node('#trash'))],
    [`drag the label ${NAME} over Views onto ${NAME}`, (name = '', to = '') => page.drag(row(name), row(to), viewsSide)],
    [`drag the label ${NAME} over Views onto the \\+`, (name = '') => page.drag(row(name), node('#newGroup'), viewsSide)],
    [
      `drag the spark ${NAME} onto the \\+`,
      async (name = '') => {
        await page.drag(page.tile(name), node('#newGroup'))
        await until('the name asked', () => page.visible('.NewGroupInput'))
      }
    ],
    [`enter ${NAME}`, (text = '') => typeIn(text, Key.ENTER)],
    [`type in the field ${NAME}`, (text = '') => typeIn(text)],
    ['press (Tab|Right|Down)', (key = '') => press(KEYS[key] ?? '')],
    [`click the pencil of ${NAME}`, (name = '') => js(`${page.tile(name)}.querySelector('.EditSpark').click()`)],
    [`click the chip ${NAME}`, (name = '') => realClick(`${BOX} .SearchChip[data-label="${name}"]`)],
    [`take off ${NAME}`, (name = '') => realClick(`${BOX} [data-remove="${name}"]`)]
  ],
  then: [
    [`the field says ${NAME}`, (text = '') => is('the field', () => js('return document.querySelector(arguments[0]).value', FIELD), text)],
    ['the focus moved on', () => is('the focus is in the field', () => js('return document.activeElement.matches(arguments[0])', FIELD), false)],
    [
      `the chips are ${NAMES}`,
      (names = '') =>
        is(
          'the chips',
          () =>
            js<string[]>(
              `return [...document.querySelectorAll('${BOX} .SearchChip')].map((chip) =>
                [...chip.childNodes].map((part) => part.textContent.trim()).filter(Boolean).join(' '))`
            ),
          namesIn(names)
        )
    ],
    [
      'there is no - to pick',
      async () => {
        assert.equal(await js(`return ${inDialog}.querySelectorAll('[data-sign=minus]').length`), 0)
      }
    ],
    [
      `listed are also ${NAMES}`,
      async (names = '') => {
        for (const name of namesIn(names)) await until(`${name} listed`, async () => (await page.rows()).includes(name))
      }
    ],
    [
      'there are (\\d+) views',
      (wanted = '') =>
        is('the number of views', async () => (await page.stored<{ kind: string }[]>('views')).filter(({ kind }) => kind === 'normal').length, Number(wanted))
    ]
  ]
})
