// Checks that run the same in every browser, on FireDial's page.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Button, By, Key, Origin } from 'selenium-webdriver'
import type { WebDriver } from 'selenium-webdriver'

type Until = (what: string, check: () => Promise<boolean>) => Promise<void>

export const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGO4o6ZGEmIY1TCqQW3YagAAE6ooEEB2dq0AAAAASUVORK5CYII='

// Right-clicks what the code finds. A tile may be drawn anew (its icon came late) between finding and
// clicking it: then it is found again.
export async function rightClickOn(driver: WebDriver, element: string): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      const node = await driver.executeScript<never>(`return ${element}`)
      await driver.actions().contextClick(node).perform()
      return
    } catch (error) {
      if (tries === 20 || !(error instanceof Error && error.name === 'StaleElementReferenceError')) throw error
    }
  }
}

// Clicks the + tile. The page may draw its tiles anew between finding and clicking it: then it is
// found again.
export async function clickAddSpark(driver: WebDriver): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      await driver.findElement(By.css('#sparks .AddSpark')).click()
      return
    } catch (error) {
      if (tries === 20 || !(error instanceof Error && error.name === 'StaleElementReferenceError')) throw error
    }
  }
}

// What each notification says, the newest last. One may go or give way to the next while they're
// read: then all are read again.
export async function noticeTexts(driver: WebDriver): Promise<string[]> {
  for (let tries = 1; ; tries++) {
    try {
      const hosts = await driver.findElements(By.css('#firedial-toasts > *'))
      return await Promise.all(hosts.map(async (host) => (await (await host.getShadowRoot()).findElement(By.css('span'))).getText()))
    } catch (error) {
      if (tries === 20 || !(error instanceof Error && /ShadowRoot|StaleElement/.test(error.name))) throw error
    }
  }
}

// What the newest one says, once there is one.
export async function lastNotice(driver: WebDriver, until: Until): Promise<string> {
  let texts: string[] = []
  await until('a notification', async () => {
    texts = await noticeTexts(driver)
    return texts.length > 0
  })
  return texts.at(-1) ?? ''
}

// The welcome is open and there are no bookmarks: importing says so and leads back to the welcome.
export async function checkNoticeAboveWelcome(driver: WebDriver, until: Until): Promise<void> {
  const start = await driver.findElement(By.id('welcomeStart'))
  if (await start.isDisplayed()) await start.click()
  await driver.findElement(By.css('#welcomeModal [data-action=import-bookmarks]')).click()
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
  const names = (kind = ''): Promise<string[]> => js(`return [...document.querySelectorAll("#rows .Row${kind} .Name")].map((name) => name.textContent)`)
  const shows = (what: string, order: string[]): Promise<void> => until(what, async () => (await names()).join() === order.join())
  const places = (): Promise<number[]> =>
    js(
      "return ['.RailHead .Logo', '#entries .Row', '#addRow'].flatMap((each) => { const { x, y, width } = document.querySelector(each).getBoundingClientRect(); return [x, y, width] })"
    )
  const button = (): Promise<string> => js("return document.querySelector('#viewSort .Dropdown__button').getAttribute('aria-label')")
  const entries = (): Promise<string[]> => js("return [...document.querySelectorAll('#entries .Name')].map((name) => name.textContent)")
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
  // by date added and by name must differ, or a step between the two can't be waited for
  for (const name of ['view 10', 'Zeta', 'View 9']) {
    await click('#addRow')
    await driver.actions().sendKeys(name, Key.ENTER).perform()
    await until(name, async () => (await names()).includes(name))
  }
  const own = await names()
  const builtIn = await entries()
  const sparks = (await menu())[0]?.[2]
  assert.equal(await button(), `Sort: Sparks ${sparks}, Views Custom, Labels Name`)
  assert.deepEqual(await menu(), [
    ['Sparks', 'Custom,Date added,Name,URL', sparks],
    ['Views', 'Custom,Date added,Name', 'Custom'],
    ['Labels', 'Custom,Date added,Name', 'Name']
  ])

  await sortViews('Date added')
  await shows('the newest first', own.toReversed())
  await sortViews('Name')
  const byName = own.toSorted(new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare)
  await shows('by name', byName)
  assert.equal(await button(), `Sort: Sparks ${sparks}, Views Name, Labels Name`, 'the sparks keep their sort')
  assert.deepEqual(await entries(), builtIn, 'the built-in views stay')
  await click('#undo')
  await shows('undone', own.toReversed())
  await click('#redo')
  await shows('redone', byName)
  await driver.navigate().refresh()
  await shows('by name after a reload', byName)
  await click('#editToggle')

  await js(`
    const dataTransfer = new DataTransfer()
    const rows = [...document.querySelectorAll('#rows .Row')]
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

// FireDial is open on All, outside Edit, with a spark or more. In the spark dialog, a label that puts
// the spark into views names them in its tooltip; it follows the labels in the field and is
// removed like any other.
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
  const views = (): Promise<string[]> => js("return [...document.querySelectorAll('#rows .Row .Name')].map((name) => name.textContent)")
  // Each chip: its label and its tooltip.
  const chips = (): Promise<string[]> =>
    js(`return [...document.querySelectorAll('#sparkPick .PickChip .SearchChip')].map((chip) =>
      [chip.dataset.label, chip.title].join(' | '))`)
  const heights = (): Promise<number[]> =>
    js("return [...new Set([...document.querySelectorAll('#sparkPick .PickChip')].map((chip) => chip.getBoundingClientRect().height))]")
  const type = async (field: string, ...labels: string[]): Promise<void> => {
    await driver.findElement(By.css(field)).click()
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
  const kept = (): Promise<string> =>
    driver.executeAsyncScript(
      "const done = arguments[0]; browser.storage.local.get(['sparks', 'views', 'labels']).then((found) => done(JSON.stringify(found)))"
    )

  await click('#editToggle')
  await click('#entries .Row[data-kind=all] .Name')
  const [start, untouched] = [await views(), await kept()]
  await click('.Side [data-side=labels]')
  await click('#addRow')
  await press('bus', Key.ENTER)
  await until('the label', async () => (await kept()).includes('bus'))
  await until('listed', async () => (await views()).includes('bus')) // or it would open Labels again
  await click('.Side [data-side=views]')
  await until('the views', () => js("return document.querySelector('.Side [data-side=views]').getAttribute('aria-pressed') === 'true'"))
  for (const name of ['Bar chips', 'Foo chips']) {
    await click('#addRow')
    await press(name, Key.ENTER)
    await until(name, () => js("return document.querySelector('#rows .Row--active .Name')?.textContent === arguments[0]", name))
  }
  await click('#viewFilter')
  await until('the view dialog', () => open('#viewModal'))
  await type('#filterText', '+bus', '+Bar chips')
  assert.equal(await js("return document.querySelector('#viewModal .icon[role=img]') === null"), true, 'only the spark dialog marks them')
  await click('#viewModal [type=submit]')
  await until('the view saved', async () => !(await open('#viewModal')))
  await click('#entries .Row[data-kind=all] .Name')

  await editFirst()
  const before = await chips()
  const more = async (): Promise<string[]> => (await chips()).filter((chip) => !before.includes(chip))
  await type('#sparkPick .LabelText', 'bus', 'plain chip')
  assert.deepEqual(await more(), ['bus | View: Foo chips', 'plain chip | plain chip'])
  assert.equal((await heights()).length, 1, 'all chips as high')
  await type('#sparkPick .LabelText', 'bar chips')
  // in the order added
  assert.deepEqual(await more(), ['bus | View: Foo chips', 'plain chip | plain chip', 'Bar chips | Views: Bar chips, Foo chips'])
  await save()
  // The dialog closes before the change is kept: opened again only once the tile shows it.
  const onTile = (): Promise<string[]> =>
    js(
      "return [...document.querySelector('#sparks .Spark[data-id]').querySelectorAll('.Chip')].flatMap((chip) => chip.dataset.label ?? chip.title.split(', '))"
    )
  await until('the labels kept', async () => (await onTile()).includes('plain chip'))
  assert.equal(await js("return document.querySelector('#sparks .Spark[data-id] .Chip > .icon') === null"), true, 'not on the tiles')

  await editFirst()
  await driver.findElement(By.css('#sparkPick [data-remove="Bar chips"]')).click()
  assert.deepEqual(await more(), ['bus | View: Foo chips', 'plain chip | plain chip'])
  await save()
  await until('removed, nothing asked', async () => !(await onTile()).includes('Bar chips'))

  for (let step = 0; step < 8 && (await kept()) !== untouched; step++) {
    const was = await kept()
    await click('#undo')
    await until('a step back', async () => (await kept()) !== was)
  }
  await click('.Side [data-side=views]') // the last step undone was in Labels, so that's what shows
  assert.deepEqual(await views(), start)
  assert.equal(await kept(), untouched)
  await click('#editToggle')
}

// The bottom row's buttons in Edit, in their order; the last one is Remove from X.
const BAR = ['trash', 'merge', 'labelBulk', 'previewBulk', 'removeFromView']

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
// The shapes a spark can have: what the setting calls them, and what's stored.
export const SHAPES: Readonly<Record<string, string>> = { Bar: 'list', Line: 'rows', Panel: 'wide', Rectangle: 'tiles', Square: 'square' }

export type Target = string | [selector: string, name: string | null, part?: string]

// The mouse, used for real: what's pressed, dragged and dropped is what's at that point.
export function mouseOf(driver: WebDriver) {
  // Near its start, or its end: a sidebar row's name is a field in Edit. upper: in its upper half,
  // where a drop puts what's held before it.
  const spot = (target: Target, end = false, upper = false): Promise<{ x: number; y: number }> => {
    const [selector, name, part] = typeof target === 'string' ? [target, null] : target
    return driver.executeScript(
      `const [selector, name, part, end, upper] = arguments
      let node = [...document.querySelectorAll(selector)].find(
        (each) => name === null || each.querySelector('.Name, .Title')?.textContent === name)
      if (part) node = node.querySelector(part)
      node.scrollIntoView({ block: 'nearest' })
      const box = node.getBoundingClientRect()
      return { x: Math.round(end ? box.right - 12 : box.left + Math.min(40, box.width / 2)), y: Math.round(box.top + box.height / (upper ? 4 : 2)) }`,
      selector,
      name,
      part ?? null,
      end,
      upper
    )
  }
  const at = (point: { x: number; y: number }) => ({ ...point, duration: 40, origin: Origin.VIEWPORT })
  const click = async (target: Target, { key, end = false }: { key?: string; end?: boolean } = {}): Promise<void> => {
    const point = at(await spot(target, end))
    if (key) await driver.actions().keyDown(key).perform()
    await driver.actions().move(point).click().perform()
    if (key) await driver.actions().keyUp(key).perform()
  }
  // The browser's own drag and drop: a move onto another element, even an icon's edge, only enters
  // it, and the next one within it is the dragover that can take the drop. So two more small moves.
  type Actions = ReturnType<WebDriver['actions']>
  const onto = (actions: Actions, point: { x: number; y: number }): Actions =>
    actions
      .move({ ...at(point), duration: 250 })
      .pause(300)
      .move({ ...at({ x: point.x + 3, y: point.y + 2 }), duration: 50 })
      .pause(100)
      .move({ ...at({ x: point.x + 4, y: point.y + 2 }), duration: 50 })
      .pause(300)
  const over = async (to: Target): Promise<void> => onto(driver.actions({ async: true }), await spot(to)).perform()
  // Pressed on a thing (a row: its .Handle) and moved off it, still held: all in one go, or Chrome
  // loses the drag.
  const hold = async (from: Target, to: Target, upper = false): Promise<void> => {
    const end = await spot(to, false, upper)
    const start = await spot(from)
    const pressed = driver
      .actions({ async: true })
      .move(at(start))
      .press()
      .pause(100)
      .move({ ...at({ x: start.x + 6, y: start.y + 6 }), duration: 100 })
    await onto(pressed, end).perform()
  }
  const release = (): Promise<void> => driver.actions({ async: true }).release().perform()
  const pull = async (from: Target, to: Target, { upper = false } = {}): Promise<void> => {
    await hold(from, to, upper)
    await release()
  }
  const wheelClick = async (target: Target): Promise<void> => {
    const point = at(await spot(target))
    await driver.actions().move(point).press(Button.MIDDLE).release(Button.MIDDLE).perform()
  }
  return { spot, click, hold, over, release, pull, wheelClick }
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
    await until('the page', () => driver.executeScript("return document.querySelector('.Rail .Row--active') !== null"))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

// FireDial is open, with site access. The most important parts of the sidebar's lists, with the
// mouse: one label is dragged before another, the two are merged, and the one left is dragged,
// over Views, onto the +; two duplicates become one, Check all finds the gone page, Back returns, and an
// entry without sparks says so. For Chrome and Edge: Selenium can't drop in Firefox. base: a local
// site whose page /gone is gone.
export async function checkSidebar(driver: WebDriver, until: Until, base: string): Promise<void> {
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
  // The sidebar's rows below the switch: the views, or the labels.
  const rows = (): Promise<string[]> =>
    js("return [...document.querySelectorAll('#rows .Row:not(.Row--fixed)')].filter((row) => !row.hidden).map((row) => row.querySelector('.Name').textContent)")
  const list = (): Promise<string> => js("return document.querySelector('.Side [aria-pressed=true]').textContent")
  const titles = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((title) => title.textContent)")
  const open = (): Promise<string> => js("return document.querySelector('.Rail .Row--active .Name').textContent")
  const stored = (): Promise<number> =>
    driver.executeAsyncScript("const done = arguments[0]; browser.storage.local.get('sparks').then(({ sparks }) => done(sparks.length))")
  const entry = (name: string): Promise<void> => mouse.click(['.Rail .Row', name], { end: true })
  const handle = (label: string): Target => ['#rows .Row', label, '.Handle']

  await entry('All')
  await js("document.querySelector('#editToggle').click()")
  const row = await barRow(driver)
  assert.deepEqual(barIds(row), ['trash', 'merge', 'labelBulk', 'previewBulk'])
  await js("document.querySelector('#sparks .Spark[data-id]').click()")
  assert.deepEqual(await barRow(driver), row, 'nothing moves with a spark marked')
  await js("document.querySelector('#sparks .Spark[data-id]').click()")
  assert.deepEqual(await js("return [...document.querySelectorAll('#entries .Name')].map((name) => name.textContent)"), [
    'All',
    'Duplicates',
    'Empty',
    'Offline',
    'Unlabeled'
  ])
  await js("document.querySelector('.Side [data-side=labels]').click()")
  await until('the labels', async () => (await rows()).join() === 'wiki,wikis')

  await mouse.pull(handle('wikis'), ['#rows .Row', 'wiki'], { upper: true })
  await until('the labels in the new order', async () => (await rows()).join() === 'wikis,wiki')
  await driver.executeScript(
    "for (const name of ['wiki', 'wikis']) [...document.querySelectorAll('#rows .Row')].find((row) => row.querySelector('.Name').textContent === name).querySelector('.Name').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))"
  )
  await js("document.querySelector('#merge').click()")
  await until('the labels as one', async () => (await rows()).join() === 'wiki')

  await mouse.hold(handle('wiki'), '.Side [data-side=views]')
  await until('the views, while held', async () => (await list()) === 'Views')
  await mouse.over('#addRow')
  await mouse.release()
  // the list lent stays open: it shows what's made
  await until('the label as a view', async () => (await list()) === 'Views' && (await rows()).join() === 'wiki')
  await js("document.querySelector('.Side [data-side=labels]').click()")

  await entry('Duplicates')
  await until('the duplicates', async () => (await titles()).join() === 'Docs,Docs')
  await mouse.pull('#sparks .Spark[data-id]:nth-child(2)', '#sparks .Spark[data-id]:nth-child(1)')
  await until('one spark of them', async () => (await stored()) === 2)

  await entry('wiki')
  assert.deepEqual(barIds(await barRow(driver)), ['trash', 'merge', 'labelBulk', 'previewBulk', 'removeFromView'])
  // a built-in view has only its own buttons, and what it's there for beside the search
  await entry('Offline')
  assert.deepEqual(barIds(await barRow(driver)), ['trash'])
  await driver.findElement(By.id('viewFilter')).click() // a real click: it may ask for site access
  await until('the gone page', async () => (await titles()).join() === 'Gone')

  await entry('All')
  await until('All', async () => (await open()) === 'All')
  await driver.navigate().back()
  await until('back at Offline', async () => (await open()) === 'Offline')

  await entry('Duplicates')
  await until('the placeholder', () => js("return document.querySelector('.Empty')?.textContent === 'No duplicate sparks'"))
  await js("document.querySelector('#editToggle').click()")
}

// FireDial is open, with site access. What a drop does: a spark or a label onto a view, a spark
// held over the switch onto the +, two marked labels onto Add view. Chrome and Edge only, as above.
export async function checkDrops(driver: WebDriver, until: Until, base: string): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const mouse = mouseOf(driver)
  const rule = (all: boolean, ...include: string[]): object => ({ all, include, exclude: [], words: [] })
  await restore(driver, until, {
    prefs: { mergeDuplicates: false },
    views: [
      { id: 10, kind: 'normal', title: 'Any', sort: 'name', rule: rule(false, 'news') },
      { id: 11, kind: 'normal', title: 'Strict', sort: 'name', rule: rule(true, 'news', 'help') }
    ],
    sparks: [
      { id: 0, title: 'Alpha', url: `${base}/alpha`, labels: ['news'] },
      { id: 1, title: 'Beta', url: `${base}/beta`, labels: ['web'] },
      { id: 2, title: 'Gamma', url: `${base}/gamma`, labels: ['wiki'] }
    ]
  })
  interface Kept {
    views: { title: string; order: number[]; rule: { include: string[] } }[]
    sparks: { id: number; labels: string[] }[]
  }
  const kept = (): Promise<Kept> => driver.executeAsyncScript("const done = arguments[0]; browser.storage.local.get(['views', 'sparks']).then(done)")
  const included = async (title: string): Promise<string> =>
    (await kept()).views
      .find((view) => view.title === title)
      ?.rule.include.toSorted()
      .join() ?? ''
  const titles = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((title) => title.textContent)")
  const list = (): Promise<string> => js("return document.querySelector('.Side [aria-pressed=true]').textContent")
  const row = (name: string): Target => ['#rows .Row', name]
  const handle = (label: string): Target => ['#rows .Row', label, '.Handle']
  const entry = (name: string): Promise<void> => mouse.click(['.Rail .Row', name], { end: true })
  const labels = async (): Promise<void> => {
    await js("document.querySelector('.Side [data-side=labels]').click()")
    await until('the labels', async () => (await list()) === 'Labels')
  }
  // Held over the switch, what's dragged opens the views.
  const lend = async (from: Target): Promise<void> => {
    await mouse.hold(from, '.Side [data-side=views]')
    await until('the views, while held', async () => (await list()) === 'Views')
  }

  await entry('All')
  await js("document.querySelector('#editToggle').click()")

  await mouse.pull('#sparks .Spark[data-id]:nth-child(2)', row('Any'))
  await entry('Any')
  await until('the spark in the view', async () => (await titles()).join() === 'Alpha,Beta')

  await entry('All')
  await labels()
  await lend(handle('wiki'))
  await mouse.over(row('Strict'))
  assert.equal(await js("return document.querySelector('.Row--drop') === null"), true, 'Match all takes no label')
  await mouse.release()
  await until('the labels again', async () => (await list()) === 'Labels')
  assert.equal(await included('Strict'), 'help,news')

  await lend(handle('wiki'))
  await mouse.over(row('Any'))
  await mouse.release()
  await until('the label in the filter', async () => (await included('Any')) === 'Any,news,wiki')
  await until('the labels again', async () => (await list()) === 'Labels')

  await lend('#sparks .Spark[data-id]:nth-child(3)')
  await mouse.over('#addRow')
  await mouse.release()
  await until('the name field', () => js("return document.activeElement.matches('.AddRowInput')"))
  await driver.actions().sendKeys('Dropped', Key.ENTER).perform()
  await until('the new view', async () => (await kept()).views.some((view) => view.title === 'Dropped'))
  assert.equal(await list(), 'Views', 'the list lent stays open')
  await entry('Dropped')
  await until('its spark', async () => (await titles()).join() === 'Gamma')

  await entry('All')
  await labels()
  await mouse.click(row('web'), { end: true, key: Key.CONTROL })
  await mouse.click(row('wiki'), { end: true, key: Key.CONTROL })
  const views = (await kept()).views.length
  // onto its word: at the edge of the icon the last small move would only enter, and drop nothing
  await mouse.pull(handle('web'), '#viewFilter span')
  await until('one view of both', async () => (await kept()).views.length === views + 1)
  const made = (await kept()).views.find((view) => !['All', 'Any', 'Strict', 'Dropped'].includes(view.title))
  assert.deepEqual(made?.rule.include, [made?.title, 'web', 'wiki'])
  await js("document.querySelector('#editToggle').click()")
}

// With site access: Refresh takes the page's picture in front and goes back to FireDial. A page that's
// gone, or a site that doesn't answer, leaves the old one. base: as for checkSidebar.
export async function checkPreviews(driver: WebDriver, until: Until, base: string): Promise<void> {
  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const urls = [`${base}/there`, `${base}/gone`, 'http://127.0.0.1:1/']
  await restore(driver, until, {
    prefs: { mergeDuplicates: false },
    views: [],
    sparks: urls.map((url, id) => ({ id, title: `Spark ${id}`, url, labels: [], thumb: ICON }))
  })
  const home = await driver.getWindowHandle()
  await js("document.querySelector('#editToggle').click()")
  await js("document.querySelectorAll('#sparks .Spark[data-id]').forEach((spark) => spark.click())")
  await driver.findElement(By.id('previewBulk')).click()
  await driver.findElement(By.css('#previewMenu .Dropdown__option')).click()
  await until('the result', () => js("return document.querySelector('#firedial-toasts') !== null"))
  assert.deepEqual(await driver.getAllWindowHandles(), [home], 'the tabs closed')
  const notice = await driver.findElement(By.css('#firedial-toasts > :last-child')).getShadowRoot()
  assert.equal(await (await notice.findElement(By.css('span'))).getText(), 'Refreshed 1 of 3 previews')
  const changed = await driver.executeAsyncScript(
    `const [old, done] = arguments
    browser.storage.local.get(null).then((all) => done(all.sparks.toSorted((a, b) => a.id - b.id).map(({ thumb }) => all['thumb:' + thumb] !== old)))`,
    ICON
  )
  assert.deepEqual(changed, [true, false, false])
}
