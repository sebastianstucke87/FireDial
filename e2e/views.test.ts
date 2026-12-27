// Views and labels in a real Firefox: labels given in the spark dialog or to a selection across
// views, a view's filter edited with the grid following along, its order and sort, taking sparks
// out of a view, labels in the search, and deleting a view. The tests build on each other.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type { WebElement } from 'selenium-webdriver'
import type firefox from 'selenium-webdriver/firefox.js'
import { armedButtons, checkViewChips, checkViewSort, tallyText } from './checks.ts'
import { installFireDial, NEWTAB, startFirefox, until as untilIn } from './firefox.ts'

let driver: firefox.Driver

const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
const press = (...keys: string[]): Promise<void> =>
  driver
    .actions()
    .sendKeys(...keys)
    .perform()
const until = (what: string, check: () => Promise<boolean>): Promise<void> => untilIn(driver, what, check)
const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
const sparkCount = (): Promise<number> => js("return document.querySelectorAll('#sparks .Spark[data-id]').length")
const sparkTitles = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((title) => title.textContent)")
const openDialogs = (): Promise<string[]> => js("return [...document.querySelectorAll('dialog[open]')].map((dialog) => dialog.getAttribute('aria-label'))")
const edit = (): Promise<void> => click('#editToggle')
const editing = (): Promise<boolean> => js("return document.querySelector('#app').classList.contains('App--options')")
const tileLabels = (): Promise<string[][]> =>
  js(
    "return [...document.querySelectorAll('#sparks .Spark[data-id]')].map((tile) => [...tile.querySelectorAll('.Chip')].flatMap((chip) => chip.dataset.label ?? chip.title.split(', ')))"
  )
const searchText = (): Promise<string> => js("return document.querySelector('#search').value")
const searchChips = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('#searchChips .SearchChip[data-label]')].map((chip) => (chip.querySelector('use').getAttribute('href') === '#i-minus' ? 'not ' : '') + chip.dataset.label)"
  )
const viewNames = (): Promise<string[]> => js("return [...document.querySelectorAll('.Rail .Row .Name')].map((name) => name.textContent)")
const stored = <T>(key: string): Promise<T> =>
  driver.executeAsyncScript<T>('const [key, done] = arguments; browser.storage.local.get(key).then((found) => done(found[key]))', key)

async function notification(): Promise<string> {
  await until('a notification', () => js("return document.querySelector('#firedial-toasts') !== null"))
  const host = await driver.findElement(By.css('#firedial-toasts > :last-child'))
  return (await (await host.getShadowRoot()).findElement(By.css('span'))).getText()
}

const clearNotifications = (): Promise<void> => js("document.querySelector('#firedial-toasts')?.remove()")
// The labels a label list offers (the spark dialog, the Edit labels dialog, Edit view's filter), and the chips picked.
const suggestions = (root: string): Promise<string[]> =>
  js("return [...document.querySelectorAll(arguments[0] + ' .PickRow[data-label]')].map((row) => row.dataset.label)", root)
const picked = (root: string): Promise<string[]> =>
  js("return [...document.querySelectorAll(arguments[0] + ' .PickChip > .SearchChip')].map((chip) => chip.dataset.label ?? chip.dataset.text)", root)
// Edit view's filter: a label included (+) or excluded (-).
const include = (label: string): Promise<void> => click(`#filterList [data-label="${label}"] [data-sign=plus]`)
const exclude = (label: string): Promise<void> => click(`#filterList [data-label="${label}"] [data-sign=minus]`)

async function addSpark(url: string): Promise<void> {
  const before = await sparkCount()
  await driver.findElement(By.css('#sparks .AddSpark')).click()
  await press(url, Key.ENTER)
  await until('the spark', async () => (await sparkCount()) === before + 1)
}

async function addView(name: string): Promise<void> {
  await click('#addRow')
  await press(name, Key.ENTER)
  await until('the view', () => js("return document.querySelector('.Rail .Row--active .Name').textContent === arguments[0]", name))
}

const showView = async (name: string): Promise<void> => {
  const index = (await viewNames()).indexOf(name)
  assert.ok(index >= 0, name)
  await js('document.querySelectorAll(".Rail .Row")[arguments[0]].click()', index)
  await until(name, () => js("return document.querySelector('.Rail .Row--active .Name').textContent === arguments[0]", name))
}

async function contextMenu(selector: string, entry: string): Promise<void> {
  const element: WebElement = await driver.findElement(By.css(selector))
  await driver.actions().contextClick(element).perform()
  await js("[...document.querySelectorAll('.ContextMenu__item')].find((item) => item.textContent === arguments[0]).click()", entry)
}

// The sidebar's Unlabeled: the titles it lists.
async function unlabeled(): Promise<string[]> {
  await showView('Unlabeled')
  return (await sparkTitles()).sort()
}

// A spot on the view row with this name, for the context menu.
const row = async (name: string): Promise<string> => {
  const id = await js<string>('return document.querySelectorAll(".Rail .Row")[arguments[0]].dataset.id', (await viewNames()).indexOf(name))
  return `.Rail .Row[data-id="${id}"] small` // not the name: in Edit it is a text field
}

before(async () => {
  driver = startFirefox()
  await installFireDial(driver)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await driver.get(NEWTAB)
  await until('the page', () => js("return document.querySelector('#sparks .AddSpark') !== null"))
  assert.deepEqual(await viewNames(), ['All', 'Duplicates', 'Empty', 'Offline', 'Unlabeled'], 'a fresh FireDial has its fixed entries only')
  await addSpark('https://alpha.example/')
  await addSpark('https://beta.example/')
  await edit()
  await addView('Work')
  await addSpark('https://gamma.example/')
  assert.equal(
    await js("return document.documentElement.dataset.labels + ' ' + document.documentElement.dataset.labelColor"),
    'on monochrome',
    'labels start shown, in grey'
  )
  await showView('All')
})

after(async () => {
  await driver.quit()
})

test('a spark added in a view carries its label, and Unlabeled lists the others', async () => {
  await until('all three', async () => (await tileLabels()).length === 3)
  assert.deepEqual(await tileLabels(), [[], [], ['Work']])
  assert.deepEqual(await unlabeled(), ['alpha.example', 'beta.example'])
  await showView('All')
})

test('the spark dialog adds labels as chips, as written', async () => {
  await js("document.querySelector('#sparks .Spark[data-id] .EditSpark').click()")
  await until('Edit', async () => (await openDialogs()).join() === 'Edit spark')
  await driver.findElement(By.css('#sparkPick input')).click()
  assert.deepEqual(await suggestions('#sparkPick'), ['Work'], 'the known labels, before typing')
  await press('Trip to Rome', Key.ENTER)
  await press('a, b', Key.ENTER)
  await press('trip TO rome', Key.ENTER)
  assert.deepEqual(await picked('#sparkPick'), ['Trip to Rome', 'a, b'], 'none twice')
  await click('#sparkPick [data-remove="a, b"]')
  await click('#sparkSave')
  await until('the dialog to close', async () => (await openDialogs()).length === 0)
  await until('the chip', async () => (await tileLabels())[0]?.join() === 'Trip to Rome')
})

test('a new spark in the dialog starts with the open view as its label', async () => {
  await showView('Work')
  await contextMenu('#main', 'Add spark')
  await until('Add spark', async () => (await openDialogs()).join() === 'Add spark')
  assert.deepEqual(await picked('#sparkPick'), ['Work'])
  await press(Key.ESCAPE)
  await showView('All')
})

test('a selection gets a label at once, one undo takes it back, and another view ends it', async () => {
  assert.ok(await editing())
  await clearNotifications()
  await js("document.querySelectorAll('#sparks .Spark[data-id]')[1].click()")
  await showView('Work')
  assert.equal(await js("return document.querySelectorAll('#sparks .Spark--selected').length"), 0)
  assert.ok(!(await armedButtons(driver)).includes('labelBulk'), 'the mark gone with its view')
  await showView('All')
  assert.equal(await js("return document.querySelectorAll('#sparks .Spark--selected').length"), 0)
  await js("[...document.querySelectorAll('#sparks .Spark[data-id]')].slice(1).forEach((tile) => tile.click())")
  assert.ok((await armedButtons(driver)).includes('labelBulk'))
  await click('#labelBulk')
  await until('Edit labels', async () => (await openDialogs()).join() === 'Edit labels')
  assert.deepEqual(await picked('#labelPick'), ['Work'], 'what one of them has')
  await driver.findElement(By.css('#labelPick input')).click()
  await press('we')
  assert.equal(await js("return document.querySelector('#labelPick .PickRow[data-new] span').textContent"), 'New label: we', 'a new label to make')
  await press('b', Key.ENTER)
  assert.deepEqual(await picked('#labelPick'), ['Work', 'web'])
  await press(Key.ENTER) // an empty field: the dialog's Save
  const labels = async (): Promise<string> => JSON.stringify(await tileLabels())
  const [before, after] = [JSON.stringify([['Trip to Rome'], [], ['Work']]), JSON.stringify([['Trip to Rome'], ['web'], ['web', 'Work']])]
  await until('the chips', async () => (await labels()) === after)
  await until('how many', async () => (await tallyText(driver)) === '2 edited')
  await click('#undo')
  await until('the chips gone', async () => (await labels()) === before)
  await click('#redo')
  await until('the chips back', async () => (await labels()) === after)
})

test('Edit labels takes what is still typed, and Save without a change closes it', async () => {
  await click('#labelBulk')
  await until('Edit labels', async () => (await openDialogs()).join() === 'Edit labels')
  await driver.findElement(By.css('#labelPick input')).sendKeys('web')
  await driver.findElement(By.css('#labelSave')).click() // a real click: what's typed still counts
  await until('the dialog to close', async () => (await openDialogs()).length === 0)
  assert.deepEqual(await tileLabels(), [['Trip to Rome'], ['web'], ['web', 'Work']])
  await press(Key.ESCAPE) // the selection; the next Esc would leave Edit
})

test("a view's filter shows sparks by their labels, the grid follows while editing, Cancel takes it back", async () => {
  await addView('Homeoffice')
  assert.equal(await sparkCount(), 0)
  await contextMenu('#main', 'Edit view')
  await until('the filter', async () => (await openDialogs()).join() === 'Edit view')
  assert.deepEqual(
    await js("return [...document.querySelectorAll('#filterList .PickRow')].map((row) => row.dataset.label + ' ' + row.querySelector('small').textContent)"),
    ['Homeoffice 0', 'Trip to Rome 1', 'web 2', 'Work 1'],
    'each label, its own too, with its count'
  )
  const matching = (): Promise<string> => js("return document.querySelector('#filterMatch [aria-pressed=true]').textContent")
  assert.equal(await matching(), 'Match any')
  await include('web')
  await until('the live grid', async () => (await sparkTitles()).join() === 'beta.example,gamma.example')
  await exclude('Work')
  await until('without Work', async () => (await sparkTitles()).join() === 'beta.example')
  await click('#filterMatch [data-value="on"]')
  assert.equal(await matching(), 'Match all')
  await include('Trip to Rome')
  await until('with both: none', async () => (await sparkCount()) === 0)
  await click('#filterMatch [data-value="off"]')
  await until('with either', async () => (await sparkTitles()).join() === 'alpha.example,beta.example')
  await click('#filterBox [data-remove="Trip to Rome"]')
  await until('web alone', async () => (await sparkTitles()).join() === 'beta.example')
  await js("document.querySelector('#viewModal [data-close]').click()")
  await until('the grid back', async () => (await sparkCount()) === 0)
  await contextMenu(await row('Homeoffice'), 'Edit view')
  await until('the filter', async () => (await openDialogs()).join() === 'Edit view')
  assert.deepEqual(await picked('#filterBox'), ['Homeoffice'], 'Cancel kept nothing')
  await include('web')
  await exclude('Work')
  await click('#viewModal .Button--primary')
  await until('the saved filter', async () => (await sparkTitles()).join() === 'beta.example')
  // The grid already showed it while editing: the save comes after.
  await until('the filter stored', async () => {
    const views = await stored<{ title: string; rule: { include: string[]; exclude: string[] } }[]>('views')
    const homeoffice = views.find((view) => view.title === 'Homeoffice')
    return JSON.stringify([homeoffice?.rule.include, homeoffice?.rule.exclude]) === JSON.stringify([['Homeoffice', 'web'], ['Work']])
  })
  assert.deepEqual(await unlabeled(), [], 'every spark has a label now')
})

test('Edit view renames the view with its filter; no name, no save', async () => {
  const nameField = '#viewModal [name=title]'
  const openFilter = async (name: string): Promise<void> => {
    await contextMenu(await row(name), 'Edit view')
    await until('the filter', async () => (await openDialogs()).join() === 'Edit view')
  }
  const storedRule = async (name: string): Promise<string> => {
    const views = await stored<{ title: string; rule: { include: string[]; exclude: string[] } }[]>('views')
    const view = views.find((each) => each.title === name)
    return JSON.stringify(view && [view.rule.include, view.rule.exclude])
  }
  assert.deepEqual(
    await js("return [...new Set([...document.querySelectorAll('#rows .Row[data-kind=normal] .Handle use')].map((use) => use.getAttribute('href')))]"),
    ['#i-grip'],
    'views of your own are dragged by the grip'
  )
  await openFilter('Homeoffice')
  assert.equal(await js('return document.querySelector(arguments[0]).value', nameField), 'Homeoffice')
  await driver.findElement(By.css(nameField)).clear()
  await click('#viewModal .Button--primary')
  assert.equal(await js("return document.querySelector('#viewNameError').textContent"), 'Add a name')
  assert.deepEqual(await openDialogs(), ['Edit view'], 'still open')
  await js('document.querySelector(arguments[0]).value = arguments[1]', nameField, 'x'.repeat(401))
  await click('#viewModal .Button--primary')
  assert.equal(await js("return document.querySelector('#viewNameError').textContent"), "Names can't be over 400 characters")
  assert.deepEqual(await openDialogs(), ['Edit view'], 'not saved')
  assert.ok((await viewNames()).includes('Homeoffice'), 'the name kept')
  await driver.findElement(By.css(nameField)).clear()
  await driver.findElement(By.css(nameField)).sendKeys('Remote')
  assert.ok(await js("return document.querySelector('#viewNameError').hidden"), 'typing clears the error')
  await click('#viewModal .Button--primary')
  await until('renamed', async () => (await viewNames()).includes('Remote') && !(await viewNames()).includes('Homeoffice'))
  await until('the filter kept', async () => (await storedRule('Remote')) === JSON.stringify([['Remote', 'web'], ['Work']]))
  await openFilter('Remote')
  await driver.findElement(By.css(nameField)).clear()
  await driver.findElement(By.css(nameField)).sendKeys('Homeoffice', Key.ENTER)
  await until('the old name back', async () => (await viewNames()).includes('Homeoffice') && !(await viewNames()).includes('Remote'))
  await until('the filter still kept', async () => (await storedRule('Homeoffice')) === JSON.stringify([['Homeoffice', 'web'], ['Work']]))
})

test('a view sorts by name, and a drag there switches it to its own order from what was shown', async () => {
  await showView('All')
  await click('#viewSort .Dropdown__button')
  await js("[...document.querySelectorAll('#viewSort .Dropdown__option')].find((option) => option.textContent === 'Name').click()")
  await until('by name', async () => (await sparkTitles()).join() === 'alpha.example,beta.example,gamma.example')
  await click('#viewSort .Dropdown__button')
  await js("[...document.querySelectorAll('#viewSort .Dropdown__option')].find((option) => option.textContent === 'Date added').click()")
  await until('newest first', async () => (await sparkTitles()).join() === 'gamma.example,beta.example,alpha.example')
  await js(`
    const dataTransfer = new DataTransfer()
    const tiles = document.querySelectorAll('#sparks .Spark[data-id]')
    const [moving, target] = [tiles[2], tiles[0]]
    moving.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }))
    const box = target.getBoundingClientRect()
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer, clientX: box.left + 2, clientY: box.top + 2 }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: box.left + 2, clientY: box.top + 2 }))
    moving.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }))`)
  await until('its own order', async () => (await sparkTitles()).join() === 'alpha.example,gamma.example,beta.example')
  assert.equal(await js("return document.querySelector('#viewSort .Dropdown__part [aria-selected=true]').textContent"), 'Custom')
})

test('the sort button sorts the views too, on their own; a drag goes back to their own order', async () => {
  await edit()
  await checkViewSort(driver, until)
  await edit()
})

test('the spark dialog marks the labels that put the spark into views, and removes them like any other', async () => {
  await edit()
  await checkViewChips(driver, until)
  await edit()
})

test('Remove from a view takes its label, and says what its filter still shows', async () => {
  await showView('Work')
  await clearNotifications()
  await js("document.querySelector('#sparks .Spark[data-id]').click()")
  assert.equal(await js("return document.querySelector('#removeFromView').textContent"), 'Remove from Work')
  await click('#removeFromView')

  await until('Work empty', async () => (await sparkCount()) === 0)
  await until('how many', async () => (await tallyText(driver)) === '1 removed')
  await click('#undo')
  await until('back in Work', async () => (await sparkCount()) === 1)
  await contextMenu(await row('Work'), 'Edit view')
  await until('the filter', async () => (await openDialogs()).join() === 'Edit view')
  await include('web')
  await click('#viewModal .Button--primary')
  await until('web in Work, by name', async () => (await sparkTitles()).join() === 'beta.example,gamma.example')
  await press(Key.ESCAPE) // the right-click marked Work: with it marked, sparks can only be deleted
  await js("[...document.querySelectorAll('#sparks .Spark[data-id]')].find((tile) => tile.querySelector('.Title').textContent === 'gamma.example').click()")
  await clearNotifications()
  await click('#removeFromView')
  assert.equal(await notification(), '1 spark still shown by the filter', 'out of sight: only its label went')
  assert.equal(await sparkCount(), 2)
  await click('#undo')
  await click('#undo')
  await until('Work as before', async () => (await sparkTitles()).join() === 'gamma.example')
})

test('labels hide, or take grey, the accent or their own color, in one setting', async () => {
  await showView('All')
  const chip = '#sparks .Chip[data-label]'
  const background = (): Promise<string> => js('return getComputedStyle(document.querySelector(arguments[0])).backgroundColor', chip)
  const pressed = (): Promise<string> => js('return document.querySelector(\'[data-setting="labels"] [aria-pressed="true"]\').dataset.value')
  assert.deepEqual(await js('return [...document.querySelectorAll(\'[data-setting="labels"] button\')].map((button) => button.textContent)'), [
    'Hide',
    'Mono',
    'Solid',
    'Colorful'
  ])
  await click('[data-setting="labels"] [data-value="monochrome"]')
  await until('grey', async () => (await js('return document.documentElement.dataset.labelColor')) === 'monochrome')
  const grey = await background()
  await click('[data-setting="labels"] [data-value="solid"]')
  await until('the accent', async () => (await background()) === 'rgb(194, 65, 12)')
  await click('[data-setting="labels"] [data-value="colorful"]')
  await until('its own color', async () => ![grey, 'rgb(194, 65, 12)'].includes(await background()))
  await click('[data-setting="labels"] [data-value="hide"]')
  await until('no chips', () => js('return !document.querySelector(arguments[0])?.checkVisibility()', chip))
  assert.equal(await pressed(), 'hide')
  await click('[data-setting="labels"] [data-value="colorful"]')
  await until('the chips back', () => js('return document.querySelector(arguments[0])?.checkVisibility() ?? false', chip))
  assert.equal(await pressed(), 'colorful')
  await click('[data-setting="titles"] [data-value="off"]')
  await until('no titles', () => js("return !document.querySelector('#sparks .Spark[data-id] .Title').checkVisibility()"))
  assert.ok(await js('return document.querySelector(arguments[0]).checkVisibility()', chip), 'the chips stay without titles')
  assert.ok(
    await js(
      "const height = (tile) => tile.getBoundingClientRect().height; return height(document.querySelector('#sparks .AddSpark')) <= Math.max(...[...document.querySelectorAll('#sparks .Spark[data-id]')].map(height))"
    ),
    'the add tile no higher than the sparks'
  )
  await click('[data-setting="titles"] [data-value="on"]')
  await click('[data-setting="labels"] [data-value="monochrome"]')
})

test('in the list, titles and labels are never both hidden', async () => {
  await showView('All')
  assert.equal(
    await js("const button = document.querySelector('#viewFilter'); return button.checkVisibility() && button.disabled"),
    true,
    'All has no rule: off, not gone'
  )
  const off = (setting: string, value: string): Promise<boolean> =>
    js(`return document.querySelector('[data-setting="${setting}"] [data-value="${value}"]').disabled`)
  await click('[data-setting="titles"] [data-value="off"]')
  await click('[data-setting="labels"] [data-value="hide"]')
  assert.equal(await off('labels', 'hide'), false, 'other layouts: both can go')
  const layout = (name: string): Promise<void> =>
    js("[...document.querySelectorAll('#layoutPick .Dropdown__option')].find((option) => option.textContent === arguments[0]).click()", name)
  await layout('Bar')
  await until('titles back in the list', () => js("return document.documentElement.dataset.titles === 'on'"))
  await until('Titles off locked', () => off('titles', 'off'))
  await click('[data-setting="labels"] [data-value="monochrome"]')
  await until('labels', () => js("return document.documentElement.dataset.labels === 'on'"))
  await until('Titles off free', async () => !(await off('titles', 'off')))
  await click('[data-setting="titles"] [data-value="off"]')
  await until('no titles', () => js("return document.documentElement.dataset.titles === 'off'"))
  await until('Hide locked', () => off('labels', 'hide'))
  await click('[data-setting="titles"] [data-value="on"]')
  await layout('Panel')
})

test('a click on a chip opens the view of that name, or shows its sparks in the search', async () => {
  await edit()
  assert.equal(await js("return document.querySelector('#viewSort').checkVisibility()"), false, 'the sort is for Edit')
  await showView('All')
  await js("[...document.querySelectorAll('#sparks .Chip')].find((chip) => chip.dataset.label === 'Work').click()")
  await until('Work', async () => (await js<string>("return document.querySelector('.Rail .Row--active .Name').textContent")) === 'Work')
  await js("[...document.querySelectorAll('#sparks .Chip')].find((chip) => chip.dataset.label === 'web').click()")
  await until('the sparks with web, by name', async () => (await sparkTitles()).join() === 'beta.example,gamma.example')
  assert.deepEqual(await searchChips(), ['web'])
  assert.equal(await searchText(), '')
  await press(Key.ESCAPE)
  await edit()
})

test('the search finds sparks by their labels, and a label picked shows exactly its sparks', async () => {
  await driver.findElement(By.css('#search')).click()
  await press('rome')
  await until('the spark with Trip to Rome', async () => (await sparkTitles()).join() === 'alpha.example')
  await press(Key.BACK_SPACE, Key.BACK_SPACE, Key.BACK_SPACE, Key.BACK_SPACE, 'we')
  await until('every spark with it, by name or label', async () => (await sparkTitles()).length > 0)
  await press(Key.BACK_SPACE, Key.BACK_SPACE, '+we')
  await until('the label as typed, then the one there', () =>
    js(
      "const [typed, item] = document.querySelectorAll('#suggest .SuggestItem'); return typed?.dataset.label === 'we' && item?.dataset.label === 'web' && item.querySelector('small').textContent === '2 sparks'"
    )
  )
  await press(Key.ARROW_DOWN)
  await until('shown before it is taken', async () => (await sparkTitles()).join() === 'beta.example,gamma.example')
  await press(Key.ENTER)
  await until('the sparks with web', async () => (await sparkTitles()).join() === 'beta.example,gamma.example')
  await press(Key.ESCAPE)
  await until('the search cleared', async () => (await searchText()) === '' && (await searchChips()).length === 0)
  await showView('All')
})

// Alpha gets labels for the search, one undo takes them back.
async function labelAlpha(...labels: string[]): Promise<void> {
  await js(
    "[...document.querySelectorAll('#sparks .Spark[data-id]')].find((tile) => tile.querySelector('.Title').textContent === 'alpha.example').querySelector('.EditSpark').click()"
  )
  await until('Edit', async () => (await openDialogs()).join() === 'Edit spark')
  await driver.findElement(By.css('#sparkPick input')).click()
  for (const label of labels) await press(label, Key.ENTER)
  await click('#sparkSave')
  await until('the dialog to close', async () => (await openDialogs()).length === 0)
  // The dialog closes before they are saved.
  await until('its labels', async () => (await tileLabels()).some((shown) => labels.every((label) => shown.includes(label))))
}

const titlesAre = (what: string, ...titles: string[]): Promise<void> => until(what, async () => (await sparkTitles()).sort().join() === titles.join())
const chipsAre = (what: string, ...chips: string[]): Promise<void> => until(what, async () => (await searchChips()).join() === chips.join())

async function typeSearch(...keys: string[]): Promise<void> {
  await driver.findElement(By.css('#search')).click()
  await press(...keys)
}

// The label offers in the search list, the ones to exclude marked.
const offered = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('#suggest .SuggestItem[data-label]')].map((item) => (item.dataset.exclude === undefined ? '' : 'not ') + item.dataset.label)"
  )

const clearSearch = async (): Promise<void> => {
  await click('.Search .Clear')
  await chipsAre('no chips')
  assert.equal(await searchText(), '')
}

test('the search takes included labels, excluded ones and text together', async () => {
  await typeSearch('+web', Key.ENTER)
  await chipsAre('web included', 'web')
  assert.equal(await searchText(), '')
  assert.equal(await js("return document.querySelector('#search').placeholder"), '', 'no placeholder beside chips')
  assert.ok(await js("return document.querySelector('#suggest').hidden"), 'no list without text')
  await press('-work')
  assert.deepEqual(await offered(), ['not Work'])
  const look = (): Promise<string> =>
    js(
      "const item = document.querySelector('#suggest [data-label]'); return `${item.querySelector('span').textContent} ${item.querySelector('use').getAttribute('href')}`"
    )
  assert.equal(await look(), 'Exclude Work #i-tag', 'the icon says what it is')
  await titlesAre('already what Enter would do', 'beta.example')
  await press(Key.ENTER)
  await chipsAre('Work excluded', 'web', 'not Work')
  await titlesAre('web without Work', 'beta.example')
  await press('gamma')
  await titlesAre('and the text')
  await press(Key.ESCAPE)
  await press(Key.ESCAPE)
  await chipsAre('all cleared')
  await titlesAre('every spark', 'alpha.example', 'beta.example', 'gamma.example')
  assert.equal(await js('return document.activeElement.id'), 'search')
  assert.equal(await js("return document.querySelector('#search').placeholder"), 'Search or enter URL')
})

test('two labels fit beside the search with the settings open, their signs in sight', async () => {
  await typeSearch('+web', Key.ENTER)
  await press('-work', Key.ENTER)
  await chipsAre('both', 'web', 'not Work')
  const isCut = (): Promise<boolean> =>
    js("const chips = document.querySelector('#searchChips'); return chips.scrollWidth > chips.clientWidth || chips.scrollLeft > 0")
  assert.equal(await isCut(), false, 'whole')
  await clearSearch()
})

test('a click on a search chip excludes and includes in turn, and Del or Backspace removes it', async () => {
  await typeSearch('+web', Key.ENTER)
  const chip = '#searchChips .SearchChip'
  const look = (): Promise<string> =>
    js(
      `const chip = document.querySelector(arguments[0])
      const { color, backgroundColor, borderTopStyle } = getComputedStyle(chip)
      return [chip.offsetWidth, chip.offsetLeft, color, backgroundColor, borderTopStyle].join()`,
      chip
    )
  const name = (): Promise<string> => js("const chip = document.querySelector(arguments[0]); return chip.title + '|' + chip.ariaLabel", chip)
  const focused = (): Promise<boolean> => js('return document.activeElement.matches(arguments[0])', chip)
  assert.equal(await name(), 'Exclude web|Exclude web')
  await driver.findElement(By.css(chip)).click()
  await chipsAre('excluded', 'not web')
  await titlesAre('without web', 'alpha.example')
  assert.equal(await name(), 'Include web|Include web')
  assert.ok(await focused(), 'ready for Del')
  const excluded = await look()
  await driver.findElement(By.css(chip)).click()
  await chipsAre('included again', 'web')
  assert.equal(await look(), excluded, 'only the icon changes')
  await press(Key.ENTER)
  await chipsAre('by keyboard', 'not web')
  await press(Key.DELETE)
  await chipsAre('removed')
  await titlesAre('every spark', 'alpha.example', 'beta.example', 'gamma.example')
  assert.equal(await js('return document.activeElement.id'), 'search')
  await press('+web', Key.ENTER)
  await press('+work', Key.ENTER)
  await driver.findElement(By.css(chip)).click()
  await chipsAre('the first one excluded', 'not web', 'Work')
  await press(Key.BACK_SPACE)
  await chipsAre('that one removed', 'Work')
  assert.ok(await focused(), 'the next one')
  await press('b')
  assert.equal(await searchText(), 'b', 'typed on into the field')
  await clearSearch()
})

test('Add view takes over the search, labels and text, and Edit view shows both', async () => {
  const before = await viewNames()
  const button = (): Promise<[string, boolean, number]> =>
    js("const button = document.querySelector('#viewFilter'); return [button.textContent, button.disabled, button.getBoundingClientRect().width]")
  const [words, , width] = await button()
  assert.equal(words, 'Edit view')
  await typeSearch('+web', Key.ENTER)
  await driver.findElement(By.css('#searchChips .SearchChip')).click()
  await until('Add view', async () => (await button())[0] === 'Add view')
  assert.deepEqual(await button(), ['Add view', false, width], 'nothing beside it moves')
  await titlesAre('without web', 'alpha.example')
  await click('#viewFilter')
  await until('its name to type over', () => js("return document.activeElement.matches('.Row--naming .NameInput')"))
  assert.equal(await js('return document.activeElement.value'), 'Without web')
  await press('Offline web', Key.ENTER)
  await until('the view opens', async () => (await js("return document.querySelector('.Rail .Row--active .Name')?.textContent")) === 'Offline web')
  await chipsAre('the search is over')
  await titlesAre('the same sparks', 'alpha.example')
  assert.ok(!(await tileLabels()).flat().includes('Offline web'), 'by its rule, not by a label')

  await typeSearch('+web', Key.ENTER)
  await press('gamma')
  await titlesAre('both', 'gamma.example')
  await contextMenu('#main', 'Add view')
  await until('its name to type over', () => js("return document.activeElement.matches('.Row--naming .NameInput')"))
  await press('Gammas', Key.ENTER)
  await until('the second view', async () => (await js("return document.querySelector('.Rail .Row--active .Name')?.textContent")) === 'Gammas')
  await titlesAre('the spark found', 'gamma.example')
  assert.ok(!(await tileLabels()).flat().includes('Gammas'))
  assert.equal((await button())[0], 'Edit view')

  await click('#viewFilter')
  await until('the filter', async () => (await openDialogs()).join() === 'Edit view')
  assert.deepEqual(await picked('#filterBox'), ['web', 'gamma'])
  assert.equal(await js("return document.querySelector('#filterMatch [aria-pressed=true]').textContent"), 'Match all')
  await driver.findElement(By.css('#filterText')).click()
  await press('example', Key.ENTER)
  assert.deepEqual(await picked('#filterBox'), ['web', 'gamma', 'example'])
  await titlesAre('still both', 'gamma.example')
  await click('#filterBox [data-remove="gamma"]')
  await titlesAre('web in any', 'beta.example', 'gamma.example')
  await click('#filterBox [data-remove="web"]')
  await titlesAre('the word alone', 'alpha.example', 'beta.example', 'gamma.example')
  await driver.findElement(By.css('#filterText')).click()
  await press('beta') // typed only: Save takes it along
  await click('#viewModal .Button--primary')
  await titlesAre('both words', 'beta.example')
  await click('#undo')
  await titlesAre('as before', 'gamma.example')

  for (let step = 0; step < 2; step++) await click('#undo') // each view and its name are one step
  await until('the views as before', async () => (await viewNames()).join() === before.join())
  await showView('All')
})

// The rows of the search list, by what each does; and the one Enter runs.
const rows = (which = ''): Promise<string[]> =>
  js(
    `return [...document.querySelectorAll('#suggest .SuggestItem' + arguments[0])].map((item) => {
      const { label, text, url } = item.dataset
      return label !== undefined ? 'label' : text !== undefined ? 'text' : url !== undefined ? 'url' : 'web'
    })`,
    which
  )
const enterRuns = async (): Promise<string> => (await rows('.SuggestItem--active')).join()
const textChips = (): Promise<string[]> => js("return [...document.querySelectorAll('#searchChips [data-text]')].map((chip) => chip.dataset.text)")
const found = (): Promise<string> => js("return document.querySelector('.SearchCount').textContent")

test('Enter takes the text over, the web is last; a URL opens', async () => {
  await typeSearch('nothing like it')
  assert.deepEqual(await rows(), ['text', 'web'])
  assert.equal(await enterRuns(), 'text')
  await clearSearch()
  await typeSearch('wo')
  assert.deepEqual(await rows(), ['text', 'web'])
  assert.equal(await enterRuns(), 'text', 'also with something found')
  await clearSearch()
  await typeSearch('+web', Key.ENTER)
  await press('gamma')
  assert.deepEqual([await rows(), await enterRuns()], [['text', 'web'], 'text'], 'within a search')
  await clearSearch()
  await typeSearch('alpha.example')
  assert.deepEqual(await rows(), ['url', 'text', 'web'])
  assert.equal(await enterRuns(), 'url')
  await clearSearch()
})

test('after a + Tab completes the label that starts so, and Enter takes it; without a + the text', async () => {
  await typeSearch('+we')
  assert.deepEqual(await rows(), ['label', 'label', 'web'], 'the one typed, the one there')
  await press(Key.TAB)
  assert.equal(await searchText(), '+web')
  await chipsAre('nothing taken yet')
  assert.equal(await js("return document.getElementById(document.querySelector('#search').getAttribute('aria-activedescendant'))?.dataset.label"), 'web')
  await press(Key.ENTER)
  await chipsAre('the label', 'web')
  await press('amm', Key.ENTER)
  await until('the text', async () => (await textChips()).join() === 'amm')
  assert.equal(await searchText(), '')
  await titlesAre('both', 'gamma.example')
  await press(Key.BACK_SPACE)
  await until('the word goes first', async () => (await textChips()).length === 0)
  await chipsAre('the label stays', 'web')
  await clearSearch()
})

test('a text that is a chip already is not offered again', async () => {
  await typeSearch('alpha', Key.ENTER)
  await until('the chip', async () => (await textChips()).join() === 'alpha')
  await press('Alpha')
  assert.deepEqual(await rows(), ['web'])
  await press('b')
  assert.deepEqual(await rows(), ['text', 'web'], 'typed on, it is another text')
  await clearSearch()
})

test('each chip of the search has a button that removes it, as in Edit view', async () => {
  const remove = (name: string): Promise<void> => driver.findElement(By.css(`#searchChips [data-remove="${name}"]`)).click()
  await typeSearch('+web', Key.ENTER)
  await press('-work', Key.ENTER)
  await press('example', Key.ENTER)
  await chipsAre('the labels', 'web', 'not Work')
  await remove('web')
  await chipsAre('only this one', 'not Work')
  assert.equal(await js('return document.activeElement.id'), 'search')
  await remove('example')
  await until('the text', async () => (await textChips()).length === 0)
  await chipsAre('the other stays', 'not Work')
  await remove('Work')
  await chipsAre('none')
  await titlesAre('every spark', 'alpha.example', 'beta.example', 'gamma.example')
})

test('the field says how many sparks are found, listed by name', async () => {
  assert.equal(await found(), '')
  await typeSearch('example')
  await until('all by name', async () => (await sparkTitles()).join() === 'alpha.example,beta.example,gamma.example')
  assert.equal(await found(), '3 sparks')
  await clearSearch()
  await typeSearch('example', Key.ENTER)
  await press('-web')
  await until('one left', async () => (await found()) === '1 spark')
  await clearSearch()
  assert.equal(await found(), '')
})

const activeName = (): Promise<string> => js("return document.querySelector('.Rail .Row--active .Name')?.textContent")
const naming = (): Promise<boolean> => js("return document.querySelector('.Row--naming') !== null")
// The name field has the focus, all of its text selected.
const nameReady = (): Promise<[string, boolean]> =>
  js(
    "const input = document.activeElement; return [input.value, input.matches('.Row--naming .NameInput') && input.selectionStart === 0 && input.selectionEnd === input.value.length]"
  )

test('outside Edit too, Add view makes the view at once, named after the search, ready to rename', async () => {
  await edit()
  const shown = (): Promise<boolean> => js("return document.querySelector('#viewFilter').checkVisibility()")
  const field = (): Promise<number[]> => js("const { left, top, width } = document.querySelector('.Search').getBoundingClientRect(); return [left, top, width]")
  assert.equal(await shown(), false)
  const still = await field()
  await typeSearch('amm', Key.ENTER)
  await press('-work')
  await press(Key.ENTER)
  await until('Add view', shown)
  assert.deepEqual(await field(), still, 'the field stays put')
  await click('#viewFilter')
  await until('the view', async () => (await activeName()) === 'amm without Work')
  assert.deepEqual(await nameReady(), ['amm without Work', true])
  await chipsAre('the search is over')
  await press(Key.TAB) // left: the name is kept
  await until('the field gone', async () => !(await naming()))
  assert.equal(await activeName(), 'amm without Work')
  await click('#undo')
  await until('the view gone', async () => !(await viewNames()).includes('amm without Work'))
  await chipsAre('the search back', 'not Work')
  assert.deepEqual(await textChips(), ['amm'])
  await clearSearch()
  await edit()
})

test('a view from a search never takes a name in use; one label alone gives the view its name', async () => {
  const before = await viewNames()
  await typeSearch('+web', Key.ENTER)
  await click('#viewFilter')
  await until('called as the label', async () => (await activeName()) === 'web')
  assert.equal(await naming(), false, 'nothing to type')
  const count = (await viewNames()).length
  await typeSearch('+work', Key.ENTER)
  await click('#viewFilter')
  await until('its view opens', async () => (await activeName()) === 'Work')
  assert.equal((await viewNames()).length, count, 'no second one')
  // the same as text: a name of its own
  await typeSearch('work')
  await click('#viewFilter')
  await until('a view has that name', async () => (await activeName()) === 'work 2')
  assert.deepEqual(await nameReady(), ['work 2', true])
  await press(Key.ENTER)
  await until('the name kept', async () => !(await naming()))
  await click('#undo')
  await click('#undo')
  await until('the views as before', async () => (await viewNames()).join() === before.join())
  await clearSearch() // undo brought one back
  await showView('All')
})

test('Backspace in the empty search takes the last chip off', async () => {
  await typeSearch('+web', Key.ENTER)
  await press('+work', Key.ENTER)
  await chipsAre('two', 'web', 'Work')
  await press('x', Key.BACK_SPACE)
  await chipsAre('the text first', 'web', 'Work')
  await press(Key.BACK_SPACE)
  await chipsAre('the last', 'web')
  await press(Key.BACK_SPACE)
  await chipsAre('none')
})

test('labels called + and - are found, included and excluded in the search', async () => {
  await labelAlpha('+', '-')
  await typeSearch('+') // the sign alone offers every label, the one called so first
  assert.equal((await offered())[0], '+')
  await press(Key.ENTER)
  await chipsAre('+ included', '+')
  await titlesAre('with +', 'alpha.example')
  await press('+-')
  assert.equal((await offered())[0], '-', 'after a plus: to include')
  await press(Key.BACK_SPACE, Key.BACK_SPACE, '--')
  assert.deepEqual(await offered(), ['not -'])
  await press(Key.ENTER)
  await until('- excluded', async () => (await searchChips()).includes('not -'))
  await titlesAre('+ without -')
  await clearSearch()
  await click('#undo') // the labels go, and take their chips along
  await until('labels as before', async () => !(await tileLabels()).flat().includes('+'))
})

test('the search field keeps its size with any number of chips, at any width', async () => {
  await labelAlpha('one', 'two', 'three', 'four', 'five', 'six', 'seven', 'a label with quite a long name')
  const boxes = (): Promise<number[]> =>
    js(
      "return ['.Search', '#sparks', '#editToggle'].flatMap((selector) => { const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect(); return [left, top, width, height].slice(0, selector === '#sparks' ? 2 : 4) }).map(Math.round)"
    )
  // what's left of the field for the cursor, and the clear button inside it
  const room = (): Promise<[number, boolean]> =>
    js(
      "const [box, input, clear] = ['.Search', '#search', '.Search .Clear'].map((selector) => document.querySelector(selector).getBoundingClientRect()); return [input.width, clear.right <= box.right]"
    )
  for (const width of [1400, 900, 640]) {
    await driver.manage().window().setRect({ width, height: 900 })
    await until('the width', () => js('return Math.abs(innerWidth - arguments[0]) < 40', width))
    if (width < 700) await until('Edit left', async () => !(await editing()))
    const empty = await boxes()
    for (const [index, label] of ['a label with quite a long name', 'five', 'four', 'one', 'seven', 'six', 'three', 'two'].entries()) {
      await typeSearch(`+${label}`, Key.ENTER)
      await until('the chip', async () => (await searchChips()).length === index + 1)
      if (index === 0 || index === 7) assert.deepEqual(await boxes(), empty, `${index + 1} chips at ${width}`)
      const cut = await js<number>(
        "const last = [...document.querySelectorAll('#searchChips .PickChip')].at(-1); return last.getBoundingClientRect().right - last.parentElement.getBoundingClientRect().right"
      )
      assert.ok(cut < 1, `${label}: the whole chip, its × too, ${cut}`)
      const [cursor, inside] = await room()
      assert.ok(cursor >= 24 && inside, `${index + 1} chips at ${width}: ${cursor} ${inside}`)
      await press('x')
      const [typing, stillInside] = await room()
      assert.ok(typing >= 100 && stillInside, `${index + 1} chips at ${width}, typing: ${typing} ${stillInside}`)
      await press(Key.BACK_SPACE)
    }
    assert.ok(await js("return new Set([...document.querySelectorAll('#searchChips .SearchChip')].map((chip) => chip.offsetTop)).size === 1"), 'one line')
    await clearSearch()
  }
  // outside Edit, Add view has its room beside the field, not the chip's
  for (const width of [900, 760]) {
    await driver.manage().window().setRect({ width, height: 900 })
    await until('the width', () => js('return Math.abs(innerWidth - arguments[0]) < 40', width))
    if (await editing()) await edit()
    await typeSearch('+one', Key.ENTER)
    await until('the chip', async () => (await searchChips()).length === 1)
    const [chip = 0, strip = 0] = await js<number[]>(
      "return ['#searchChips .SearchChip', '#searchChips'].map((selector) => document.querySelector(selector).getBoundingClientRect().width)"
    )
    assert.ok(chip > 0 && strip >= chip, `the whole chip at ${width}: ${strip} of ${chip}`)
    assert.ok((await room())[1], `the clear button inside at ${width}`)
    await clearSearch()
  }
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await until('wide again', () => js('return innerWidth > 1000'))
  if (!(await editing())) await edit() // the narrow window left Edit
  await click('#undo')
  await until('labels as before', async () => !(await tileLabels()).flat().includes('one'))
})

test('All can be hidden from the sidebar', async () => {
  const shows = (what: string, ...names: string[]): Promise<void> => until(what, async () => (await viewNames()).join() === names.join())
  const own = ['Work', 'Homeoffice']
  const rest = ['Duplicates', 'Empty', 'Offline', 'Unlabeled']
  await shows('all views', ...own, 'All', ...rest)
  await click('[data-setting="all"] [data-value="off"]')
  await shows('without All', ...own, ...rest)
  assert.notEqual(await js("return document.querySelector('.Rail .Row--active .Name')?.textContent"), undefined, 'another one open instead')
  await click('[data-setting="all"] [data-value="on"]')
  await shows('All back', ...own, 'All', ...rest)
  await showView('All')
})

test('deleting a view asks, and the view only leaves its sparks and their label', async () => {
  const before = await viewNames()
  await contextMenu(await row('Homeoffice'), 'Delete')
  await until('the question', async () => (await openDialogs()).join() === 'Delete view')
  const choices = (): Promise<string[]> =>
    js("return [...document.querySelectorAll('#deleteViewModal [type=submit]')].filter((button) => !button.hidden).map((button) => button.textContent)")
  assert.equal(await js("return document.querySelector('#deleteViewText').textContent"), 'Delete Homeoffice only, or with its spark?')
  assert.deepEqual(await choices(), ['Delete view and sparks', 'Delete view'], 'all it shows, also without its label')
  await click('#deleteViewModal [value="view"]')
  await until('the view to go', async () => (await viewNames()).length === before.length - 1)
  await showView('All')
  assert.equal(await sparkCount(), 3)
  await contextMenu(await row('Work'), 'Delete')
  await until('the question', async () => (await openDialogs()).join() === 'Delete view')
  assert.equal(await js("return document.querySelector('#deleteViewText').textContent"), 'Delete Work only, or with its spark?')
  assert.deepEqual(await choices(), ['Delete view and sparks', 'Delete view'])
  await click('#deleteViewModal [value="sparks"]')
  await until('Work and its spark to go', async () => (await sparkCount()) === 2 && !(await viewNames()).includes('Work'))
  await click('#undo')
  await until('back', async () => (await sparkCount()) === 3 && (await viewNames()).includes('Work'))
})

test('a spark dragged out of FireDial carries its address and title, not its chips', async () => {
  await showView('All')
  const data = await js<string[]>(`
    const dataTransfer = new DataTransfer()
    const tile = document.querySelector('#sparks .Spark[data-id]')
    tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }))
    tile.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }))
    return ['text/x-moz-url', 'text/uri-list', 'text/plain'].map((type) => dataTransfer.getData(type))`)
  assert.deepEqual(data, ['https://alpha.example/\nalpha.example', 'https://alpha.example/', 'https://alpha.example/'])
  await edit()
})

// Firefox starts no drag on a link FireDial can't open, so in Edit such a spark has no href.
test('in Edit, a file: spark is dragged like the others and Enter still selects it', async () => {
  await addSpark('file:///C:/x/status.html')
  const file = async (): Promise<WebElement> => {
    const tiles = await driver.findElements(By.css('#sparks .Spark[data-id]'))
    for (const tile of tiles) if ((await tile.getText()).includes('status.html')) return tile
    throw new Error('no file: spark')
  }
  assert.equal(await (await file()).getAttribute('href'), 'file:///C:/x/status.html', 'outside Edit it links')
  await edit()
  await js("window.dragStarts = 0; document.addEventListener('dragstart', () => window.dragStarts++, { once: true })")
  const first = await driver.findElement(By.css('#sparks .Spark[data-id]'))
  await driver
    .actions()
    .dragAndDrop(await file(), first)
    .perform()
  await until('the drag', () => js('return window.dragStarts === 1'))
  await js("document.dispatchEvent(new DragEvent('dragend', { bubbles: true }))")
  await js('arguments[0].focus()', await file())
  await press(Key.ENTER)
  await until('selected', async () => ((await (await file()).getAttribute('class')) ?? '').includes('Spark--selected'))
  await press(Key.ESCAPE)
  await edit()
})
