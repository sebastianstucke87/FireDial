// The rules of spec/settings.md.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { By, Key, Origin } from 'selenium-webdriver'
import { contrast } from '../src/color.ts'
import { NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, until } from './seeded.ts'

const click = async (xpath: string): Promise<void> => driver.findElement(By.xpath(xpath)).click()
const group = (name: string): string => `//aside[@id='options']//div[@role='group' and @aria-label='${name}']`
const sparksGroup = "//aside[@id='options']//section[h3[normalize-space()='Sparks']]//div[@aria-label='Merge duplicates']"
const button = (text: string): string => `button[normalize-space()='${text}']`
const pressed = (xpath: string): Promise<string> => driver.findElement(By.xpath(`${xpath}/button[@aria-pressed='true']`)).getText()

// Of each built-in view, how wide its row is and whether its name can be read.
const builtIn =
  "[...document.querySelectorAll('#entries .Row')].map((row) => [row.clientWidth, parseFloat(getComputedStyle(row.querySelector('.Name')).fontSize) > 0])"

const SLIDERS: Readonly<Record<string, string>> = { Columns: 'columns', Spacing: 'density' }
const sliderId = (name: string): string => SLIDERS[name] ?? ''

// As it was before the rule changed it.
let gap = 0
let width = 0
let backups = 0
const gapNow = (): Promise<number> => js("return parseFloat(getComputedStyle(document.querySelector('#sparks .Spark').parentElement).columnGap)")
const widthNow = (): Promise<number> => js("return Math.round(document.querySelector('.Rail').getBoundingClientRect().width)")
const downloads = (): Promise<number> =>
  driver.executeAsyncScript('const done = arguments[0]; browser.downloads.search({}).then((found) => done(found.length))')

async function dragEdge(by: number): Promise<void> {
  width = await widthNow()
  const edge = await driver.findElement(By.id('railResize'))
  await driver.actions().move({ origin: edge }).press().move({ origin: Origin.POINTER, x: by, y: 0 }).release().perform()
}

async function slide(name: string, to: string): Promise<void> {
  gap = await gapNow()
  const slider = await driver.findElement(By.id(sliderId(name)))
  const least = Number(await slider.getAttribute('min'))
  await slider.sendKeys(Key.HOME, ...Array.from({ length: Number(to) - least }, () => Key.ARROW_RIGHT))
}

// The computed background of an element, as the browser says it.
const background = (selector: string): Promise<string> => js('return getComputedStyle(document.querySelector(arguments[0])).backgroundColor', selector)
const accent = (): Promise<string> => background('#editToggle')
const rgb = (hex: string): string => `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
const hex = (color: string): string => `#${[...color.matchAll(/\d+/g)].map(([part]) => Number(part).toString(16).padStart(2, '0')).join('')}`
const inkOf = (selector: string): Promise<{ text: string; fill: string; word: string }> =>
  js(
    `const { color, backgroundColor } = getComputedStyle(document.querySelector(arguments[0]))
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.color = 'var(--accent-word)'
    const word = getComputedStyle(probe).color
    probe.remove()
    return { text: color, fill: backgroundColor, word }`,
    selector
  )
// The subtle accent: the page's greys differ by a few steps at most in their red, green and blue.
const isGreyWithAccent = (selector: string): Promise<void> =>
  until(`${selector} grey, its text in the accent`, async () => {
    const { text, fill, word } = await inkOf(selector)
    const parts = [...fill.matchAll(/\d+/g)].map(Number)
    return text === word && Math.max(...parts) - Math.min(...parts) < 10
  })
const isDark = (): Promise<boolean> =>
  js('const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/[\\d.]+/g).map(Number); return (r + g + b) / 3 < 128')

const spark = '#sparks .Spark[data-id]'
const shownNames = (): Promise<number> =>
  js(`return [...document.querySelectorAll('${spark} .Title')].filter((each) => each.checkVisibility() && each.getBoundingClientRect().width > 1).length`)
const shownPreviews = (): Promise<number> => page.count(`${spark} .Thumb img`)

// The files of the Restore rules.
const FILES: Readonly<Record<string, object>> = {
  full: {
    prefs: { theme: 'dark' },
    views: [{ kind: 'normal', title: 'Work' }],
    sparks: [{ id: 0, title: 'New', url: 'https://example.com/new', labels: ['Work'] }]
  },
  'settings only': { prefs: { theme: 'dark' }, views: [], sparks: [] }
}

async function confirmQuestion(name: string): Promise<void> {
  await driver.findElement(By.css('dialog[open] .Confirm input, .Confirm[open] input')).click()
  await click(`//dialog[@open]//${button(name)}`)
  await until('the question to close', () => js("return document.querySelector('dialog[open].Confirm, dialog[open] .Confirm') === null"))
}

async function restoreFile(name: string): Promise<void> {
  await click(`//aside[@id='options']//${button('Restore')}`)
  // no real file dialog in the test
  await js("document.querySelector('#importFile').addEventListener('click', (event) => event.preventDefault(), { once: true })")
  await confirmQuestion('Restore')
  const folder = mkdtempSync(join(tmpdir(), 'firedial-restore-'))
  try {
    const file = join(folder, 'backup.json')
    writeFileSync(file, JSON.stringify({ format: 'firedial', ...FILES[name] }))
    await driver.findElement(By.id('importFile')).sendKeys(file)
    await until('the restore', () => js("return !document.querySelector('#importDone').hidden"))
    await js("document.querySelector('#importDone').click()")
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// The steps to undo, as stored: a marked spark turns Undo on too.
const steps = async (): Promise<number> => {
  const history = await page.stored<{ first: number; cursor: number } | undefined>('history')
  return history ? history.cursor - history.first : 0
}

const chipColors = (): Promise<string[]> =>
  js(`return [...document.querySelectorAll('${spark} .Chip')].filter((each) => each.checkVisibility()).map((each) => getComputedStyle(each).backgroundColor)`)
const countsShown = (): Promise<boolean[]> => js("return [...document.querySelectorAll('.Rail .Row small')].map((each) => each.checkVisibility())")

const offSettings = async (): Promise<string[]> => {
  const off: Readonly<Record<string, string>> = {
    Shape: '#layoutPick .Dropdown__button',
    Columns: '#columns',
    Names: "[data-setting='titles'] button",
    Previews: "[data-setting='previews'] button"
  }
  const found: string[] = []
  for (const [name, selector] of Object.entries(off))
    if (await js<boolean>('return [...document.querySelectorAll(arguments[0])].every((each) => each.disabled)', selector)) found.push(name)
  return found
}

const removeAccess = (): Promise<unknown> =>
  driver.executeAsyncScript("const done = arguments[0]; browser.permissions.remove({ origins: ['<all_urls>'] }).then(done, done)")

const labelsKept = async (): Promise<string[]> => (await page.stored<string[] | undefined>('labels')) ?? []

runRules('settings.md', {
  seed: { previews: true },
  given: [
    ['there is no view of your own', () => page.seed({ sparks: [['Alpha', 'alpha', 'news']] })],
    ['without site access', removeAccess],
    ['there is nothing', () => page.seed({ sparks: [] })],
    [
      'with site access',
      async () => {
        // granted by the button, as the user does it
        await page.edit()
        const allow = await driver.findElement(By.id('allowSites'))
        if (await allow.isEnabled()) await allow.click()
        await until('site access', async () => !(await allow.isEnabled()))
        await page.edit()
      }
    ]
  ],
  do: [
    [
      `pick ${NAME} for ${NAME}`,
      async (value = '', name = '') => {
        await click(`${group(name)}/${button(value)}`)
      }
    ],
    [
      `pick ${NAME} for the duplicate sparks`,
      async (value = '') => {
        backups = await downloads()
        await click(`${sparksGroup}/${button(value)}`)
      }
    ],
    [
      `enter the color ${NAME}`,
      async (hex = '') => {
        await driver.findElement(By.id('customColor')).click()
        await page.retype(hex)
        await page.press(Key.ENTER)
      }
    ],
    [`set ${NAME} to ${NAME}`, (name = '', to = '') => slide(name, to)],
    ["drag the sidebar's edge right", () => dragEdge(70)],
    ["drag the sidebar's edge far left", () => dragEdge(-200)],
    [
      `pick the shape ${NAME}`,
      async (name = '') => {
        await js("document.querySelector('#layoutPick').scrollIntoView({ block: 'center' })")
        await driver.executeAsyncScript('const done = arguments[0]; requestAnimationFrame(() => setTimeout(done, 50))') // the scroll closes what's open
        await click("//div[@id='layoutPick']//button[contains(@class,'Dropdown__button')]")
        await click(`//div[@id='layoutPick']//button[@role='option' and normalize-space()='${name}']`)
      }
    ],
    [
      `press ${NAME}`,
      async (name = '') => {
        backups = await downloads()
        await click(`//aside[@id='options']//${button(name)}`)
      }
    ],
    [`confirm ${NAME}`, (name = '') => confirmQuestion(name)],
    [`restore the file ${NAME}`, (name = '') => restoreFile(name)],
    ['click the site access button', () => driver.findElement(By.id('allowSites')).click()]
  ],
  then: [
    [`the sections are ${NAMES}`, (names = '') => is('the sections', () => page.texts('#options .Section__head'), namesIn(names))],
    [`the colors are ${NAMES}`, (names = '') => is('the colors', () => page.texts('.Swatches .Swatch'), namesIn(names))],
    ['there are sparks', () => until('sparks', async () => (await page.count(spark)) > 0)],
    ['every spark shows its name', () => until('all names', async () => (await shownNames()) === (await page.count(spark)))],
    [
      `${NAME} of ${NAME} is off`,
      (value = '', name = '') =>
        until(`${value} of ${name} off`, async () => !(await driver.findElement(By.xpath(`${group(name)}/${button(value)}`)).isEnabled()))
    ],
    [`the question says ${NAME}`, (text = '') => is('the question', () => js("return document.querySelector('dialog[open] .Confirm span').textContent"), text)],
    ['there is no step to undo', () => is('steps to undo', steps, 0)],
    ['no view shows its count', () => until('no counts', async () => (await countsShown()).every((shown) => !shown))],
    [
      'every view shows its count',
      () =>
        until('the counts', async () => {
          const shown = await countsShown()
          return shown.length > 0 && shown.every(Boolean)
        })
    ],
    ['no spark shows its labels', () => is('labels on the sparks', chipColors, [])],
    [
      'the labels on the sparks have one color, not the accent',
      async () => {
        const colors = new Set(await chipColors())
        assert.equal(colors.size, 1)
        assert.ok(!colors.has(await accent()))
      }
    ],
    ['the labels on the sparks have the accent color', async () => is('label colors', async () => [...new Set(await chipColors())], [await accent()])],
    ['the labels on the sparks differ in color', () => until('several colors', async () => new Set(await chipColors()).size > 1)],
    [
      `the picked part of every switch looks like the spark ${NAME}`,
      async (name = '') => {
        // its fill, and the color and width of its line
        const look = (node: string): string =>
          `(({ backgroundColor, boxShadow }) => [backgroundColor, boxShadow.match(/^(.+?\\)) 0px 0px 0px (\\d+px)/)?.slice(1)].join())(getComputedStyle(${node}))`
        const spark = await js<string>(`return ${look(page.tile(name))}`)
        assert.match(spark, /2px$/)
        const switches = await js<string[][]>(
          `return [...document.querySelectorAll('.Segmented:has([aria-pressed])')].map((each) => [...each.querySelectorAll('[aria-pressed=true]')].map((part) => ${look('part')}))`
        )
        assert.ok(switches.length > 5)
        for (const picked of switches) assert.deepEqual(picked, [spark])
      }
    ],
    ['the page is (dark|light)', (which) => is('dark', isDark, which === 'dark')],
    [`${NAME} shows ${NAME}`, (name = '', value = '') => is(name, () => pressed(group(name)), value)],
    [`the duplicate sparks show ${NAME}`, (value = '') => is('duplicate sparks', () => pressed(sparksGroup), value)],
    [
      `the accent is the color of ${NAME}`,
      async (name = '') => {
        const dot = await js<string>(
          "return getComputedStyle(document.querySelector(`.Swatch[data-value='${arguments[0]}'] i`)).backgroundColor",
          name.toLowerCase()
        )
        await is('the accent', accent, dot)
      }
    ],
    ['`Done` is grey with its text in the accent', () => isGreyWithAccent('#editToggle')],
    ['the labels on the sparks are grey with their text in the accent', () => isGreyWithAccent(`${spark} .Chip`)],
    [
      `the text of \`Done\` is the color of ${NAME}`,
      async (name = '') => {
        const dot = await background(`.Swatch[data-value='${name.toLowerCase()}'] i`)
        await is('the text', async () => (await inkOf('#editToggle')).text, dot)
      }
    ],
    [
      'the text of `Done` can be read',
      async () => {
        const { text, fill } = await inkOf('#editToggle')
        assert.ok(contrast(hex(text), hex(fill)) >= 4.5, `${text} on ${fill}`)
      }
    ],
    [`the accent is ${NAME}`, (hex = '') => is('the accent', accent, rgb(hex))],
    ['the sidebar is wider', () => until('a wider sidebar', async () => (await widthNow()) === width + 70)],
    ['the sidebar is 220 wide', () => is('the sidebar', widthNow, 220)],
    [
      `there are ${NAME} columns`,
      (count = '') =>
        is(
          'columns',
          () => js("return getComputedStyle(document.querySelector('#sparks .Spark').parentElement).gridTemplateColumns.split(' ').length"),
          Number(count)
        )
    ],
    [`${NAME} stands at ${NAME}`, (name = '', value = '') => is(name, () => js('return document.getElementById(arguments[0]).value', sliderId(name)), value)],
    ['the sparks are further apart', () => until('a wider gap', async () => (await gapNow()) > gap)],
    ['the sparks are closer together', () => until('a narrower gap', async () => (await gapNow()) < gap)],
    [
      'every spark has its own line',
      () =>
        until('one a line', () =>
          js(`const tops = [...document.querySelectorAll('${spark}')].map((each) => each.offsetTop); return new Set(tops).size === tops.length`)
        )
    ],
    ['the built-in views show only their icons', () => until('only icons', () => js(`return ${builtIn}.every(([width, letters]) => width < 60 && !letters)`))],
    ['the built-in views show their names', () => until('names', () => js(`return ${builtIn}.every(([width, letters]) => width > 150 && letters)`))],
    [`the shapes are ${NAMES}`, (names = '') => is('the shapes', () => page.texts('#layoutPick .Dropdown__option'), namesIn(names))],
    [`the shape shows ${NAME}`, (name = '') => is('the shape', () => js("return document.querySelector('#layoutPick button').textContent"), name)],
    [`off are ${NAMES}`, (names = '') => is('the settings off', offSettings, namesIn(names))],
    ['no spark shows its name', () => is('names shown', shownNames, 0)],
    ['no spark shows its preview', () => is('previews shown', shownPreviews, 0)],
    ['every spark shows its preview', () => until('all previews', async () => (await shownPreviews()) === (await page.count(spark)))],
    [`the built-in views are ${NAMES}`, (names = '') => is('the built-in views', () => page.texts('.Rail .Row--fixed .Name'), namesIn(names))],
    [
      `${NAME} waits for the box`,
      async (name = '') => {
        const confirm = await driver.findElement(By.xpath(`//dialog[@open]//${button(name)}`))
        assert.equal(await confirm.isEnabled(), false)
        await driver.findElement(By.css('dialog[open] input[type=checkbox]')).click()
        await until(`${name} on`, () => confirm.isEnabled())
      }
    ],
    ['a backup is saved', () => until('a new download', async () => (await downloads()) === backups + 1)],
    [
      `the site access button says ${NAME} and is off`,
      (text = '') => is('site access', () => js("const b = document.getElementById('allowSites'); return [b.textContent, b.disabled]"), [text, true])
    ],
    [`the labels include ${NAME}`, (name = '') => until(`the label ${name}`, async () => (await labelsKept()).includes(name))],
    [`the labels do not include ${NAME}`, (name = '') => until(`no label ${name}`, async () => !(await labelsKept()).includes(name))]
  ]
})
