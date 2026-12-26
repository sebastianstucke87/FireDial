// What becomes of sparks that leave the page by what's done to them, in a real Firefox: merged in
// Duplicates or labeled in Unlabeled they stay as a search, a single one is a notification away. With
// it, Undo outside Edit and after Add view.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { tallyText } from './checks.ts'
import {
  click,
  count,
  driver,
  edit,
  is,
  js,
  list,
  mouse,
  open,
  openView,
  press,
  redo,
  rows,
  seed,
  sparks,
  switchTo,
  texts,
  tile,
  tiles,
  undo,
  until,
  visible
} from './seeded.ts'
import type { Seed } from './seeded.ts'

const chips = (): Promise<string[]> => js("return [...document.querySelectorAll('.Search .SearchChip')].map((chip) => chip.textContent.trim())")
const shown = async (): Promise<string[]> => (await tiles()).toSorted()
const tally = (): Promise<string> => tallyText(driver)
const revealed = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark--reveal .Title')].map((title) => title.textContent)")
const button = (): Promise<string> => js("return document.querySelector('#viewFilter').textContent.trim()")

async function show(name: string): Promise<void> {
  await open(name)
  await until(name, async () => (await openView()) === name)
}

// Seeds, and opens a built-in entry.
async function entry(name: string, data: Seed): Promise<void> {
  await seed(data)
  await show(name)
  await js("document.querySelector('#firedial-toasts')?.remove()")
}

const notificationText = async (): Promise<string> => {
  await until('a notification', () => js("return document.querySelector('#firedial-toasts') !== null"))
  const host = await driver.findElement(By.css('#firedial-toasts > :last-child'))
  return (await (await host.getShadowRoot()).findElement(By.css('span'))).getText()
}

// A real click: the notification takes no other.
async function followNotification(): Promise<void> {
  const host = await driver.findElement(By.css('#firedial-toasts > :last-child'))
  await (await (await host.getShadowRoot()).findElement(By.css('span'))).click()
}

const TWINS: NonNullable<Seed['sparks']> = [
  ['Docs', 'docs', 'wiki'],
  ['Docs', 'docs', 'help'],
  ['News', 'news'],
  ['News', 'news'],
  ['Other', 'other']
]
const ALL_TWINS = ['Docs', 'Docs', 'News', 'News']

test('Merge duplicates keeps what it merged in Duplicates, through Undo and Redo, and Add view makes a view of it', async () => {
  await entry('Duplicates', { sparks: TWINS })
  await is('the duplicates', shown, ALL_TWINS)
  await click('#viewFilter')
  await is('a search for the merged', chips, ['Merged'])
  assert.equal(await count('dialog[open]'), 0, 'same URLs: no question')
  await is('one of each', shown, ['Docs', 'News'])
  assert.equal(await openView(), 'Duplicates', 'still lit')
  await is('what was done', tally, '4 merged into 2')
  assert.equal(await count('#firedial-toasts'), 0, 'in sight: no notification')

  await undo()
  await is('the duplicates back', shown, ALL_TWINS)
  await is('no chip', chips, [])
  await redo()
  await is('merged again', chips, ['Merged'])
  await is('the two', shown, ['Docs', 'News'])
  assert.equal(await openView(), 'Duplicates')

  await is('the button', button, 'Add view')
  await click('#viewFilter')
  await is('the view', openView, 'Merged')
  await is('its sparks', shown, ['Docs', 'News'])
  await is('no search any more', chips, [])
  assert.deepEqual(await rows(), ['Merged'])
  assert.deepEqual((await sparks()).toSorted(), ['Docs: Merged,help,wiki', 'News: Merged', 'Other: '])
})

test('one group merged is a notification, and a click on it leads to the spark', async () => {
  await entry('Duplicates', { sparks: TWINS.slice(0, 2) })
  await click('#viewFilter')
  assert.equal(await notificationText(), '2 merged')
  assert.equal(await count('dialog[open]'), 0)
  await is('nothing left here', shown, [])
  await is('no search', chips, [])
  await followNotification()
  await is('where it is', openView, 'All')
  await is('lit up', revealed, ['Docs'])
})

test('Merge duplicates asks first when the URLs differ', async () => {
  await entry('Duplicates', {
    sparks: [
      ['Docs', 'docs'],
      ['Docs', 'manual']
    ]
  })
  await click('#viewFilter')
  await until('the question', () => visible('dialog[open] .Modal__text'))
  assert.match(await js("return document.querySelector('dialog[open] .Modal__text').textContent"), /URLs differ/)
  await click('dialog[open] [data-close]')
  await until('closed', async () => (await count('dialog[open]')) === 0)
  assert.equal((await sparks()).length, 2, 'cancelled')
  await click('#viewFilter')
  await until('the question again', () => visible('dialog[open] .Modal__text'))
  await click('dialog[open] .Button--primary')
  await until('merged', async () => (await sparks()).length === 1)
})

// The step of Label all in sight: its spark, the labels picked and the buttons.
const step = (): Promise<string> =>
  js(`const modal = document.querySelector('#labelModal')
    if (!modal.open) return 'closed'
    const picked = [...modal.querySelectorAll('.PickChip .SearchChip')].map((chip) => chip.dataset.label)
    const previous = modal.querySelector('#labelPrevious')
    return [
      modal.querySelector('#labelSpark .Title').textContent,
      modal.querySelector('#labelSpark small').textContent,
      '[' + picked.join() + ']',
      previous.disabled ? '-' : previous.textContent,
      modal.querySelector('#labelSave').textContent
    ].join(' ')`)
const stepIs = (wanted: string): Promise<void> => is(wanted, step, wanted)

const UNLABELED: NonNullable<Seed['sparks']> = [
  ['Alpha', 'alpha'],
  ['Beta', 'beta'],
  ['Gamma', 'gamma']
]

async function addLabels(sparksSeeded = UNLABELED): Promise<void> {
  await entry('Unlabeled', { sparks: sparksSeeded })
  await click('#viewFilter')
  await stepIs(`Alpha 1 of ${sparksSeeded.length} [] - ${sparksSeeded.length > 1 ? 'Next' : 'Done'}`)
}

// Picks a label and goes on.
const give = (label: string): Promise<void> => press(label, Key.ENTER, Key.ENTER)

const remove = (label: string): Promise<void> =>
  js(
    `[...document.querySelectorAll('#labelModal .PickChip')].find((chip) => chip.querySelector('.SearchChip').dataset.label === arguments[0]).querySelector('.Chip__remove').click()`,
    label
  )

test('Label all goes through the unlabeled sparks and back, where what was given can be changed', async () => {
  await addLabels()
  await click('#labelSave')
  await stepIs('Beta 2 of 3 [] Previous Next')
  await press(Key.ENTER)
  await stepIs('Gamma 3 of 3 [] Previous Done')
  assert.deepEqual(await sparks(), ['Alpha: ', 'Beta: ', 'Gamma: '], 'nothing picked, nothing done')
  await click('#labelPrevious')
  await click('#labelPrevious')
  await stepIs('Alpha 1 of 3 [] - Next')

  await press('Work') // not added yet
  await click('#labelSave')
  await stepIs('Beta 2 of 3 [] Previous Next')
  await is('typed text is taken', sparks, ['Alpha: Work', 'Beta: ', 'Gamma: '])
  await give('Home')
  await stepIs('Gamma 3 of 3 [] Previous Done')
  await click('#labelPrevious')
  await stepIs('Beta 2 of 3 [Home] Previous Next')
  await click('#labelPrevious')
  await stepIs('Alpha 1 of 3 [Work] - Next')

  await remove('Work')
  await press('Play', Key.ENTER)
  await click('#labelSave')
  await stepIs('Beta 2 of 3 [Home] Previous Next')
  await is('changed', sparks, ['Alpha: Play', 'Beta: Home', 'Gamma: '])
  await remove('Home')
  await click('#labelSave')
  await stepIs('Gamma 3 of 3 [] Previous Done')
  await is('removed', sparks, ['Alpha: Play', 'Beta: ', 'Gamma: '])
  await click('#labelSave')
  await stepIs('closed')
})

test('each spark labeled is its own step to undo, and Cancel keeps the ones before', async () => {
  await addLabels()
  await give('Work')
  await stepIs('Beta 2 of 3 [] Previous Next')
  await give('Home')
  await stepIs('Gamma 3 of 3 [] Previous Done')
  await press('Play', Key.ENTER)
  await click('#labelModal [data-close]')
  await stepIs('closed')
  await is('the two before', sparks, ['Alpha: Work', 'Beta: Home', 'Gamma: '])
  await is('their result', chips, ['Labeled'])
  await undo()
  await is('one step', sparks, ['Alpha: Work', 'Beta: ', 'Gamma: '])
  await undo()
  await is('the other', sparks, ['Alpha: ', 'Beta: ', 'Gamma: '])
})

// Alpha and Gamma labeled, Beta left.
async function labeledTwo(): Promise<void> {
  await addLabels()
  await give('Work')
  await stepIs('Beta 2 of 3 [] Previous Next')
  await press(Key.ENTER)
  await stepIs('Gamma 3 of 3 [] Previous Done')
  await give('Home')
  await stepIs('closed')
  await is('a search for the labeled', chips, ['Labeled'])
}

test('the labeled sparks stay as a search, which Undo empties step by step and Redo fills again', async () => {
  await labeledTwo()
  await is('both', shown, ['Alpha', 'Gamma'])
  assert.equal(await openView(), 'Unlabeled')
  await is('what was done', tally, '2 labeled')
  assert.equal(await count('#firedial-toasts'), 0, 'in sight: no notification')
  assert.deepEqual(await sparks(), ['Alpha: Work', 'Beta: ', 'Gamma: Home'])

  await undo()
  await is('the last one out', shown, ['Alpha'])
  await is('still the search', chips, ['Labeled'])
  await undo()
  await is('no search left', chips, [])
  await is('all unlabeled again', shown, ['Alpha', 'Beta', 'Gamma'])
  await redo()
  await redo()
  await is('the search again', chips, ['Labeled'])
  await is('both again', shown, ['Alpha', 'Gamma'])
  assert.deepEqual(await sparks(), ['Alpha: Work', 'Beta: ', 'Gamma: Home'])
})

test('Add view makes a view of the labeled sparks', async () => {
  await labeledTwo()
  await is('the button', button, 'Add view')
  await click('#viewFilter')
  await is('the view', openView, 'Labeled')
  await is('its sparks', shown, ['Alpha', 'Gamma'])
  assert.deepEqual(await sparks(), ['Alpha: Labeled,Work', 'Beta: ', 'Gamma: Home,Labeled'])
})

test('one spark labeled is a notification, and a click on it leads to the spark', async () => {
  await addLabels()
  await give('Work')
  await stepIs('Beta 2 of 3 [] Previous Next')
  await click('#labelModal [data-close]')
  assert.equal(await notificationText(), '1 labeled')
  await is('no search', chips, [])
  await followNotification()
  await is('where it is', openView, 'All')
  await is('lit up', revealed, ['Alpha'])
})

// Marks these in Edit and gives them a label in the Edit labels dialog.
async function labelMarked(...titles: string[]): Promise<void> {
  await entry('Unlabeled', { sparks: UNLABELED })
  await edit()
  for (const title of titles) await js(`${tile(title)}.click()`)
  await click('#labelBulk')
  await until('the dialog', () => visible('#labelModal[open]'))
  await press('Work', Key.ENTER)
  await click('#labelSave')
}

test('Edit labels in Unlabeled shows its result the same way', async () => {
  await labelMarked('Alpha', 'Gamma')
  await is('a search for the labeled', chips, ['Labeled'])
  await is('both', shown, ['Alpha', 'Gamma'])
  await is('what was done', tally, '2 labeled')
  await undo()
  await is('in one step', shown, ['Alpha', 'Beta', 'Gamma'])
  await is('no search', chips, [])
  await redo()
  await is('the search again', chips, ['Labeled'])
  await click('#viewFilter')
  await is('the view', openView, 'Labeled')
  await is('its sparks', shown, ['Alpha', 'Gamma'])

  await labelMarked('Beta')
  assert.equal(await notificationText(), '1 labeled')
  await is('no search', chips, [])
  await followNotification()
  await is('where it is', openView, 'All')
  await is('lit up', revealed, ['Beta'])
})

test('outside Edit, Undo and what was done show after a change, until another view is opened', async () => {
  await seed({ views: ['news'] })
  await show('news')
  await show('All')
  assert.equal(await visible('#history'), false, 'nothing changed here')
  await driver
    .actions()
    .contextClick(await driver.findElement(By.css('#sparks .Spark[data-id]')))
    .perform()
  await until('the menu', () => visible('.ContextMenu'))
  await js("[...document.querySelectorAll('.ContextMenu button')].find((each) => each.textContent.trim().startsWith('Delete')).click()")
  await is('what was done', tally, '1 deleted')
  assert.equal(await visible('#undo'), true)
  assert.equal(await count('#firedial-toasts'), 0, 'in sight: no notification')
  await undo()
  await until('back', async () => (await sparks()).length === 6)
  assert.equal(await visible('#redo'), true, 'still there')
  await show('news')
  await is('gone with the view left', () => visible('#history'), false)

  await addLabels()
  await give('Work')
  await stepIs('Beta 2 of 3 [] Previous Next')
  await give('Home')
  await stepIs('Gamma 3 of 3 [] Previous Done')
  await click('#labelModal [data-close]')
  await is('labeled', tally, '2 labeled')
  await show('All')
  await is('gone', () => visible('#history'), false)
})

test('Undo after Add view from a search brings the search back with its chips', async () => {
  await seed()
  await driver.findElement(By.css('#search')).click()
  await press('+news', Key.ENTER)
  await press('-web', Key.ENTER)
  await is('the search', chips, ['news', 'web'])
  await is('its sparks', shown, ['Alpha'])
  // the chip says what a click does: what is left out can be included
  const actions = (): Promise<string[]> => js("return [...document.querySelectorAll('.Search .SearchChip')].map((chip) => chip.title)")
  await is('one left out', actions, ['Exclude news', 'Include web'])
  const lit = (): Promise<number> => count('.Rail .Row--active')
  assert.equal(await lit(), 0, 'a search is no view')
  await click('#viewFilter')
  await until('a view', async () => (await rows()).length === 1)
  await is('the search has become it', chips, [])
  await undo()
  await is('no view', rows, [])
  await is('the search back', chips, ['news', 'web'])
  await is('still left out', actions, ['Exclude news', 'Include web'])
  await is('its sparks', shown, ['Alpha'])
  assert.equal(await lit(), 0)
})

// What the page shows: each head and tile, the marked ones with a star.
const found = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('#sparks > *')].map((each) => (each.matches('.GroupHead') ? `${each.textContent}:` : each.querySelector('.Title').textContent) + (each.matches('.Spark--selected') ? '*' : ''))"
  )
const offered = (): Promise<string[]> => texts('#suggest .SuggestItem span')
const isListOpen = (): Promise<boolean> => js("return !document.querySelector('#suggest').hidden")
const typed = (): Promise<string> => js("return document.querySelector('#search').value")
const find = async (text: string): Promise<void> => {
  await driver.findElement(By.css('#search')).click()
  await press(text)
}
const NEW = ['Sparks:', 'Alpha', 'Gamma', 'Views:', 'news', 'renewal', 'Labels:', 'news', 'renewal']

test('typing shows the sparks, views and labels found; the list has the text and the web, and only while the field is used', async () => {
  await seed({ views: ['renewal', 'news', 'web'] })
  await find('new')
  await is('all at once', found, NEW)
  const counts = (): Promise<string[]> =>
    js("return [...document.querySelectorAll('.ViewTile .Host')].filter((each) => each.checkVisibility()).map((each) => each.textContent)")
  await is('each with its count', counts, ['2 sparks', '0 sparks', '2 sparks', '0 sparks'])
  await js("document.documentElement.dataset.counts = 'off'")
  assert.deepEqual(await counts(), [], 'unless counts are hidden')
  await until('the text, then the web', async () => (await offered()).length === 2 && (await isListOpen()))
  assert.equal((await offered())[0], 'FireDial: new')
  await press(Key.ESCAPE)
  await is('Esc closes the list', isListOpen, false)
  assert.deepEqual([await typed(), await found()], ['new', NEW])
  await driver.findElement(By.css('#search')).click()
  await is('a click into the field opens it again', isListOpen, true)
  await mouse.click('.GroupHead')
  await is('a click elsewhere closes it', isListOpen, false)
  assert.deepEqual([await typed(), await found()], ['new', NEW])
  await driver.findElement(By.css('#search')).click()
  await is('open again', isListOpen, true)
  await press('zz')
  await is('nothing', () => texts('#main > .Empty'), ['No matches'])
  await press(Key.ESCAPE, Key.ESCAPE)
  await is('over', typed, '')
})

test('a page without sparks has its picture in the middle of where they would be, also beside the settings', async () => {
  await seed({ sparks: [['Alpha', 'a']] })
  await show('Duplicates')
  const middle = (selector: string): Promise<number> =>
    js('const { x, width } = document.querySelector(arguments[0]).getBoundingClientRect(); return Math.round(x + width / 2)', selector)
  for (const width of [1800, 1400, 1100, 900]) {
    await driver.manage().window().setRect({ width, height: 900 })
    const closed = await middle('#sparks')
    await is(`${width} px`, () => middle('#main > .Empty .icon'), closed)
    await edit()
    const beside = await middle('#sparks')
    assert.ok(beside < closed, 'the settings take room')
    await is(`${width} px, beside the settings`, () => middle('#main > .Empty .icon'), beside)
    await edit()
  }
  await driver.manage().window().setRect({ width: 1400, height: 900 })
})

test('a view found is opened, and Back leads to the search again, as does a reload', async () => {
  await seed({ views: ['renewal', 'news', 'web'] })
  await switchTo('Labels')
  await find('new')
  await is('found', found, NEW)
  await mouse.click('.ViewTile[aria-label="news, view"]')
  await is('open', openView, 'news')
  assert.equal(await list(), 'Views')
  await is('its sparks', shown, ['Alpha', 'Gamma'])
  assert.equal(await typed(), '')
  await driver.navigate().back()
  await is('the search', typed, 'new')
  await is('what it found', found, NEW)
  assert.equal(await isListOpen(), false)
  await driver.navigate().refresh()
  await is('after a reload too', found, NEW)
  await driver.navigate().forward()
  await is('forward', openView, 'news')
  assert.equal(await typed(), '')
  await driver.navigate().back()
  await is('the search once more', found, NEW)
  await driver.findElement(By.css('#search')).click()
  await press(Key.ESCAPE, Key.ESCAPE)
  await is('over', typed, '')
  await is('all sparks', async () => (await shown()).length, 6)
  await driver.navigate().refresh()
  await is('and stays so', async () => (await shown()).length, 6)
})

test('beside a label only sparks are found; what is found is marked like in Empty, and unmarked once out of sight', async () => {
  await seed({ views: ['renewal', 'news', 'web'] })
  await edit()
  await find('new')
  await is('found', found, NEW)
  await mouse.click('.ViewTile[aria-label="news, label"]')
  await mouse.click('.ViewTile[aria-label="renewal, view"]')
  await mouse.click('#sparks .Spark[data-id]')
  await is('marked', found, ['Sparks:', 'Alpha*', 'Gamma', 'Views:', 'news', 'renewal*', 'Labels:', 'news*', 'renewal'])
  await driver.findElement(By.css('#search')).click()
  await press(Key.END, 'a')
  await is('fewer', found, ['Views:', 'renewal*', 'Labels:', 'renewal'])
  await press(Key.ESCAPE)
  await is('the label out of sight is unmarked, the view in the sidebar is not', () => texts('#rows .Row--marked .Name'), ['renewal'])
  await press(Key.ESCAPE, Key.ESCAPE) // the marks, the search
  await find('+web')
  await press(Key.ENTER)
  await press('new')
  await is('only sparks', found, ['Sparks:', 'Gamma'])
  await press(Key.ESCAPE, Key.ESCAPE)
  await edit()
})
