// The list of labels in the sidebar in a real Firefox: adding, renaming, merging, deleting, marking,
// dragging onto them and between the two lists.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { armedButtons } from './checks.ts'
import {
  base,
  click,
  closeTabs,
  count,
  counted,
  drag,
  dragOver,
  driver,
  edit,
  hold,
  home,
  is,
  js,
  letGo,
  list,
  marked,
  markedSparks,
  mouse,
  node,
  open,
  openView,
  press,
  redo,
  row,
  rows,
  seed,
  sparks,
  stored,
  switchTo,
  texts,
  tile,
  tiles,
  type,
  undo,
  until,
  view,
  visible
} from './seeded.ts'
import type { Seed } from './seeded.ts'

const ALL_LABELS = ['help', 'news', 'web', 'wiki']
const FIXED = ['All', 'Duplicates', 'Empty', 'Offline', 'Unlabeled'] // at the bottom of the sidebar
const side = (to: 'views' | 'labels'): string => node(`.Side [data-side=${to}]`)

// The labels listed, in Edit unless told otherwise.
async function labelled(data: Seed = {}, { editing = true } = {}): Promise<void> {
  await seed(data)
  await switchTo('Labels')
  if (editing) await edit()
}

// Opens a label or a view and waits for it.
async function show(name: string): Promise<void> {
  await open(name)
  await until(name, async () => (await openView()) === name)
}

// A click into the open row's name: its field.
async function rename(name: string, to: string): Promise<void> {
  await mouse.click(['#rows .Row', name, '.NameInput'])
  await until('the field', () => js("return document.activeElement?.matches('#rows .NameInput') === true"))
  await type(to)
}

const mark = (title: string): Promise<void> => js(`${tile(title)}.click()`)

test('a label added with + stays without a spark, also after a reload, and Undo takes it away', async () => {
  await labelled()
  assert.equal(await js("return document.querySelector('#addRow').getAttribute('aria-label')"), 'Add label')
  await click('#addRow')
  await type('Zoo')
  await is('the new label, open', openView, 'Zoo')
  await is('listed', counted, ['help 1', 'news 2', 'web 2', 'wiki 1', 'Zoo 0'])
  await home()
  await is('still the labels', list, 'Labels')
  await is('still there', rows, [...ALL_LABELS, 'Zoo'])
  await edit()
  await undo()
  await is('undone', rows, ALL_LABELS)
  await redo()
  await is('redone', rows, [...ALL_LABELS, 'Zoo'])
})

test('a label is renamed in place, its view too, and onto the name of another the two become one', async () => {
  await labelled({ views: ['news'] })
  await show('news')
  await rename('news', 'press')
  await is('renamed', rows, ['help', 'press', 'web', 'wiki'])
  await is('on its sparks', sparks, ['Alpha: press', 'Beta: web', 'Gamma: press,web', 'Delta: ', 'Docs: wiki', 'Docs: help'])
  await switchTo('Views')
  await is('its view too', rows, ['press'])
  await switchTo('Labels')
  await show('press')
  await rename('press', 'WEB')
  await is('one of the two', rows, ['help', 'web', 'wiki'])
  await is('on the sparks of both', counted, ['help 1', 'web 3', 'wiki 1'])
  await undo()
  await is('undone', rows, ['help', 'press', 'web', 'wiki'])
})

test('labels become one with Merge, and the views stay as they are called; dragged, they are put in order', async () => {
  await labelled({ views: ['news', 'web'] })
  await show('news')
  await open('web', Key.CONTROL)
  await is('both marked, the open one too', marked, ['news', 'web'])
  await open('web')
  await is('a click unmarks', marked, ['news'])
  assert.ok(!(await armedButtons(driver)).includes('merge'), 'one alone')
  await open('web', Key.CONTROL)
  await mouse.click('#merge')
  await is('the first marked stays', counted, ['help 1', 'news 3', 'wiki 1'])
  await switchTo('Views')
  await is('both views, with the same sparks', counted, ['news 3', 'web 3'])
  await switchTo('Labels')
  await undo()
  await is('undone', rows, ALL_LABELS)
  await switchTo('Views')
  await is('the views as before', counted, ['news 2', 'web 2'])
  await switchTo('Labels')
  await drag(row('wiki'), row('help'))
  await is('dragged: before the one dropped on', counted, ['wiki 1', 'help 1', 'news 2', 'web 2'])
  await open('web', Key.CONTROL)
  await is('the open one marked too', marked, ['news', 'web'])
  await drag(row('web'), row('wiki'))
  await is('those marked go together', rows, ['news', 'web', 'wiki', 'help'])
  await switchTo('Views')
  await is('the views keep their order', rows, ['news', 'web'])
})

test('a label deleted leaves the view called so and the sparks, without a question, and Undo brings it back', async () => {
  await labelled({ views: ['web'] })
  await drag(row('web'), node('#trash'))
  await is('gone', rows, ['help', 'news', 'wiki'])
  assert.equal(await count('dialog[open]'), 0)
  assert.equal((await sparks()).length, 6)
  assert.ok((await sparks()).includes('Beta: '))
  await switchTo('Views')
  await is('its view stays, and shows nothing', counted, ['web 0'])
  await switchTo('Labels')
  await undo()
  await is('back', rows, ALL_LABELS)
  await switchTo('Views')
  await is('the view as before', counted, ['web 2'])
  await switchTo('Labels')
  await open('help', Key.CONTROL)
  await open('news', Key.CONTROL)
  await mouse.click('#trash')
  await is('two at once', rows, ['web', 'wiki'])
})

test('a deleted view leaves its label, also without a spark', async () => {
  await labelled({ views: ['Work', 'web'] })
  await is('listed with the others', counted, ['help 1', 'news 2', 'web 2', 'wiki 1', 'Work 0'])
  await switchTo('Views')
  await drag(row('Work'), node('#trash'))
  await until('the question', () => visible('#deleteViewModal'))
  assert.equal(await js("return document.querySelector('#deleteViewText').textContent"), 'Delete Work?')
  assert.equal(await visible('#deleteViewModal [value=sparks]'), false, 'it shows none: nothing to choose')
  await click('#deleteViewModal [value=view]')
  await is('gone', rows, ['web'])
  await switchTo('Labels')
  await is('all labels', counted, ['help 1', 'news 2', 'web 2', 'wiki 1', 'Work 0'])
})

test('a label emptied while the labels are listed stays without a spark, through Undo, Redo and a reload', async () => {
  await labelled()
  await show('help')
  await drag(tile('Docs'), node('#trash'))
  await is('empty', counted, ['help 0', 'news 2', 'web 2', 'wiki 1'])
  await undo()
  await is('the spark back', counted, ['help 1', 'news 2', 'web 2', 'wiki 1'])
  await redo()
  await is('empty again', counted, ['help 0', 'news 2', 'web 2', 'wiki 1'])
  await show('wiki')
  await mark('Docs')
  await click('#removeFromView')
  await is('removed from its only spark', counted, ['help 0', 'news 2', 'web 2', 'wiki 0'])
  await home()
  await is('after a reload', counted, ['help 0', 'news 2', 'web 2', 'wiki 0'])
})

test('sparks dragged onto a label, the + or Delete', async () => {
  await labelled()
  await show('Unlabeled')
  await drag(tile('Delta'), row('web'))
  await is('the label given', tiles, [])
  assert.ok((await sparks()).includes('Delta: web'))
  await undo()
  await is('undone', tiles, ['Delta'])

  await drag(tile('Delta'), node('#addRow'))
  await until('the name asked', () => visible('.AddRowInput'))
  await type('Fresh')
  await is('a new label', rows, ['Fresh', ...ALL_LABELS])
  await is('on the spark', tiles, [])
  assert.ok((await sparks()).includes('Delta: Fresh'))
  assert.equal(await js("return document.querySelector('#addRow').classList.contains('Row--drop')"), false, 'the + no longer looks dropped on')
  assert.equal(await openView(), 'Unlabeled', 'still here')
  await undo()
  await is('in one step', rows, ALL_LABELS)
  await is('and the spark unlabeled', tiles, ['Delta'])

  await show('news')
  await mark('Alpha')
  await mark('Gamma')
  await drag(tile('Alpha'), node('#trash'))
  await is('both deleted', tiles, [])
  assert.equal((await sparks()).length, 4)
  await undo()
  await is('back', tiles, ['Alpha', 'Gamma'])
})

test("a picked label's sparks end with the + tile, which adds one with that label", async () => {
  await labelled({ labels: ['empty'] }, { editing: false })
  const add = async (path: string): Promise<void> => {
    await driver.findElement(By.css('#sparks .AddSpark')).click()
    await type(`${base}/${path}`)
  }
  await show('empty')
  await until('the + without a spark', () => visible('#sparks .AddSpark'))
  await add('one')
  await is('its spark', counted, ['empty 1', 'help 1', 'news 2', 'web 2', 'wiki 1'])
  assert.ok((await sparks()).includes('127.0.0.1: empty'))
  assert.equal(await openView(), 'empty')
  await edit()
  await show('news')
  await until('after its sparks, in Edit too', () => js("return document.querySelector('#sparks').lastElementChild.matches('.AddSpark')"))
  await add('two')
  await is('one more', tiles, ['127.0.0.1', 'Alpha', 'Gamma'])
  assert.ok((await sparks()).includes('127.0.0.1: news'))
})

test('Remove from X is armed only while a marked spark carries X', async () => {
  await labelled({ views: ['news'] })
  await mark('Beta') // in All, without the label news
  await drag(row('web'), row('news'), side('views')) // the view shows web too
  await switchTo('Views')
  await show('news')
  assert.deepEqual(await markedSparks(), [], 'the marks go with the view')
  const remove = async (): Promise<[armed: boolean, text: string]> => [
    (await armedButtons(driver)).includes('removeFromView'),
    await js("return document.querySelector('#removeFromView span').textContent")
  ]
  await mark('Beta')
  await is('one without it', remove, [false, 'Remove from news'])
  assert.ok((await armedButtons(driver)).includes('labelBulk'), 'marked')
  await mark('Alpha')
  await is('one carries it', remove, [true, 'Remove from news'])
  await mouse.click('#removeFromView')
  await is('removed', sparks, ['Alpha: ', 'Beta: web', 'Gamma: news,web', 'Delta: ', 'Docs: wiki', 'Docs: help'])
})

test('Ctrl and Shift mark labels, and the marks go when the list switches to views', async () => {
  await labelled({ views: ['Work'] })
  await show('news')
  await open('wiki', Key.SHIFT)
  await is('a range from the open one', marked, ['news', 'web', 'wiki'])
  assert.equal(await openView(), 'news')
  await open('web')
  await is('a click unmarks', marked, ['news', 'wiki'])
  await open('help', Key.CONTROL)
  await is('one more', marked, ['help', 'news', 'wiki'])
  await switchTo('Views')
  assert.equal(await count('#rows .Row--marked'), 0)
  assert.ok((await armedButtons(driver)).includes('trash'), 'for the open view')
  await switchTo('Labels')
  await is('not marked any more', marked, [])
})

test('sparks and labels marked together go together', async () => {
  await labelled()
  await show('news')
  await mark('Alpha')
  await open('web', Key.CONTROL)
  await is('the label', marked, ['web'])
  await is('and the spark', markedSparks, ['Alpha'])
  assert.ok(!(await armedButtons(driver)).includes('merge'), 'not merged')
  await mouse.click('#trash')
  await is('the label gone', rows, ['help', 'news', 'wiki'])
  await is('and the spark', tiles, ['Gamma'])
  await undo()
  await is('the label back', rows, ALL_LABELS)
  await is('the spark back', tiles, ['Alpha', 'Gamma'])
})

test('the open label goes along to the view of its name and back, and Back returns to the label and its list', async () => {
  await labelled({ views: ['web'] }, { editing: false })
  const isLabel = (): Promise<boolean> => js("return Number(document.querySelector('#rows .Row--active').dataset.id) >= 900000100")
  await show('news')
  await switchTo('Views')
  assert.equal(await count('#rows .Row--active'), 0, 'no view of that name: the label stays open, unlisted')
  await is('its sparks', tiles, ['Alpha', 'Gamma'])
  await switchTo('Labels')
  await is('still open', openView, 'news')

  await show('web')
  await switchTo('Views')
  await is('the view of the name', openView, 'web')
  assert.equal(await isLabel(), false)
  await switchTo('Labels')
  await is('the label again', openView, 'web')
  assert.equal(await isLabel(), true)

  await switchTo('Views')
  await driver.navigate().back()
  await is('the list of the label', list, 'Labels')
  await is('the label', openView, 'web')
  assert.equal(await isLabel(), true)
})

test('the list chosen is the same after a reload, and the built-in entries stay in both', async () => {
  await seed({ views: ['Work'] })
  for (const to of ['Labels', 'Views'] as const) {
    await switchTo(to)
    assert.deepEqual(await texts('#entries .Name'), FIXED, to)
    await home()
    await is('after a reload', list, to)
    await is('its rows', rows, to === 'Labels' ? [...ALL_LABELS, 'Work'] : ['Work'])
  }
})

test('a label held over Views opens them: dropped on a view it is included, on the + it becomes a view', async () => {
  await labelled({ views: ['Work'] })
  const included = async (): Promise<string[] | undefined> =>
    (await stored<{ title: string; rule: { include: string[] } }[]>('views')).find((each) => each.title === 'Work')?.rule.include
  await drag(row('news'), row('Work'), side('views'))
  await is('the view includes it', included, ['Work', 'news'])
  await is('the labels again', list, 'Labels')
  await is('all of them', rows, [...ALL_LABELS, 'Work'])
  await switchTo('Views')
  await show('Work')
  await is('its sparks', tiles, ['Alpha', 'Gamma'])
  await switchTo('Labels')

  await drag(row('web'), node('#addRow'), side('views'))
  await is('the views stay, to show what is made', list, 'Views')
  await is('a view of it', rows, ['Work', 'web'])
})

test('a spark held over the switch is dropped on a label of the other list', async () => {
  await seed({ views: ['Work'] })
  await switchTo('Views')
  await edit()
  await drag(tile('Delta'), row('web'), side('labels'))
  await until('the label given', async () => (await sparks()).includes('Delta: web'))
  await is('the views again', list, 'Views')
  await is('its rows', rows, ['Work'])
})

test("the built-in entries can't be renamed, dragged or marked in Edit, and take no label", async () => {
  await labelled()
  assert.equal(await count('#entries :is(.NameInput, .Handle, [draggable=true])'), 0)
  await show('news')
  await hold(row('web'))
  for (const name of FIXED) assert.equal(await dragOver(row(name)), false, `${name}: takes no label`)
  await letGo()
  for (const name of FIXED) await open(name, Key.CONTROL)
  await is('the last one opened instead', openView, 'Unlabeled')
  assert.deepEqual(await marked(), [])
  await mouse.click(view('Unlabeled'))
  assert.equal(await count('#entries input'), 0)
})

test('a wheel click on a label or a view opens all its sparks in tabs, and what is open stays', async () => {
  await labelled({ views: ['web'] }, { editing: false })
  await show('help')
  await mouse.wheelClick(view('news'))
  await closeTabs("the label's sparks", 2)
  assert.equal(await openView(), 'help')
  await switchTo('Views')
  await mouse.wheelClick(view('web'))
  await closeTabs("the view's sparks", 2)
})

// The chips of Edit labels: with how many have it where that's only some; and its rows, * for on.
const batchChips = (): Promise<string[]> => texts('#labelPickBox .SearchChip')
const batchRows = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('#labelPickList .PickRow')].map((each) => `${each.matches('.PickRow--on') ? '*' : ''}${each.dataset.label} ${each.querySelector('small').textContent}`)"
  )
const canSave = (): Promise<boolean> => js("return !document.querySelector('#labelSave').disabled")
const realClick = (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()
async function editLabels(...titles: string[]): Promise<void> {
  await seed({
    sparks: [
      ['Alpha', 'alpha', 'news', 'web'],
      ['Beta', 'beta', 'news'],
      ['Gamma', 'gamma', 'news', 'wiki']
    ]
  })
  await edit()
  for (const title of titles) await mark(title)
  await mouse.click('#labelBulk')
  await until('Edit labels', () => visible('#labelModal[open]'))
}

test('Edit labels shows what the marked sparks have, and on how many', async () => {
  await editLabels('Alpha', 'Beta', 'Gamma')
  assert.equal(await js("return document.querySelector('#labelModal .Modal__head').textContent"), 'Edit labels')
  await is('all of theirs', batchChips, ['news', 'web1 of 3', 'wiki1 of 3'])
  await is('the list', batchRows, ['*news 3 of 3', 'web 1 of 3', 'wiki 1 of 3'])
  assert.equal(await canSave(), true, 'on, as in every dialog')
  assert.equal(await count('#labelPickList [data-sign=minus]'), 0)
})

test('Edit labels gives a label to all by a click, takes one off all, and leaves the rest', async () => {
  await editLabels('Alpha', 'Beta', 'Gamma')
  await realClick('#labelPickBox .SearchChip[data-label=web]')
  await is('for all', batchChips, ['news', 'web', 'wiki1 of 3'])
  assert.equal(await canSave(), true)
  await realClick('#labelPickBox [data-remove=news]')
  await is('off', batchChips, ['web', 'wiki1 of 3'])
  await realClick('#labelPickText')
  await press('new one', Key.ENTER)
  await is('a new one', batchChips, ['web', 'wiki1 of 3', 'new one'])
  await realClick('#labelSave')
  await until('saved', async () => (await sparks()).join('; ') === 'Alpha: new one,web; Beta: new one,web; Gamma: new one,web,wiki')
  assert.equal(await js("return document.querySelector('#tally').textContent"), '3 edited')
  await undo()
  await until('one step', async () => (await sparks()).join('; ') === 'Alpha: news,web; Beta: news; Gamma: news,wiki')
})

test("Edit labels: a row's + does the same, and a label put back as it was is no change", async () => {
  await editLabels('Alpha', 'Beta')
  await is('theirs only', batchChips, ['news', 'web1 of 2'])
  await realClick('#labelPickList [data-label=web] [data-sign=plus]')
  await is('for both', batchChips, ['news', 'web'])
  await realClick('#labelPickBox [data-remove=web]')
  await is('off both', batchChips, ['news'])
  await realClick('#labelPickBox [data-remove=news]')
  await realClick('#labelPickList [data-label=news] > span')
  await is('back', batchChips, ['news'])
  await realClick('#labelSave')
  await until('saved', async () => (await sparks()).join('; ') === 'Alpha: news; Beta: news; Gamma: news,wiki')
  assert.equal(await js("return document.querySelector('#tally').textContent"), '1 edited')
})

test('Edit labels: a label picked already is not taken again, nor another one for it', async () => {
  await editLabels('Alpha', 'Beta')
  await realClick('#labelPickText')
  await press('new', Key.ENTER)
  await is('one that starts so, but not the one picked: a new one', batchChips, ['news', 'web1 of 2', 'new'])
  await press('news', Key.ENTER)
  await is('nothing taken', batchChips, ['news', 'web1 of 2', 'new'])
  assert.equal(await js("return document.querySelector('#labelPickText').value"), '')
  await press('web', Key.ENTER)
  await is('one only some have: for all', batchChips, ['news', 'web', 'new'])
})

test('Edit labels of a single spark shows its labels plainly', async () => {
  await editLabels('Alpha')
  await is('its labels', batchChips, ['news', 'web'])
  await is('the usual counts', batchRows, ['*news 3', '*web 1', 'wiki 1'])
})

test("a label's menu has Edit label: its name to type over in its row, outside Edit and from a search too", async () => {
  const entries = (): Promise<string[]> => texts('.ContextMenu__item')
  const menuOn = async (node: string): Promise<void> => {
    await js(`${node}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }))`)
    await until('the menu', () => visible('.ContextMenu'))
  }
  const editLabel = (): Promise<void> => js("[...document.querySelectorAll('.ContextMenu__item')].find((each) => each.textContent === 'Edit label').click()")
  const isNaming = (): Promise<boolean> => js("return document.activeElement?.matches('.Row--naming .NameInput') === true")
  await labelled({ views: ['news'] }, { editing: false })
  await menuOn(row('news'))
  await is('after Open all, as Edit view is', entries, ['Open all', 'Edit label', 'Add view', 'Delete'])
  await editLabel()
  await until('its field', isNaming)
  await type('press')
  await is('renamed', rows, ['help', 'press', 'web', 'wiki'])
  await until('the field gone', async () => !(await isNaming()))

  await switchTo('Views')
  await js("document.querySelector('#search').focus()")
  await press('wik')
  await until('found', () => js("return document.querySelector('#sparks .ViewTile') !== null"))
  await menuOn("document.querySelector('#sparks .ViewTile')")
  await editLabel()
  await until('its field in the other list', isNaming)
  await is('the labels', list, 'Labels')
  await type('guide')
  await is('renamed too', rows, ['guide', 'help', 'press', 'web'])
})
