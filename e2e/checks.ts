// Checks that run the same in every browser, on FireDial's page.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Button, By, Key, Origin } from 'selenium-webdriver'
import type { WebDriver } from 'selenium-webdriver'

type Until = (what: string, check: () => Promise<boolean>) => Promise<void>

export const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGO4o6ZGEmIY1TCqQW3YagAAE6ooEEB2dq0AAAAASUVORK5CYII='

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
  assert.ok(after >= before - 100, `carries on: ${before} ms, then ${after} ms`)
  await until('the end of the highlight', () => driver.executeScript("return document.querySelector('.Spark--reveal') === null"))
}

// FireDial is open outside Edit. The sort button's menu sorts the views in the sidebar too, on its
// own; a drag there goes back to their own order. Everything is undone at the end.
export async function checkViewSort(driver: WebDriver, until: Until): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
  const names = (kind = ''): Promise<string[]> => js(`return [...document.querySelectorAll("#groups .Group${kind} .Name")].map((name) => name.textContent)`)
  const shows = (what: string, order: string[]): Promise<void> => until(what, async () => (await names()).join() === order.join())
  const places = (): Promise<number[]> =>
    js(
      "return ['.RailHead .Logo', '#groups .Group', '#newGroup'].flatMap((each) => { const { x, y, width } = document.querySelector(each).getBoundingClientRect(); return [x, y, width] })"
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
    const rows = [...document.querySelectorAll('#groups .Group')]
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

// FireDial is open on All, outside Edit. In the spark dialog, a label that puts the spark into views
// has their icon and names them; it follows the labels in the field and is removed like any other.
// Everything is undone at the end.
export async function checkViewChips(driver: WebDriver, until: Until): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
  const press = (...keys: string[]): Promise<void> =>
    driver
      .actions()
      .sendKeys(...keys)
      .perform()
  const open = (dialog: string): Promise<boolean> => js('return document.querySelector(arguments[0]).open', dialog)
  const views = (): Promise<string[]> => js("return [...document.querySelectorAll('#groups .Group .Name')].map((name) => name.textContent)")
  // Each chip: its label, its tooltip, what the icon says.
  const chips = (): Promise<string[]> =>
    js(`return [...document.querySelectorAll('#sparkLabels .Chip')].map((chip) =>
      [chip.dataset.label, chip.title, chip.querySelector(':scope > .icon[role=img]')?.getAttribute('aria-label') ?? ''].join(' | '))`)
  const heights = (): Promise<number[]> =>
    js("return [...new Set([...document.querySelectorAll('#sparkLabels .Chip')].map((chip) => chip.getBoundingClientRect().height))]")
  const type = async (field: string, ...labels: string[]): Promise<void> => {
    await driver.findElement(By.css(`${field} input`)).click()
    for (const label of labels) await press(label, Key.ENTER)
  }
  const editFirst = async (): Promise<void> => {
    await click('#sparks .Spark[data-id] .EditSpark')
    await until('the spark dialog', () => open('#sparkModal'))
  }
  const save = async (): Promise<void> => {
    await click('#sparkSave')
    await until('the dialog to close', () => js("return document.querySelector('dialog[open]') === null"))
  }

  await click('#editToggle')
  await click('#groups .Group[data-kind=all]')
  const start = await views()
  for (const name of ['Bar chips', 'Foo chips']) {
    await click('#newGroup')
    await press(name, Key.ENTER)
    await until(name, () => js("return document.querySelector('#groups .Group--active .Name').textContent === arguments[0]", name))
  }
  await click('#viewFilter')
  await until('the view dialog', () => open('#ruleModal'))
  await type('#ruleInclude', 'bus', 'Bar chips')
  assert.equal(await js("return document.querySelector('#ruleModal .Chip > .icon') === null"), true, 'only the spark dialog marks them')
  await click('#ruleModal [type=submit]')
  await until('the view saved', async () => !(await open('#ruleModal')))
  await click('#groups .Group[data-kind=all]')

  await editFirst()
  const before = await chips()
  const more = async (): Promise<string[]> => (await chips()).filter((chip) => !before.includes(chip))
  await type('#sparkLabels', 'bus', 'plain chip')
  assert.deepEqual(await more(), ['bus | View: Foo chips | View: Foo chips', 'plain chip | plain chip | '])
  assert.equal((await heights()).length, 1, 'all chips as high')
  await type('#sparkLabels', 'bar chips')
  assert.deepEqual(await more(), [
    'Bar chips | Views: Bar chips, Foo chips | Views: Bar chips, Foo chips',
    'bus | View: Foo chips | View: Foo chips',
    'plain chip | plain chip | '
  ])
  await save()
  // The dialog closes before the change is kept: opened again only once the tile shows it.
  const onTile = (): Promise<string[]> =>
    js(
      "return [...document.querySelector('#sparks .Spark[data-id]').querySelectorAll('.Chip')].flatMap((chip) => chip.dataset.label ?? chip.title.split(', '))"
    )
  await until('the labels kept', async () => (await onTile()).includes('plain chip'))
  assert.equal(await js("return document.querySelector('#sparks .Spark[data-id] .Chip > .icon') === null"), true, 'not on the tiles')

  await editFirst()
  await driver.findElement(By.css('#sparkLabels [data-remove="Bar chips"]')).click()
  assert.deepEqual(await more(), ['bus | View: Foo chips | View: Foo chips', 'plain chip | plain chip | '])
  await save()
  await until('removed, nothing asked', async () => !(await onTile()).includes('Bar chips'))

  for (let step = 0; step < 8 && (await views()).length > start.length; step++) {
    const was = await js<string>("return document.querySelector('.App').textContent")
    await click('#undo')
    await until('a step back', async () => (await js("return document.querySelector('.App').textContent")) !== was)
  }
  assert.deepEqual(await views(), start)
  await click('#editToggle')
}

// The bottom row's buttons in Edit, in their order; the last slot is Remove from X or Check.
const BAR = ['trash', 'merge', 'labelBulk', 'refreshBulk', 'clearBulk', 'removeFromView', 'checkOffline']

// Those in sight, from the left, each with its place and width.
export function barRow(driver: WebDriver): Promise<string[]> {
  return driver.executeScript(
    `return arguments[0]
      .map((id) => document.getElementById(id))
      .filter((button) => button?.checkVisibility())
      .map((button) => ({ id: button.id, box: button.getBoundingClientRect() }))
      .sort((a, b) => a.box.left - b.box.left)
      .map(({ id, box }) => [id, Math.round(box.left), Math.round(box.width)].join(' '))`,
    BAR
  )
}

export const barIds = (row: readonly string[]): string[] => row.map((button) => button.split(' ')[0] ?? '')

// What stands beside Undo: '3 selected', or what was just done; '' when the box is closed.
export function tallyText(driver: WebDriver): Promise<string> {
  return driver.executeScript("return document.querySelector('.History--open #tally')?.textContent ?? ''")
}

// Those a click acts with.
export function armedButtons(driver: WebDriver): Promise<string[]> {
  return driver.executeScript("return arguments[0].filter((id) => document.getElementById(id)?.classList.contains('BarButton--armed'))", BAR)
}

// A thing on the page: the first of a selector, or the one with this name (what it shows as its
// name); part: something in it.
export type Target = string | [selector: string, name: string | null, part?: string]

// The mouse, used for real: what's pressed, dragged and dropped is what's at that point.
export function mouseOf(driver: WebDriver) {
  // Near its start, or its end: a sidebar row's name is a field in Edit.
  const spot = (target: Target, end = false): Promise<{ x: number; y: number }> => {
    const [selector, name, part] = typeof target === 'string' ? [target, null] : target
    return driver.executeScript(
      `const [selector, name, part, end] = arguments
      let node = [...document.querySelectorAll(selector)].find(
        (each) => name === null || (each.querySelector('b') ?? each.querySelector('.Name') ?? each.querySelector('span:not(.Group__icon)'))?.textContent === name)
      if (part) node = node.querySelector(part)
      node.scrollIntoView({ block: 'nearest' })
      const box = node.getBoundingClientRect()
      return { x: Math.round(end ? box.right - 12 : box.left + Math.min(40, box.width / 2)), y: Math.round(box.top + box.height / 2) }`,
      selector,
      name,
      part ?? null,
      end
    )
  }
  const at = (point: { x: number; y: number }) => ({ ...point, duration: 40, origin: Origin.VIEWPORT })
  const click = async (target: Target, { key, end = false }: { key?: string; end?: boolean } = {}): Promise<void> => {
    const point = at(await spot(target, end))
    if (key) await driver.actions().keyDown(key).perform()
    await driver.actions().move(point).click().perform()
    if (key) await driver.actions().keyUp(key).perform()
  }
  // A row of Organize is dragged by its text: beside it, a press draws the marking box.
  const grip = async (target: Target): Promise<{ x: number; y: number }> => {
    const point = await spot(target) // and scrolls it into sight
    const [selector, name] = typeof target === 'string' ? [target, null] : target
    const start = await driver.executeScript<number | null>(
      `const [selector, name] = arguments
      const node = [...document.querySelectorAll(selector)].find(
        (each) => name === null || (each.querySelector('b') ?? each.querySelector('.Name'))?.textContent === name)
      const text = node.matches('.Line, .Group[data-label]') && node.querySelector('b, .Name')
      if (!text) return null
      const range = document.createRange()
      range.selectNodeContents(text)
      return Math.ceil(range.getBoundingClientRect().left) + 3`,
      selector,
      name
    )
    return start !== null ? { x: start, y: point.y } : point
  }
  // Pressed on a thing and moved off it, still held. What takes a drop may show only now.
  const hold = async (from: Target, to: Target): Promise<void> => {
    const start = await grip(from)
    await driver
      .actions()
      .move(at(start))
      .press()
      .move(at({ x: start.x + 12, y: start.y + 10 }))
      .perform()
    await driver
      .actions()
      .move(at(await spot(to)))
      .perform()
  }
  const release = (): Promise<void> => driver.actions().release().perform()
  const pull = async (from: Target, to: Target): Promise<void> => {
    await hold(from, to)
    await release()
  }
  const wheelClick = async (target: Target): Promise<void> => {
    const point = at(await spot(target))
    await driver.actions().move(point).press(Button.MIDDLE).release(Button.MIDDLE).perform()
  }
  return { spot, click, hold, release, pull, wheelClick }
}

// Restores a backup with this in it, in the page as it is, and loads the page anew.
export async function restore(driver: WebDriver, until: Until, backup: object): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'firedial-backup-'))
  try {
    const file = join(folder, 'backup.json')
    writeFileSync(file, JSON.stringify({ format: 'firedial', ...backup }))
    await driver.findElement(By.id('importFile')).sendKeys(file)
    await until('the restore', () => driver.executeScript("return !document.querySelector('#importDone').hidden"))
    assert.equal(await driver.executeScript("return document.querySelector('#importModal').getAttribute('aria-label')"), 'Backup restored')
    await driver.executeScript("document.querySelector('#importDone').click(); history.replaceState(null, '')")
    await driver.navigate().refresh()
    await until('the page', () => driver.executeScript("return document.querySelector('#groups .Group--active') !== null"))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// FireDial is open, with site access. The most important parts of Organize, with the mouse: it
// opens, one label is dragged onto another, two duplicates become one, Check finds the gone page,
// Back returns, and an entry without sparks says so. base: a local site whose page /gone is gone.
export async function checkOrganize(driver: WebDriver, until: Until, base: string): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const mouse = mouseOf(driver)
  await restore(driver, until, {
    prefs: { mergeDuplicates: false },
    views: [],
    sparks: [
      { id: 0, title: 'Docs', url: `${base}/docs`, labels: ['wiki'] },
      { id: 1, title: 'Docs', url: `${base}/docs?from=mail`, labels: ['wikis'] },
      { id: 2, title: 'Gone', url: `${base}/gone`, labels: [] }
    ]
  })
  const labels = (): Promise<string[]> => js("return [...document.querySelectorAll('.Board .Group[data-label]')].map((row) => row.dataset.label)")
  const lines = (): Promise<string[]> => js("return [...document.querySelectorAll('.Board .Line b')].map((title) => title.textContent)")
  const open = (): Promise<string> => js("return document.querySelector('#groups .Group--active .Name').textContent")
  const picked = (): Promise<string> =>
    js("return document.querySelector('.Board .Group--active span:not(.Group__icon), .Board .Group--active .Name').textContent")
  const stored = (): Promise<number> =>
    driver.executeAsyncScript("const done = arguments[0]; browser.storage.local.get('sparks').then(({ sparks }) => done(sparks.length))")
  const entry = (name: string): Promise<void> => mouse.click(['.Board__special', name])

  await mouse.click(['#groups .Group', 'All'], { end: true })
  await js("document.querySelector('#editToggle').click()")
  const row = await barRow(driver)
  assert.deepEqual(barIds(row), ['trash', 'merge', 'labelBulk', 'refreshBulk', 'clearBulk'])
  await js("document.querySelector('#sparks .Spark[data-id]').click()")
  assert.deepEqual(await barRow(driver), row, 'nothing moves with a spark marked')
  await js("document.querySelector('#sparks .Spark[data-id]').click()")
  await mouse.click(['#groups .Group', 'Organize'], { end: true })
  await until('Organize', () => js("return document.querySelector('.Board')?.checkVisibility() === true"))
  assert.deepEqual(await js("return [...document.querySelectorAll('.Board__special span:not(.Group__icon)')].map((name) => name.textContent)"), [
    'All',
    'Duplicates',
    'Offline',
    'Unlabeled'
  ])
  assert.deepEqual(await labels(), ['wiki', 'wikis'])

  await mouse.pull('.Board .Group[data-label="wikis"]', '.Board .Group[data-label="wiki"]')
  await until('the labels as one', async () => (await labels()).join() === 'wiki')

  await entry('Duplicates')
  await until('the duplicates', async () => (await lines()).join() === 'Docs,Docs')
  await mouse.pull('.Board__twins .Line:nth-child(2)', '.Board__twins .Line:nth-child(1)')
  await until('one spark of them', async () => (await stored()) === 2)

  await entry('Offline')
  const offline = await barRow(driver)
  assert.deepEqual(barIds(offline), ['trash', 'merge', 'labelBulk', 'checkOffline'])
  await mouse.click('.Board .Group[data-label="wiki"]')
  const label = await barRow(driver)
  assert.deepEqual(barIds(label), ['trash', 'merge', 'labelBulk', 'removeFromView'])
  assert.deepEqual(label.slice(0, 3), offline.slice(0, 3), 'the same places')
  assert.equal(label[3]?.split(' ')[1], offline[3]?.split(' ')[1], 'one last slot')
  await entry('Offline')
  await driver.findElement(By.id('checkOffline')).click() // a real click: it may ask for site access
  await until('the gone page', async () => (await lines()).join() === 'Gone')

  await mouse.click(['#groups .Group', 'All'], { end: true })
  await until('All', async () => (await open()) === 'All')
  await driver.navigate().back()
  await until('back in Organize, at Offline', async () => (await open()) === 'Organize' && (await picked()) === 'Offline')

  await entry('Duplicates')
  await until('the placeholder', () => js("return document.querySelector('.Empty')?.textContent === 'No duplicate sparks'"))
  await js("document.querySelector('#editToggle').click()")
}
