// Edit view's filter and the search's chips in a real Firefox, and what goes with them: a view from
// labels that has one, the sort button, the layouts and URLs that aren't any.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { ICON, SHAPES } from './checks.ts'
import {
  base,
  click,
  count,
  drag,
  driver,
  edit,
  home,
  is,
  js,
  open,
  openView,
  press,
  row as rowOf,
  rows,
  seed,
  sparks,
  stored,
  switchTo,
  texts,
  tile,
  tiles,
  told,
  undo,
  until,
  visible
} from './seeded.ts'
import type { Seed } from './seeded.ts'

const realClick = (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()

// A chip as +label, -label or ?text.
const chipsIn = (selector: string): Promise<string[]> =>
  js(
    `return [...document.querySelectorAll(arguments[0])].map((chip) => {
      const { label, text } = chip.dataset
      const icon = chip.querySelector('use').getAttribute('href')
      if (text !== undefined) return (icon === '#i-search' ? '?' : icon) + text
      return ({ '#i-minus': '-', '#i-plus': '+' })[icon] + label
    })`,
    selector
  )
const filterChips = (): Promise<string[]> => chipsIn('#filterBox .SearchChip, #filterBox .PickChip [data-text]')
const searchChips = (): Promise<string[]> => chipsIn('#searchChips .SearchChip')

// The filter's rows with their counts; > marks the one Enter takes.
const filterRows = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('.PickRow')].map((row) => `${row.matches('.PickRow--lit') ? '>' : ''}${row.dataset.text !== undefined ? '?' + row.dataset.text : row.dataset.label} ${row.querySelector('small').textContent}`)"
  )
const found = (): Promise<string> => js("return document.querySelector('#filterCount').textContent")
const field = (): Promise<string> => js("return document.querySelector('#filterText').value")
const pressed = (): Promise<string[]> => texts('#filterMatch [aria-pressed=true]')
const sign = (label: string, which: 'plus' | 'minus'): Promise<void> => realClick(`.PickRow[data-label="${label}"] [data-sign=${which}]`)
const row = (label: string): Promise<void> => realClick(`.PickRow[data-label="${label}"] > span`)
const isOpen = (): Promise<boolean> => visible('#viewModal')

async function show(name: string): Promise<void> {
  await open(name)
  await until(name, async () => (await openView()) === name)
}

async function openFilter(): Promise<void> {
  await click('#viewFilter')
  await until('Edit view', isOpen)
  await realClick('#filterText')
}

const removeChip = (label: string): Promise<void> => realClick(`#filterBox [data-remove="${label}"]`)

// A view with an empty filter, in Edit, with the filter open.
async function filtering(): Promise<void> {
  await seed({ views: ['Mix'] })
  await show('Mix')
  await edit()
  await openFilter()
  await is('its own label', filterChips, ['+Mix'])
  await removeChip('Mix')
}

async function save(): Promise<void> {
  await realClick('#viewModal [type=submit]')
  await until('closed', async () => !(await isOpen()))
  // stored a moment after the dialog is gone
  await until('saved', async () => (await stored<{ rule: { words: string[] } }[]>('views')).some((view) => view.rule.words.length > 0))
}

test("+ and - on a label's row include and exclude, a click on the row includes or takes out", async () => {
  await filtering()
  await is('an empty filter', filterChips, [])
  await is('every label to pick', filterRows, ['help 1', 'Mix 0', 'news 2', 'web 2', 'wiki 1'])
  await is('Match any', pressed, ['Match any'])
  await sign('news', 'plus')
  await is('included', filterChips, ['+news'])
  await is('its sparks', found, '2 sparks')
  await sign('web', 'plus')
  await is('any of them', found, '3 sparks')
  await click('#filterMatch [data-value=on]')
  await is('all of them', found, '1 spark')
  await is('the grid follows', tiles, ['Gamma'])
  await click('#filterMatch [data-value=off]')
  await is('any again', found, '3 sparks')
  await sign('web', 'minus')
  await is('excluded', filterChips, ['+news', '-web'])
  await is('without web', tiles, ['Alpha'])
  await row('web')
  await is('a click on the row of an excluded one takes it out', filterChips, ['+news'])
  await row('web')
  await is('and then includes it', filterChips, ['+news', '+web'])
  await row('web')
  await is('and takes it out', filterChips, ['+news'])
  await sign('web', 'plus')
  await sign('web', 'plus')
  await is('+ twice: neither', filterChips, ['+news'])
})

test('typed text has a row of its own, and Enter takes the row lit', async () => {
  await filtering()
  await sign('news', 'plus')
  await realClick('#filterText')
  await press('lph')
  await is('the text, with its count', filterRows, ['>?lph 1'])
  assert.equal(await js("return document.querySelector('.PickRow--lit kbd').textContent"), 'Enter')
  await press(Key.ENTER)
  await is('a text chip', filterChips, ['+news', '?lph'])
  assert.equal(await field(), '')

  const lit = async (): Promise<string> => (await filterRows()).find((each) => each.startsWith('>'))?.split(' ')[0] ?? ''
  await press('+w')
  await is('after a + the label as typed', lit, '>w')
  await is('then best first, without the one picked', filterRows, ['>w 0', 'web 2', 'wiki 1'])
  await press(Key.ARROW_UP)
  await is('round to the end', lit, '>wiki')
  await press(Key.ARROW_UP)
  await is('up', lit, '>web')
  await press(Key.ARROW_DOWN, Key.ARROW_DOWN)
  await is('round to the top', lit, '>w')
  await press(Key.ARROW_DOWN, Key.ARROW_DOWN)
  await is('down', lit, '>wiki')
  assert.equal(await count('.PickRow kbd'), 1)
  await press(Key.ENTER)
  await is('that one taken', filterChips, ['+news', '?lph', '+wiki'])

  await press('-he', Key.TAB, Key.ENTER)
  await is('excluded by its -', filterChips, ['+news', '?lph', '+wiki', '-help'])

  await press('+wik')
  await is('one picked already is not taken: the label as typed is', filterRows, ['>wik 0'])
  await press(Key.ESCAPE)
  await is('Esc empties the text', field, '')
  assert.ok(await isOpen(), 'and the dialog stays')

  await press('-ne')
  await sign('news', 'minus')
  await is('a click takes the text too, or Save would add it', field, '')
  await sign('news', 'plus')
  await is('all as before', filterChips, ['+news', '?lph', '+wiki', '-help'])

  await press('-new')
  await row('news')
  await is('a click on the row takes that label', filterChips, ['-news', '?lph', '+wiki', '-help'])
  await sign('news', 'plus')

  await press('   ', Key.ENTER)
  await is('only spaces: emptied', field, '')
  assert.ok(await isOpen(), 'not saved')
  await is('no chip', filterChips, ['+news', '?lph', '+wiki', '-help'])
  await press(Key.ESCAPE)
  await until('Esc then closes', async () => !(await isOpen()))
  await openFilter()
  await is('nothing was saved', filterChips, ['+Mix'])
})

test('chips stay in the order added, also saved, and ✕ and Backspace take them off', async () => {
  await filtering()
  await sign('news', 'plus')
  await sign('wiki', 'plus')
  await realClick('#filterText')
  await press('lph', Key.ENTER)
  await sign('help', 'minus')
  await sign('web', 'plus')
  await realClick('#filterText')
  const added = ['+news', '+wiki', '?lph', '-help', '+web']
  await is('as added', filterChips, added)
  await save()
  await openFilter()
  await is('as added, after saving', filterChips, added)
  await home()
  await show('Mix')
  await edit()
  await openFilter()
  await is('and in a new tab', filterChips, added)

  const remove = async (at: number): Promise<void> => {
    const buttons = await driver.findElements(By.css('#filterBox .Chip__remove'))
    await buttons[at]?.click()
  }
  await remove(2)
  await is('✕ on the text', filterChips, ['+news', '+wiki', '-help', '+web'])
  await remove(1)
  await is('✕ on a label', filterChips, ['+news', '-help', '+web'])
  await realClick('#filterText')
  await press(Key.BACK_SPACE)
  await is('Backspace: the last', filterChips, ['+news', '-help'])
  await press('x', Key.BACK_SPACE)
  await is('the typed text first', filterChips, ['+news', '-help'])
  await press(Key.BACK_SPACE)
  await is('then the next chip', filterChips, ['+news'])
})

// The search's rows: what each does.
const offers = (): Promise<string[]> =>
  js(
    `return [...document.querySelectorAll('#suggest .SuggestItem')].map((item) => {
      const { label, text, url, exclude } = item.dataset
      if (text !== undefined) return 'text ' + text
      if (label !== undefined) return (exclude === undefined ? 'include ' : 'exclude ') + label
      return url !== undefined ? 'url' : 'web'
    })`
  )
const searchFor = async (text: string): Promise<void> => {
  await realClick('#search')
  await press(text)
}
const clearSearch = async (): Promise<void> => {
  await click('.Search .Clear')
  await is('no chips', searchChips, [])
}

test('a text without + or - is always searched for: a chip with the magnifier, the web last', async () => {
  await seed()
  const icons = (): Promise<string[]> => js("return [...document.querySelectorAll('#searchChips .SearchChip use')].map((use) => use.getAttribute('href'))")
  await searchFor('news') // a label is called so
  await is('the text, then the web', offers, ['text news', 'web'])
  await is('it says whose it is', async () => (await texts('#suggest .SuggestItem span'))[0], 'FireDial: news')
  await press(Key.ENTER)
  await press('web')
  await is('the same beside a chip', offers, ['text web', 'web'])
  await is('the page shows it', tiles, ['Gamma'])
  await press(Key.ENTER)
  await is('two texts', searchChips, ['?news', '?web'])
  await is('one icon each', icons, ['#i-search', '#i-search'])
  await realClick('#searchChips [data-text=news]')
  await is('a click leaves it a text', icons, ['#i-search', '#i-search'])
  await clearSearch()
  for (const text of ['github.com', 'https://example.org/a']) {
    await searchFor(text)
    await is('also like a URL', offers, ['url', `text ${text}`, 'web'])
    await is('nothing found', () => texts('#suggest [data-text] small'), ['0 sparks'])
    await realClick('#suggest [data-text]')
    await is(`${text}: a chip`, searchChips, [`?${text}`])
    await clearSearch()
  }
})

test('what is a chip already is not taken again: Enter empties the field, the web only by arrow or click', async () => {
  await seed({ labels: ['a web page'] })
  const lit = (): Promise<string[]> => texts('#suggest .SuggestItem--active span')
  for (const text of ['web', '+web', '-web']) {
    await searchFor(text)
    await press(Key.ENTER)
    const chips = await searchChips()
    await press(text)
    await is(`${text}: nothing lit`, lit, [])
    await press(Key.ENTER)
    await is('no other chip', searchChips, chips)
    await is('emptied', () => js("return document.querySelector('#search').value"), '')
    await press(text, Key.ARROW_UP)
    await is('up: the web', async () => (await lit()).map((each) => each.endsWith(`: ${text}`)), [true])
    await press(Key.ESCAPE)
    await clearSearch()
  }
  await searchFor('+web')
  await press(Key.ENTER)
  await press('+web', Key.ARROW_DOWN)
  await is('down: the first', lit, ['a web page'])
  await press(Key.ENTER)
  await is('taken by arrow', searchChips, ['+web', '+a web page'])
})

test('after a + or - it is always a label, also when there is none called so yet', async () => {
  await seed()
  await searchFor('+web')
  await is('the label, the web', offers, ['include web', 'web'])
  await press(Key.ENTER)
  await press('+bar')
  await is('one not there yet', offers, ['include bar', 'web'])
  await press(Key.ENTER)
  await is('with a +', searchChips, ['+web', '+bar'])
  await is('no spark has it', tiles, [])
  await realClick('#searchChips [data-label=bar]')
  await is('a click leaves it out', searchChips, ['+web', '-bar'])
  await is('the others show', tiles, ['Beta', 'Gamma'])
  await realClick('#search')
  await press('-baz', Key.ENTER)
  await is('with a -', searchChips, ['+web', '-bar', '-baz'])
  await press('-ne')
  await is('the one as typed first, each with what Enter leaves', offers, ['exclude ne', 'exclude news', 'web'])
  await is('as many as are left', () => texts('#suggest small'), ['2 sparks', '1 spark'])
  await press(Key.ARROW_DOWN, Key.ENTER)
  await click('#viewFilter')
  await until('a view of it', async () =>
    (await stored<{ rule: { exclude: string[] } }[]>('views')).some((view) => view.rule.exclude.join() === 'bar,baz,news')
  )
  await press(Key.ENTER)
  await openFilter()
  await is('the same in Edit view', filterChips, ['+web', '-bar', '-baz', '-news'])
  await press('+qux')
  await is('typed there too', filterRows, ['>qux 0'])
  await press(Key.ENTER)
  await is('a label with a +', filterChips, ['+web', '-bar', '-baz', '-news', '+qux'])
  await press('web', Key.ENTER)
  await is('a text without', filterChips, ['+web', '-bar', '-baz', '-news', '+qux', '?web'])
  await realClick('#viewModal [data-close]')
})

test("the search's chips stay in the order added, and a click turns a label's + into - and back", async () => {
  await seed()
  await searchFor('+web')
  await press(Key.ENTER)
  await press('lph', Key.ENTER)
  await is('a label, a text', searchChips, ['+web', '?lph'])
  await press('-help', Key.ENTER)
  await is('and a label left out', searchChips, ['+web', '?lph', '-help'])
  const first = '#searchChips .SearchChip[data-label=web]'
  await realClick(first)
  await is('left out, in its place', searchChips, ['-web', '?lph', '-help'])
  await realClick(first)
  await is('included again', searchChips, ['+web', '?lph', '-help'])
})

test('Add view from one label that has a view opens it; from two labels, one view', async () => {
  await seed({ views: ['web'] })
  await searchFor('+web')
  await press(Key.ENTER)
  await click('#viewFilter')
  await is('the view there is', openView, 'web')
  await is('no other', rows, ['web'])
  await is('the search is over', searchChips, [])

  await searchFor('+news')
  await press(Key.ENTER)
  await press('+web', Key.ENTER)
  await click('#viewFilter')
  await is('one view of both', rows, ['web', 'news web'])
  await is('open', openView, 'news web')
  await is('the sparks of the search', tiles, ['Gamma'])
})

const sortName = (): Promise<string> => js("return document.querySelector('#viewSort button').getAttribute('aria-label')")
const sortText = (): Promise<string> => js("return document.querySelector('#viewSort button').textContent")

test('the sort button always says Sort, its name says the choices, and the sort of labels is kept', async () => {
  await seed({
    views: ['x'],
    sparks: [
      ['Zed', 'a-path', 'x'],
      ['Abe', 'z-path', 'x']
    ]
  })
  await show('x')
  await is('the text', sortText, 'Sort')
  await is('the name', sortName, 'Sort: Sparks Name, Views Custom, Labels Name')
  await click('#viewSort button')
  await is('three parts', () => texts('#viewSort .Dropdown__head'), ['Sparks', 'Views', 'Labels'])
  await press(Key.ESCAPE)

  await switchTo('Labels')
  await show('x')
  await is('the same beside the labels', sortName, 'Sort: Sparks Name, Views Custom, Labels Name')
  await is('still Sort', sortText, 'Sort')
  await click('#viewSort button')
  await is('three parts again', () => texts('#viewSort .Dropdown__head'), ['Sparks', 'Views', 'Labels'])
  await js("[...document.querySelectorAll('#viewSort .Dropdown__option')].find((each) => each.textContent === 'URL').click()")
  await is('sorted by URL', tiles, ['Zed', 'Abe'])
  await home()
  await show('x')
  await is('kept', sortName, 'Sort: Sparks URL, Views Custom, Labels Name')
  await is('and applied', tiles, ['Zed', 'Abe'])
})

const layout = async (name: string): Promise<void> => {
  await click('#layoutPick button')
  await js("[...document.querySelectorAll('#layoutPick .Dropdown__option')].find((each) => each.textContent === arguments[0]).click()", name)
  await until(name, () => js('return document.documentElement.dataset.layout === arguments[0]', SHAPES[name]))
  await is('its name', () => js("return document.querySelector('#layoutPick button').getAttribute('aria-label')"), `Shape: ${name}`)
}

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
const box = (part: string): Promise<Box> =>
  js('return document.querySelector(`#sparks .Spark[data-id] ${arguments[0]}`).getBoundingClientRect().toJSON()', part)

test("Line shows icon, title, whole URL and labels, and the pencil stands on the preview's corner or at the end", async () => {
  await seed({ sparks: [['Alpha', 'some/long/path?q=1', 'news', 'web']], previews: true, icons: { [base]: ICON } })
  await edit()
  for (const name of ['Rectangle', 'Square']) {
    await layout(name)
    await until(`${name}: on the corner`, async () => {
      const [pen, thumb] = [await box('.EditSpark'), await box('.Thumb')]
      return pen.right <= thumb.right && pen.right > thumb.right - 20 && pen.top >= thumb.top && pen.top < thumb.top + 20 && pen.bottom < thumb.bottom
    })
  }
  await layout('Line')
  const shown = (part: string): Promise<boolean> => visible(`#sparks .Spark[data-id] ${part}`)
  for (const part of ['.Thumb img', '.Title', '.Host', '.Chips']) assert.ok(await shown(part), part)
  await is('the whole URL', () => texts('#sparks .Spark[data-id] .Host'), [`${base}/some/long/path?q=1`])
  await is('the labels', () => texts('#sparks .Spark[data-id] .Chip'), ['news', 'web'])
  const [pen, tileBox, chips] = [
    await box('.EditSpark'),
    await js<Box>("return document.querySelector('#sparks .Spark[data-id]').getBoundingClientRect().toJSON()"),
    await box('.Chips')
  ]
  assert.ok(Math.abs(tileBox.right - pen.right) < 2, 'at the end')
  assert.ok(pen.left >= chips.right, 'after the labels')
  await layout('Panel')
})

const sparkUrls = async (): Promise<string[]> => (await stored<{ url: string }[]>('sparks')).map((spark) => spark.url)
const errorIn = (id: string): Promise<string> =>
  js('const error = document.getElementById(arguments[0]); return error && !error.hidden ? error.textContent : ""', id)

test('what is not a URL is refused in the + tile and the spark dialog, an old odd one can stay', async () => {
  const odd = 'https://old odd url'
  await seed({
    sparks: [
      ['Alpha', 'alpha'],
      ['Odd', odd]
    ]
  })
  for (const text of ['hello world', 'not a url']) {
    await realClick('#sparks .AddSpark')
    await press(text, Key.ENTER)
    await is(`${text}: refused`, () => errorIn('addUrlError'), 'Not a URL')
    await press(Key.ESCAPE)
    await until('closed', async () => (await count('.AddSpark input')) === 0)
  }
  assert.equal((await sparkUrls()).length, 2)

  await edit()
  const openSpark = async (title: string): Promise<void> => {
    await js(
      "[...document.querySelectorAll('#sparks .Spark[data-id]')].find((each) => each.querySelector('.Title').textContent === arguments[0]).querySelector('.EditSpark').click()",
      title
    )
    await until('the dialog', () => visible('dialog[open] input[name=url]'))
  }
  const fill = async (name: 'url' | 'title', text: string): Promise<void> => {
    const input = await driver.findElement(By.css(`dialog[open] input[name=${name}]`))
    await input.clear()
    await input.sendKeys(text, Key.ENTER)
  }
  await openSpark('Alpha')
  for (const text of ['hello world', 'not a url']) {
    await fill('url', text)
    await is(`${text}: refused`, () => errorIn('sparkUrlError'), 'Not a URL')
    assert.equal(await count('dialog[open]'), 1)
  }
  await press(Key.ESCAPE)
  await until('closed', async () => (await count('dialog[open]')) === 0)
  assert.deepEqual(await sparkUrls(), [`${base}/alpha`, odd])

  await openSpark('Odd')
  await fill('title', 'Still odd')
  await until('saved', async () => (await count('dialog[open]')) === 0)
  await is('renamed', tiles, ['Alpha', 'Still odd'])
  assert.deepEqual(await sparkUrls(), [`${base}/alpha`, odd])
})

// Views as they mostly are: no filter, the sparks have their label.
const OWN: Seed = {
  views: ['Work', 'news'],
  sparks: [
    ['Alpha', 'alpha', 'Work'],
    ['Beta', 'beta', 'Work', 'news'],
    ['Gamma', 'gamma', 'news'],
    ['Working', 'delta'],
    ['Rest', 'rest']
  ]
}
async function filteringWork(): Promise<void> {
  await seed(OWN)
  await switchTo('Views')
  await show('Work')
  await edit()
  await openFilter()
}
const saveNow = async (): Promise<void> => {
  await realClick('#viewModal [type=submit]')
  await until('closed', async () => !(await isOpen()))
}

test("a view's own label is a chip of its filter, and the filter filters by it like by any other", async () => {
  await filteringWork()
  await is('its own label', filterChips, ['+Work'])
  await is('its sparks', found, '2 sparks')
  await sign('news', 'plus')
  await is('any of both', tiles, ['Alpha', 'Beta', 'Gamma'])
  await click('#filterMatch [data-value=on]')
  await is('both', tiles, ['Beta'])
  await click('#filterMatch [data-value=off]')
  await removeChip('Work')
  await is('without its own label', tiles, ['Beta', 'Gamma'])
  await saveNow()
  await is('saved so', tiles, ['Beta', 'Gamma'])
  await home()
  await show('Work')
  await is('in a new tab', tiles, ['Beta', 'Gamma'])
  await edit()
  await openFilter()
  await is('and shown so', filterChips, ['+news'])
  await sign('Work', 'plus')
  await sign('news', 'minus')
  await saveNow()
  await is('its own but without news', tiles, ['Alpha'])
  await undo()
  await is('undone', tiles, ['Beta', 'Gamma'])
})

test('Edit view saved with nothing changed leaves the view as it is, and nothing to undo', async () => {
  await filteringWork()
  const before = await stored('views')
  await saveNow()
  await driver.sleep(300)
  assert.deepEqual(await stored('views'), before)
  assert.equal(await js("return document.querySelector('#undo').disabled"), true)
})

test('a spark dropped on a view gets its label, and shows there: the filter asks for the label again', async () => {
  await filteringWork()
  await sign('news', 'plus')
  await removeChip('Work')
  await saveNow()
  await show('All')
  await drag(tile('Rest'), rowOf('Work'))
  await until('labeled', async () => (await sparks()).includes('Rest: Work'))
  await show('Work')
  await until('there', async () => (await tiles()).includes('Rest'))
  await openFilter()
  await is('the chip is back', filterChips, ['+news', '+Work'])
})

test('a spark dropped on a view with Match all: said when the filter leaves it out, and labeled anyway', async () => {
  await filteringWork()
  await sign('news', 'plus')
  await click('#filterMatch [data-value=on]')
  await saveNow()
  await show('All')
  await drag(tile('Rest'), rowOf('Work'))
  await told('1 spark left out by the filter')
  assert.ok((await sparks()).includes('Rest: Work'))
})

test('a text can be added although a label is called the same, before it and after it, by key and by click', async () => {
  const both = async (...wanted: string[]): Promise<void> => {
    await is('both', filterChips, wanted)
    await saveNow()
    // stored a moment after the dialog is gone
    await until('saved', async () => (await stored<{ rule: { words: string[] } }[]>('views')).some((view) => view.rule.words.length > 0))
    await openFilter()
    await is('both, opened again', filterChips, wanted)
  }
  const lit = async (): Promise<string> => (await filterRows()).find((each) => each.startsWith('>')) ?? ''
  await filteringWork()
  await sign('news', 'plus')
  await realClick('#filterText')
  await press('news')
  await is('the label is in: the text', lit, '>?news 2')
  await press(Key.ENTER)
  await both('+Work', '+news', '?news')

  await filteringWork()
  await realClick('#filterText')
  await press('news')
  await is('the text, whether the label is in or not', lit, '>?news 2')
  await press(Key.ENTER)
  await press('+news', Key.ENTER)
  await both('+Work', '?news', '+news')

  await filteringWork()
  await realClick('#filterText')
  await press('Work')
  await realClick('.PickRow--text > span')
  await is('the text, and the grid with it', tiles, ['Alpha', 'Beta', 'Working'])
  await both('+Work', '?Work')
  await removeChip('Work')
  await is('one of them off', () => count('#filterBox .PickChip'), 1)
})

test('the ring of a clicked chip is around the whole chip', async () => {
  await filteringWork()
  await realClick('#filterBox .SearchChip')
  await is('changed over', filterChips, ['-Work'])
  const rings = await js<string[]>(
    "return [document.activeElement, document.activeElement.closest('.PickChip')].map((each) => getComputedStyle(each).outlineStyle)"
  )
  assert.deepEqual(rings, ['none', 'solid'])
})

test('two views merged ask for the labels and texts of both, and show the sparks of both', async () => {
  await seed({ views: ['Mix', 'Other'] })
  await edit()
  for (const [name, label, text] of [
    ['Mix', 'news', 'lph'],
    ['Other', 'wiki', 'delta']
  ] as const) {
    await show(name)
    await openFilter()
    await sign(label, 'plus')
    await realClick('#filterText')
    await press(text, Key.ENTER)
    await saveNow()
  }
  await is('the second', tiles, ['Delta', 'Docs'])
  await show('Mix')
  await is('the first', tiles, ['Alpha', 'Gamma'])
  await open('Other', Key.CONTROL)
  await click('#merge')
  await is('one view', rows, ['Mix'])
  await is('the sparks of both', tiles, ['Alpha', 'Delta', 'Docs', 'Gamma'])
  await openFilter()
  await is('the chips of both', filterChips, ['+Mix', '+news', '+Other', '+wiki', '?lph', '?delta'])
})

test('two new views merged: one is left, with both labels in its filter, and both labels are still there', async () => {
  await seed()
  await edit()
  for (const name of ['a', 'b']) {
    await click('#addRow')
    await press(name, Key.ENTER)
    await is('opened', openView, name)
  }
  await show('a')
  await open('b', Key.CONTROL)
  await click('#merge')
  await is('one view', rows, ['a'])
  await openFilter()
  await is('both labels', filterChips, ['+a', '+b'])
  await realClick('#viewModal [data-close]')
  await switchTo('Labels')
  await is('listed without a spark', rows, ['a', 'b', 'help', 'news', 'web', 'wiki'])
  await switchTo('Views')
})

test('views with Match all are not merged with others, and nothing changes', async () => {
  await seed({ views: ['Work', 'web'] })
  await edit()
  await show('Work')
  await openFilter()
  await sign('news', 'plus')
  await click('#filterMatch [data-value=on]')
  await saveNow()
  await until('saved', async () => (await stored<{ title: string; rule: { all: boolean } }[]>('views')).some((view) => view.title === 'Work' && view.rule.all))
  const before = await stored('views')
  await open('web', Key.CONTROL)
  await click('#merge')
  await told("Views with Match all can't be merged")
  await is('both', rows, ['Work', 'web'])
  assert.deepEqual(await stored('views'), before)
})

test('two views may be called the same: each is opened, renamed and deleted on its own', async () => {
  const at = (index: number): string => `document.querySelectorAll('#rows .Row:not(.Row--fixed)')[${index}]`
  const active = (): Promise<number> =>
    js("return [...document.querySelectorAll('#rows .Row:not(.Row--fixed)')].findIndex((row) => row.matches('.Row--active'))")
  await seed({ views: ['web'] })
  await edit()
  await click('#addRow')
  await press('Web', Key.ENTER)
  await is('spelled as the label is', rows, ['web', 'web'])
  await is('the new one is open', active, 1)
  await openFilter()
  await sign('news', 'plus')
  await saveNow()
  await is('its own filter', tiles, ['Alpha', 'Beta', 'Gamma'])
  await js(`${at(0)}.click()`)
  await is('the first', active, 0)
  await is('is as it was', tiles, ['Beta', 'Gamma'])
  await js(`${at(0)}.querySelector('.NameInput').focus()`)
  await js('document.activeElement.select()')
  await press('First', Key.ENTER)
  await is('only this one', rows, ['First', 'web'])
  await is('still open', active, 0)
  await is('the same sparks', tiles, ['Beta', 'Gamma'])
  assert.ok((await sparks()).includes('Beta: web'), 'the label is the one of the other, too')
  await openFilter()
  await is('its new label is asked for as well', filterChips, ['+web', '+First'])
  await realClick('#viewModal [data-close]')
  await click('#undo')
  await is('undone', rows, ['web', 'web'])
  await js(`${at(0)}.click()`)
  await is('the first', active, 0)
  await js(`${at(1)}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`)
  await click('#merge')
  await is('one', rows, ['web'])
  await openFilter()
  await is('with the filters of both', filterChips, ['+web', '+news'])
})

test('in every list a label has the icon of labels, whether a view is called so or not; its chip has a + or -', async () => {
  const icons = (selector: string): Promise<string[]> =>
    js("return [...new Set([...document.querySelectorAll(arguments[0])].map((node) => node.querySelector('use').getAttribute('href')))]", selector)
  await seed({ views: ['web'] })
  await searchFor('+we')
  await is('suggested', () => icons('#suggest [data-label]'), ['#i-tag'])
  await press(Key.ENTER)
  await is('its chip', () => icons('#searchChips .SearchChip'), ['#i-plus'])
  await clearSearch()
  await edit()
  await show('web')
  await openFilter()
  await is('in Edit view', () => icons('#viewModal .PickRow'), ['#i-tag'])
  await realClick('#viewModal [data-close]')
  await js(`${tile('Beta')}.querySelector('.EditSpark').click()`)
  await is('in the spark dialog', () => icons('#sparkModal .PickRow'), ['#i-tag'])
  await is('its chip there, too', () => icons('#sparkPick .PickChip'), ['#i-plus'])
  await realClick('#sparkModal [data-close]')
})

test('a new shape has as many columns as fit it', async () => {
  await seed({})
  await edit()
  const shown = (): Promise<number[]> => js("const columns = document.querySelector('#columns'); return [Number(columns.max), Number(columns.value)]")
  // what a page opened with the shape has
  const fits: Record<string, number[]> = {}
  for (const name of ['Rectangle', 'Panel', 'Square', 'Bar']) {
    await layout(name)
    await home()
    await edit()
    fits[name] = await shown()
  }
  assert.notDeepEqual(fits['Rectangle'], fits['Panel'], 'they differ')
  for (const name of ['Rectangle', 'Panel', 'Rectangle', 'Square', 'Panel', 'Bar', 'Rectangle']) {
    await layout(name)
    await is(name, shown, fits[name] ?? [])
  }
})
