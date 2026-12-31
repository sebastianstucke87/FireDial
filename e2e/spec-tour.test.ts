// The rules of spec/tour.md. The tour plays by itself: each look waits for what it says to be there.

import assert from 'node:assert/strict'
import { afterEach } from 'node:test'
import { By } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'
import { NAME, NAMES, namesIn, runRules } from './rules.ts'
import type { Phrase } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, ready, until } from './seeded.ts'

const card = "document.querySelector('.Tour')"
let color = '' // the one the tour picked
let place = ''

const colorNow = (): Promise<string> => js('return document.documentElement.dataset.color')
const placeNow = (): Promise<string> => js(`return JSON.stringify(${card}.getBoundingClientRect())`)
const says = (): Promise<string> => js(`return ${card}?.querySelector('[aria-live]').textContent ?? ''`)
// Those in sight.
const buttons = (): Promise<string[]> =>
  js(`return [...${card}.querySelectorAll('button')].filter((each) => getComputedStyle(each).visibility === 'visible').map((each) => each.textContent.trim())`)
const titles = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((each) => each.textContent)")

// A click as the user's own, which the page can tell from one a script makes.
const clickOn = async (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()
// The page once more: what comes next waits for it.
async function reloaded(run: () => Promise<unknown>): Promise<void> {
  await js('window.before = true')
  await run()
  await until('the page anew', () => js<boolean>("return window.before !== true && document.querySelector('.Rail .Row--active') !== null").catch(() => false))
}

async function pressTour(name: string): Promise<void> {
  const click = async (): Promise<void> => {
    for (const button of await driver.findElements(By.xpath(`//*[@aria-label="Tour"]//button[normalize-space()="${name}"]`)))
      if (await button.isDisplayed()) return button.click()
    assert.fail(`no ${name} in sight`)
  }
  await (name === 'End tour' ? reloaded(click) : click())
}

async function tourOn(): Promise<void> {
  await js('window.before = true; history.replaceState({ tour: true }, ""); location.reload()')
  await until('the tour', () => js<boolean>(`return window.before !== true && ${card} !== null`).catch(() => false)) // still loading
  place = await placeNow()
}

async function lessMotion(value: number): Promise<void> {
  await driver.setContext(firefox.Context.CHROME)
  await driver.executeScript(`Services.prefs.setIntPref('ui.prefersReducedMotion', ${value})`)
  await driver.setContext(firefox.Context.CONTENT)
}

const GIVEN: readonly Phrase[] = [
  ['the tour is on', tourOn],
  [
    `the tour is at step ${NAME}`,
    async (step = '') => {
      for (let next = 1; next < Number(step); next++) await pressTour('Next')
    }
  ],
  [
    'the tour picked a color',
    async () => {
      const own = await colorNow()
      await until('the settings', () => js("return document.body.classList.contains('editing')"))
      await until('a color', async () => (await colorNow()) !== own)
      color = await colorNow()
    }
  ],
  [
    `my color is ${NAME}`,
    async (name = '') => {
      await driver.executeAsyncScript(
        `const [color, done] = arguments
        browser.storage.local.get('prefs').then(({ prefs }) => browser.storage.local.set({ prefs: { ...prefs, color } })).then(done)`,
        name
      )
      await page.home()
    }
  ],
  [
    'FireDial is empty and welcomes',
    async () => {
      await page.seed({ sparks: [] })
      await driver.executeAsyncScript("const done = arguments[0]; browser.storage.local.remove('welcomeOff').then(done)")
    }
  ],
  ['less motion is asked for', () => lessMotion(1)]
]

const DO: readonly Phrase[] = [
  [`press ${NAME} of the tour`, (name = '') => pressTour(name)],
  ['click the search myself', () => clickOn('#search')],
  ['click the Edit button myself', () => clickOn('#editToggle')],
  [
    'watch the sparks go and come back',
    async () => {
      await until('the three to go', async () => (await titles()).length > 0 && !(await titles()).includes('Wikipedia'))
      await until('them back', async () => (await titles()).includes('Wikipedia'))
    }
  ],
  [
    `delete the spark ${NAME} myself`,
    async (name = '') => {
      await js("if (!document.body.classList.contains('editing')) document.querySelector('#editToggle').click()")
      await js("document.querySelector('.Rail .Row .Name').click()")
      await until(name, async () => (await titles()).includes(name))
      await js(`${page.tile(name)}.click()`)
      await page.click('#trash')
      await until(`no ${name}`, async () => !(await titles()).includes(name))
    }
  ],
  ['make the window narrow', () => reloaded(() => driver.manage().window().setRect({ width: 600, height: 900 }))],
  ['watch the search', () => until('its results', async () => (await page.count('#searchChips .SearchChip')) === 1 && (await titles()).length === 4)],
  [
    'watch the search leave a label out',
    async () => {
      // the second round: each look is short of a wait's limit
      const chips = (count: number): Promise<void> => until(`${count} chips`, async () => (await page.count('#searchChips .SearchChip')) === count)
      await chips(1)
      await chips(0)
      await chips(1)
      await until('the minus', async () => (await says()).startsWith('Type -'))
      await until('both chips', async () => (await page.count('#searchChips .SearchChip')) === 2)
    }
  ],
  [
    'watch Edit close',
    async () => {
      await until('Edit closed', () => js("return !document.body.classList.contains('editing')"))
    }
  ],
  ["wait for the step's end", () => until('Play', async () => (await buttons()).includes('Play'))]
]

const THEN: readonly Phrase[] = [
  [`the tour says ${NAME}`, (text = '') => is('the step', says, text)],
  [`${NAME} flames are lit`, (count = '') => is('the flames', () => page.count('.Tour__flames .lit'), Number(count))],
  [
    `${NAME} of the tour is off`,
    (name = '') => is(`${name} off`, () => js(`return [...${card}.querySelectorAll('button:disabled')].map((each) => each.textContent.trim()).join()`), name)
  ],
  [`${NAME} sparks are shown`, (count = '') => is('the sparks', async () => (await titles()).length, Number(count))],
  [`the focus is on ${NAME}`, (name = '') => is('the focus', () => js('return document.activeElement.textContent.trim()'), name)],
  [
    `the tour has ${NAME} and no ${NAME}`,
    (has = '', not = '') => is(has, async () => [(await buttons()).includes(has), (await buttons()).includes(not)], [true, false])
  ],
  ['the tour has not moved', () => is('the card', placeNow, place)],
  ["the color is the tour's", () => is('the color', colorNow, color)],
  [`the color is ${NAME}`, (name = '') => is('the color', colorNow, name)],
  [
    `the examples have ${NAMES}`,
    (names = '') =>
      until(names, async () => {
        const there = await titles()
        return namesIn(names).every((name) => there.includes(name))
      })
  ],
  [
    'the welcome is there',
    () => until('the welcome', () => js("return document.querySelector('.Tour') === null && document.querySelector('dialog[open]') !== null"))
  ],
  ['no tour', () => is('the tour', () => page.count('.Tour'), 0)],
  [
    'the search is lit with its results',
    () =>
      until('the spotlight', () =>
        js(`const lit = document.querySelector('.Spot.on')?.getBoundingClientRect()
        return lit !== undefined && ['.Search', '#sparks .Spark[data-id]'].every((each) => {
          const box = document.querySelector(each).getBoundingClientRect()
          return box.left >= lit.left && box.right <= lit.right && box.top >= lit.top && box.bottom <= lit.bottom
        })`)
      )
  ],
  [
    'the pointer rests over the sparks',
    () =>
      until('the pointer', () =>
        js(`const [x, y] = document.querySelector('.Pointer.on').style.translate.split(' ').map(parseFloat)
        const box = document.querySelector('#sparks').getBoundingClientRect()
        return x > box.left && x < box.right && y > box.top && y < box.bottom`)
      )
  ],
  [
    'no pointer is shown',
    async () => {
      assert.equal(await page.count('.Pointer.on'), 0)
    }
  ]
]

afterEach(async () => {
  await ready
  await lessMotion(0)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await driver.executeAsyncScript('const done = arguments[0]; browser.storage.local.set({ welcomeOff: true }).then(done)')
})

runRules('tour.md', { given: GIVEN, do: DO, then: THEN })
