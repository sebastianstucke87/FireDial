// The keyboard in a real Firefox: the context menu, where dialogs and the focus go, rows in Edit,
// hints, marked items and the names things have for a screen reader.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import {
  click,
  closeTabs,
  count,
  driver,
  edit,
  is,
  js,
  marked,
  markedSparks,
  mouse,
  open,
  openView,
  press,
  row,
  rows,
  seed,
  sparks,
  switchTo,
  tile,
  tiles,
  until,
  visible
} from './seeded.ts'

// What has the focus, as a person would name it.
const focused = (): Promise<string> =>
  js(`const node = document.activeElement
    if (node === document.body) return 'body'
    if (node.matches('.ContextMenu')) return 'menu'
    if (node.matches('.ContextMenu__item')) return node.textContent
    if (node.matches('#sparks .Spark')) return 'spark ' + (node.querySelector('.Title').textContent.trim() || '+')
    if (node.matches('#rows .NameInput')) return 'field ' + node.value
    if (node.matches('#rows .Row')) return 'row ' + node.querySelector('.Name').textContent
    if (node.matches('input')) return 'input ' + (node.name || node.id)
    return node.id ? '#' + node.id : node.textContent`)
const menuShown = (): Promise<boolean> => visible('.ContextMenu')
const entries = (): Promise<string[]> =>
  js("return [...document.querySelectorAll('.ContextMenu__item')].map((entry) => entry.disabled ? entry.textContent + ' (off)' : entry.textContent)")
const editing = (): Promise<boolean> => js("return document.body.classList.contains('editing')")
const dialogOpen = (): Promise<boolean> => js("return document.querySelector('dialog[open]') !== null")
const focus = (element: string): Promise<void> => js(`${element}.focus()`)
const mark = (title: string): Promise<void> => js(`${tile(title)}.click()`)

async function rightClick(element: string): Promise<void> {
  const node = await js<never>(`return ${element}`)
  await driver.actions().contextClick(node).perform()
  await until('the menu', menuShown)
}
// What the menu key and Shift+F10 send: a contextmenu event of no mouse button. WebDriver's keys
// make the browser send none.
async function menuByKey(element: string): Promise<void> {
  await focus(element)
  await js(
    "const box = document.activeElement.getBoundingClientRect(); document.activeElement.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 0, clientX: box.left + 8, clientY: box.top + 8 }))"
  )
  await until('the menu', menuShown)
}
async function choose(label: string): Promise<void> {
  await js("[...document.querySelectorAll('.ContextMenu__item')].find((each) => each.textContent === arguments[0]).click()", label)
}

async function show(name: string): Promise<void> {
  await open(name)
  await until(name, async () => (await openView()) === name)
}

async function toasts(): Promise<string[]> {
  const found: string[] = []
  for (const host of await driver.findElements(By.css('#firedial-toasts > *'))) {
    const root = await host.getShadowRoot()
    found.push(await (await root.findElement(By.css('span'))).getText())
  }
  return found
}

// Tabs forward until this has the focus.
async function tabTo(what: string): Promise<void> {
  for (let step = 0; step < 60; step++) {
    if ((await focused()) === what) return
    await press(Key.TAB)
  }
  assert.fail(`Tab never reached ${what}`)
}

test('a menu opened with the mouse has the focus, and Esc closes only the menu', async () => {
  await seed()
  await edit()
  await mark('Alpha')
  await mark('Beta')
  await focus(tile('Alpha'))
  await rightClick(tile('Alpha'))
  await is('the menu itself, no entry lit', focused, 'menu')
  await press(Key.ESCAPE)
  await is('closed', menuShown, false)
  assert.deepEqual(await markedSparks(), ['Alpha', 'Beta'], 'marks stay')
  assert.equal(await editing(), true, 'Edit stays')
  await is('back where it was', focused, 'spark Alpha')
})

test('a menu opened by key: arrows wrap and skip what is off, Home, End, Enter and Tab', async () => {
  await seed()
  await edit()
  await menuByKey(tile('Beta'))
  const all = await entries()
  assert.ok(all.includes('Clear preview (off)'), `an entry is off: ${all.join()}`)
  const on = all.filter((each) => !each.endsWith(' (off)'))
  const [first, last] = [on[0], on.at(-1)]
  await is('the first entry', focused, first)
  await press(Key.ARROW_UP)
  await is('up from the first: the last', focused, last)
  await press(Key.ARROW_DOWN)
  await is('down from the last: the first', focused, first)
  for (const each of on.slice(1)) {
    await press(Key.ARROW_DOWN)
    await is('down, past the one that is off', focused, each)
  }
  await press(Key.HOME)
  await is('Home', focused, first)
  await press(Key.END)
  await is('End', focused, last)
  await press(Key.TAB)
  await is('Tab closes', menuShown, false)
  await is('back to the spark', focused, 'spark Beta')

  await menuByKey(tile('Beta'))
  await press(Key.ARROW_DOWN)
  await is('the second', focused, 'Edit spark')
  await press(Key.ENTER)
  await until('Enter runs it', dialogOpen)
  assert.equal(await menuShown(), false)
  await press(Key.ESCAPE)
  await is('closed', dialogOpen, false)
})

test('dialogs start where one types, and Delete view on its button', async () => {
  await seed({ views: ['news'] })
  await edit()
  await rightClick("document.querySelector('#main')")
  await choose('Add spark')
  await until('Add spark', dialogOpen)
  await is('the URL', focused, 'input url')
  await press(Key.ESCAPE)
  await is('closed', dialogOpen, false)

  await focus(tile('Alpha'))
  await press(Key.F2)
  await until('Edit spark', dialogOpen)
  await is('the name', focused, 'input title')
  await press(Key.ESCAPE)
  await is('closed', dialogOpen, false)

  await rightClick(row('news'))
  await choose('Edit view')
  await until('Edit view', dialogOpen)
  await is("the view's name", focused, 'input title')
  assert.equal(await js("return document.activeElement.closest('dialog').id"), 'viewModal')
  await press(Key.ESCAPE)
  await is('closed', dialogOpen, false)

  // the open view now: a right click on its name gets this menu too, not the text field's
  await rightClick(row('news'))
  await choose('Delete')
  await until('Delete view', dialogOpen)
  await is('its primary button', focused, 'Delete view')
  assert.equal(await js("return document.activeElement.matches('dialog[open] .Button--primary')"), true)
  await press(Key.ENTER)
  await is('Enter deletes', rows, [])
})

test('the focus stays through Delete, saving a spark and the last step of Undo and Redo', async () => {
  await seed()
  await edit()
  await focus(tile('Beta'))
  await press(Key.SPACE)
  await is('marked', markedSparks, ['Beta'])
  const before = await tiles()
  await press(Key.DELETE)
  await is(
    'gone',
    tiles,
    before.filter((title) => title !== 'Beta')
  )
  await is('the one in its place', focused, `spark ${before[before.indexOf('Beta') + 1]}`)

  await focus(tile('Alpha'))
  await press(Key.F2)
  await until('Edit spark', dialogOpen)
  // a name that sorts it elsewhere: the focus follows the spark, not the place
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await press('Zulu', Key.ENTER)
  await until('saved', async () => (await tiles()).at(-1) === 'Zulu')
  await is('that spark', focused, 'spark Zulu')

  // two steps to take back: the delete and the name
  const enabled = (id: string): Promise<boolean> => js('return !document.getElementById(arguments[0]).disabled', id)
  const stepAll = async (id: string): Promise<void> => {
    await focus(`document.getElementById('${id}')`)
    for (let step = 0; step < 6 && (await focused()) === `#${id}`; step++) {
      const was = (await sparks()).join()
      await press(Key.ENTER)
      await until('a step', async () => (await sparks()).join() !== was || !(await enabled(id)))
    }
  }
  await stepAll('undo')
  await is('after the last Undo', focused, '#redo')
  assert.equal(await enabled('undo'), false)
  await stepAll('redo')
  await is('after the last Redo', focused, '#undo')
  assert.equal(await enabled('redo'), false)
})

for (const [side, name, other] of [
  ['Views', 'news', 'web'],
  ['Labels', 'news', 'web']
] as const) {
  test(`in Edit, ${side.toLowerCase()} are reached with Tab: Space marks, Enter opens, then renames`, async () => {
    await seed({ views: ['news', 'web'] })
    await switchTo(side)
    await edit()
    await focus("document.querySelector('.Side button')")
    await tabTo(`row ${name}`)
    const description = (): Promise<string> => js(`return ${row(name)}.getAttribute('aria-description')`)
    await press(Key.SPACE)
    await is('marked', marked, [name])
    assert.equal(await description(), 'Selected')
    assert.equal(await openView(), 'All', 'not opened')
    await is('still on it', focused, `row ${name}`)
    await press(Key.SPACE)
    await is('unmarked', marked, [])
    assert.equal(await description(), '')
    await tabTo(`row ${other}`)
    await press(Key.ENTER)
    await is('opened', openView, other)
    await is('still on it', focused, `row ${other}`)
    await press(Key.ENTER)
    await is('renaming', focused, `field ${other}`)
    await press('x', Key.ESCAPE)
    await is('the row again', focused, `row ${other}`)
    assert.deepEqual(await rows(), side === 'Views' ? ['news', 'web'] : ['help', 'news', 'web', 'wiki'], 'not renamed')
    assert.equal(await editing(), true, 'Edit stays')
  })
}

test('in Edit, Space marks the focused spark, and a marked one says so', async () => {
  await seed()
  await edit()
  const description = (): Promise<string> => js(`return ${tile('Gamma')}.getAttribute('aria-description')`)
  await focus(tile('Gamma'))
  await press(Key.SPACE)
  await is('marked', markedSparks, ['Gamma'])
  assert.equal(await description(), 'Selected')
  await is('still on it', focused, 'spark Gamma')
  await press(Key.SPACE)
  await is('unmarked', markedSparks, [])
  assert.equal(await description(), '')
})

test("the bottom bar's hints go once something is marked, a dialog opens or Edit ends", async () => {
  await seed({ views: ['news'] })
  await edit()
  const hint = async (): Promise<void> => {
    await mouse.click('#labelBulk')
    await is('the hint', toasts, ['Select sparks to edit their labels'])
  }
  await hint()
  await mark('Alpha')
  await is('gone once something is marked', toasts, [])
  await press(Key.ESCAPE)
  await hint()
  await focus(tile('Alpha'))
  await press(Key.F2)
  await until('Edit spark', dialogOpen)
  await is('gone with a dialog', toasts, [])
  await press(Key.ESCAPE)
  await is('closed', dialogOpen, false)
  await hint()
  await edit()
  await is('gone when Edit ends', toasts, [])
})

test('a right click on one of several marked views acts on all of them', async () => {
  await seed({ views: ['news', 'web'] })
  await switchTo('Views')
  await edit()
  await open('news', Key.CONTROL)
  await open('web', Key.CONTROL)
  await is('two marked', marked, ['news', 'web'])
  await rightClick(row('web'))
  assert.deepEqual(await entries(), ['Open all', 'Delete'])
  await choose('Open all')
  await closeTabs('the sparks of both, each once', 3)
  await rightClick(row('web'))
  await choose('Delete')
  await until('the question', dialogOpen)
  await press(Key.ENTER)
  await is('both gone', rows, [])
})

test('marks are gone once another view is opened', async () => {
  await seed({ views: ['news', 'web'] })
  await switchTo('Views')
  await edit()
  await show('news')
  await mark('Alpha')
  await open('web', Key.CONTROL)
  await is('marked', markedSparks, ['Alpha'])
  await show('All')
  await is('no spark marked', markedSparks, [])
  assert.deepEqual(await marked(), [])
})

test("a spark's menu takes it out of the open view, and Add view takes the marked sparks", async () => {
  await seed({ views: ['news'] })
  await switchTo('Views')
  await edit()
  await show('news')
  await rightClick(tile('Alpha'))
  await choose('Remove from news')
  await is('out of the view', tiles, ['Gamma'])
  assert.ok((await sparks()).includes('Alpha: '), 'the spark stays')

  await show('All')
  await mark('Beta')
  await mark('Delta')
  await rightClick(tile('Delta'))
  await choose('Add view')
  await until('the new view, ready to rename', () => js("return document.activeElement.matches('#rows .NameInput')"))
  await press('Menu', Key.ENTER)
  await is('listed', rows, ['news', 'Menu'])
  await is('on the marked sparks', async () => (await sparks()).filter((spark) => spark.includes('Menu')), ['Beta: Menu,web', 'Delta: Menu'])

  await show('All')
  await mark('Gamma')
  await click('#addRow')
  await press('Plus', Key.ENTER)
  await is('with the + too', async () => (await sparks()).filter((spark) => spark.includes('Plus')), ['Gamma: Plus,news,web'])
})

test('Open all is off in a view without sparks', async () => {
  await seed({ views: ['empty', 'news'] })
  await switchTo('Views')
  await rightClick(row('empty'))
  assert.equal((await entries())[0], 'Open all (off)')
  await press(Key.ESCAPE)
  await rightClick(row('news'))
  assert.equal((await entries())[0], 'Open all')
  await press(Key.ESCAPE)
})

test('each group of settings has a name, and the icon buttons of the bottom bar a title and a name', async () => {
  await seed({ views: ['news'] })
  await switchTo('Views')
  await edit()
  const unnamed = await js<string[]>(
    "return [...document.querySelectorAll('#options [data-setting]')].filter((group) => group.getAttribute('role') !== 'group' || !group.getAttribute('aria-label')?.trim()).map((group) => group.dataset.setting)"
  )
  assert.ok((await count('#options [data-setting]')) > 5, 'the groups are there')
  assert.deepEqual(unnamed, [])
  await show('news') // Remove from news joins the row
  const buttons = await js<[string, string, string][]>(
    "return [...document.querySelectorAll('.Bars button')].filter((button) => button.checkVisibility()).map((button) => [button.id, button.title, button.getAttribute('aria-label') ?? ''])"
  )
  assert.deepEqual(
    buttons.map(([id]) => id).filter((id) => id === 'trash' || id === 'removeFromView'),
    ['trash', 'removeFromView']
  )
  for (const [id, title, name] of buttons) assert.ok(title && name, `${id}: title "${title}", name "${name}"`)
  assert.equal(buttons.find(([id]) => id === 'removeFromView')?.[2], 'Remove from news')
})

// What the keyboard is on shows it by more than a slightly different grey: a ring, its own or around it.
test('everything the keyboard reaches shows that it is there', async () => {
  // Those without a ring whose looks (borders, shadows, their own and around them) stay the same.
  const plain = (within: string): Promise<string[]> =>
    js(
      `const still = new CSSStyleSheet()
      still.replaceSync('*, *::before, *::after { transition: none !important }')
      document.adoptedStyleSheets = [still]
      const looks = (node) => {
        const all = []
        for (let each = node, up = 0; each && up < 4; each = each.parentElement, up++)
          for (const part of [null, '::before', '::after']) {
            const { outlineStyle, outlineColor, outlineOffset, boxShadow, borderColor, backgroundColor } = getComputedStyle(each, part)
            const isCovering = outlineOffset === '-2px' && boxShadow === outlineColor + ' 0px 0px 0px 2px inset' // a line in the same color
            all.push(outlineStyle === 'none' || isCovering ? '' : outlineColor, boxShadow, borderColor, part && backgroundColor) // the line of the sidebar's edge
          }
        return all.join()
      }
      return [...document.querySelectorAll(arguments[0])]
        .flatMap((root) => [...root.querySelectorAll('button, input, [tabindex="0"], a[href]')])
        .filter((node) => node.checkVisibility() && !node.disabled)
        .filter((node) => {
          document.activeElement?.blur()
          const before = looks(node)
          node.focus({ focusVisible: true, preventScroll: true })
          return document.activeElement === node && looks(node) === before
        })
        .map((node) => node.className + ' ' + (node.ariaLabel || node.textContent || node.id))`,
      within
    )
  await seed({ views: ['news'] })
  await edit()
  assert.deepEqual(await plain('.Rail, .Top, #sparks, #barStart, #options'), [])
  await click('#options [data-value=custom]')
  await until('the colors', () => visible('.Hex'))
  assert.deepEqual(await plain('#options, dialog[open]'), [])
  await click('#viewSort .Dropdown__button')
  await until('the list', () => visible('#viewSort .Dropdown__option'))
  assert.deepEqual(await plain('#viewSort .Dropdown__list'), [])
  await press(Key.ESCAPE)
  await driver
    .actions()
    .contextClick(await js(`return ${tile('Alpha')}`))
    .perform()
  await until('the menu', () => visible('.ContextMenu__item'))
  assert.deepEqual(await plain('.ContextMenu'), [])
})
