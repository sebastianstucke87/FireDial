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
import { armedButtons, barIds, barRow, checkOrganize, ICON, mouseOf, restore, tallyText } from './checks.ts'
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
const picked = (): Promise<string> =>
  js("return document.querySelector('.Board .Group--active span:not(.Group__icon), .Board .Group--active .Name')?.textContent")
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
  sparks?: [title: string, path: string, ...labels: string[]][] // path: or a whole address
  labels?: string[]
  checks?: object // offline checks, by URL
  previews?: boolean // each spark has one
  icons?: Record<string, string> // by site
  merge?: boolean // one spark per address, as FireDial comes
  prefs?: object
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
async function seed({
  views = [],
  sparks = SPARKS,
  labels = [],
  checks = {},
  previews = false,
  icons = {},
  merge = false,
  prefs = {}
}: Seed = {}): Promise<void> {
  await home()
  await restore(driver, until, {
    prefs: { mergeDuplicates: merge, ...prefs },
    checks,
    icons,
    views: views.map((title, id) => ({ id: id + 10, kind: 'normal', title, sort: 'name' })),
    labels,
    sparks: sparks.map(([title, path, ...of], id) => ({
      id,
      title,
      url: path.startsWith('https:') ? path : `${base}/${path}`,
      labels: of,
      ...(previews ? { thumb: ICON } : {})
    }))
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

// Replaces what's in the field: a click into a name puts the cursor there, selecting nothing.
async function retype(text: string): Promise<void> {
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await press(text)
}

async function type(text: string): Promise<void> {
  await retype(text)
  await press(Key.ENTER)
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
  assert.deepEqual(await texts('.Board__special span:not(.Group__icon)'), ['All', 'Duplicates', 'Offline', 'Unlabeled'])
  assert.deepEqual(await labels(), ['help', 'news', 'web', 'wiki', 'Work'])
  assert.equal(
    await js(`const rows = [...document.querySelectorAll('.Board__special, .Board .Group[data-label]')]
      return rows.map((row) => row.matches('.Board__special')).join()`),
    'true,true,true,true,false,false,false,false,false'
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

test('All lists every spark A to Z, takes new ones without a label, and they are marked, dragged and deleted there', async () => {
  await organize({ views: ['web'] })
  await is('one group of duplicates', () => texts('.Board__special small'), ['6', '1', '', '1'])
  await pick(entry('All'))
  const all = ['Alpha', 'Beta', 'Delta', 'Docs', 'Docs', 'Gamma']
  await is('every spark', lines, all)
  await pick('.Board .AddLine')
  await type(`${base}/new`)
  await until('added', async () => (await lines()).length === 7)
  assert.ok((await sparks()).at(-1)?.endsWith(': '), 'without a label')
  await undo()
  await is('undone', lines, all)
  await mouse.pull(line('Delta'), label('wiki'))
  await until('the label given', async () => (await sparks()).includes('Delta: wiki'))
  await pick(line('Alpha'))
  await pick(line('Beta'), Key.CONTROL)
  await mouse.click('#trash')
  await is('both deleted', lines, ['Delta', 'Docs', 'Docs', 'Gamma'])
  await open('web')
  await until('the view', async () => (await openView()) === 'web')
  await driver.navigate().back()
  await is('back in Organize', picked, 'All')
  await organize({ sparks: [['Solo', 'solo']] })
  await pick(entry('All'))
  await pick(line('Solo'))
  await mouse.click('#trash')
  await is('no spark left', lines, [])
  await edit()
  await until('the + without a spark', () => visible('.Board .AddLine'))
})

test('+N shows all labels of a spark and folds them again, by mouse and keys, and neither opens nor marks it', async () => {
  const many = Array.from({ length: 30 }, (_, index) => `label ${String(index).padStart(2, '0')}`)
  await organize({ sparks: [['Many', 'many', ...many]] }, { editing: false })
  await pick(entry('All'))
  const places = (): Promise<{ row: number; arrow: number; top: number[] }> =>
    js(`const [row, ...parts] = ['', ' b', ' small', ' .Line__icon', ' .Open .icon'].map((part) => document.querySelector('.Board .Line' + part).getBoundingClientRect())
      return { row: Math.round(row.height), arrow: Math.round(document.querySelector('.Board .Line .Open').getBoundingClientRect().height),
        top: parts.map((part) => Math.round(part.top - row.top)) }`)
  const chips = (): Promise<number> => count('.Board .Line .Chip:not(.Chip--more)')
  const chip = (): Promise<(string | null)[]> =>
    js("const chip = document.querySelector('.Board .Line .Chip--more'); return [chip.getAttribute('aria-expanded'), String(document.activeElement === chip)]")
  const folded = await places()
  const fit = await chips()
  await pick(['.Board .Line', 'Many', '.Chip--more'])
  await is('all labels', chips, 30)
  const unfolded = await places()
  assert.ok(unfolded.row > folded.row, 'the row grows')
  assert.equal(unfolded.arrow, unfolded.row, 'the arrow as high as the row')
  assert.deepEqual(unfolded.top, folded.top, 'title, URL, icon and arrow stay')
  assert.deepEqual(await chip(), ['true', 'true'])
  await press(Key.ENTER)
  await is('folded by Enter', chips, fit)
  assert.deepEqual(await chip(), ['false', 'true'])
  await press(Key.SPACE)
  await is('unfolded by Space', chips, 30)
  await edit()
  await is('still, after a redraw', chips, 30)
  await pick(['.Board .Line', 'Many', '.Chip--more'])
  await is('folded in Edit', async () => (await chips()) < 30, true)
  await pick(['.Board .Line', 'Many', '.Chip--more'])
  await is('unfolded in Edit', chips, 30)
  assert.equal(await count('.Line--marked'), 0, 'not marked')
  assert.equal((await driver.getAllWindowHandles()).length, 1, 'not opened')
  await pick(entry('Unlabeled'))
  await pick(entry('All'))
  await is('still unfolded after another entry', chips, 30)
})

test('every entry and its sparks start at the same height, and nothing moves from one to another, in Edit and not', async () => {
  await driver.manage().window().setRect({ width: 1920, height: 1000 })
  try {
    await organize({ checks: { [`${base}/beta`]: { at: Date.now(), offline: true } } }, { editing: false })
    // The list is a share of the page, which Edit narrows: what depends on its width stays the same
    // within each state only, everything else in both.
    const places = new Set<string>()
    const widths = [new Set<string>(), new Set<string>()]
    for (const [state, editing] of [false, true].entries()) {
      if (editing) await edit()
      for (const target of [entry('Duplicates'), entry('Offline'), entry('Unlabeled'), label('web')]) {
        await pick(target)
        await until('its sparks', async () => (await lines()).length > 0)
        const found = await js<{ level: [number[], number[], number[]]; names: number[]; rows: number[][]; place: number[]; across: number[] }>(`
          const all = (selector) => [...document.querySelectorAll(selector)]
          const box = (node) => node.getBoundingClientRect()
          const textAt = (node) => {
            const range = document.createRange()
            range.selectNodeContents(node)
            return Math.round(range.getBoundingClientRect().left)
          }
          const [entries, labels, views] = ['.Board__special', '.Board .Group[data-label]', '#groups .Group'].map(all)
          const [heading, line] = ['.Board__side > :first-child', '.Board .Line'].map((selector) => document.querySelector(selector))
          const names = [...all('.Board__special span:not(.Group__icon)'), ...all('.Board .Group[data-label] .Name')]
          const round = (values) => values.map(Math.round)
          return {
            level: [[box(heading).top, box(entries[0]).top], [box(heading).height, box(entries[0]).height], [box(line).top, box(entries[1]).top]].map(round),
            names: names.map(textAt),
            // each row's height, and the gap to the next
            rows: [entries, labels, views].flatMap((list) => list.slice(1).map((row, index) =>
              round([box(list[index]).height, box(row).height, box(row).top - box(list[index]).bottom]))),
            place: round([box(heading).top, box(line).top, box(line).height, box(entries[0]).left, box(views[0]).top, box(views[0]).left]),
            across: round([box(entries[0]).width, box(line).left, box(line).width, box(views[0]).width])
          }`)
        const [[headingTop, firstTop], [headingHeight, firstHeight], [sparkTop, secondTop]] = found.level
        assert.deepEqual([headingTop, headingHeight], [firstTop, firstHeight], 'the heading over the sparks level with All')
        assert.equal(sparkTop, secondTop, 'the first spark level with Duplicates')
        assert.equal(new Set(found.names).size, 1, `entries and labels named in one line: ${found.names.join()}`)
        const [height = 0, , gap = 0] = found.rows[0] ?? []
        for (const row of found.rows) assert.deepEqual(row, [height, height, gap], 'entries, labels and views: rows of one height and gap')
        places.add(String(found.place))
        widths[state]?.add(String(found.across))
      }
    }
    assert.equal(places.size, 1, [...places].join(' | '))
    for (const each of widths) assert.equal(each.size, 1, [...each].join(' | '))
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
  assert.ok(!(await armedButtons(driver)).includes('merge'), 'one alone')
  await pick(label('web'), Key.CONTROL)
  await mouse.click('#merge')
  await is('the first marked stays', labels, ['help', 'news', 'wiki'])
  await tallied('2 merged')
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

test("each line shows its site's icon, a letter without one; a redraw keeps it, and the spark is dragged by it", async () => {
  await organize({
    previews: true,
    prefs: { showIcons: false },
    icons: { 'https://a.example': ICON },
    sparks: [['Alpha', 'https://a.example/', 'news'], ...SPARKS.slice(1)]
  })
  const icons = (): Promise<string[]> =>
    js(`return [...document.querySelectorAll('.Board .Line .Line__icon[aria-hidden=true]')].map((box) => {
      const img = box.querySelector('img')
      return img ? 'icon ' + (img.complete && img.naturalWidth > 0) : box.textContent
    })`)
  await pick(entry('Duplicates'))
  await is('letters', icons, ['D', 'D'])
  await pick(entry('Unlabeled'))
  await is('a letter', icons, ['D'])
  await pick(label('news'))
  await is('an icon and a letter', icons, ['icon true', 'G'])
  const icon = await boxIn('.Board .Line', '.Line__icon')
  await js("window.kept = document.querySelector('.Board .Line__icon')")
  await mouse.pull(['.Board .Line', 'Gamma'], label('help')) // draws the lines anew
  await until('the label given', async () => (await counted()).includes('help 2'))
  assert.ok(await js("return window.kept === document.querySelector('.Board .Line__icon') && window.kept.isConnected"), 'the same image, so it does not blink')
  const to = await mouse.spot(label('wiki'))
  const from = { x: Math.round(icon.x + icon.width / 2), y: Math.round(icon.y + icon.height / 2) }
  await driver
    .actions()
    .move(from)
    .press()
    .move({ x: from.x + 12, y: from.y + 10 })
    .move({ ...to, duration: 40 })
    .release()
    .perform()
  await until('dragged by its icon', async () => (await counted()).includes('wiki 2'))
})

interface Box {
  x: number
  y: number
  width: number
  height: number
}

// Where the first of these that shows is, in this row.
const boxIn = (row: string, parts: string): Promise<Box> =>
  js(
    `const [row, parts] = arguments
    const shown = [...document.querySelector(row).querySelectorAll(parts)].find((node) => node.checkVisibility({ visibilityProperty: true }))
    const { x, y, width, height } = (shown ?? document.querySelector(row)).getBoundingClientRect()
    const round = (value) => Math.round(value * 10) / 10
    return { x: round(x), y: round(y), width: shown ? round(width) : 0, height: round(height) }`,
    row,
    parts
  )

// Clicks the frame around the name near its right end: the field opens, in the frame's place.
// Returns the frame's distance from the row's left edge and its size.
async function renameFrame(what: string, row: string, frame: string): Promise<{ left: number; width: number; height: number }> {
  const before = await boxIn(row, frame)
  assert.ok(before.width > 0, `${what} has a frame`)
  const { x: rowX } = await boxIn(row, ':scope')
  await driver
    .actions()
    .move({ x: Math.floor(before.x + before.width - 4), y: Math.round(before.y + before.height / 2) })
    .click()
    .perform()
  await until(`the field of ${what}`, () =>
    js("return document.activeElement?.closest(arguments[0]) !== null && document.activeElement.matches('.NameInput')", row)
  )
  assert.deepEqual(await boxIn(row, '.NameInput'), before, `${what}: the field takes the frame's place`)
  return { left: Math.round((before.x - rowX) * 10) / 10, width: before.width, height: before.height }
}

test('renaming a view, a label and a spark looks the same: one frame, of a width the name does not change', async () => {
  const long = 'Longer than all the others'
  await seed({
    views: ['V', long],
    labels: ['x', long],
    sparks: [
      ['A', 'a', 'x'],
      [long, 'long', long],
      ['B', 'b', 'V'] // every view and label counts one: the digits' width is not the name's
    ]
  })
  // where a spark's title and URL are in its line, outside Edit first: Edit narrows the page, and
  // the list, a share of it, takes the line along
  const place = async (title = 'b'): Promise<number[]> => {
    const row = '.Board .Line' // each label here has one spark
    const [name, url] = [await boxIn(row, title), await boxIn(row, 'small')]
    const { x, y } = await boxIn(row, ':scope')
    return [name.x - x, name.y - y, url.x - x, url.y - y].map(Math.round)
  }
  await open('Organize')
  await until('Organize', () => visible('.Board'))
  await pick(label('x'))
  await is('the sparks of x', lines, ['A'])
  const outside = await place()
  await edit()

  const names = ['x', long]
  const views = []
  for (const name of ['V', long]) {
    await open(name)
    await until(name, async () => (await openView()) === name)
    views.push(await renameFrame(`the view ${name}`, '#groups .Group--active', '.Name, .NameInput'))
    await press(Key.ESCAPE)
  }

  await open('Organize')
  await until('Organize again', () => visible('.Board'))
  const labelFrames = []
  const sparkFrames = []
  for (const [id, name] of names.entries()) {
    // a click on the picked label's name would rename it already
    if ((await picked()) !== name) await pick(label(name))
    await until(`the label ${name}`, async () => (await picked()) === name)
    labelFrames.push(await renameFrame(`the label ${name}`, '.Board .Group--active', '.Name, .NameInput'))
    await press(Key.ESCAPE)

    const title = id === 0 ? 'A' : long
    await is('its spark', lines, [title])
    await pick(line(title))
    assert.equal(await count('.Line--only'), 1)
    const atMarked = await place()
    if (id === 0) assert.deepEqual(atMarked, outside, 'marking moves neither title nor URL')
    sparkFrames.push(await renameFrame(`the spark ${title}`, '.Board .Line', '.Line__text b, .NameInput'))
    assert.deepEqual(await place('.NameInput'), atMarked, 'renaming moves neither title nor URL')
    await press(Key.ESCAPE)
  }

  for (const [what, [short, longer]] of Object.entries({ view: views, label: labelFrames, spark: sparkFrames })) {
    assert.ok(short && longer)
    assert.equal(short.width, longer.width, `the frame of a ${what} is as wide for any name`)
  }
  const shape = ({ left, height }: { left: number; height: number }): number[] => [left, height]
  const [first, ...others] = [...views, ...labelFrames, ...sparkFrames].map(shape)
  for (const other of others) assert.deepEqual(other, first, 'as far from the left of its row, and as high')
})

test('the heading over the sparks starts level with their titles, its icon with theirs; the + is as wide as a spark', async () => {
  await organize()
  await pick(label('news'))
  const [words, middles, line, plus] = await js<number[][]>(`
    const box = (selector) => document.querySelector('.Board__side ' + selector).getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('.Board__side .Section__head').lastChild)
    const middle = ({ left, width }) => left + width / 2
    const heading = range.getBoundingClientRect().left
    range.selectNodeContents(document.querySelector('.Board__side .Line b')) // without the room of its frame
    return [[heading, range.getBoundingClientRect().left], [middle(box('.Section__head .icon')), middle(box('.Line__icon'))], ...['.Line', '.AddLine'].map((row) => [box(row).left, box(row).right])]
      .map((values) => values.map(Math.round))`)
  assert.equal(new Set(words).size, 1, words?.join())
  assert.equal(new Set(middles).size, 1, middles?.join())
  assert.deepEqual(plus, line)
})

test('rows and scrollbars are as far from the line after them in the sidebar, the list and the sparks', async () => {
  const many = Array.from({ length: 60 }, (_, id) => `label-${id}`)
  await organize({ views: many, labels: many, sparks: many.map((name) => [name, name, name]) })
  await pick(entry('All'))
  await until(
    'the bars',
    async () => (await js<number>("return document.querySelectorAll('.Rail .Scrollbar:not([hidden]), .Board .Scrollbar:not([hidden])').length")) === 3
  )
  const [rows, bars] = await js<number[][]>(`
    const box = (selector) => document.querySelector(selector).getBoundingClientRect()
    const lines = [box('.Rail').right, box('.Board__edge').right, box('.Content').right + 1].map((right) => right - 1)
    const to = (selectors) => selectors.map((selector, column) => Math.round((lines[column] - box(selector).right) * 10) / 10)
    return [to(['#groups .Group', '.Board__special', '.Board .Line']), to(['.Rail', '.Board__labels', '.Board__side'].map((column) => column + ' .Scrollbar__thumb'))]`)
  assert.deepEqual(rows, [12, 12, 12])
  assert.equal(new Set(bars).size, 1, bars?.join())
})

test('icons and names are as far from their line in the sidebar, the list and the sparks', async () => {
  await organize({ views: ['news'] }, { editing: false }) // in Edit the sidebar has handles there
  await pick(label('news'))
  const [rows, middles, words] = await js<number[][]>(`
    const box = (selector) => document.querySelector(selector).getBoundingClientRect()
    const textAt = (selector) => {
      const range = document.createRange()
      range.selectNodeContents(document.querySelector(selector))
      return range.getBoundingClientRect().left
    }
    const lines = [0, box('.Rail').right, box('.Board__edge').right]
    const from = (values) => values.map((value, column) => Math.round(value - lines[column]))
    const middle = ({ left, width }) => left + width / 2
    return [
      from(['#groups .Group', '.Board__special', '.Board .Line'].map((selector) => box(selector).left)),
      from(['#groups .Group__icon', '.Board__special .Group__icon', '.Board .Line__icon'].map((selector) => middle(box(selector)))),
      from(['#groups .Group .Name', '.Board__special > span:last-of-type', '.Board .Line b'].map(textAt))
    ]`)
  for (const values of [rows, middles, words]) assert.equal(new Set(values).size, 1, values?.join())
})

test('Edit moves neither the line nor the sparks beside it, nor what an empty page shows', async () => {
  const size = await driver.manage().window().getRect()
  try {
    await driver.manage().window().setRect({ width: 1920, height: 900 })
    await organize({ sparks: [['Alpha', 'alpha', 'news']] })
    const across = (): Promise<number[]> =>
      js("return ['.Board__list', '.Board__edge', '.Board__side'].map((selector) => document.querySelector(selector).getBoundingClientRect().left)")
    const inEdit = await across()
    const wasEditing = await js<boolean>("return document.body.classList.contains('editing')")
    await edit()
    assert.notEqual(await js("return document.body.classList.contains('editing')"), wasEditing)
    assert.deepEqual(await across(), inEdit)
    const sign = (): Promise<number[]> =>
      js(`const { left, top } = [...document.querySelectorAll('.Empty .icon')].find((each) => each.checkVisibility()).getBoundingClientRect()
        return [Math.round(left), Math.round(top)]`)
    const empty = (): Promise<boolean> => js("return [...document.querySelectorAll('.Empty .icon')].some((each) => each.checkVisibility())")
    const type = (text: string): Promise<void> =>
      js("const field = document.querySelector('#search'); field.value = arguments[0]; field.dispatchEvent(new Event('input', { bubbles: true }))", text)
    for (const show of [() => pick(entry('Duplicates')), () => type('nothing like it')]) {
      await show()
      await until('an empty page', empty)
      const before = await sign()
      await edit()
      await until('the empty page again', empty)
      assert.deepEqual(await sign(), before)
    }
    await type('')
  } finally {
    await driver.manage().window().setRect({ width: size.width, height: size.height })
  }
})

test('sparks dragged onto a label, a view, the + of the views or Delete', async () => {
  await organize({ views: ['Work'] })
  await pick(entry('Unlabeled'))
  await mouse.pull(line('Delta'), label('web'))
  await is('the label', lines, [])
  assert.ok((await sparks()).includes('Delta: web'))
  await tallied('1 added')
  await undo()
  await is('undone', lines, ['Delta'])

  await mouse.pull(line('Delta'), view('Work'))
  await is('into the view', lines, [])
  await tallied('1 added')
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
  await tallied('2 deleted')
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
  assert.ok(!(await armedButtons(driver)).includes('merge'), 'one alone')
  await pick(first)
  await mouse.click('#merge')
  await is('one, still listed', lines, ['Docs'])
  await tallied('2 merged')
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

test('Offline has no count before the first Check; Check asks for access and lists the gone pages', async () => {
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
      "return [...document.querySelectorAll('.Board__special')].find((row) => row.querySelector('span:not(.Group__icon)').textContent === 'Offline').querySelector('small')?.textContent ?? ''"
    )
  await pick(entry('Offline'))
  assert.equal(await small(), '')
  await edit()
  await driver.findElement(By.css('#checkOffline')).click() // a real click: it asks for site access
  await is('the gone page', lines, ['Gone'])
  assert.equal(await small(), '1')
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
    return [...document.querySelectorAll('.Board a.Line, .Board .Group[data-label]')].flatMap((row) => {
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

test('a box marks the sparks, wherever it starts: above, below, left, right or beside the text of a row', async () => {
  await organize({ checks: Object.fromEntries(['beta', 'gamma'].map((path) => [`${base}/${path}`, { at: Date.now(), offline: true }])) })
  interface Box {
    from: [number, number]
    to: [number, number]
  }
  // Around the rows: from outside of them to the middle of the farthest one.
  const boxes = (): Promise<Record<string, Box>> =>
    js(`
      const rows = [...document.querySelectorAll('.Board .Line')].map((row) => row.getBoundingClientRect())
      const [first, last] = [rows[0], rows.at(-1)]
      const [middle, main] = [(first.left + first.right) / 2, document.querySelector('#main').getBoundingClientRect()]
      const edge = document.querySelector('#organizeResize').getBoundingClientRect()
      const [near, far] = [first.top + first.height / 2, last.top + last.height / 2]
      const text = document.createRange()
      text.selectNodeContents(document.querySelector('.Board .Line b'))
      const boxes = {
        above: { from: [middle, first.top - 12], to: [middle + 60, far] },
        'high above': { from: [middle, main.top + 4], to: [middle + 60, far] },
        below: { from: [middle, last.bottom + 90], to: [middle + 60, near] },
        left: { from: [(edge.right + first.left) / 2, first.top + 4], to: [middle, far] },
        'from below left': { from: [(edge.right + first.left) / 2, last.bottom + 20], to: [middle, near] },
        right: { from: [first.right + 10, first.top + 4], to: [middle, far] },
        'beside the text': { from: [text.getBoundingClientRect().right + 40, near], to: [middle, far] }
      }
      return Object.fromEntries(Object.entries(boxes).map(([name, { from, to }]) => [name, { from: from.map(Math.round), to: to.map(Math.round) }]))`)
  for (const [target, wanted] of [
    [entry('Duplicates'), 2],
    [entry('Offline'), 2],
    [label('news'), 2]
  ] as const) {
    await pick(target)
    await is('the sparks', async () => (await lines()).length, wanted)
    for (const [name, { from, to }] of Object.entries(await boxes())) {
      const [x, y] = from
      await driver.actions().move({ x, y }).press().move({ x: to[0], y: to[1], duration: 60 }).release().perform()
      await is(`${String(target)}: ${name}`, async () => (await markedLines()).length, wanted)
      assert.deepEqual(await marked(), [], `${name}: no label`)
      await press(Key.ESCAPE)
      await is('no marks', async () => (await markedLines()).length, 0)
    }
  }
})

test('both lists show with a shade where they go on, as the list of views does', async () => {
  const many = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'))
  await organize({ labels: many.map((number) => `label ${number}`), sparks: many.map((number) => [`Spark ${number}`, number]) })
  await pick(entry('Unlabeled'))
  for (const side of ['.Board__labels', '.Board__side']) {
    const shades = (): Promise<string> =>
      js('return [...document.querySelectorAll(`${arguments[0]} > .ScrollEdge--on`)].map((edge) => edge.className.match(/--(top|bottom)/)[1]).join()', side)
    const scrollTo = (top: number): Promise<void> => js('document.querySelector(`${arguments[0]} > .Board__list`).scrollTop = arguments[1]', side, top)
    await is(`${side}: at the top`, shades, 'bottom')
    await scrollTo(100)
    await is(`${side}: in between`, shades, 'top,bottom')
    await scrollTo(100_000)
    await is(`${side}: at the end`, shades, 'top')
  }
  await pick(entry('Duplicates'))
  await is('nothing to scroll', () => count('.Board__side > .ScrollEdge--on'), 0)
})

test('in Edit, the line between the list and the sparks is moved by dragging, the arrow keys or a double click', async () => {
  const many = Array.from({ length: 30 }, (_, index) => `long label number ${String(index).padStart(2, '0')}`)
  const handle = '[role=separator][aria-label="Organize list width"]'
  const width = async (): Promise<number> => (await stored<{ organizeWidth: number }>('prefs')).organizeWidth
  const column = (): Promise<number> => js("return Math.round(document.querySelector('.Board__labels').getBoundingClientRect().width)")
  const takes = (what: string, px: number): Promise<void> => until(what, async () => (await column()) === px)
  const drag = async (by: number): Promise<void> => {
    const { x, y } = await mouse.spot(handle)
    // the pointer can't leave the window: its edge is as far as a drag goes
    const to = Math.min(Math.max(x + by, 0), (await js<number>('return window.innerWidth')) - 1)
    await driver
      .actions()
      .move({ x, y })
      .press()
      .move({ x: Math.round((x + to) / 2), y })
      .move({ x: to, y })
      .release()
      .perform()
  }
  // The chips as they fit: how many are in +N, and that none is cut off or missing.
  const rest = async (): Promise<number> => {
    const [shown, named, over] = await js<[string[], string[], boolean]>(`
      const box = document.querySelectorAll('.Board .Line')[0].querySelector('.Line__labels')
      const more = box.querySelector('.Chip--more')
      return [[...box.querySelectorAll('.Chip:not(.Chip--more)')].map((chip) => chip.textContent), more ? more.title.split(', ') : [],
        box.lastElementChild.getBoundingClientRect().right > box.closest('.Line').getBoundingClientRect().right]`)
    assert.deepEqual([...shown, ...named].toSorted(), many)
    assert.equal(over, false, 'no chip past its line')
    return named.length
  }

  await driver.manage().window().setRect({ width: 1920, height: 1000 })
  try {
    await organize({ sparks: [['Many', 'many', 'common', ...many]], labels: ['spare'] }, { editing: false })
    await pick(label('common'))
    assert.equal(await visible(handle), false, 'no handle outside Edit')
    await edit()
    await until('the handle', () => visible(handle))
    assert.equal(await width(), 300)
    await takes('the default', 300)
    await pick(label('spare'), Key.CONTROL)
    const both = await marked()
    assert.deepEqual(both, ['common', 'spare'])

    await drag(50)
    await until('wider', async () => (await width()) === 350)
    await takes('by what was dragged', 350)
    assert.deepEqual(await marked(), both, 'marks stay')
    await undo()
    await until('undone', async () => (await width()) === 300 && (await column()) === 300)

    await drag(-1000)
    await until('the narrowest', async () => (await width()) === 180)
    await takes('180 px', 180)
    const fewer = await rest()
    await drag(1500)
    await until('the widest', async () => (await width()) === 400)
    await takes('400 px', 400)
    await until('more chips in +N', async () => (await rest()) > fewer)

    await js('document.querySelector(arguments[0]).focus()', handle)
    await press(Key.ARROW_LEFT)
    await until('a step', async () => (await width()) === 390)
    await driver.actions().keyDown(Key.SHIFT).sendKeys(Key.ARROW_LEFT).keyUp(Key.SHIFT).perform()
    await until('five steps with Shift', async () => (await width()) === 340)
    await press(Key.ARROW_RIGHT)
    await until('one back', async () => (await width()) === 350)
    await takes('the column follows', 350)

    await edit()
    await takes('the same outside Edit', 350)
    await home()
    await open('Organize')
    await until('Organize', () => visible('.Board'))
    await takes('the same after a reload', 350)
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
})

test('a double click on a resize handle fits the column to its longest name, as one step', async () => {
  const long = 'a rather long name to fit in'
  await organize({ views: [long], labels: [long] })
  for (const [handle, pref, column, names] of [
    ['#organizeResize', 'organizeWidth', '.Board__labels', '.Board__labels .NameFrame, .Board__special > span:last-of-type'],
    ['#railResize', 'groupWidth', '.Rail', '#groups .NameInput']
  ] as const) {
    const saved = async (): Promise<number> => (await stored<Record<string, number>>('prefs'))[pref] ?? 0
    const cut = (): Promise<number> =>
      js('return [...document.querySelectorAll(arguments[0])].filter((name) => name.scrollWidth > name.clientWidth).length', names)
    const was = await saved()
    await js("document.querySelector(arguments[0]).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))", handle)
    await until(`${pref} fitted`, async () => (await saved()) !== was)
    const fitted = await saved()
    assert.ok(fitted > 180 && fitted < 400, String(fitted))
    await is('nothing cut', cut, 0)
    // no wider than needed: two px less cut the long name (scrollWidth is whole px)
    const set = (px: number): Promise<void> =>
      js(
        "document.querySelector(arguments[0]).style.setProperty(arguments[1], arguments[2] + 'px')",
        pref === 'groupWidth' ? 'html' : '#board',
        pref === 'groupWidth' ? '--rail' : '--list',
        px
      )
    await set(fitted - 2)
    assert.equal(await js('return Math.round(document.querySelector(arguments[0]).getBoundingClientRect().width)', column), fitted - 2)
    assert.ok((await cut()) > 0, `${pref}: ${fitted} is wider than needed`)
    await set(fitted)
    await undo()
    await until('one step back', async () => (await saved()) === was)
  }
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
  await retype('press')
  await pick(label('web'))
  await is('the label renamed', labels, ['help', 'press', 'web', 'wiki'])
  await is('and the other picked', picked, 'web')
  await pick(line('Beta'))
  await mouse.click(['.Board .Line', 'Beta', 'b'])
  await until('the field', () => visible('.Board .Line .NameInput'))
  await retype('Bravo')
  await pick(entry('Unlabeled'))
  await is('the other entry picked', lines, ['Delta'])
  await until('the name saved', async () => (await sparks()).includes('Bravo: web'))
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

// The + at the end of a label's sparks, and the field it turns into.
const PLUS = '.Board [aria-label="Add spark"]'
const FIELD = '.Board input[aria-label="URL"]'

test("a picked label's sparks end with a + row, in Edit and outside; it adds one with the label", async () => {
  await organize(
    {
      sparks: [
        ['Alpha', 'alpha', 'news'],
        ['Beta', 'beta', 'web']
      ],
      labels: ['empty'],
      merge: true
    },
    { editing: false }
  )
  const lit = (): Promise<string[]> => texts('.Board .Line.Reveal b')
  const typeUrl = async (path: string): Promise<void> => {
    await mouse.click(PLUS)
    await until('the field', () => js('return document.activeElement?.matches(arguments[0]) === true', FIELD))
    await type(`${base}/${path}`)
  }
  await pick(label('news'))
  await until('the + under its spark', () => visible(PLUS))
  await pick(label('empty'))
  await until('the +', () => visible(PLUS))
  assert.equal(await visible('.Empty'), false)
  await mouse.click(PLUS)
  await until('the field', () => visible(FIELD))
  await press(Key.ESCAPE)
  await until('closed', async () => (await count(FIELD)) === 0 && (await visible(PLUS)))
  await typeUrl('one')
  await is('its spark', counted, ['empty 1', 'news 1', 'web 1'])
  await is('lit', lit, ['127.0.0.1'])
  assert.equal(await picked(), 'empty', 'still picked')
  assert.ok((await sparks()).includes('127.0.0.1: empty'))
  assert.ok(await visible(PLUS))
  await pick(entry('Duplicates'))
  await until('none under Duplicates', async () => !(await visible(PLUS)))
  await pick(entry('All'))
  await until('one under All', () => visible(PLUS))

  await edit()
  await until('in Edit too', () => visible(PLUS))
  await pick(label('news'))
  await until('under its sparks', () =>
    js(
      "return document.querySelector(arguments[0]).getBoundingClientRect().top >= document.querySelector('.Board a.Line').getBoundingClientRect().bottom",
      PLUS
    )
  )
  await typeUrl('beta') // an address that has a spark already
  await is('that spark, with this label too', lines, ['Alpha', 'Beta'])
  await is('lit', lit, ['Beta'])
  assert.equal(await picked(), 'news')
  assert.deepEqual((await sparks()).toSorted(), ['127.0.0.1: empty', 'Alpha: news', 'Beta: news,web'])
})

test('views without a spark have their + tile; a box says why only where nothing can be added', async () => {
  await organize({ sparks: [['Alpha', 'alpha', 'news']] }, { editing: false })
  const note = (): Promise<string> =>
    js("return [...document.querySelectorAll('.Empty')].filter((each) => each.checkVisibility()).map((each) => each.textContent).join()")
  const tile = (what: string): Promise<void> => until(`${what}: the + tile`, async () => (await visible('#sparks .AddSpark')) && (await note()) === '')
  await pick(entry('Duplicates'))
  await is('no duplicates', note, 'No duplicate sparks')
  await pick(entry('Unlabeled'))
  await is('nothing unlabeled', note, 'No unlabeled sparks')
  await pick(entry('Offline'))
  await is('not checked', note, 'Not checked yet')
  await edit()
  await is('the same in Edit', note, 'Not checked yet')
  await click('#newGroup')
  await type('Fresh')
  await until('the view', async () => (await viewNames()).includes('Fresh'))
  await open('Fresh')
  await tile('a new view in Edit')
  await edit()
  await tile('outside Edit')
  await driver.findElement(By.css('#sparks .AddSpark')).click()
  await type(`${base}/two`)
  await until('the spark in the view', async () => (await tiles()).length === 1)
  await driver.findElement(By.id('search')).click()
  await press('nothing like it', Key.ESCAPE)
  await is('nothing found', note, 'No matching sparks')
  await press(Key.ESCAPE)
  await is('the sparks back', note, '')

  await click('#editToggle')
  await click('#sparks .Spark[data-id]')
  await click('#trash')
  await edit()
  await tile('a view emptied')
  await driver.manage().window().setRect({ width: 640, height: 700 })
  try {
    await until('a box in a narrow window', () => visible('.Empty'))
    assert.equal(await visible('#sparks .AddSpark'), false)
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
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

// Every button keeps its place and width, and a click on one that can't act says why.
async function says(id: string): Promise<void> {
  await js("document.querySelector('#firedial-toasts')?.remove()")
  await mouse.click(`#${id}`)
  await until(`${id} says why`, () => js("return document.querySelector('#firedial-toasts') !== null"))
  await js("document.querySelector('#firedial-toasts').remove()")
}

const clickTile = (index: number): Promise<void> => js("document.querySelectorAll('#sparks .Spark[data-id]')[arguments[0]].click()", index)

test('the bottom row of a tile page keeps every button in place, armed only when a click acts', async () => {
  const twelve: NonNullable<Seed['sparks']> = Array.from({ length: 12 }, (_, index) => {
    const name = `s${String(index).padStart(2, '0')}`
    return [name, name, 'Work']
  })
  await seed({ views: ['Work', 'Other'], sparks: twelve, previews: true })
  await edit()
  const row = await barRow(driver)
  assert.deepEqual(barIds(row), ['trash', 'merge', 'labelBulk', 'refreshBulk', 'clearBulk'])
  const marked = async (what: string, armed: string[]): Promise<void> => {
    await is(`${what}: armed`, () => armedButtons(driver), armed)
    assert.deepEqual(
      await js("return arguments[0].filter((id) => document.getElementById(id).getAttribute('aria-disabled') !== 'true')", barIds(row)),
      armed,
      `${what}: aria-disabled on the others`
    )
    assert.deepEqual(await barRow(driver), row, `${what}: nothing moved`)
  }
  const forSparks = ['trash', 'labelBulk', 'refreshBulk', 'clearBulk']
  await marked('nothing marked', [])
  for (const id of barIds(row)) await says(id)
  await clickTile(0)
  await marked('one spark', forSparks)
  await says('merge')
  await clickTile(1)
  await marked('two sparks', forSparks)
  await js(`document.querySelector('#sparks .Spark[data-id]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() }))`)
  assert.deepEqual(await barRow(driver), row, 'while dragging')
  await js("document.dispatchEvent(new DragEvent('dragend', { bubbles: true }))")
  await press(Key.ESCAPE)
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await marked('twelve sparks', forSparks)
  await press(Key.ESCAPE)
  await open('Work', Key.CONTROL)
  await open('Other', Key.CONTROL)
  await until('two views', async () => (await armedButtons(driver)).includes('merge'))
  assert.ok((await armedButtons(driver)).includes('trash'))
  assert.deepEqual(await barRow(driver), row, 'views marked')

  await press(Key.ESCAPE)
  await open('Work')
  const own = await barRow(driver)
  assert.deepEqual(barIds(own), [...barIds(row), 'removeFromView'])
  assert.deepEqual(own.slice(0, row.length), row, 'the others stay where they were')
  await says('removeFromView')
  await clickTile(0)
  await is('a spark of the view', () => armedButtons(driver), [...forSparks, 'removeFromView'])
  assert.deepEqual(await barRow(driver), own)
})

test("Organize's bottom row has one last slot, for Remove from a label or Check", async () => {
  await organize()
  await pick(entry('Duplicates'))
  const row = await barRow(driver)
  assert.deepEqual(barIds(row), ['trash', 'merge', 'labelBulk'])
  await is('nothing to do', () => armedButtons(driver), [])
  for (const id of barIds(row)) await says(id)
  const first: Target = '.Board__twins .Line:nth-child(1)'
  await pick(first)
  await is('one spark', () => armedButtons(driver), ['trash', 'labelBulk'])
  await pick('.Board__twins .Line:nth-child(2)')
  await is('two duplicates', () => armedButtons(driver), ['trash', 'merge', 'labelBulk'])
  assert.deepEqual(await barRow(driver), row)

  await pick(entry('Unlabeled'))
  assert.deepEqual(await barRow(driver), row, 'Unlabeled')
  await mouse.hold(line('Delta'), label('web'))
  assert.deepEqual(await barRow(driver), row, 'while dragging')
  await press(Key.ESCAPE)
  await mouse.release()

  await pick(entry('Offline'))
  const offline = await barRow(driver)
  assert.deepEqual(barIds(offline), [...barIds(row), 'checkOffline'])
  assert.deepEqual(offline.slice(0, 3), row)
  await is('Check has nothing to do with marks', () => armedButtons(driver), [])

  await pick(label('web'))
  const labelled = await barRow(driver)
  assert.deepEqual(barIds(labelled), [...barIds(row), 'removeFromView'])
  assert.deepEqual(labelled.slice(0, 3), row)
  assert.equal(labelled[3]?.split(' ')[1], offline[3]?.split(' ')[1], 'one slot')
  await says('removeFromView')
  await pick(line('Beta'))
  await is('a spark of the label', () => armedButtons(driver), ['trash', 'labelBulk', 'removeFromView'])
  assert.deepEqual(await barRow(driver), labelled)
  await press(Key.ESCAPE)
  await pick(label('news'), Key.CONTROL)
  await until('two labels', async () => (await armedButtons(driver)).includes('merge'))
  assert.ok((await armedButtons(driver)).includes('trash'))
  assert.deepEqual(await barRow(driver), labelled)
})

test('a line with many labels stays one line high, names the rest in +N, and Labels Hide hides its chips', async () => {
  const many = Array.from({ length: 30 }, (_, index) => `long label number ${String(index).padStart(2, '0')}`)
  await organize({
    sparks: [
      ['Few', 'few', 'common'],
      ['Many', 'many', 'common', ...many]
    ]
  })
  await pick(label('common'))
  await is('both', lines, ['Few', 'Many'])
  await until('the rest in one chip', async () => (await count('.Board .Line .Chip--more')) === 1)
  const heights = await js<number[]>("return [...document.querySelectorAll('.Board .Line')].map((line) => line.getBoundingClientRect().height)")
  assert.equal(heights[0], heights[1], 'one line high')
  const [shown, more, title] = await js<[string[], string, string]>(`
    const box = document.querySelectorAll('.Board .Line')[1].querySelector('.Line__labels')
    const rest = box.lastElementChild
    return [[...box.querySelectorAll('.Chip:not(.Chip--more)')].map((chip) => chip.textContent), rest.textContent, rest.matches('.Chip--more') ? rest.title : '']`)
  const rest = title.split(', ')
  assert.equal(more, `+${rest.length}`)
  assert.deepEqual([...shown, ...rest].toSorted(), many, 'each label shown or named')
  const rows = await labels()
  const chips = (): Promise<number> => js("return [...document.querySelectorAll('.Board .Line .Chip')].filter((chip) => chip.checkVisibility()).length")
  await click('[data-setting="labels"] [data-value="hide"]')
  await is('no chips on the lines', chips, 0)
  assert.deepEqual(await labels(), rows)
  assert.ok(await visible('.Board .Group[data-label]'), 'the labels on the left stay')
  await click('[data-setting="labels"] [data-value="monochrome"]')
  await until('the chips back', async () => (await chips()) > 0)
})

// As a sync does: the views stored again from another page, Organize under a new id and an own view
// under the one it had.
async function swapIds(): Promise<void> {
  const current = await driver.getWindowHandle()
  await driver.switchTo().newWindow('tab')
  await driver.get(NEWTAB)
  await driver.executeAsyncScript(`
    const done = arguments[0]
    browser.storage.local.get(['views', 'rev', 'nextIds']).then(({ views, rev, nextIds }) => {
      const organize = views.find((view) => view.kind === 'organize')
      const own = views.find((view) => view.kind === 'normal')
      const old = organize.id
      organize.id = nextIds.view
      own.id = old
      return browser.storage.local.set({ views, rev: rev + 1, nextIds: { ...nextIds, view: nextIds.view + 1 } })
    }).then(done)`)
  await driver.close()
  await driver.switchTo().window(current)
}

const organizeId = async (): Promise<number | undefined> => (await stored<{ id: number; kind: string }[]>('views')).find((view) => view.kind === 'organize')?.id

test('a page showing Organize stays on it when the ids of the views change underneath', async () => {
  await organize({ views: ['web'] }, { editing: false })
  await pick(label('news'))
  const old = await organizeId()
  await swapIds()
  assert.notEqual(await organizeId(), old)
  await is('still Organize', openView, 'Organize')
  assert.ok(await visible('.Board'))
  await is('the label still picked', picked, 'news')
  await is('its sparks', lines, ['Alpha', 'Gamma'])
})

test('Back returns to Organize also when the ids of the views changed underneath', async () => {
  await organize({ views: ['web'] }, { editing: false })
  await pick(label('news'))
  await open('web')
  await until('the view', async () => (await openView()) === 'web')
  await swapIds()
  await is('still the view', openView, 'web')
  await driver.navigate().back()
  await is('back in Organize', openView, 'Organize')
  assert.ok(await visible('.Board'))
  await is('with the label picked', picked, 'news')
})

// The text of the notifications, each in its own shadow root.
async function toasts(): Promise<string> {
  const texts: string[] = []
  for (const host of await driver.findElements(By.css('#firedial-toasts > *'))) {
    const root = await host.getShadowRoot()
    texts.push(await (await root.findElement(By.css('span'))).getText())
  }
  return texts.join()
}
const tallied = (text: string): Promise<void> => until(text, async () => (await tallyText(driver)) === text)
const told = (text: string): Promise<void> => until(text, async () => (await toasts()).includes(text))

const labelsOf = async (path: string): Promise<string[] | undefined> =>
  (await stored<{ url: string; labels: string[] }[]>('sparks')).find((spark) => spark.url === `${base}/${path}`)?.labels

// Opens the field of a +, types an address, and does something in another window before Enter.
async function addMeanwhile(plus: string, path: string, meanwhile: () => Promise<void>): Promise<void> {
  await mouse.click(plus)
  await until('the field', () => js("return document.activeElement?.matches('input[aria-label=URL]') === true"))
  await press(`${base}/${path}`)
  const current = await driver.getWindowHandle()
  await driver.switchTo().newWindow('window')
  try {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
    await home()
    await meanwhile()
  } finally {
    await driver.close()
    await driver.switchTo().window(current)
  }
}

test('a view renamed in another window while the URL field of its + is open: the spark gets the new name', async () => {
  await seed({ views: ['Work'] })
  await open('Work')
  await addMeanwhile('#sparks .AddSpark', 'new', async () => {
    await edit()
    await open('Work')
    await js("document.querySelector('#groups .Group--active .NameInput').focus()")
    await type('Job')
    await is('renamed', viewNames, ['All', 'Organize', 'Job'])
  })
  await press(Key.ENTER)
  await is('labelled', () => labelsOf('new'), ['Job'])
  await is('the new name here', openView, 'Job')
})

test('a view deleted in another window while the URL field of its + is open: the spark is added without its label', async () => {
  await seed({ views: ['Work'] })
  await open('Work')
  await addMeanwhile('#sparks .AddSpark', 'new', async () => {
    await edit()
    await open('Work', Key.CONTROL)
    await press(Key.DELETE)
    await until('the question', () => visible('dialog[open]'))
    await js("[...document.querySelectorAll('dialog[open] button')].findLast((button) => button.textContent.includes('Delete')).click()")
    await is('deleted', viewNames, ['All', 'Organize'])
  })
  await press(Key.ENTER)
  await told('Added without a label: Work is gone')
  await is('no label', () => labelsOf('new'), [])
  assert.deepEqual(await viewNames(), ['All', 'Organize'])
})

test('a label deleted in another window while the URL field of its + is open: the spark is added without it', async () => {
  await organize({ labels: ['kept'] })
  await pick(label('kept'))
  await addMeanwhile(PLUS, 'new', async () => {
    await edit()
    await open('Organize')
    await mouse.pull(labelName('kept'), '#trash')
    await until('gone', async () => !(await labels()).includes('kept'))
  })
  await press(Key.ENTER)
  await told('Added without a label: kept is gone')
  await is('no label', () => labelsOf('new'), [])
  assert.ok(!(await labels()).includes('kept'))
})

test("Organize's list held narrower by the window: Right and a drag to the right save no narrower width", async () => {
  const handle = '#organizeResize'
  const saved = async (): Promise<number> => (await stored<{ organizeWidth: number }>('prefs')).organizeWidth
  const column = (): Promise<number> => js("return Math.round(document.querySelector('.Board__labels').getBoundingClientRect().width)")
  await driver.manage().window().setRect({ width: 900, height: 800 })
  try {
    await organize({ prefs: { organizeWidth: 400 } })
    const shown = await column()
    assert.ok(shown < 400 && shown >= 180, String(shown))
    const says = (name: string): Promise<string> => js('return document.querySelector(arguments[0]).getAttribute(arguments[1])', handle, name)
    await is('the width shown', () => says('aria-valuenow'), String(shown))
    assert.deepEqual([await says('aria-valuemin'), await says('aria-valuemax')], ['180', '400'])
    await js('document.querySelector(arguments[0]).focus()', handle)
    await press(Key.ARROW_RIGHT)
    const { x, y } = await mouse.spot(handle)
    await driver
      .actions()
      .move({ x, y })
      .press()
      .move({ x: x + 10, y })
      .release()
      .perform()
    await driver.sleep(400) // nothing to wait for: what must not happen
    assert.equal(await saved(), 400)
    assert.equal(await column(), shown)
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
})

test('Escape while a resize handle is held puts the width back and saves nothing', async () => {
  await organize({ labels: ['spare'] })
  await pick(label('news'))
  await pick(label('spare'), Key.CONTROL)
  const both = await marked()
  assert.deepEqual(both, ['news', 'spare'])
  const resizing = (): Promise<boolean> => js("return document.body.classList.contains('resizing')")
  for (const [handle, pref] of [
    ['#organizeResize', 'organizeWidth'],
    ['#railResize', 'groupWidth']
  ] as const) {
    const saved = async (): Promise<unknown> => (await stored<Record<string, unknown>>('prefs'))[pref]
    const shown = (): Promise<string> => js("return document.querySelector(arguments[0]).getAttribute('aria-valuenow')", handle)
    const [was, width] = [await saved(), await shown()]
    const { x, y } = await mouse.spot(handle)
    await driver
      .actions()
      .move({ x, y })
      .press()
      .move({ x: x + 60, y })
      .perform()
    await until('wider', async () => (await shown()) !== width)
    assert.ok(await resizing())
    await press(Key.ESCAPE)
    await is(`${pref}: back`, shown, width)
    assert.equal(await resizing(), false)
    await driver
      .actions()
      .move({ x: x + 90, y })
      .release()
      .perform()
    await driver.sleep(200) // nothing to wait for: what must not happen
    assert.deepEqual([await saved(), await shown()], [was, width], pref)
    assert.deepEqual(await marked(), both, 'marks stay')
    assert.ok(await js("return document.body.classList.contains('editing')"), 'still in Edit')
  }
})

test('Remove from X is armed only while a marked spark carries X', async () => {
  await seed({ views: ['news'] })
  await edit()
  await clickTile(1) // Beta, which has no label news
  await open('news')
  await is('the view', tiles, ['Alpha', 'Gamma'])
  const remove = async (): Promise<[armed: boolean, disabled: string]> => [
    (await armedButtons(driver)).includes('removeFromView'),
    await js("return document.querySelector('#removeFromView').getAttribute('aria-disabled') ?? 'false'")
  ]
  await is('marked elsewhere', remove, [false, 'true'])
  assert.ok((await armedButtons(driver)).includes('labelBulk'), 'still marked')
  await mouse.click('#removeFromView')
  await told('Select sparks to remove them from news')
  await clickTile(0)
  await is('one carries it', remove, [true, 'false'])
  await mouse.click('#removeFromView')
  await is('removed', () => labelsOf('alpha'), [])
  assert.deepEqual(await labelsOf('beta'), ['web'])
})

test('Check pressed with Enter turns into Cancel and keeps the focus', async () => {
  await organize()
  await pick(entry('Offline'))
  await js(`const check = document.querySelector('#checkOffline')
    check.focus()
    window.seen = []
    new MutationObserver(() => window.seen.push(check.title + ' ' + document.activeElement.id))
      .observe(check, { attributes: true, attributeFilter: ['title'] })`)
  await press(Key.ENTER)
  await is('went and came', () => js('return window.seen.filter((each, index) => each !== window.seen[index - 1])'), [
    'Cancel checkOffline',
    'Check checkOffline'
  ])
  assert.equal(await js('return document.activeElement.id'), 'checkOffline')
})

test("Organize's main parts, as in the other browsers", async () => {
  await home()
  await checkOrganize(driver, until, base)
})

test('sparks are as high with many labels as with one, in every layout: one line, then how many more', async () => {
  const many = Array.from({ length: 30 }, (_, index) => `topic ${index + 1}`)
  await seed({
    sparks: [
      ['One', 'one', 'news'],
      ['Many', 'many', ...many],
      ['Two', 'two', 'news', 'web'],
      ['None', 'none']
    ],
    previews: true
  })
  const labels = (): Promise<string[]> =>
    js(
      `return [...document.querySelector('#sparks .Spark[data-id] .Chips').children].map((chip) => chip.matches('.Chip--more') ? chip.textContent + ' ' + chip.title.split(', ').length : 'label')`
    )
  await until('the sparks', () => js("return document.querySelector('#sparks .Spark[data-id] .Chip') !== null"))
  for (const layout of ['wide', 'tiles', 'square', 'list']) {
    await js("document.querySelector('[data-setting=layout] [data-value=' + arguments[0] + ']').click()", layout)
    await until(layout, async () => (await js("return document.documentElement.dataset['layout']")) === layout)
    const heights = await js<number[]>(
      "return [...document.querySelectorAll('#sparks .Spark')].filter((tile) => tile.querySelector('.Chips')).map((tile) => tile.offsetHeight)"
    )
    assert.equal(new Set(heights).size, 1, `${layout}: ${heights.join()}`)
    const chips = await labels()
    const left = many.length - chips.filter((chip) => chip === 'label').length
    assert.equal(chips.at(-1), `+${left} ${left}`, layout)
    assert.ok(chips.length > 1, `${layout}: a label shows`)
    assert.ok(
      await js(`const box = document.querySelector('#sparks .Spark[data-id] .Chips'); return box.scrollWidth <= box.clientWidth`),
      `${layout}: none is cut off`
    )
  }
})

test('sparks and labels are marked together and go together; all kinds at once are not merged', async () => {
  await organize()
  await pick(label('news'))
  const [first] = await lines()
  assert.ok(first)
  await pick(line(first))
  await mouse.click(label('web'), { key: Key.CONTROL })
  await is('both kinds', async () => [await count('.Line--marked'), await count('.Board .Group--marked')], [1, 1])
  assert.deepEqual(await armedButtons(driver), ['trash', 'labelBulk', 'removeFromView'])
  await mouse.click('#trash')
  await until('both gone', async () => !(await lines()).includes(first) && (await count('.Board .Group[data-label="web"]')) === 0)
  await undo()
  await until('both back', async () => (await lines()).includes(first) && (await count('.Board .Group[data-label="web"]')) === 1)
})
