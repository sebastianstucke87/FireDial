// The look is the same everywhere: every screen is walked through once, and the laws below must hold
// on each. A failure says where (state), which law and which element.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { rightClickOn, SHAPES } from './checks.ts'
import { base, click, driver, edit, js, open, openView, press, row, seed, SPARKS, switchTo, tile, until, visible } from './seeded.ts'

const LAWS = {
  shiftSidebar: 'nothing in the sidebar shifts between normal and Edit',
  listIcon: 'in a list a label has the tag icon; + and - only on chips',
  chipIcon: 'a chip has one icon: a text the magnifier, a label + or -, on a spark none',
  chipHeight: 'chips of one kind are as high',
  rowHeight: 'sidebar rows are as high',
  sparkHeight: 'sparks of one layout are as high',
  solid: 'nothing to click is see-through',
  named: 'every control has an accessible name',
  icons: 'every icon exists',
  cut: 'no text is cut off without an ellipsis',
  inside: 'nothing sticks out of its dialog or scrolls sideways',
  dialog: 'a dialog has flame, title and close, Cancel left and the primary action right',
  words: 'a status is said in words',
  axe: 'axe finds nothing to complain about'
} as const
type Law = keyof typeof LAWS

interface Seen {
  broken: [law: Law, element: string][]
  heights: [law: Law, kind: string, height: number, element: string][]
  places: Record<string, string>
}

// Runs in the page.
const LOOK = `
  const seen = { broken: [], heights: [], places: {} }
  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const shown = (node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length > 0
  const visible = (selector, root) => all(selector, root).filter(shown)
  const name = (node) => {
    const classes = (node.getAttribute('class') ?? '').trim().split(/\\s+/).filter(Boolean).join('.')
    const said = (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30)
    return node.localName + (node.id ? '#' + node.id : '') + (classes ? '.' + classes : '') + (said ? ' "' + said + '"' : '')
  }
  const fail = (law, node, more = '') => seen.broken.push([law, name(node) + more])
  const dialog = document.querySelector('dialog[open]')
  const href = (use) => use.getAttribute('href')
  const iconsOf = (node) => all('svg use', node).filter((use) => !use.closest('.Chip__remove, [data-sign]') && shown(use.closest('svg'))).map(href)

  for (const use of all('svg use')) if (!document.getElementById(href(use).slice(1))) fail('icons', use.closest('svg').parentElement, ' ' + href(use))

  for (const row of visible('.PickRow[data-label], #suggest [data-label]'))
    if (iconsOf(row)[0] !== '#i-tag') fail('listIcon', row, ' has ' + (iconsOf(row)[0] ?? 'no icon'))
  for (const use of all('use[href="#i-plus"], use[href="#i-minus"]')) {
    const svg = use.closest('svg')
    if (shown(svg) && !svg.closest('.Chip, .PickChip, button, [role=button]')) fail('listIcon', svg.parentElement, ' ' + href(use))
  }

  for (const chip of visible('#searchChips > *, .Pick .PickChip')) {
    const icons = iconsOf(chip)
    const body = chip.matches('.SearchChip') ? chip : (chip.querySelector('[data-text], [data-label], [data-among]') ?? chip)
    const wanted = body.hasAttribute('data-text') ? ['#i-search'] : body.hasAttribute('data-label') ? ['#i-plus', '#i-minus'] : null
    if (wanted && (icons.length !== 1 || !wanted.includes(icons[0]))) fail('chipIcon', chip, ' has ' + (icons.join(' ') || 'none'))
  }
  for (const chip of visible('#sparks .Spark .Chip')) if (iconsOf(chip).length) fail('chipIcon', chip, ' has ' + iconsOf(chip).join(' '))

  const height = (law, kind, node) => seen.heights.push([law, kind, Math.round(node.getBoundingClientRect().height), name(node)])
  for (const chip of visible('#searchChips > *')) height('chipHeight', 'search', chip)
  for (const chip of visible('.Pick .PickChip')) height('chipHeight', 'dialog', chip)
  for (const chip of visible('#sparks .Spark[data-id] .Chip')) height('chipHeight', 'spark', chip)
  for (const row of visible('.Rail .Row')) height('rowHeight', 'row', row)
  const layout = document.documentElement.dataset.layout + (document.querySelector('.Sparks--twins') ? ' duplicates' : '') + ' at ' + innerWidth
  // a narrower tile may well be lower: only those as wide as each other are compared
  for (const spark of visible('#sparks .Spark[data-id]:not(.ViewTile)')) height('sparkHeight', layout + ', ' + spark.offsetWidth + ' px wide', spark)

  const clickable = 'button, a[href], input:not([type=hidden], [type=file]), [role=button], [role=option], [role=menuitem], [tabindex="0"], .Spark, .Row'
  for (const node of visible(clickable)) {
    let opacity = 1
    for (let at = node; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)
    if (opacity < 1) fail('solid', node, ' opacity ' + opacity.toFixed(2))
  }

  for (const node of visible('button, a[href], input:not([type=hidden], [type=file]), select, progress, [role=button], [role=option], [role=menuitem], [role=separator][tabindex], [role=combobox]')) {
    const by = (node.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join('')
    const own = node.matches('input, progress, select') ? [...(node.labels ?? [])].map((label) => label.textContent).join('') : node.textContent
    if (![by, node.getAttribute('aria-label'), own, node.getAttribute('title')].some((each) => each?.trim())) fail('named', node)
  }

  for (const node of visible('body *:not(svg, svg *, input, textarea, option)')) {
    if (node.clientWidth <= 1 || !(node.matches('button') || [...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent.trim()))) continue
    const style = getComputedStyle(node)
    if (node.scrollWidth > node.clientWidth + 1 && style.textOverflow !== 'ellipsis')
      fail('cut', node, ' ' + node.scrollWidth + ' in ' + node.clientWidth + ' px')
  }

  for (const node of [document.scrollingElement, ...visible('body *')]) {
    const scrolls = node === document.scrollingElement || ['auto', 'scroll'].includes(getComputedStyle(node).overflowX)
    // the search's chips scroll in their field, which keeps its size
    if (scrolls && !node.matches('input, #searchChips') && node.scrollWidth > node.clientWidth + 1) fail('inside', node, ' scrolls sideways')
  }
  if (dialog) {
    const box = dialog.getBoundingClientRect()
    for (const node of visible('*', dialog)) {
      const { left, right } = node.getBoundingClientRect()
      if (left < box.left - 1 || right > box.right + 1) fail('inside', node, ' out of ' + name(dialog).split(' ')[0])
    }
    const mark = dialog.id === 'aboutModal' ? '#i-logo' : '#i-flame'
    const head = dialog.querySelector('.Modal__head')
    if (!head || !all('use', head).some((use) => href(use) === mark)) fail('dialog', dialog, ' no flame')
    if (!dialog.getAttribute('aria-label')?.trim()) fail('dialog', dialog, ' no title')
    if (!visible('.Modal__close', dialog).length) fail('dialog', dialog, ' no close button')
    const buttons = visible('.Modal__actions button', dialog).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    const cancel = buttons.find((button) => button.textContent.trim() === 'Cancel')
    const primary = buttons.find((button) => button.matches('.Button--primary'))
    if (cancel && cancel !== buttons[0]) fail('dialog', cancel, ' is not at the left')
    if (cancel && buttons.length < 2) fail('dialog', dialog, ' only Cancel')
    if (primary && primary !== buttons.at(-1)) fail('dialog', primary, ' is not at the right')
  }

  for (const node of visible('[role=status], [role=alert], .Field__error, progress')) {
    const said = node.localName === 'progress' ? node.parentElement.textContent + (node.getAttribute('aria-label') ?? '') : node.textContent
    const empty = node.matches('#tally, .FilterCount')
    if (!empty && !said.trim()) fail('words', node)
  }

  // where things stand; a name by where its text starts, whether it's a button or a field
  const at = (key, node, size = true) => {
    const { x, y, width, height } = node.getBoundingClientRect()
    seen.places[key] = (size ? [x, y, width, height] : [x, y]).map(Math.round).join()
  }
  const once = (key, node, size) => {
    let free = key
    for (let number = 2; free in seen.places; number++) free = key + ' ' + number
    at(free, node, size)
  }
  for (const node of visible('.Rail .Logo, .Search, .Side button, #entries, .AddRow, .Empty, .GroupHead')) once(name(node), node)
  for (const row of visible('.Rail .Row')) {
    const label = row.querySelector('.Name').textContent
    once('row ' + label, row)
    const field = visible('.Name, .NameInput', row)[0]
    if (field) {
      const style = getComputedStyle(field)
      const box = field.getBoundingClientRect()
      const x = box.x + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth)
      seen.places['name ' + label] = [x, box.y + box.height / 2].map(Math.round).join()
    }
    const count = visible('small', row)[0]
    if (count) once('count ' + label, count)
  }
  for (const spark of visible('#sparks .Spark')) {
    const title = spark.querySelector('.Title')?.textContent.trim() || 'add'
    once('spark ' + title, spark)
    for (const text of visible('.Title', spark)) once('title of ' + title, text, false)
    for (const chip of visible('.Chips', spark)) once('labels of ' + title, chip, false)
  }
  return seen`

// Accessibility rules: all of axe-core's defaults.
const AXE = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')

// Runs in the page.
const AXE_RUN = `
  const done = arguments[arguments.length - 1]
  window.axe.run(document, { resultTypes: ['violations'] }).then(
    ({ violations }) => done(violations.flatMap((rule) => rule.nodes.map((node) =>
      rule.id + ' ' + node.target.join(' ') + ' :: ' + node.failureSummary.replace(/\\s+/g, ' ')))),
    (error) => done(['run ' + error]))`

async function axe(state: string): Promise<void> {
  // once for each load of the page
  if (!(await js('return !!window.axe'))) await driver.executeScript(`${AXE}\nwindow.axe = axe`)
  for (const found of await driver.executeAsyncScript<string[]>(AXE_RUN)) note('axe', `${state}: ${found}`)
}

const broken = new Map<Law, Set<string>>()
const heights = new Map<string, [height: number, where: string]>()
const walked: string[] = []

function note(law: Law, what: string): void {
  broken.set(law, (broken.get(law) ?? new Set()).add(what))
}

// The page has drawn what the last step changed.
const drawn = (): Promise<void> =>
  driver.executeAsyncScript('const done = arguments[0]; document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => done())))')

async function look(state: string): Promise<Seen['places']> {
  await drawn()
  const seen = await js<Seen>(LOOK)
  for (const [law, element] of seen.broken) note(law, `${state}: ${element}`)
  const told = new Set<string>() // one of a kind and height is enough for a state
  for (const [law, kind, height, element] of seen.heights) {
    const first = heights.get(`${law} ${kind}`)
    if (!first) heights.set(`${law} ${kind}`, [height, `${state}: ${element}`])
    else if (first[0] !== height && !told.has(`${law} ${kind} ${height}`)) {
      told.add(`${law} ${kind} ${height}`)
      note(law, `${state} (${kind}): ${element} is ${height} px, not ${first[0]} px as in ${first[1]}`)
    }
  }
  await axe(state)
  walked.push(state)
  return seen.places
}

// The state as it is, then in Edit, and what stands somewhere else there.
async function both(state: string): Promise<void> {
  const normal = await look(state)
  await edit()
  const edited = await look(`${state}, Edit`)
  // The settings open beside the sparks, which make room for them: only the sidebar stays.
  const moved = Object.entries(normal)
    .filter(
      ([key, place]) => /^(row|name|count) |^button "(Views|Labels)"|Logo|AddRow|#entries/.test(key) && edited[key] !== undefined && edited[key] !== place
    )
    .map(([key, place]) => `${key} ${place} -> ${edited[key]}`)
  // one line for each state: what moved first, and how many
  if (moved.length) note('shiftSidebar', `${state}: ${moved.length} moved (x,y,width,height): ${moved.slice(0, 2).join('; ')}`)
  await edit()
  await drawn()
}

async function show(name: string): Promise<void> {
  // in the middle of the list, or the switch above it may cover the row
  await js(`${row(name)}.scrollIntoView({ block: 'center' })`)
  await open(name)
  await until(`${name} open`, async () => (await openView()) === name)
}

async function search(...chips: string[]): Promise<void> {
  await driver.findElement(By.css('#search')).click()
  for (const chip of chips) await press(chip, Key.ENTER)
}

const opened = (): Promise<void> => until('the dialog', () => visible('dialog[open]'))
async function closed(): Promise<void> {
  await click('dialog[open] .Modal__close')
  await until('no dialog', async () => !(await visible('dialog[open]')))
}

async function dialog(state: string, start: () => Promise<unknown>): Promise<void> {
  await start()
  await opened()
  await look(state)
  await closed()
}

async function menu(state: string, element: string): Promise<void> {
  await rightClickOn(driver, element)
  await until('the menu', () => visible('.ContextMenu'))
  await look(state)
  await press(Key.ESCAPE)
  await until('no menu', async () => !(await visible('.ContextMenu')))
}

const layout = async (name: string): Promise<void> => {
  await js("[...document.querySelectorAll('#layoutPick .Dropdown__option')].find((each) => each.textContent === arguments[0]).click()", name)
  await until(name, () => js('return document.documentElement.dataset.layout === arguments[0]', SHAPES[name]))
}
const theme = async (name: 'light' | 'dark'): Promise<void> => {
  await click(`[data-setting=theme] [data-value=${name}]`)
  await until(name, () => js('return document.documentElement.dataset.theme === arguments[0]', name))
}

const editSpark = (): Promise<void> => js(`${tile('Gamma')}.querySelector('.EditSpark').click()`)
const editView = (): Promise<void> => click('#viewFilter')

// What differs with the subtle accent: what's chosen, marked and primary, light and dark.
async function subtle(): Promise<void> {
  for (const each of ['light', 'dark'] as const) {
    await theme(each)
    await click('[data-setting=accent] [data-value=subtle]')
    await until('subtle', () => js("return document.documentElement.dataset.accent === 'subtle'"))
    for (const color of ['firedial', 'violet', 'forest']) {
      await click(`.Swatch[data-value=${color}]`)
      await until(color, () => js('return document.documentElement.dataset.color === arguments[0]', color))
      await show('news')
      await look(`subtle, ${color}, ${each}, settings`)
      await dialog(`subtle, ${color}, ${each}, Edit spark`, editSpark)
    }
    await dialog(`subtle, ${each}, Edit view`, editView)
    await click('[data-setting=labels] [data-value=solid]')
    await until('solid', () => js("return document.documentElement.dataset.labelColor === 'solid'"))
    await js(`${tile('Alpha')}.click()`)
    await look(`subtle, ${each}, marked, solid labels`)
    await press(Key.ESCAPE)
    await search('+news', '-wiki', 'a')
    await look(`subtle, ${each}, search with chips`)
    await show('All')
    await edit()
    await menu(`subtle, ${each}, menu of a spark`, tile('Alpha'))
    await edit()
    await click('[data-setting=labels] [data-value=colorful]')
  }
  await click('[data-setting=accent] [data-value=bold]')
  await click('.Swatch[data-value=firedial]')
  await until('bold', () => js("return document.documentElement.dataset.accent === 'bold'"))
}

let isDone = false

test('every screen is walked through', async () => {
  const long = 'A spark with a name far too long for any tile, row or dialog it may ever be shown in'
  await seed({
    views: ['news', 'Mine', 'a view with a name much too long for the sidebar'],
    labels: ['idle'],
    sparks: [
      ...SPARKS,
      ['Many', 'many', ...Array.from({ length: 20 }, (_, index) => `topic ${index + 1}`)],
      [long, `${base}/${'long/'.repeat(30)}`, 'a label with a name much too long for any chip', 'news']
    ],
    previews: true,
    prefs: { theme: 'light' }
  })
  // or things are looked at while they fade or move
  await js(`const still = new CSSStyleSheet()
    still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important }')
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still]`)

  await switchTo('Views')
  for (const name of ['All', 'news', 'Mine', 'Duplicates', 'Empty', 'Offline', 'Unlabeled']) {
    await show(name)
    await both(name)
  }
  await switchTo('Labels')
  for (const name of ['web', 'idle', 'All']) {
    await show(name)
    await both(`Labels, ${name}`)
  }

  await search('+news', '-wiki', 'a')
  await both('search with chips')
  await driver.findElement(By.css('#search')).click()
  await press('we')
  await until('suggestions', () => visible('#suggest'))
  await look('search, typing')
  await show('All')
  await search('nothing like this')
  await both('search without a hit')
  await show('All')
  await driver.findElement(By.css('#search')).click()
  await press('+we')
  await until('suggestions', () => visible('#suggest'))
  await look('search, typing a label')
  await press(Key.ESCAPE, Key.ESCAPE)
  await switchTo('Views')
  await show('All')

  await dialog('About', () => click('[data-action=about]'))
  await edit()
  await dialog('Edit spark', editSpark)
  await dialog('Edit spark of many labels', () => js(`${tile('Many')}.querySelector('.EditSpark').click()`))
  await dialog('Edit labels', async () => {
    await js(`${tile('Gamma')}.click(); ${tile('Beta')}.click()`)
    await click('#labelBulk')
  })
  await press(Key.ESCAPE)
  await look('Edit, after the labels')
  await dialog('question: reset settings', () => click('[data-action=ask-reset-settings]'))
  await dialog('question: delete everything', () => click('[data-action=ask-delete-everything]'))
  await show('news')
  await dialog('Edit view', editView)
  await dialog('question: delete view', async () => {
    await open('news', Key.CONTROL)
    await press(Key.DELETE)
  })
  await press(Key.ESCAPE)
  await menu('menu of a spark, Edit', tile('Alpha'))
  await edit()
  await menu('menu of a spark', tile('Alpha'))
  await menu('menu of a view', "document.querySelector('#rows .Row:not(.Row--fixed)')")
  await show('Unlabeled')
  await dialog('Add labels', () => click('#viewFilter'))

  await show('All')
  await edit()
  for (const name of ['Bar', 'Line', 'Panel', 'Rectangle', 'Square']) {
    await layout(name)
    await edit()
    await both(`layout ${name}`)
    await edit()
  }

  await subtle()

  await theme('dark')
  await edit()
  await both('dark, All')
  await search('+news', '-wiki', 'a')
  await look('dark, search with chips')
  await show('news')
  await edit()
  await look('dark, settings')
  await dialog('dark, Edit spark', editSpark)
  await dialog('dark, Edit view', editView)
  await theme('light')
  await edit()

  await driver.manage().window().setRect({ width: 640, height: 900 })
  await until('the slim page', () => js("return getComputedStyle(document.querySelector('#viewPick')).display !== 'none'"))
  await look('narrow window')
  await click('#viewPick .Dropdown__button')
  await look('narrow window, the list of views')
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  isDone = true
})

// Set, and on the page: it's stored first.
async function setting(name: 'labels' | 'titles', value: string, on: string): Promise<void> {
  await click(`[data-setting=${name}] [data-value=${value}]`)
  await until(`${name} ${value}`, () => js('return document.documentElement.dataset[arguments[0]] === arguments[1]', name, on))
}

// The sizes of the sparks and the + tile, by shape, Names, Labels and mode: each one size only.
async function sizes(mode: string, seen: Map<string, string>): Promise<void> {
  for (const name of Object.keys(SHAPES)) {
    await layout(name)
    for (const names of ['on', 'off'])
      for (const labels of ['colorful', 'hide']) {
        // a bar and a line never hide both
        if (names === 'off' && labels === 'hide' && (name === 'Bar' || name === 'Line')) continue
        await setting('labels', labels, labels === 'hide' ? 'off' : 'on')
        await setting('titles', names, names)
        await drawn()
        const found = await js<string[]>(
          "return [...new Set([...document.querySelectorAll('#sparks .Spark')].map((each) => each.getBoundingClientRect()).map((box) => `${Math.round(box.width)}x${Math.round(box.height)}`))]"
        )
        const state = `${name}, names ${names}, labels ${labels}, ${mode}`
        assert.equal(found.length, 1, `${state}: ${found.join(' ')}`)
        const [size = ''] = found
        assert.equal(size, seen.get(state) ?? size, `${state}: without any label as high as with`)
        seen.set(state, size)
        await setting('titles', 'on', 'on')
      }
  }
}

test('all sparks of a page have one size, whatever their names and labels are', async () => {
  const long = 'A spark with a name far too long for any tile or row it may ever be shown in, and then some'
  const many = Array.from({ length: 20 }, (_, index) => `topic ${index + 1}`)
  const seen = new Map<string, string>()
  for (const labelled of [true, false]) {
    // four to a row: the second has no label, the + stands in the third
    const sparks: [string, string, ...string[]][] = [
      ['', 'none', 'web'],
      [long, 'long'],
      ['Many', 'many', ...many],
      ['One', 'one', 'news'],
      ['', 'bare'],
      [long, 'longer'],
      ['Six', 'six'],
      ['Seven', 'seven'],
      ['Eight', 'eight']
    ]
    await seed({
      sparks: sparks.map(([title, path, ...labels]) => [title, path, ...(labelled ? labels : [])]),
      labels: ['idle'], // Labels can be hidden only where there are some
      previews: true,
      prefs: { columns: 4 }
    })
    await sizes('outside Edit', seen)
    await edit()
    await sizes('Edit', seen)
    await edit()
    await driver.manage().window().setRect({ width: 640, height: 900 })
    await until('the slim page', () => js("return getComputedStyle(document.querySelector('#viewPick')).display !== 'none'"))
    await sizes('narrow window', seen)
    await driver.manage().window().setRect({ width: 1400, height: 900 })
  }
})

test('beside the search there is room for every button, and its hint is never cut off', async () => {
  await seed({ sparks: SPARKS })
  const widths: string[] = []
  for (const width of [1400, 1121, 1100, 1000, 840, 830, 720]) {
    await driver.manage().window().setRect({ width, height: 900 })
    await until(`${width} wide`, () => js('return innerWidth === arguments[0]', width))
    for (const name of ['Duplicates', 'Empty', 'Offline', 'Unlabeled']) {
      await open(name)
      await drawn()
      const [left, button, isCut, hint, room] = await js<[number, number, boolean, number, number]>(`
        const [field, button, words] = ['#search', '#viewFilter', '#viewFilter span'].map((each) => document.querySelector(each))
        const pen = document.createElement('canvas').getContext('2d')
        pen.font = getComputedStyle(field).font
        return [button.getBoundingClientRect().left, button.getBoundingClientRect().width, words.scrollWidth > words.clientWidth,
          pen.measureText(field.placeholder).width, field.clientWidth]`)
      assert.ok(!isCut, `${name} at ${width}: the button's words are cut off`)
      assert.ok(hint <= room, `${name} at ${width}: the hint needs ${hint} and has ${room}`)
      widths.push(`${width}: ${left} ${button}`)
    }
  }
  assert.equal(new Set(widths).size, 7, `one place and size at each width: ${[...new Set(widths)].join(', ')}`)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
})

test('a button shows that it is pressed, and nothing moves', async () => {
  await seed({ sparks: SPARKS })
  await edit()
  const seen = (selector: string): Promise<[string, string]> =>
    js(
      `const button = document.querySelector(arguments[0]), { x, y, width, height } = button.getBoundingClientRect()
      return [getComputedStyle(button.querySelector('i') ?? button).backgroundImage, [x, y, width, height].join()]`,
      selector
    )
  for (const selector of [
    '[data-sync="start"]',
    '[data-action="export"]',
    '#editToggle',
    '#trash',
    '[data-setting="theme"] [aria-pressed="true"]',
    '[data-setting="theme"] [aria-pressed="false"]',
    '.Side [aria-pressed="false"]',
    '.Swatch'
  ]) {
    const button = await driver.findElement(By.css(selector))
    await js('arguments[0].scrollIntoView({ block: "nearest" })', button)
    await driver.actions().move({ origin: button }).perform()
    const [before, place] = await seen(selector)
    await driver.actions().press().perform()
    const [pressed, placeThen] = await seen(selector)
    // let go elsewhere: no click
    await driver
      .actions()
      .move({ origin: await driver.findElement(By.css('.Rail .Logo')) })
      .release()
      .perform()
    assert.equal(before, 'none', selector)
    assert.match(pressed, /gradient/, selector)
    assert.equal(placeThen, place, `${selector} stays where it is`)
    assert.equal((await seen(selector))[0], 'none', `${selector}, let go`)
  }
  await edit()
})

for (const [law, said] of Object.entries(LAWS))
  test(`on every screen ${said}`, () => {
    assert.ok(isDone, `only ${walked.length} screens seen, the last: ${walked.at(-1)}`)
    const found = [...broken.entries()].find(([each]) => each === law)?.[1] ?? new Set()
    assert.equal(found.size, 0, `${law}, ${found.size}x:\n${[...found].slice(0, 40).join('\n')}`)
  })
