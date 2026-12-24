// Checks that run the same in every browser, on FireDial's page.

import assert from 'node:assert/strict'
import { By, Key } from 'selenium-webdriver'
import type { WebDriver } from 'selenium-webdriver'

type Until = (what: string, check: () => Promise<boolean>) => Promise<void>

const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGO4o6ZGEmIY1TCqQW3YagAAE6ooEEB2dq0AAAAASUVORK5CYII='

// The welcome is open and there are no bookmarks: importing says so and leads back to the welcome.
export async function checkNoticeAboveWelcome(driver: WebDriver, until: Until): Promise<void> {
  await driver.findElement(By.css('#welcomeModal [value=bookmarks]')).click()
  // What a click in the middle of the notification would hit.
  const above = (): Promise<boolean> =>
    driver.executeScript(`
      const stack = document.querySelector('#firedial-toasts')
      if (!stack || !document.querySelector('#welcomeModal').open) return false
      const box = stack.getBoundingClientRect()
      return stack.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))`)
  await until('the notification above the welcome', above)
  const notice = await driver.findElement(By.css('#firedial-toasts > :last-child')).getShadowRoot()
  assert.equal(await (await notice.findElement(By.css('span'))).getText(), 'No bookmarks to import')
  await (await notice.findElement(By.css('button'))).click()
  await until('the notification dismissed', () => driver.executeScript("return document.querySelector('#firedial-toasts') === null"))
  assert.equal(await driver.executeScript("return document.querySelector('#welcomeModal').open"), true, 'the welcome stays')
}

// A spark was just highlighted. An icon that comes late redraws the sparks: the new tile carries on
// with the highlight, which still ends.
export async function checkHighlightOutlivesRedraw(driver: WebDriver, until: Until): Promise<void> {
  await until('the highlight', () => driver.executeScript("return document.querySelector('.Spark--reveal') !== null"))
  const [before, after] = await driver.executeAsyncScript<[number, number | null]>(
    `
    const [src, done] = arguments
    const old = document.querySelector('.Spark--reveal')
    const at = (tile) => {
      const reveal = tile?.getAnimations().find((animation) => animation.animationName === 'reveal')
      return reveal ? reveal.currentTime - reveal.effect.getTiming().delay : null
    }
    const before = at(old)
    new MutationObserver((_, observer) => {
      if (old.isConnected) return
      observer.disconnect()
      done([before, at(document.querySelector('.Spark--reveal'))])
    }).observe(document.querySelector('#sparks'), { childList: true })
    browser.storage.local.set({ ['icon:' + new URL(old.href).origin]: { src, at: Date.now() } })`,
    ICON
  )
  assert.ok(after !== null, 'highlighted after the redraw')
  assert.ok(after >= before, `carries on: ${before} ms, then ${after} ms`)
  await until('the end of the highlight', () => driver.executeScript("return document.querySelector('.Spark--reveal') === null"))
}

// FireDial is open outside Edit. The sort button's menu sorts the views in the sidebar too, on its
// own; a drag there goes back to their own order. Everything is undone at the end.
export async function checkViewSort(driver: WebDriver, until: Until): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
  const names = (kind = ''): Promise<string[]> => js(`return [...document.querySelectorAll(".Group${kind} .Name")].map((name) => name.textContent)`)
  const shows = (what: string, order: string[]): Promise<void> => until(what, async () => (await names()).join() === order.join())
  const places = (): Promise<number[]> =>
    js(
      "return ['.RailHead .Logo', '.Group', '#newGroup'].flatMap((each) => { const { x, y, width } = document.querySelector(each).getBoundingClientRect(); return [x, y, width] })"
    )
  const button = (): Promise<string> => js("return document.querySelector('#viewSort .Dropdown__button').textContent")
  // The menu's parts, each as its head, its options and the chosen one.
  const menu = (): Promise<string[][]> =>
    js(`return [...document.querySelectorAll('#viewSort .Dropdown__part')].map((part) => [
      part.querySelector('.Dropdown__head').textContent,
      [...part.querySelectorAll('.Dropdown__option')].map((option) => option.textContent).join(),
      part.querySelector('[aria-selected=true]').textContent
    ])`)
  const chosen = async (): Promise<string | undefined> => (await menu())[1]?.[2]
  const sortViews = async (sort: string): Promise<void> => {
    await driver.findElement(By.css('#viewSort .Dropdown__button')).click()
    const options = await driver.findElements(By.css('#viewSort [aria-label=Views] .Dropdown__option'))
    for (const option of options) if ((await option.getText()) === sort) return option.click()
    assert.fail(`no ${sort}`)
  }

  const before = await places()
  await click('#editToggle')
  assert.deepEqual(await places(), before, 'nothing in the sidebar moves in Edit')
  const start = await names()
  for (const name of ['Zeta', 'view 10', 'View 9']) {
    await click('#newGroup')
    await driver.actions().sendKeys(name, Key.ENTER).perform()
    await until(name, async () => (await names()).includes(name))
  }
  const own = await names()
  const builtIn = await names(':not([data-kind=normal])')
  const normal = await names('[data-kind=normal]')
  const sparks = await button()
  assert.deepEqual(await menu(), [
    ['Sparks', 'Custom,Date added,Name,URL', sparks],
    ['Views', 'Custom,Date added,Name', 'Custom']
  ])

  await sortViews('Date added')
  await shows('the newest first', [...builtIn, ...normal.toReversed()])
  await sortViews('Name')
  const byName = [...builtIn, ...normal.toSorted(new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare)]
  await shows('by name', byName)
  assert.equal(await button(), sparks, 'the sparks keep their sort')
  await click('#undo')
  await shows('undone', [...builtIn, ...normal.toReversed()])
  await click('#redo')
  await shows('redone', byName)
  await driver.navigate().refresh()
  await shows('by name after a reload', byName)
  await click('#editToggle')

  await js(`
    const dataTransfer = new DataTransfer()
    const rows = [...document.querySelectorAll('.Group')]
    const handle = rows[0].querySelector('.Handle')
    const target = rows.at(-1)
    const fire = (node, type, more = {}) => node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...more }))
    const clientY = target.getBoundingClientRect().bottom - 2
    fire(handle, 'dragstart')
    fire(target, 'dragover', { clientY })
    fire(target, 'drop', { clientY })
    fire(handle, 'dragend')`)
  await shows('the first at the end, the others as shown', [...byName.slice(1), ...byName.slice(0, 1)])
  assert.equal(await chosen(), 'Custom')
  await click('#undo')
  await shows('by name again', byName)
  assert.equal(await chosen(), 'Name')
  await sortViews('Custom')
  await shows('their own order, as it was', own)

  for (let step = 0; step < 6; step++) {
    const { length } = await names()
    if (length === start.length) break
    const was = [await chosen(), (await names()).join()].join()
    await click('#undo')
    await until('a step back', async () => [await chosen(), (await names()).join()].join() !== was)
  }
  assert.deepEqual(await names(), start)
  await click('#editToggle')
}
