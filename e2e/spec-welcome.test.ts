// The rules of spec/welcome.md, with the clouds of clouds.ts.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, before } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { release, resetCloud, routeToClouds, save, startClouds, stopClouds, cloud } from './clouds.ts'
import { NAME, NAMES, namesIn, runRules } from './rules.ts'
import * as page from './seeded.ts'
import { driver, is, js, ready, until } from './seeded.ts'

const welcomeOff = (off: boolean): Promise<unknown> =>
  driver.executeAsyncScript('const [off, done] = arguments; browser.storage.local.set({ welcomeOff: off }).then(() => done())', off)
const isOpen = (): Promise<boolean> => js("return document.querySelector('#welcomeModal').open")
const PLUS = "document.querySelector('#sparks .AddSpark:not(.GetStarted)')"

// A new tab of a FireDial that welcomes.
async function arrive(seed: page.Seed, width = 1400): Promise<void> {
  await page.seed(seed)
  await welcomeOff(false)
  await driver.manage().window().setRect({ width, height: 900 }) // seeding takes a wide one
  await page.home()
  if (!seed.sparks?.length) await until('the welcome', isOpen)
}

// As the user clicks: a sign-in takes nothing else.
const tap = async (name: string): Promise<void> => driver.findElement(By.xpath(`//dialog[@id='welcomeModal']//button[normalize-space()='${name}']`)).click()

async function closeSignIn(name: string): Promise<void> {
  cloud.closesWindow = true
  const here = await driver.getWindowHandle()
  await tap(`Sync with ${name}`)
  await until('the sign-in', async () => (await driver.getAllWindowHandles()).length === 2)
  for (const handle of await driver.getAllWindowHandles()) {
    if (handle === here) continue
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(here)
}

// Google Drive takes its time: nothing is answered until letAnswer.
async function signInAndWait(name: string): Promise<void> {
  Object.assign(cloud, { holdsAll: true, held: [] })
  await tap(`Sync with ${name}`)
  await until('the first request', () => Promise.resolve(Boolean(cloud.held?.length)))
}
function letAnswer(): void {
  cloud.holdsAll = false
  release()
}

// What another browser left in Google Drive.
async function cloudHas(title: string): Promise<void> {
  await arrive({ sparks: [] })
  const sparks = [{ id: 50, title, url: `https://example.com/${title}`, labels: [], thumb: null }]
  const doc = { views: [], labels: [], sparks, nextIds: { view: 90, spark: 90 } }
  const [device, savedAt] = ['Chrome on macOS', Date.now() - 300_000]
  const props = { version: '7', device, savedAt: String(savedAt), sparks: '1' }
  save('state.json', JSON.stringify({ version: 7, device, savedAt, doc }), props, 'sync')
}

async function restoreFrom(sparks: object[]): Promise<void> {
  // no real file dialog in the test
  await js("document.querySelector('#importFile').addEventListener('click', (event) => event.preventDefault(), { once: true })")
  await tap('Restore backup')
  await driver.findElement(By.css('.Confirm input')).click()
  await driver.findElement(By.xpath("//dialog[@open]//button[normalize-space()='Restore']")).click()
  const folder = mkdtempSync(join(tmpdir(), 'firedial-welcome-'))
  try {
    const file = join(folder, 'backup.json')
    writeFileSync(file, JSON.stringify({ format: 'firedial', views: [], sparks }))
    await driver.findElement(By.id('importFile')).sendKeys(file)
    await until('the restore', () => js("return !document.querySelector('#importDone').hidden"))
    await js("document.querySelector('#importDone').click()")
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const size = (): Promise<string> => js("const box = document.querySelector('#welcomeModal').getBoundingClientRect(); return `${box.width} ${box.height}`")
let firstSize = ''

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
const boxOf = (selector: string): Promise<Box> => js('return document.querySelector(arguments[0]).getBoundingClientRect().toJSON()', selector)
let startTile: Box

before(async () => {
  const port = await startClouds()
  await ready
  await routeToClouds(driver, port)
})

// Sync off and the welcome kept away, so the next rule starts afresh.
afterEach(async () => {
  cloud.closesWindow = false
  letAnswer()
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await page.home()
  await welcomeOff(true)
  await driver.executeAsyncScript("const done = arguments[0]; browser.runtime.sendMessage({ sync: 'stop' }).then(() => done(), () => done())")
  await until('sync stopped', async () => (await page.stored<{ on?: boolean } | undefined>('sync'))?.on !== true)
  await driver.executeAsyncScript(`const done = arguments[0]
    Promise.all([browser.storage.local.remove(['sync', 'syncBase', 'syncLink']), browser.storage.session.remove('syncToken')]).then(() => done())`)
  resetCloud()
})

after(stopClouds)

runRules('welcome.md', {
  given: [
    [
      'there is no spark',
      async () => {
        await arrive({ sparks: [] })
        firstSize = await size()
        startTile = await boxOf('#welcomeStart')
      }
    ],
    ['there is a spark', () => arrive({ sparks: [['Alpha', 'alpha']] })],
    ['the window is narrow', () => arrive({ sparks: [] }, 650)],
    [`the cloud has the spark ${NAME}`, (title = '') => cloudHas(title)]
  ],
  do: [
    [
      // the page loads anew: nothing may run in it meanwhile
      'take the tour',
      async () => {
        await tap('Take a tour')
        await driver.wait(() => js<boolean>("return document.body.classList.contains('Touring')").catch(() => false))
      }
    ],
    [`close the sign-in of ${NAME}`, (name = '') => closeSignIn(name)],
    [`sign in to ${NAME}`, (name = '') => tap(`Sync with ${name}`)],
    [`sign in to ${NAME}, which takes its time`, (name = '') => signInAndWait(name)],
    [
      'the cloud answers',
      () => {
        letAnswer()
        return Promise.resolve()
      }
    ],
    [`click the tile ${NAME}`, (name = '') => driver.findElement(By.css(`#sparks [aria-label='${name}']`)).click()],
    [
      'go right from the \\+ tile',
      async () => {
        await js(`${PLUS}.focus()`)
        await page.press(Key.ARROW_RIGHT)
      }
    ],
    ['mark all', () => driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()],
    ['restore a file without sparks', () => restoreFrom([])],
    [`restore a file with the spark ${NAME}`, (title = '') => restoreFrom([{ id: 0, title, url: 'https://example.com/new', labels: [] }])],
    [
      'end the tour',
      async () => {
        await driver.findElement(By.css('.Tour__end')).click()
        await driver.wait(() => isOpen().catch(() => false))
      }
    ]
  ],
  then: [
    [
      `the welcome reads ${NAMES}`,
      (lines = '') => is('the welcome’s words', () => js("return document.querySelector('.Slogan').innerText.split('\\n').filter(Boolean)"), namesIn(lines))
    ],
    [
      `the welcome offers ${NAMES}`,
      (names = '') =>
        is(
          'what the welcome offers',
          () =>
            js("return [...document.querySelectorAll('#welcomeModal button')].filter((each) => each.checkVisibility()).map((each) => each.textContent.trim())"),
          namesIn(names)
        )
    ],
    [
      'both screens are as big',
      async () => {
        assert.equal(await size(), firstSize)
      }
    ],
    [`the focus is on ${NAME}`, (name = '') => is('the focus', () => js('return document.activeElement.textContent.trim()'), name)],
    [
      `after the \\+ tile comes ${NAME}`,
      (name = '') => is('after the + tile', () => js(`return ${PLUS}?.nextElementSibling?.getAttribute('aria-label') ?? ''`), name)
    ],
    [
      `there is no ${NAME} tile`,
      async (name = '') => {
        await until('the page', () => js("return document.querySelector('.Rail .Row--active') !== null"))
        assert.equal(await page.count(`#sparks [aria-label='${name}']`), 0)
      }
    ],
    [`All counts ${NAME}`, (count = '') => is('All', () => js("return document.querySelector('#entries .Row--active small')?.textContent ?? ''"), count)],
    [
      'the tiles fill the width',
      async () => {
        const [dialog, first, second] = [await boxOf('#welcomeModal'), await boxOf('#welcomeStart'), await boxOf('#welcomeTour')]
        // 24 px of padding inside the border
        assert.deepEqual([first.left - dialog.left, dialog.right - second.right, second.left - first.right].map(Math.round), [25, 25, 16])
      }
    ],
    [
      '`Back` lies where `Get started` was',
      async () => {
        const back = await boxOf('#welcomeBack')
        const [x, y] = [(back.left + back.right) / 2, (back.top + back.bottom) / 2]
        assert.ok(x > startTile.left && x < startTile.right && y > startTile.top && y < startTile.bottom)
      }
    ],
    [
      'nothing scrolls',
      () => is('what scrolls', () => js("const body = document.querySelector('#welcomeModal .Modal__body'); return body.scrollHeight - body.clientHeight"), 0)
    ],
    [`its progress reads ${NAME}`, (text = '') => is('the progress', () => js("return document.querySelector('#importDetail').textContent"), text)],
    [
      'nothing of the welcome is in sight',
      () => is('the welcome in sight', () => js("return document.querySelector('#welcomeModal').checkVisibility({ visibilityProperty: true })"), false)
    ],
    ['its bar runs', () => is('a number in the bar', () => js("return document.querySelector('#importProgress').hasAttribute('value')"), false)],
    ['no card', () => is('the card', () => js("return document.querySelector('#syncCard').hidden"), true)],
    ['the page is the tour', () => until('the tour', () => js("return document.body.classList.contains('Touring')"))]
  ]
})
