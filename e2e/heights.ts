// The page in a window of every height, for Firefox, Chrome and Edge: nothing is out of reach, there's
// never a second scrollbar, and the logo stays where it is. The page stands in a frame of its own: a
// frame gets lower than any browser lets its window get.

import assert from 'node:assert/strict'
import type { WebDriver } from 'selenium-webdriver'

import { restore } from './checks.ts'

const LOW = 440 // px high, at most: read-only, without the sidebar
const ICONS = 680 // px high, at most: the built-in views are their icons alone
const NARROW = 700 // px wide, at most: read-only as well
const [LOWEST, HIGHEST, STEP] = [150, 900, 9]

// Every few px, and each px around where something changes.
const HEIGHTS = [...Array(HIGHEST - LOWEST + 1).keys()]
  .map((more) => HIGHEST - more)
  .filter((height) => height % STEP === 0 || [LOW, 552, 600, ICONS].some((change) => Math.abs(height - change) <= 2))

// Runs in the page, which holds the frame. Every height at one width: what's wrong, in words.
const WALK = `
  const [width, heights, low, icons, narrow, done] = arguments
  const frame = document.querySelector('#heights')
  const page = frame.contentWindow
  const doc = frame.contentDocument
  const one = (selector) => doc.querySelector(selector)
  const box = (selector) => one(selector).getBoundingClientRect()
  const shown = (selector) => one(selector)?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) === true
  const centre = ({ left, right }) => (left + right) / 2
  const middle = ({ top, bottom }) => (top + bottom) / 2
  const isInside = ({ top, bottom }) => top >= -1 && bottom <= page.innerHeight + 1
  const drawn = () => new Promise((next) => page.requestAnimationFrame(() => page.requestAnimationFrame(next)))
  const wrong = []
  let logoBefore = null
  let heightBefore = 0
  const walk = async () => {
    frame.style.width = width + 'px'
    for (const height of heights) {
      frame.style.height = height + 'px'
      await drawn()
      const check = (isRight, what) => isRight || wrong.push(width + 'x' + height + ': ' + what)
      const isReadOnly = width <= narrow || height <= low
      check(page.innerHeight === height, 'the page is ' + page.innerHeight + ' high')
      const { scrollHeight, clientHeight, clientWidth } = doc.documentElement
      check(scrollHeight <= clientHeight && clientWidth === page.innerWidth, 'the window scrolls: ' + scrollHeight + ' in ' + clientHeight)
      check(shown('#rows') === !isReadOnly, 'the sidebar')
      check(shown('#editToggle') === !isReadOnly, 'the Edit button')
      check(shown('#viewPick') === isReadOnly, 'the selector')
      check(one('#search').placeholder.startsWith(isReadOnly ? 'Search' : 'Search or') && (!isReadOnly || one('#search').placeholder === 'Search'), 'the hint')
      check(isInside(box('.Search')), 'the search is partly outside')
      const main = box('#main')
      check(main.height > 0 && main.bottom <= height + 1, 'the sparks end at ' + main.bottom)
      if (width > narrow) {
        const logo = box('.Logo')
        check(shown('.Logo'), 'no logo')
        check(Math.abs(middle(logo) - middle(box('.Search'))) <= 1, 'the logo is off the search by ' + (middle(logo) - middle(box('.Search'))))
        check(logo.right <= box(isReadOnly ? '#viewPick' : '.Search').left, 'the logo is under what is beside it')
        if (logoBefore) {
          const [aside, smaller] = [centre(logo) - centre(logoBefore), logoBefore.width - logo.width]
          check(Math.abs(aside) <= 0.5, 'the logo moves aside by ' + aside)
          check(smaller >= -0.1 && smaller <= 4 * (heightBefore - height), 'the logo gets smaller by ' + smaller)
        }
        heightBefore = height
        logoBefore = logo
      }
      if (isReadOnly) {
        check(Math.abs(middle(box('#viewPick button')) - middle(box('.Search'))) <= 1, 'the selector is off the search')
        check(box('#viewPick').right <= box('.Search').left, 'the selector is not left of the search')
        continue
      }
      const entries = [...doc.querySelectorAll('#entries .Row')]
      check(entries.length === 5 && entries.every((row) => isInside(row.getBoundingClientRect())), 'a built-in view is partly outside')
      check(entries.every((row) => (parseFloat(page.getComputedStyle(row.querySelector('.Name')).fontSize) === 0) === height <= icons), 'names or icons')
      check(entries.every((row) => row.querySelector('.Name').title === (height <= icons ? row.textContent.replace(/\\d+$/, '') : '')), 'the tooltips')
      const rows = one('#rows')
      const last = [...rows.querySelectorAll('.Row')].at(-1)
      last.scrollIntoView({ block: 'nearest' })
      const [end, list] = [last.getBoundingClientRect(), rows.getBoundingClientRect()]
      check(end.top >= list.top - 1 && end.bottom <= Math.min(list.bottom, box('#entries').top) + 1, 'the last view is out of reach')
    }
    return wrong
  }
  walk().then(done, (error) => done([String(error)]))`

// The selector's list in a low window: the views, then the labels, and the last one can be seen.
const PICK = `
  const [width, height, done] = arguments
  const frame = document.querySelector('#heights')
  const page = frame.contentWindow
  const doc = frame.contentDocument
  Object.assign(frame.style, { width: width + 'px', height: height + 'px' })
  const drawn = () => new Promise((next) => page.requestAnimationFrame(() => page.requestAnimationFrame(next)))
  const look = async () => {
    await drawn()
    const button = doc.querySelector('#viewPick button')
    button.click()
    await drawn()
    const options = [...doc.querySelectorAll('#viewPick .Dropdown__option')]
    const names = options.map((option) => option.textContent)
    const last = options.at(-1)
    last.scrollIntoView({ block: 'nearest' })
    const { top, bottom } = last.getBoundingClientRect()
    button.click()
    return { names, isSeen: top >= 0 && bottom <= height + 1 }
  }
  look().then(done, (error) => done({ names: [String(error)] }))`

export async function checkHeights(driver: WebDriver, until: (what: string, check: () => Promise<boolean>) => Promise<void>): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  for (const count of [3, 40]) {
    const names = Array.from({ length: count }, (_, id) => `view ${id + 1}`)
    await restore(driver, until, {
      prefs: { mergeDuplicates: false },
      views: names.map((title, id) => ({ id: id + 10, kind: 'normal', title, sort: 'manual' })),
      sparks: Array.from({ length: 30 }, (_, id) => ({ id, title: `Spark ${id}`, url: `https://${id}.example`, labels: [] }))
    })
    await js(
      "document.body.append(Object.assign(document.createElement('iframe'), { id: 'heights', src: location.pathname, style: 'position: fixed; border: 0; width: 1400px; height: 900px' }))"
    )
    await until('the page in its frame', () =>
      js(
        "return document.querySelector('#heights').contentDocument?.querySelector('#entries .Row:nth-child(5)')?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) === true"
      )
    )
    const wrong: string[] = []
    for (const width of [1400, 720, 600]) wrong.push(...(await driver.executeAsyncScript<string[]>(WALK, width, HEIGHTS, LOW, ICONS, NARROW)))
    assert.equal(wrong.length, 0, `${count} views, ${wrong.length}x:\n${wrong.slice(0, 30).join('\n')}`)
    for (const [width, height] of [
      [1400, LOW],
      [1400, 300],
      [600, 900],
      [600, 300]
    ])
      assert.deepEqual(await driver.executeAsyncScript(PICK, width, height), { names: ['All', ...names, ...names], isSeen: true })
  }
  await driver.navigate().refresh()
  await until('the page', () => js("return document.querySelector('.Rail .Row--active') !== null"))
}
