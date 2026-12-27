// The sidebar in a real Firefox: marked views, names being typed, the bottom row beside it, another
// window changing it, its width, the slim page and counts.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type { WebElement } from 'selenium-webdriver'
import { armedButtons, barIds, barRow, SHAPES } from './checks.ts'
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
  list,
  marked,
  mouse,
  node,
  open,
  openView,
  press,
  retype,
  row,
  rows,
  seed,
  stored,
  switchTo,
  texts,
  tile,
  tiles,
  told,
  type,
  undo,
  until,
  view,
  visible
} from './seeded.ts'
import type { Seed } from './seeded.ts'

// Opens a label or a view and waits for it.
async function show(name: string): Promise<void> {
  await open(name)
  await until(name, async () => (await openView()) === name)
}

const nameField = (): Promise<unknown> => js("return document.activeElement?.matches('#rows .NameInput') === true")
async function startRename(name: string): Promise<void> {
  await mouse.click(['#rows .Row', name, '.NameInput'])
  await until('the field', async () => (await nameField()) === true)
}

const mark = (title: string): Promise<void> => js(`${tile(title)}.click()`)

const labelsOf = async (path: string): Promise<string[] | undefined> =>
  (await stored<{ url: string; labels: string[] }[]>('sparks')).find((spark) => spark.url === `${base}/${path}`)?.labels

// Opens the field of the + tile, types an address, and does something in another window before Enter.
async function addMeanwhile(path: string, meanwhile: () => Promise<void>): Promise<void> {
  await mouse.click('#sparks .AddSpark')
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

async function narrow(run: () => Promise<void>): Promise<void> {
  await driver.manage().window().setRect({ width: 640, height: 700 })
  try {
    await until('the slim page', () => js("return getComputedStyle(document.querySelector('#viewPick')).display !== 'none'"))
    await run()
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
}

// The wheel's actions, which the typings leave out.
interface Wheel {
  scroll(x: number, y: number, deltaX: number, deltaY: number, origin: WebElement): { perform(): Promise<void> }
}
const turnsWheel = (actions: object): actions is Wheel => 'scroll' in actions

test('views marked in the sidebar become one with Merge', async () => {
  await seed({ views: ['news', 'web'] })
  await switchTo('Views')
  await edit()
  await show('news')
  await open('web', Key.CONTROL)
  await is('both marked, the open one too', marked, ['news', 'web'])
  assert.equal(await openView(), 'news')
  await open('web')
  await is('a click unmarks', marked, ['news'])
  await open('web', Key.CONTROL)
  await mouse.click('#merge')
  await is('one view', rows, ['news'])
  await is('with the sparks of both', tiles, ['Alpha', 'Beta', 'Gamma'])
  await undo()
  await is('undone', rows, ['news', 'web'])
})

test('Previews refreshes or clears those of the marked sparks; open, its button and menu are one shape', async () => {
  const entries = (): Promise<string[]> =>
    js(
      "return [...document.querySelectorAll('#previewMenu.Dropdown--open .Dropdown__option')].map((entry) => entry.ariaLabel + (entry.disabled ? ' off' : ''))"
    )
  const expanded = (): Promise<string | null> => js("return document.querySelector('#previewBulk').getAttribute('aria-expanded')")
  const focused = (): Promise<string> => js('return document.activeElement.id || document.activeElement.ariaLabel')
  const chevron = (): Promise<string> =>
    js("return getComputedStyle(document.querySelector('#previewBulk .Dropdown__chevron')).transform === 'none' ? 'down' : 'up'")
  const previews = async (): Promise<number> => (await stored<{ thumb: string | null }[]>('sparks')).filter((spark) => spark.thumb).length
  await seed({ previews: true })
  await edit()
  const all = await previews()
  assert.ok(all > 1)
  await driver.findElement(By.css('#previewBulk')).sendKeys(Key.ARROW_DOWN)
  await is('nothing marked: nothing opens', entries, [])
  await mark('Alpha')
  assert.equal(await chevron(), 'up', 'where the menu opens')
  await mouse.click('#previewBulk')
  await is('for one', entries, ['Refresh preview', 'Clear preview'])
  assert.equal(await expanded(), 'true')
  assert.equal(await chevron(), 'down')
  assert.deepEqual(
    await js(`const [list, button] = ['.Dropdown__list', '#previewBulk'].map((each) => document.querySelector('#previewMenu ' + each).getBoundingClientRect())
      return [list.left - button.left, list.width - button.width, Math.round(list.bottom - button.top)]`),
    [0, 0, 1],
    'as wide as the button, joined to it'
  )
  const color = (selector: string): Promise<string> => js('return getComputedStyle(document.querySelector(arguments[0])).backgroundColor', selector)
  assert.equal(await color('#previewMenu .Dropdown__list'), await color('#previewBulk'), 'in its color')
  assert.equal(await color('#previewBulk'), await color('#labelBulk'), 'which is that of every button that does something')
  await mouse.click('#previewBulk')
  await is('a second click closes it', entries, [])
  assert.equal(await expanded(), 'false')
  await mark('Beta')
  await js("document.querySelector('#previewBulk').focus()")
  await press(Key.ENTER)
  await is('for several, by key', entries, ['Refresh previews', 'Clear previews'])
  assert.equal(await focused(), 'Refresh previews')
  await press(Key.ESCAPE)
  assert.equal(await focused(), 'previewBulk')
  await press(Key.ENTER, Key.ARROW_DOWN, Key.ENTER)
  await until('cleared', async () => (await previews()) === all - 2)
  await mouse.click('#previewBulk')
  await is('nothing left to clear', entries, ['Refresh previews', 'Clear previews off'])
  await press(Key.ESCAPE)
  await undo()
  await until('undone', async () => (await previews()) === all)
})

test('a name being typed is kept when something else is clicked, and the click counts too', async () => {
  await seed({ views: ['Work'] })
  await switchTo('Labels')
  await edit()
  await show('news')
  await startRename('news')
  await retype('press')
  await mouse.click(view('web'), { end: true })
  await is('the label renamed', rows, ['help', 'press', 'web', 'wiki', 'Work'])
  await is('and the other open', openView, 'web')

  await switchTo('Views')
  await show('Work')
  await startRename('Work')
  await retype('Job')
  await mouse.click(view('Unlabeled'))
  await is('the view renamed', rows, ['Job'])
  await is('and the entry open', openView, 'Unlabeled')
  await is('its sparks', tiles, ['Delta'])
})

test('the bottom row keeps every button in place, armed only when a click acts', async () => {
  const twelve: NonNullable<Seed['sparks']> = Array.from({ length: 12 }, (_, index) => {
    const name = `s${String(index).padStart(2, '0')}`
    return [name, name, 'Work']
  })
  await seed({ views: ['Work', 'Other'], sparks: twelve, previews: true })
  await switchTo('Views')
  await edit()
  const bar = await barRow(driver)
  assert.deepEqual(barIds(bar), ['trash', 'merge', 'labelBulk', 'previewBulk'])
  const armed = async (what: string, wanted: string[]): Promise<void> => {
    await is(`${what}: armed`, () => armedButtons(driver), wanted)
    assert.deepEqual(
      await js("return arguments[0].filter((id) => document.getElementById(id).getAttribute('aria-disabled') !== 'true')", barIds(bar)),
      wanted,
      `${what}: aria-disabled on the others`
    )
    assert.deepEqual(await barRow(driver), bar, `${what}: nothing moved`)
  }
  // A click on one that can't act says why.
  const says = async (id: string): Promise<void> => {
    await js("document.querySelector('#firedial-toasts')?.remove()")
    await mouse.click(`#${id}`)
    await until(`${id} says why`, () => js("return document.querySelector('#firedial-toasts') !== null"))
    await js("document.querySelector('#firedial-toasts').remove()")
  }
  const forSparks = ['trash', 'labelBulk', 'previewBulk']
  await armed('nothing marked', [])
  for (const id of barIds(bar)) await says(id)
  await mark('s00')
  await armed('one spark', forSparks)
  await says('merge')
  await mark('s01')
  await armed('two sparks', forSparks)
  await js(`${tile('s00')}.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() }))`)
  assert.deepEqual(await barRow(driver), bar, 'while dragging')
  await js("document.dispatchEvent(new DragEvent('dragend', { bubbles: true }))")
  await press(Key.ESCAPE)
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await armed('twelve sparks', forSparks)
  await press(Key.ESCAPE)
  await open('Work', Key.CONTROL)
  await open('Other', Key.CONTROL)
  await until('two views', async () => (await armedButtons(driver)).includes('merge'))
  assert.ok((await armedButtons(driver)).includes('trash'))
  assert.deepEqual(await barRow(driver), bar, 'views marked')

  await press(Key.ESCAPE)
  await show('Work')
  const own = await barRow(driver)
  assert.deepEqual(barIds(own), [...barIds(bar), 'removeFromView'])
  assert.deepEqual(own.slice(0, bar.length), bar, 'the others stay where they were')
  await says('removeFromView')
  await mark('s00')
  await is('a spark of the view', () => armedButtons(driver), [...forSparks, 'removeFromView'])
  assert.deepEqual(await barRow(driver), own)
})

test('sparks are as high with many labels as with one, in every layout, and Labels Hide hides the chips', async () => {
  const many = Array.from({ length: 30 }, (_, index) => `topic ${index + 1}`)
  await seed({
    sparks: [
      ['Many', 'many', ...many],
      ['One', 'one', 'news'],
      ['Two', 'two', 'news', 'web']
    ],
    previews: true
  })
  const chips = (): Promise<string[]> =>
    js(
      `return [...${tile('Many')}.querySelector('.Chips').children].map((chip) => chip.matches('.Chip--more') ? chip.textContent + ' ' + chip.title.split(', ').length : 'label')`
    )
  await until('the chips', () => js("return document.querySelector('#sparks .Spark[data-id] .Chip') !== null"))
  const pickLayout = (name: string): Promise<void> =>
    js("[...document.querySelectorAll('#layoutPick .Dropdown__option')].find((each) => each.textContent === arguments[0]).click()", name)
  for (const [shape, layout] of Object.entries(SHAPES)) {
    await pickLayout(shape)
    await until(layout, () => js('return document.documentElement.dataset.layout === arguments[0]', layout))
    await until(`${layout}: the rest in one chip`, async () => (await chips()).at(-1)?.startsWith('+') === true)
    const heights = await js<number[]>("return [...document.querySelectorAll('#sparks .Spark[data-id]')].map((each) => each.offsetHeight)")
    assert.equal(new Set(heights).size, 1, `${layout}: ${heights.join()}`)
    const shown = await chips()
    const left = many.length - shown.filter((chip) => chip === 'label').length
    assert.equal(shown.at(-1), `+${left} ${left}`, layout)
    assert.ok(shown.length > 1, `${layout}: a label shows`)
    assert.ok(await js(`const box = ${tile('Many')}.querySelector('.Chips'); return box.scrollWidth <= box.clientWidth`), `${layout}: none is cut off`)
  }
  await pickLayout('Panel')
  const showing = (): Promise<number> => js("return [...document.querySelectorAll('#sparks .Chip')].filter((chip) => chip.checkVisibility()).length")
  await click('[data-setting="labels"] [data-value="hide"]')
  await is('no chips', showing, 0)
  await click('[data-setting="labels"] [data-value="monochrome"]')
  await until('the chips back', async () => (await showing()) > 0)
})

test('a view renamed in another window while the URL field of its + tile is open: the spark gets the new name', async () => {
  await seed({ views: ['Work'] })
  await switchTo('Views')
  await show('Work')
  await addMeanwhile('new', async () => {
    await switchTo('Views')
    await edit()
    await show('Work')
    await startRename('Work')
    await type('Job')
    await is('renamed', rows, ['Job'])
  })
  await press(Key.ENTER)
  await is('labelled', () => labelsOf('new'), ['Job'])
  await is('the new name here', openView, 'Job')
})

test('a view deleted in another window while the URL field of its + tile is open: the spark gets its label, which is still there', async () => {
  await seed({ views: ['Work'] })
  await switchTo('Views')
  await show('Work')
  await addMeanwhile('new', async () => {
    await switchTo('Views')
    await edit()
    await show('Work')
    await open('Work', Key.CONTROL)
    await press(Key.DELETE)
    await until('the question', () => visible('dialog[open]'))
    await js("[...document.querySelectorAll('dialog[open] button')].findLast((button) => button.textContent.includes('Delete')).click()")
    await is('deleted', rows, [])
  })
  await press(Key.ENTER)
  await is('its label', () => labelsOf('new'), ['Work'])
  await is('no view', rows, [])
})

test('a label deleted in another window while the URL field of its + tile is open: the spark is added without it', async () => {
  await seed({ labels: ['kept'] })
  await switchTo('Labels')
  await show('kept')
  await addMeanwhile('new', async () => {
    await switchTo('Labels')
    await edit()
    await drag(row('kept'), node('#trash'))
    await is('gone', rows, ['help', 'news', 'web', 'wiki'])
  })
  await press(Key.ENTER)
  await told('Added without a label')
  await is('no label', () => labelsOf('new'), [])
  await is('not back', rows, ['help', 'news', 'web', 'wiki'])
})

test('Escape while the resize handle of the sidebar is held puts the width back and saves nothing', async () => {
  await seed({ views: ['news', 'web'] })
  await switchTo('Views')
  await edit()
  await show('news')
  await open('web', Key.CONTROL)
  await is('marked', marked, ['news', 'web'])
  const saved = async (): Promise<number> => (await stored<{ groupWidth: number }>('prefs')).groupWidth
  const shown = (): Promise<string> => js("return document.querySelector('#railResize').getAttribute('aria-valuenow')")
  const resizing = (): Promise<boolean> => js("return document.body.classList.contains('resizing')")
  const [was, width] = [await saved(), await shown()]
  const { x, y } = await mouse.spot('#railResize')
  await driver
    .actions()
    .move({ x, y })
    .press()
    .move({ x: x + 60, y })
    .perform()
  await until('wider', async () => (await shown()) !== width)
  assert.ok(await resizing())
  await press(Key.ESCAPE)
  await is('back', shown, width)
  assert.equal(await resizing(), false)
  await driver
    .actions()
    .move({ x: x + 90, y })
    .release()
    .perform()
  await driver.sleep(200) // nothing to wait for: what must not happen
  assert.deepEqual([await saved(), await shown()], [was, width])
  assert.deepEqual(await marked(), ['news', 'web'], 'marks stay')
})

test('a double click on the resize handle fits the sidebar to its longest name, as one step', async () => {
  const long = 'a rather long name to fit in'
  await seed({ views: [long] })
  await switchTo('Views')
  await edit()
  const saved = async (): Promise<number> => (await stored<{ groupWidth: number }>('prefs')).groupWidth
  const cut = (): Promise<number> =>
    js("return [...document.querySelectorAll('#rows .NameInput')].filter((name) => name.scrollWidth > name.clientWidth).length")
  const was = await saved()
  await js("document.querySelector('#railResize').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))")
  await until('fitted', async () => (await saved()) !== was)
  const fitted = await saved()
  assert.ok(fitted > 180 && fitted < 400, String(fitted))
  await is('nothing cut', cut, 0)
  // no wider than needed: two px less cut the long name (scrollWidth is whole px)
  const set = (px: number): Promise<void> => js("document.documentElement.style.setProperty('--rail', arguments[0] + 'px')", px)
  await set(fitted - 2)
  assert.ok((await cut()) > 0, `${fitted} is wider than needed`)
  await set(fitted)
  await undo()
  await until('one step back', async () => (await saved()) === was)
})

test('a narrow window has no sidebar: its dropdown has the views and the labels, and both open', async () => {
  await seed({ views: ['Work'] })
  await narrow(async () => {
    assert.equal(await visible('#rows'), false)
    assert.deepEqual(await texts('#viewPick .Dropdown__head'), ['Views', 'Labels'])
    const pick = async (part: string, name: string): Promise<void> => {
      await click('#viewPick .Dropdown__button')
      await js(
        '[...document.querySelectorAll(`#viewPick [aria-label=${arguments[0]}] .Dropdown__option`)].find((each) => each.textContent === arguments[1]).click()',
        part,
        name
      )
    }
    await pick('Labels', 'web')
    await is('the label', tiles, ['Beta', 'Gamma'])
    await pick('Views', 'Work')
    await is('the view, empty', tiles, [])
    await is('open', openView, 'Work')
    await pick('Views', 'All')
    await until('all again', async () => (await count('#sparks .Spark[data-id]')) === 6)
  })
})

test('a narrow window only shows: the menu of a view or label deletes nothing there', async () => {
  await seed({ views: ['Work'], labels: ['idle'] })
  await open('Empty')
  await narrow(async () => {
    for (const at of [0, 1]) {
      // sent by the page: the narrow window may draw the tiles once more
      await js(
        "document.querySelectorAll('#sparks .ViewTile')[arguments[0]].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))",
        at
      )
      await is('its menu', () => texts('.ContextMenu__item'), ['Open all'])
      await press(Key.ESCAPE)
    }
  })
})

test('where the settings lie over the page, every pencil is beside them', async () => {
  await seed()
  await edit()
  try {
    for (const width of [720, 760, 900, 1000]) {
      await driver.manage().window().setRect({ width, height: 800 })
      await is(
        `${width} px`,
        () =>
          js<number>(`const from = document.querySelector('#options').getBoundingClientRect().left
            return [...document.querySelectorAll('#sparks .EditSpark')].filter((each) => each.getBoundingClientRect().right > from).length`),
        0
      )
    }
  } finally {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
})

test('one setting shows and hides the counts of the entries, views and labels', async () => {
  await seed({ views: ['news'] })
  await edit()
  const counts = (): Promise<number[]> =>
    js(`return ['.Row--fixed', ':not(.Row--fixed)'].map((kind) =>
      [...document.querySelectorAll('.Rail .Row' + kind + ' small')].filter((each) => each.textContent && each.checkVisibility()).length)`)
  for (const [list, listed] of [
    ['Views', 1],
    ['Labels', 4]
  ] as const) {
    await switchTo(list)
    await click('[data-setting="counts"] [data-value="on"]')
    await until(`${list}: counted`, async () => {
      const [entries = 0, own] = await counts()
      return entries > 1 && own === listed
    })
    await click('[data-setting="counts"] [data-value="off"]')
    await is(`${list}: no counts`, counts, [0, 0])
  }
  await click('[data-setting="counts"] [data-value="on"]')
})

test('the wheel over the Views | Labels switch changes the list, and each list keeps its scroll position', async () => {
  const names = (kind: string): string[] => Array.from({ length: 30 }, (_, index) => `${kind} ${String(index).padStart(2, '0')}`)
  await seed({ views: names('view'), sparks: [['Alpha', 'alpha', ...names('label')]] })
  await switchTo('Views')
  const wheel = async (down: number): Promise<void> => {
    const over = await driver.findElement(By.css('#rows .Side'))
    const actions = driver.actions()
    assert.ok(turnsWheel(actions))
    await actions.scroll(0, 0, 0, down, over).perform()
  }
  const at = (): Promise<number> => js("return document.querySelector('#rows').scrollTop")
  const scrollTo = async (px: number): Promise<void> => {
    await js("document.querySelector('#rows').scrollTop = arguments[0]", px)
    await is('scrolled', at, px)
  }
  await scrollTo(200)
  await wheel(100)
  await is('down: Labels', list, 'Labels')
  assert.equal(await at(), 0, 'its own position')
  await scrollTo(100)
  await wheel(100)
  await driver.sleep(200) // nothing to wait for: what must not happen
  assert.equal(await list(), 'Labels', 'no wrap')
  // Sent by the page: a real one would zoom.
  const zooms = (): Promise<boolean> =>
    js("return document.querySelector('#rows .Side').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 }))")
  assert.ok(await zooms(), 'Ctrl + wheel is left to the browser')
  assert.equal(await list(), 'Labels')
  await wheel(-100)
  await is('up: Views', list, 'Views')
  assert.equal(await at(), 200)
  await wheel(-100)
  await driver.sleep(200)
  assert.equal(await list(), 'Views', 'no wrap')
  await wheel(100)
  await is('Labels again', list, 'Labels')
  assert.equal(await at(), 100)
})

test('the switch brings the open entry into sight in the other list', async () => {
  const names = Array.from({ length: 30 }, (_, at) => `n${10 + at}`)
  await seed({ views: ['n39'], sparks: names.map((name) => [name, name, name]) })
  await switchTo('Views')
  await show('n39')
  await switchTo('Labels')
  await is('the label of the same name', openView, 'n39')
  await until('in sight', () =>
    js(`
      const [row, list] = ['#rows .Row--active', '#rows'].map((selector) => document.querySelector(selector).getBoundingClientRect())
      return row.top >= list.top && row.bottom <= list.bottom + 1`)
  )
})
