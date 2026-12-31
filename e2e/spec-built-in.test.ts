// The rules of spec/built-in.md.

import { afterEach } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, press, until } from './seeded.ts'

interface Stored {
  id: number
  title: string
  url: string
  labels: string[]
}

// Changes the sparks of the seed, then the page reads them anew. What was open stays to be opened.
async function store(change: (sparks: Stored[]) => Stored[]): Promise<void> {
  const sparks = change(await page.stored<Stored[]>('sparks'))
  await driver.executeAsyncScript('const [sparks, done] = arguments; browser.storage.local.set({ sparks }).then(() => done())', sparks)
  await page.home()
  await page.open('All')
}
// A path on the test site, or a whole address that is never opened.
const address = (path: string): string => (path.includes('://') ? path : `${page.base}/${path}`)
const also = (title: string, path: string): Promise<void> =>
  store((sparks) => {
    const [first] = sparks
    const id = Math.max(...sparks.map((spark) => spark.id)) + 1
    return first ? [...sparks, { ...first, id, title, url: address(path), labels: [] }] : sparks
  })

const rowCount = (name: string): Promise<string> => js(`return ${page.row(name)}?.querySelector('small')?.textContent ?? ''`)
const says = (): Promise<string> => js("const note = document.querySelector('#main > .Empty'); return note?.checkVisibility() ? note.textContent.trim() : ''")
const beside = (): Promise<string> =>
  js("const button = document.querySelector('#viewFilter'); return button.checkVisibility() ? button.textContent.trim() : ''")

// A real click: Check all may ask for site access in it.
async function check(): Promise<void> {
  await driver.findElement(By.css('#viewFilter')).click()
  await until('the check to be done', async () => (await rowCount('Offline')) !== '' && (await js("return document.querySelector('#checkCard').hidden")))
}

async function visit(name: string): Promise<void> {
  const url = await js<string>(`return ${page.tile(name)}.href`)
  await js(`${page.tile(name)}.click()`)
  await until('the page', async () => (await driver.getCurrentUrl()) === url)
  await page.home()
}

afterEach(async () => {
  await page.switchTo('Views') // which list is open isn't part of the seed
  await driver.manage().window().setRect({ width: 1400, height: 900 })
})

runRules('built-in.md', {
  given: [
    [`also the spark ${NAME} at ${NAME}`, (title = '', path = '') => also(title, path)],
    // seeded anew: taken out of the storage, a spark comes back from the bookmark folder
    [`the sparks are only ${NAME}`, (title = '') => page.seed({ sparks: [[title, title.toLowerCase(), 'news']] })],
    [
      'the window is narrow',
      async () => {
        await driver.manage().window().setRect({ width: 600, height: 900 })
        await until('narrow', () => js("return matchMedia('(max-width: 700px)').matches"))
      }
    ],
    [
      'the window is low',
      async () => {
        await driver.manage().window().setRect({ width: 1400, height: 450 })
        await until('low', () => js("return matchMedia('(max-height: 440px)').matches"))
      }
    ]
  ],
  do: [
    [`hide ${NAME} in the settings`, (name = '') => page.click(`[data-setting=${name === 'All' ? 'all' : `show-${name.toLowerCase()}`}] [data-value=off]`)],
    ['check the sparks', check],
    [`drop the spark ${NAME} on the spark ${NAME}`, (name = '', to = '') => page.drag(page.tile(name), page.tile(to))],
    [`visit the spark ${NAME}`, (name = '') => visit(name)],
    [`give it ${NAME}`, (label = '') => press(label, Key.ENTER)],
    ['click the notification', () => driver.findElement(By.css('#firedial-toasts > :last-child')).click()],
    [
      `search for ${NAME}`,
      async (text = '') => {
        await driver.findElement(By.css('#search')).click()
        await press(text)
      }
    ]
  ],
  then: [
    [
      `the question ends ${NAME}`,
      (end = '') =>
        until(`a question ending ${end}`, () =>
          js("return document.querySelector('dialog[open] .Modal__text')?.textContent.endsWith(arguments[0]) === true", end)
        )
    ],
    [
      `${NAME} is at ${NAME}`,
      (name = '', path = '') =>
        is(`the URL of ${name}`, async () => (await page.stored<Stored[]>('sparks')).filter(({ title }) => title === name).map(({ url }) => url), [
          address(path)
        ])
    ],
    [`the built-in views are ${NAMES}`, (names = '') => is('the built-in views', () => page.texts('#entries .Name'), namesIn(names))],
    ["its name can't be edited", () => is('a name field', () => page.count('.Rail .Row--active .NameInput'), 0)],
    [`the tiles are ${NAMES}`, (names = '') => is('the tiles', () => page.texts('#sparks .ViewTile .Title'), namesIn(names))],
    [`${NAME} counts ${NAME}`, (name = '', count = '') => is(`the count of ${name}`, () => rowCount(name), count)],
    [`${NAME} has no count`, (name = '') => is(`the count of ${name}`, () => rowCount(name), '')],
    [`the page says ${NAME}`, (text = '') => is('the empty page', says, text)],
    [`beside the search is ${NAME}`, (name = '') => is('the button beside the search', beside, name)],
    ['nothing is beside the search', () => is('the button beside the search', beside, '')],
    [
      `the bottom bar has ${NAMES}`,
      (names = '') =>
        is(
          'the bottom bar',
          () =>
            js(
              "return [...document.querySelectorAll('#barStart .BarButton')].filter((button) => button.checkVisibility()).map((button) => button.textContent.trim())"
            ),
          namesIn(names)
        )
    ],
    [`the search has the chip ${NAME}`, (name = '') => is('the chips', () => page.texts('#searchChips .SearchChip'), [name])],
    ['the search has no chip', () => is('the chips', () => page.texts('#searchChips .SearchChip'), [])],
    [`${NAME} is lit`, (name = '') => until(`${name} lit`, async () => (await page.texts('#sparks .Spark--reveal .Title')).includes(name))]
  ]
})
