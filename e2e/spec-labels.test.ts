// The rules of spec/labels.md.

import assert from 'node:assert/strict'
import { By, Key } from 'selenium-webdriver'
import { inDialog, NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, node, press, row, until } from './seeded.ts'

const realClick = (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()
const viewsSide = node('.Side [data-side=views]')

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
    [
      `enter ${NAME}`,
      async (text = '') => {
        await until('the field', () => page.visible('#labelPickText'))
        await realClick('#labelPickText')
        await press(text, Key.ENTER)
      }
    ],
    [`click the chip ${NAME}`, (name = '') => realClick(`#labelPickBox .SearchChip[data-label="${name}"]`)],
    [`take off ${NAME}`, (name = '') => realClick(`#labelPickBox [data-remove="${name}"]`)]
  ],
  then: [
    [
      `the chips are ${NAMES}`,
      (names = '') =>
        is(
          'the chips',
          () =>
            js<string[]>(
              `return [...document.querySelectorAll('#labelPickBox .SearchChip')].map((chip) =>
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
      'no label has a comma',
      async () => {
        const worn = (await page.stored<{ labels: string[] }[]>('sparks')).flatMap(({ labels }) => labels)
        const all = [...(await page.rows()), ...worn]
        assert.deepEqual(
          all.filter((label) => label.includes(',')),
          []
        )
      }
    ],
    [
      'there are (\\d+) views',
      (wanted = '') =>
        is('the number of views', async () => (await page.stored<{ kind: string }[]>('views')).filter(({ kind }) => kind === 'normal').length, Number(wanted))
    ]
  ]
})
