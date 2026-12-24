// Organize in a real Firefox, what's done with the mouse with the mouse: its entries and labels,
// marking, merging, dragging and deleting there, duplicates, Offline, opening, Back and Forward.
// Each test restores a backup of its own first, so none depends on another.

import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type firefox from 'selenium-webdriver/firefox.js'
import { checkOrganize, mouseOf, restore } from './checks.ts'
import type { Target } from './checks.ts'
import { installFireDial, NEWTAB, startFirefox, until as untilIn } from './firefox.ts'

// Selenium has the wheel, its types don't yet.
interface Wheel {
  scroll: (x: number, y: number, deltaX: number, deltaY: number) => { perform: () => Promise<void> }
}
const hasWheel = (actions: object): actions is Wheel => 'scroll' in actions

const server = createServer((request, response) => {
  if (request.url === '/gone') response.statusCode = 404
  response.setHeader('content-type', 'text/html')
  response.end(`<!doctype html><title>Page ${request.url ?? ''}</title>`)
}).listen(0, '127.0.0.1')

const folder = mkdtempSync(join(tmpdir(), 'firedial-organize-'))

let driver: firefox.Driver
let mouse: ReturnType<typeof mouseOf>
let base = ''

const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
const press = (...keys: string[]): Promise<void> =>
  driver
    .actions()
    .sendKeys(...keys)
    .perform()
const until = (what: string, check: () => Promise<boolean>): Promise<void> => untilIn(driver, what, check)
const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
const is = <T>(what: string, read: () => Promise<T>, wanted: T): Promise<void> =>
  until(what, async () => JSON.stringify(await read()) === JSON.stringify(wanted)).catch(async () => {
    assert.deepEqual(await read(), wanted, what)
  })
const texts = (selector: string): Promise<string[]> => js('return [...document.querySelectorAll(arguments[0])].map((node) => node.textContent)', selector)
const count = (selector: string): Promise<number> => js('return document.querySelectorAll(arguments[0]).length', selector)
const visible = (selector: string): Promise<boolean> => js('return document.querySelector(arguments[0])?.checkVisibility() === true', selector)
const stored = <T>(key: string): Promise<T> =>
  driver.executeAsyncScript<T>('const [key, done] = arguments; browser.storage.local.get(key).then((found) => done(found[key]))', key)

const viewNames = (): Promise<string[]> => texts('#groups .Group .Name')
const openView = (): Promise<string> => js("return document.querySelector('#groups .Group--active .Name').textContent")
const labels = (): Promise<string[]> => js("return [...document.querySelectorAll('.Board .Group[data-label]')].map((row) => row.dataset.label)")
// Each label row with its count.
const counted = (): Promise<string[]> =>
  js("return [...document.querySelectorAll('.Board .Group[data-label]')].map((row) => `${row.dataset.label} ${row.querySelector('small')?.textContent}`)")
const marked = (): Promise<string[]> => js("return [...document.querySelectorAll('.Board .Group--marked')].map((row) => row.dataset.label)")
const lines = (): Promise<string[]> => texts('.Board .Line b')
const markedLines = (): Promise<string[]> => texts('.Board .Line--marked b')
const picked = (): Promise<string> => js("return document.querySelector('.Board .Group--active span, .Board .Group--active .Name')?.textContent")
const tiles = (): Promise<string[]> => texts('#sparks .Spark[data-id] .Title')
const sparks = async (): Promise<string[]> =>
  (await stored<{ title: string; labels: string[] }[]>('sparks')).map((spark) => `${spark.title}: ${spark.labels.toSorted().join()}`)

const entry = (name: string): Target => ['.Board__special', name]
const label = (name: string): Target => [`.Board .Group[data-label="${name}"]`, null]
const labelName = (name: string): Target => [`.Board .Group[data-label="${name}"]`, null, '.Name']
const line = (title: string): Target => ['.Board .Line', title]
const view = (name: string): Target => ['#groups .Group', name]
const pick = (target: Target, key?: string): Promise<void> => mouse.click(target, key ? { key } : {})
const open = async (name: string, key?: string): Promise<void> => mouse.click(view(name), { end: true, ...(key ? { key } : {}) })
const undo = (): Promise<void> => click('#undo')
const redo = (): Promise<void> => click('#redo')
const edit = (): Promise<void> => click('#editToggle')

const home = async (): Promise<void> => {
  await driver.get('about:blank')
  await driver.get(NEWTAB)
  await until('the page', () => js("return document.querySelector('#groups .Group--active') !== null"))
}

interface Seed {
  views?: string[]
  sparks?: [title: string, path: string, ...labels: string[]][]
  labels?: string[]
  checks?: object // offline checks, by URL
}

const SPARKS: NonNullable<Seed['sparks']> = [
  ['Alpha', 'alpha', 'news'],
  ['Beta', 'beta', 'web'],
  ['Gamma', 'gamma', 'news', 'web'],
  ['Delta', 'delta'],
  ['Docs', 'docs', 'wiki'],
  ['Docs', 'docs?from=mail', 'help']
]

// All, with these sparks, views (each shows the label of its name) and labels kept without a spark.
async function seed({ views = [], sparks = SPARKS, labels = [], checks = {} }: Seed = {}): Promise<void> {
  await home()
  await restore(driver, until, {
    prefs: { mergeDuplicates: false },
    checks,
    views: views.map((title, id) => ({ id: id + 10, kind: 'normal', title, sort: 'name' })),
    labels,
    sparks: sparks.map(([title, path, ...of], id) => ({ id, title, url: `${base}/${path}`, labels: of }))
  })
  await open('All')
  await until('All', async () => (await openView()) === 'All')
}

// Organize, in Edit unless told otherwise.
async function organize(data: Seed = {}, { editing = true } = {}): Promise<void> {
  await seed(data)
  if (editing) await edit()
  await open('Organize')
  await until('Organize', () => visible('.Board'))
}

async function type(text: string): Promise<void> {
  await press(text, Key.ENTER)
}

// Closes every tab a click opened, once there are this many.
async function closeTabs(what: string, opened: number): Promise<void> {
  const [current] = await driver.getAllWindowHandles()
  assert.ok(current)
  await until(what, async () => (await driver.getAllWindowHandles()).length === opened + 1)
  for (const handle of (await driver.getAllWindowHandles()).filter((each) => each !== current)) {
    await driver.switchTo().window(handle)
    await driver.close()
  }
  await driver.switchTo().window(current)
}

before(async () => {
  await new Promise((resolve) => server.once('listening', resolve))
  const address: string | AddressInfo | null = server.address()
  assert.ok(address !== null && typeof address === 'object')
  base = `http://127.0.0.1:${address.port}`
  driver = startFirefox({
    'extensions.webextOptionalPermissionPrompts': false, // site access granted when asked
    'browser.download.dir': folder,
    'browser.download.folderList': 2,
    'browser.download.useDownloadDir': true,
    'browser.download.alwaysOpenPanel': false
  })
  mouse = mouseOf(driver)
  await installFireDial(driver)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
})

after(async () => {
  await driver.quit()
  server.close()
  rmSync(folder, { recursive: true, force: true })
})

test('Organize lists Duplicates, Offline and Unlabeled, then the labels, and does not turn Edit on', async () => {
  await organize({ views: ['Work'] }, { editing: false })
  assert.deepEqual(await viewNames(), ['All', 'Organize', 'Work'])
  assert.deepEqual(await texts('.Board__special span'), ['Duplicates', 'Offline', 'Unlabeled'])
  assert.deepEqual(await labels(), ['help', 'news', 'web', 'wiki', 'Work'])
  assert.equal(
    await js(`const rows = [...document.querySelectorAll('.Board__special, .Board .Group[data-label]')]
      return rows.map((row) => row.matches('.Board__special')).join()`),
    'true,true,true,false,false,false,false,false'
  )
  assert.ok(await js("return !document.body.classList.contains('editing')"), 'still not in Edit')
  await pick(entry('Offline'))
  assert.equal(await visible('#checkOffline'), false, 'Check is for Edit')
  await edit()
  await until('Check', () => visible('#checkOffline'))
  const settings = await js<string[]>("return [...document.querySelectorAll('.Options [data-setting]')].map((setting) => setting.dataset.setting)")
  assert.ok(settings.includes('all') && settings.includes('organize'), settings.join())
  assert.ok(!settings.includes('unlabeled') && !settings.includes('offline'), settings.join())
  assert.equal(await js("return document.querySelector('[data-setting=counts]').closest('.Section').querySelector('.Section__head').textContent"), 'Look')
})

test('a click picks an entry or a label and shows its sparks', async () => {
  await organize({}, { editing: false })
  await pick(entry('Unlabeled'))
  await is('unlabeled', lines, ['Delta'])
  await pick(label('web'))
  await is('web', lines, ['Beta', 'Gamma'])
  assert.equal(await picked(), 'web')
  assert.deepEqual(await texts('.Board .Line:nth-child(2) .Line__labels .Chip'), ['news'], 'the other labels')
  await pick(entry('Duplicates'))
  await is('the duplicates', lines, ['Docs', 'Docs'])
  assert.equal(await picked(), 'Duplicates')
})

test('every entry and its sparks start at the same height, and nothing moves from one to another, in Edit and not', async () => {
  await driver.manage().window().setRect({ width: 1920, height: 1000 })
  try {
    await organize({ checks: { [`${base}/beta`]: { at: Date.now(), offline: true } } }, { editing: false })
    const places = new Set<string>()
    for (const editing of [false, true]) {
      if (editing) await edit()
      for (const target of [entry('Duplicates'), entry('Offline'), entry('Unlabeled'), label('web')]) {
        await pick(target)
        await until('its sparks', async () => (await lines()).length > 0)
        const [first = 0, spark = 0, ...rest] = await js<number[]>(`
          const at = (selector) => document.querySelector(selector).getBoundingClientRect()
          const [entry, line] = [at('.Board__special'), at('.Board .Line')]
          return [entry.top, line.top, entry.left, line.left, at('#groups .Group').top].map(Math.round)`)
        assert.equal(spark, first, 'the first spark level with the first entry')
        places.add([first, ...rest].join())
      }
    }
    assert.equal(places.size, 1, [...places].join(' | '))
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
})

test('one setting shows and hides the counts of the views and of Organize', async () => {
  await organize({ views: ['Work'] })
  const counts = (): Promise<number> =>
    js("return [...document.querySelectorAll('#groups .Group small, .Board .Group small')].filter((each) => each.textContent && each.checkVisibility()).length")
  await until('the counts', async () => (await counts()) > 5)
  assert.ok((await count('.Board__special small')) > 0)
  await click('[data-setting="counts"] [data-value="off"]')
  await is('no counts', counts, 0)
  await click('[data-setting="counts"] [data-value="on"]')
  await until('the counts back', async () => (await counts()) > 5)
})

test('a label added with + stays without a spark, also after a reload, and Undo takes it away', async () => {
  await organize()
  await pick('.Board__labels > .NewGroup')
  await type('Zoo')
  await is('the new label, picked', picked, 'Zoo')
  assert.deepEqual(await lines(), [])
  assert.ok((await counted()).includes('Zoo 0'))
  await home()
  await open('Organize')
  await until('still there', async () => (await labels()).includes('Zoo'))
  await edit()
  await undo()
  await until('undone', async () => !(await labels()).includes('Zoo'))
  await redo()
  await until('redone', async () => (await labels()).includes('Zoo'))
})

test('a label is renamed in place, and onto the name of another the two become one', async () => {
  await organize({ views: ['web'] })
  await pick(labelName('news'))
  await pick(labelName('news'))
  await until('the field', () => visible('.Board .NameInput'))
  await type('press')
  await is('renamed', labels, ['help', 'press', 'web', 'wiki'])
  await is('on its sparks', sparks, ['Alpha: press', 'Beta: web', 'Gamma: press,web', 'Delta: ', 'Docs: wiki', 'Docs: help'])
  await pick(labelName('press'))
  await until('the field', () => visible('.Board .NameInput'))
  await type('WEB')
  await is('one of the two', labels, ['help', 'web', 'wiki'])
  await is('on the sparks of both', counted, ['help 1', 'web 3', 'wiki 1'])
  assert.deepEqual(await viewNames(), ['All', 'Organize', 'web'])
  await undo()
  await is('undone', labels, ['help', 'press', 'web', 'wiki'])
})

test('labels become one with Merge or by dragging one onto another, and their views with them', async () => {
  await organize({ views: ['news', 'web'] })
  await pick(label('news'))
  await pick(label('web'), Key.CONTROL)
  assert.deepEqual(await marked(), ['news', 'web'], 'the picked one counts')
  await pick(label('web'))
  assert.deepEqual(await marked(), ['news'], 'a click unmarks')
  assert.equal(await visible('#merge'), false, 'one alone')
  await pick(label('web'), Key.CONTROL)
  await mouse.click('#merge')
  await is('the first marked stays', labels, ['help', 'news', 'wiki'])
  await is('one view', viewNames, ['All', 'Organize', 'news'])
  await is('with the sparks of both', counted, ['help 1', 'news 3', 'wiki 1'])
  await undo()
  await is('undone', viewNames, ['All', 'Organize', 'news', 'web'])
  await mouse.pull(labelName('wiki'), label('help'))
  await is('dragged: the one dropped on stays', labels, ['help', 'news', 'web'])
  await is('with the sparks of both', counted, ['help 2', 'news 2', 'web 2'])
})

test('a label deleted takes its view along and leaves the sparks, asks nothing, and Undo brings all back', async () => {
  await organize({ views: ['web'] })
  await mouse.pull(labelName('web'), '#trash')
  await is('gone', labels, ['help', 'news', 'wiki'])
  assert.deepEqual(await viewNames(), ['All', 'Organize'])
  assert.equal(await count('dialog[open]'), 0, 'no question')
  assert.equal((await sparks()).length, 6)
  assert.ok((await sparks()).includes('Beta: '))
  await undo()
  await is('back', labels, ['help', 'news', 'web', 'wiki'])
  assert.deepEqual(await viewNames(), ['All', 'Organize', 'web'])
  await pick(label('help'))
  await pick(label('news'), Key.CONTROL)
  await mouse.click('#trash')
  await is('two at once', labels, ['web', 'wiki'])
})

test('a label emptied in Organize stays without a spark, also through Undo, Redo and a backup', async () => {
  await organize()
  await pick(label('help'))
  await mouse.pull(line('Docs'), '#trash')
  await is('empty', counted, ['help 0', 'news 2', 'web 2', 'wiki 1'])
  await undo()
  await is('the spark back', counted, ['help 1', 'news 2', 'web 2', 'wiki 1'])
  await redo()
  await is('empty again', counted, ['help 0', 'news 2', 'web 2', 'wiki 1'])
  await pick(label('wiki'))
  await pick(line('Docs'))
  await click('#removeFromView')
  await is('removed from its only spark', counted, ['help 0', 'news 2', 'web 2', 'wiki 0'])
  const before = readdirSync(folder)
  await click('[data-action="export"]')
  const file = (): string | undefined => readdirSync(folder).find((name) => !before.includes(name) && name.endsWith('.json'))
  await until('the backup', () => Promise.resolve(file() !== undefined))
  const backup: unknown = JSON.parse(readFileSync(join(folder, file() ?? ''), 'utf8'))
  assert.ok(typeof backup === 'object' && backup !== null && 'labels' in backup && Array.isArray(backup.labels))
  assert.deepEqual(backup.labels.map(String).toSorted(), ['help', 'wiki'])
  await home()
  await restore(driver, until, backup)
  await open('Organize')
  await is('restored', counted, ['help 0', 'news 2', 'web 2', 'wiki 0'])
})

test('a spark is renamed in place, and marked one by one or as a range', async () => {
  await organize()
  await pick(label('web'))
  await pick(line('Beta'))
  assert.equal(await count('.Line--only'), 1)
  await mouse.click(['.Board .Line', 'Beta', 'b'])
  await until('the field', () => visible('.Board .Line .NameInput'))
  await type('Bravo')
  await is('renamed', lines, ['Bravo', 'Gamma'])
  await undo()
  await is('undone', lines, ['Beta', 'Gamma'])

  await pick(entry('Duplicates'))
  await pick(label('news'))
  await pick(line('Alpha'))
  await pick(line('Gamma'), Key.SHIFT)
  assert.deepEqual(await markedLines(), ['Alpha', 'Gamma'])
  await pick(line('Alpha'))
  assert.deepEqual(await markedLines(), ['Gamma'], 'a click unmarks')
  await pick(line('Alpha'), Key.CONTROL)
  assert.deepEqual(await markedLines(), ['Alpha', 'Gamma'])
  await press(Key.ESCAPE)
  assert.deepEqual(await markedLines(), [])
})

test('sparks dragged onto a label, a view, the + of the views or Delete', async () => {
  await organize({ views: ['Work'] })
  await pick(entry('Unlabeled'))
  await mouse.pull(line('Delta'), label('web'))
  await is('the label', lines, [])
  assert.ok((await sparks()).includes('Delta: web'))
  await undo()
  await is('undone', lines, ['Delta'])

  await mouse.pull(line('Delta'), view('Work'))
  await is('into the view', lines, [])
  assert.ok((await sparks()).includes('Delta: Work'))
  assert.equal(await openView(), 'Organize', 'still here')
  await undo()
  await is('undone', lines, ['Delta'])

  await mouse.pull(line('Delta'), '#newGroup')
  await until('the name asked', () => visible('.NewGroupInput'))
  await type('Fresh')
  await is('a new view', viewNames, ['All', 'Organize', 'Work', 'Fresh'])
  assert.ok((await sparks()).includes('Delta: Fresh'))
  assert.equal(await openView(), 'Organize')
  await undo()
  await is('in one step', viewNames, ['All', 'Organize', 'Work'])
  await is('and the spark unlabeled', lines, ['Delta'])

  await pick(label('news'))
  await pick(line('Alpha'))
  await pick(line('Gamma'), Key.CONTROL)
  await mouse.pull(line('Alpha'), '#trash')
  await is('both deleted', lines, [])
  assert.equal((await sparks()).length, 4)
  await undo()
  await is('back', lines, ['Alpha', 'Gamma'])
})

test('duplicates become one with Merge or by dragging, with the labels of both, and Undo parts them', async () => {
  await organize()
  await pick(entry('Duplicates'))
  const first: Target = '.Board__twins .Line:nth-child(1)'
  const second: Target = '.Board__twins .Line:nth-child(2)'
  await pick(second)
  assert.equal(await visible('#merge'), false, 'one alone')
  await pick(first)
  await mouse.click('#merge')
  await is('one, still listed', lines, ['Docs'])
  assert.equal((await sparks()).filter((spark) => spark.startsWith('Docs')).join(), 'Docs: help,wiki')
  await undo()
  await is('two again', lines, ['Docs', 'Docs'])
  await mouse.pull(second, first)
  await is('by dragging', lines, ['Docs'])
  assert.equal((await sparks()).filter((spark) => spark.startsWith('Docs')).join(), 'Docs: help,wiki')
  await undo()
  await is('two again', lines, ['Docs', 'Docs'])
})

test('views marked in the sidebar become one with Merge', async () => {
  await seed({ views: ['news', 'web'] })
  await edit()
  await open('news')
  await is('its sparks', tiles, ['Alpha', 'Gamma'])
  await open('web', Key.CONTROL)
  await is('both marked, the open one too', () => texts('#groups .Group--marked .Name'), ['news', 'web'])
  assert.equal(await openView(), 'news')
  await open('web')
  await is('a click unmarks', () => texts('#groups .Group--marked .Name'), ['news'])
  await open('web', Key.CONTROL)
  await mouse.click('#merge')
  await is('one view', viewNames, ['All', 'Organize', 'news'])
  await is('with the sparks of both', tiles, ['Alpha', 'Beta', 'Gamma'])
  await undo()
  await is('undone', viewNames, ['All', 'Organize', 'news', 'web'])
})

test('Offline has no count before the first Check; its link asks for access and lists the gone pages', async () => {
  await organize(
    {
      sparks: [
        ['Here', 'here'],
        ['Gone', 'gone']
      ]
    },
    { editing: false }
  )
  await js('return browser.permissions.remove({ origins: ["<all_urls>"] })')
  const small = (): Promise<string> =>
    js(
      "return [...document.querySelectorAll('.Board__special')].find((row) => row.querySelector('span').textContent === 'Offline').querySelector('small')?.textContent ?? ''"
    )
  await pick(entry('Offline'))
  assert.equal(await small(), '')
  await driver.findElement(By.css('.Empty__action')).click() // a real click: it asks for site access
  await is('the gone page', lines, ['Gone'])
  assert.equal(await small(), '1')
  await edit()
  await pick(line('Gone'))
  await mouse.click('#trash')
  await is('deleted', lines, [])
  await undo()
  await is('back', lines, ['Gone'])
})

test('the arrow opens in new tabs, at its edges too, and so does a wheel click; nothing is marked or picked by it', async () => {
  await organize()
  await pick(label('web'))
  await driver.executeAsyncScript('requestAnimationFrame(() => requestAnimationFrame(arguments[0]))') // rows are laid out when they're drawn
  // Every corner of a row's end is the arrow's.
  const misses = await js<string[]>(`
    return [...document.querySelectorAll('.Board .Line, .Board .Group[data-label]')].flatMap((row) => {
      row.scrollIntoView({ block: 'nearest' })
      const box = row.getBoundingClientRect()
      return [[box.right - 1, box.top + 1], [box.right - 1, box.bottom - 2], [box.right - 50, box.top + 1], [box.right - 50, box.bottom - 2]]
        .filter(([x, y]) => !document.elementFromPoint(x, y)?.closest('.Open'))
        .map((at) => row.dataset.label ?? row.querySelector('b').textContent)
    })`)
  assert.deepEqual(misses, [])
  await mouse.click(['.Board .Line', 'Beta', '.Open'])
  await closeTabs('the spark in a tab', 1)
  assert.deepEqual(await markedLines(), [])
  await mouse.wheelClick(['.Board .Line', 'Beta', '.Open'])
  await closeTabs('a wheel click on a spark', 1)
  await mouse.click([`.Board .Group[data-label="news"]`, null, '.Open'])
  await closeTabs("the label's sparks", 2)
  assert.equal(await picked(), 'web', 'not picked by it')
  await mouse.wheelClick([`.Board .Group[data-label="news"]`, null, '.Open'])
  await closeTabs('a wheel click on its arrow', 2)
  await mouse.wheelClick(labelName('news'))
  await closeTabs('a wheel click on its name', 2)
  assert.equal(await picked(), 'web')
})

test('the wheel scrolls the labels while a spark is held, and Escape lets go of it', async () => {
  const many = Array.from({ length: 60 }, (_, index) => `label ${String(index).padStart(2, '0')}`)
  await organize({ labels: many, sparks: [['Delta', 'delta']] })
  await pick(entry('Unlabeled'))
  await mouse.hold(line('Delta'), label('label 03'))
  const scrolled = (): Promise<number> => js("return document.querySelector('.Board__labels > .Board__list').scrollTop")
  const before = await scrolled()
  const over = await mouse.spot(label('label 03'))
  const wheel = driver.actions()
  assert.ok(hasWheel(wheel))
  await wheel.scroll(over.x, over.y, 0, 240).perform()
  await until('scrolled', async () => (await scrolled()) > before)
  await press(Key.ESCAPE)
  await mouse.release()
  assert.equal(await count('.Dragged, .Group--drop'), 0)
  assert.deepEqual(await sparks(), ['Delta: '])
})

test('Back and Forward go between Organize, with what was picked, and the views', async () => {
  await organize({ views: ['web'] }, { editing: false })
  await pick(label('news'))
  await open('web')
  await until('the view', async () => (await openView()) === 'web')
  await driver.navigate().back()
  await is('back in Organize', openView, 'Organize')
  await is('with the label picked', picked, 'news')
  await is('and its sparks', lines, ['Alpha', 'Gamma'])
  await driver.navigate().back()
  await is('back in All', openView, 'All')
  await driver.navigate().forward()
  await is('forward to Organize', openView, 'Organize')
  await driver.navigate().forward()
  await is('forward to the view', openView, 'web')
  await is('its sparks', tiles, ['Beta', 'Gamma'])
})

test('a name being typed is kept when something else is clicked, and the click counts too', async () => {
  await organize()
  await pick(labelName('news'))
  await pick(labelName('news'))
  await until('the field', () => visible('.Board .NameInput'))
  await press('press')
  await pick(label('web'))
  await is('the label renamed', labels, ['help', 'press', 'web', 'wiki'])
  await is('and the other picked', picked, 'web')
  await pick(line('Beta'))
  await mouse.click(['.Board .Line', 'Beta', 'b'])
  await until('the field', () => visible('.Board .Line .NameInput'))
  await press('Bravo')
  await pick(entry('Unlabeled'))
  await is('the other entry picked', lines, ['Delta'])
  assert.ok((await sparks()).includes('Bravo: web'))
})

test('a narrow window has no Organize', async () => {
  await organize({ views: ['web'] }, { editing: false })
  await driver.manage().window().setRect({ width: 640, height: 700 })
  try {
    await until('the slim page', () => js("return getComputedStyle(document.querySelector('#groupPick')).display !== 'none'"))
    await is('another view shown', () => visible('.Board'), false)
    const offered = await js<string[]>("return [...document.querySelectorAll('#groupPick .Dropdown__option')].map((option) => option.textContent)")
    assert.ok(offered.some((name) => name.includes('web')) && !offered.some((name) => name.includes('Organize')), offered.join())
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
})

test('the search from Organize shows the sparks it finds, and Organize is back once it is cleared', async () => {
  await organize({}, { editing: false })
  await pick(label('web'))
  await driver.findElement(By.id('search')).click()
  await press('alpha')
  await is('the match', tiles, ['Alpha'])
  assert.equal(await visible('.Board'), false)
  await press(Key.ESCAPE)
  await press(Key.ESCAPE)
  await until('Organize again', () => visible('.Board'))
  await is('where it was', picked, 'web')
})

test('a page without sparks has one link that helps, or says in a few words that there is nothing to do', async () => {
  await organize({ sparks: [['Alpha', 'alpha', 'news']], labels: ['empty'] }, { editing: false })
  const note = (): Promise<string> =>
    js(
      "return [...document.querySelectorAll('.Empty')].filter((each) => each.checkVisibility()).map((each) => each.textContent + (each.querySelector('.Empty__action') ? ' [link]' : '')).join()"
    )
  const add = async (path: string): Promise<void> => {
    await click('.Empty__action')
    await until('Add spark', () => js("return document.querySelector('#sparkModal').open"))
    await driver.findElement(By.css('#sparkModal [name=url]')).sendKeys(`${base}/${path}`)
    await click('#sparkSave')
  }
  await pick(entry('Duplicates'))
  await is('no duplicates', note, 'No duplicates')
  await pick(entry('Unlabeled'))
  await is('nothing unlabeled', note, 'No unlabeled sparks')
  await pick(label('empty'))
  await is('a label without sparks', note, 'Add spark [link]')
  await add('one')
  await is('its spark', counted, ['empty 1', 'news 1'])
  await is('no note', note, '')
  await edit()
  await pick(entry('Offline'))
  await is('in Edit the button is there', note, 'Not checked yet')
  await click('#newGroup')
  await type('Fresh')
  await until('the view', async () => (await viewNames()).includes('Fresh'))
  await open('Fresh')
  await is('a new view in Edit has its +', note, '')
  await edit()
  await is('outside Edit', note, 'Add spark [link]')
  await add('two')
  await until('the spark in the view', async () => (await tiles()).length === 1)
  await driver.findElement(By.id('search')).click()
  await press('nothing like it', Key.ESCAPE)
  await is('nothing found', note, 'Clear search [link]')
  await click('.Empty__action')
  await until('cleared', () => js("return document.querySelector('#search').value === ''"))
  await is('the sparks back', note, '')
})

test('data with the views that are gone loads cleanly, from a backup and from storage', async () => {
  const gone = ['unlabeled', 'offline', 'unsorted'].map((kind, index) => ({ id: index + 90, kind, title: kind, sort: 'name', order: [] }))
  const clean = async (): Promise<void> => {
    await is('the views', viewNames, ['All', 'Organize', 'web'])
    assert.equal(await visible('#bootError'), false)
  }
  await home()
  await restore(driver, until, {
    prefs: { showUnlabeled: true, showOffline: true },
    views: [...gone, { id: 1, kind: 'normal', title: 'web' }],
    sparks: [{ id: 0, title: 'Beta', url: `${base}/beta`, labels: ['web'] }]
  })
  await clean()
  await driver.executeAsyncScript(
    `const [gone, done] = arguments
    browser.storage.local.get(['views', 'prefs']).then(({ views, prefs }) => browser.storage.local.set({
      views: [...views.filter((view) => view.kind !== 'organize'), ...gone.map((view) => ({ ...view, rule: { all: false, include: [], exclude: [] } }))],
      prefs: { ...prefs, showUnlabeled: true, showOffline: true }
    })).then(done)`,
    gone
  )
  await home()
  await clean()
})

test("Organize's main parts, as in the other browsers", async () => {
  await home()
  await checkOrganize(driver, until, base)
})
