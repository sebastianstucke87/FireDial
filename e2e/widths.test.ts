// The layout holds at every window width: each page and dialog, normal and in Edit, is looked at on
// both sides of each breakpoint of the CSS. A failure says width, state, element and the numbers.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { base, click, driver, edit, js, open, openView, press, row, seed, SPARKS, switchTo, tile, until, visible } from './seeded.ts'

const LAWS = {
  cut: 'no text is cut off without an ellipsis, and no control is partly outside the window, its box or its dialog',
  overlap: 'nothing lies over something else',
  sideways: 'nothing scrolls sideways',
  search: 'the search is as wide as its hint at least, and stands in the column of the sparks, with the selector if there is one'
} as const
type Law = keyof typeof LAWS

// Both sides of 700, 860, 1000 and 1480 of the media queries, and between them the content's
// 600, 880 and 1000 (the window less the sidebar, and less the settings in Edit), and the ends.
const WIDTHS = [500, 700, 701, 860, 861, 1000, 1001, 1120, 1121, 1400, 1480, 1481, 2000]
const WIDE = 1400
const HINT = 'Search or enter URL'

interface Seen {
  broken: [law: Law, what: string][]
}

// Runs in the page.
const LOOK = `
  const [hint] = arguments
  const seen = { broken: [] }
  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const shown = (node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length > 0
  const name = (node) => {
    const classes = (node.getAttribute('class') ?? '').trim().split(/\\s+/).filter(Boolean).join('.')
    const said = (node.getAttribute('aria-label') || node.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30)
    return node.localName + (node.id ? '#' + node.id : '') + (classes ? '.' + classes : '') + (said ? ' "' + said + '"' : '')
  }
  const fail = (law, what) => seen.broken.push([law, what])
  const at = (box) => 'x ' + Math.round(box.left) + '..' + Math.round(box.right) + ', y ' + Math.round(box.top) + '..' + Math.round(box.bottom)
  const dialog = document.querySelector('dialog[open]')
  // what's under an open dialog can't be used or read: only the dialog counts then
  const root = dialog ?? document.body
  const styles = new Map()
  const style = (node) => styles.get(node) ?? styles.set(node, getComputedStyle(node)).get(node)

  const sticksOut = (node) => {
    const edge = node.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(node)
    return [...range.getClientRects()].some((box) => box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1))
  }

  for (const node of all('*', root)) {
    if (node.closest('svg') || node.matches('input, textarea, option') || node.clientWidth <= 1 || !shown(node)) continue
    if (!(node.matches('button') || [...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent.trim()))) continue
    // only what sticks out of the box is cut or lies outside: into the padding is fine
    if (node.scrollWidth > node.clientWidth + 1 && style(node).textOverflow !== 'ellipsis' && sticksOut(node))
      fail('cut', name(node) + ': ' + node.scrollWidth + ' px of text in ' + node.clientWidth)
  }

  for (const node of [document.scrollingElement, ...all('*', root).filter(shown)]) {
    const scrolls = node === document.scrollingElement || ['auto', 'scroll'].includes(style(node).overflowX)
    // the search's chips scroll in their field, which keeps its size
    if (scrolls && !node.matches('input, #searchChips') && node.scrollWidth > node.clientWidth + 1)
      fail('sideways', name(node) + ': ' + node.scrollWidth + ' px in ' + node.clientWidth)
  }

  // The part of a box that's on screen: what a scrolling or clipping box around it leaves of it.
  const clipped = (box, from) => {
    let { left, right, top, bottom } = box
    for (let node = from; node && node !== document.documentElement; node = node.parentElement) {
      const { overflowX, overflowY, position } = style(node)
      const around = node.getBoundingClientRect()
      if (overflowX !== 'visible') [left, right] = [Math.max(left, around.left), Math.min(right, around.right)]
      if (overflowY !== 'visible') [top, bottom] = [Math.max(top, around.top), Math.min(bottom, around.bottom)]
      if (position === 'fixed') break
    }
    return { left, right, top, bottom }
  }

  const CONTROLS = 'button, a[href], input:not([type=hidden], [type=file]), progress, output, [role=button], [role=option], [role=menuitem], [role=separator][tabindex], .Spark, .Row'
  const controls = all(CONTROLS, root).filter(shown)
  // the settings panel may lie over the page, and then nothing may be under it
  const panels = all('.Options', root).filter(shown)

  const bounds = dialog?.getBoundingClientRect()
  if (bounds && (bounds.left < -1 || bounds.right > innerWidth + 1 || bounds.top < -1 || bounds.bottom > innerHeight + 1))
    fail('cut', name(dialog).split(' ')[0] + ' is partly outside the window: ' + at(bounds))
  for (const node of controls) {
    // the search's chips scroll in their field
    if (node.closest('#searchChips')) continue
    const box = node.getBoundingClientRect()
    if (box.left < -1 || box.right > innerWidth + 1) fail('cut', name(node) + ' is partly outside the window: ' + at(box))
    if (bounds && (box.left < bounds.left - 1 || box.right > bounds.right + 1))
      fail('cut', name(node) + ' is partly outside its dialog (' + at(bounds) + '): ' + at(box))
    for (let around = node.parentElement; around && around !== document.body; around = around.parentElement) {
      if (!['hidden', 'clip'].includes(style(around).overflowX)) continue
      const edge = around.getBoundingClientRect()
      // wholly outside is put away, not cut
      if (box.right > edge.left && box.left < edge.right && (box.left < edge.left - 1 || box.right > edge.right + 1))
        fail('cut', name(node) + ' is cut by ' + name(around).split(' ')[0] + ' (' + at(edge) + '): ' + at(box))
    }
  }

  // every control, and every text by where its letters are
  const things = [...controls, ...panels].map((node) => ({ node, box: clipped(node.getBoundingClientRect(), node.parentElement) }))
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const node = text.parentElement
    if (!text.textContent.trim() || node.closest('svg, option') || !shown(node)) continue
    const range = document.createRange()
    range.selectNodeContents(text)
    for (const box of range.getClientRects()) things.push({ node, box: clipped(box, node), isText: true })
  }
  const drawn = things.filter(({ box }) => box.right - box.left > 1 && box.bottom - box.top > 1)

  // What floats over the page on purpose.
  const FLOATING = [
    '.ContextMenu', // an open menu
    '.Suggest', // the suggestions, open over the page
    '#firedial-toasts', // notifications, for a moment
    '.Cards' // work going on, until it's done
  ].join()
  // What stays while something scrolls below it: the list can be scrolled clear of it.
  const STICKY = [
    ['.Bars', '.Main'], // the bars at the bottom: the sparks scroll under them, and end clear of them
    ['.Modal__actions', '.Sections'], // a dialog's buttons stay, its sections scroll
    ['.Modal__head', '.Sections'], // as does its title
    ['.Side', '#rows'] // the switch between views and labels stays, its list scrolls under it
  ]
  const passes = (one, other) => STICKY.some(([stays, scrolls]) => one.closest(stays) && other.closest(scrolls))
  for (let i = 0; i < drawn.length; i++)
    for (let j = i + 1; j < drawn.length; j++) {
      const [one, other] = [drawn[i], drawn[j]]
      const width = Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left)
      const height = Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top)
      if (width <= 1 || height <= 1) continue
      if (one.node.contains(other.node) || other.node.contains(one.node)) continue
      if (one.node.closest(FLOATING) || other.node.closest(FLOATING)) continue
      if (passes(one.node, other.node) || passes(other.node, one.node)) continue
      // the Edit button keeps its corner, in the head of the settings panel once that's open
      const isDone = (a, b) => a.node.closest('#editToggle') && b.node.matches('.Options')
      if (isDone(one, other) || isDone(other, one)) continue
      const told = ({ node, box, isText }) => (isText ? 'text of ' : '') + name(node) + ' (' + at(box) + ')'
      fail('overlap', told(one) + ' and ' + told(other) + ': ' + Math.round(width) + 'x' + Math.round(height) + ' px')
    }

  const field = document.querySelector('.Search')
  if (!dialog && shown(field)) {
    const input = document.querySelector('#search')
    const pen = document.createElement('canvas').getContext('2d')
    pen.font = getComputedStyle(input).font
    // in a narrow window the hint is the short one; with chips in the field there's none
    const needed = Math.ceil(pen.measureText(input.placeholder || (innerWidth > 700 ? hint : 'Search')).width)
    const room = field.getBoundingClientRect().width
    // Hardly any room, only in Edit beside the settings: the field is its icon alone, without a hint
    const isBare = getComputedStyle(input, '::placeholder').color === 'rgba(0, 0, 0, 0)' && document.body.classList.contains('editing') && innerWidth < 861
    if (!isBare && room < needed) fail('search', 'the field is ' + Math.round(room) + ' px wide, its hint ' + needed)
    if (!isBare && input.placeholder && input.clientWidth < needed) fail('search', 'the input is ' + input.clientWidth + ' px wide, its hint ' + needed)

    // It begins where the sparks' column begins. With room for a middle (880 px of content, or its
    // full 600 px) it may stand in the middle over them, give or take half the room kept for Edit.
    // In Edit, beside Edit view and the sort, the three are in the middle together: not looked at.
    const beside = document.body.classList.contains('editing') && document.querySelector('.TopEnd').getBoundingClientRect().top < field.getBoundingClientRect().bottom
    const main = document.querySelector('.Main')
    const edge = main.getBoundingClientRect()
    const left = edge.left + parseFloat(getComputedStyle(main).paddingLeft)
    const right = edge.right - parseFloat(getComputedStyle(main).paddingRight)
    // in a narrow window the selector stands before it, and the two take the column together
    const pick = document.querySelector('#viewPick')
    const { left: start, width } = shown(pick)
      ? { left: pick.getBoundingClientRect().left, width: field.getBoundingClientRect().right - pick.getBoundingClientRect().left }
      : field.getBoundingClientRect()
    const off = start + width / 2 - (left + right) / 2
    const hasMiddle = document.querySelector('.Content').clientWidth >= 880 || width >= 599
    if (!beside && Math.abs(start - left) > 1 && !(hasMiddle && Math.abs(off) <= 61))
      fail('search', 'it begins at ' + Math.round(start) + ', the sparks at ' + Math.round(left) + ', and its middle is ' + Math.round(off) + ' px off theirs')
  }
  return seen`

const broken = new Map<string, Map<string, string[]>>() // by law and by what's wrong: where
const walked: string[] = []

function note(law: Law, where: string, what: string): void {
  const found = broken.get(law) ?? new Map<string, string[]>()
  broken.set(law, found.set(what, [...(found.get(what) ?? []), where]))
}

// The page has drawn what the last step changed.
const drawn = (): Promise<void> =>
  driver.executeAsyncScript('const done = arguments[0]; document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => done())))')

async function resize(width: number): Promise<void> {
  await driver.manage().window().setRect({ width, height: 900 })
  await until(`${width} wide`, () => js('return innerWidth === arguments[0]', width))
  await drawn()
}

async function look(state: string, widths: number[]): Promise<void> {
  for (const width of widths) {
    await resize(width)
    const seen = await js<Seen>(LOOK, HINT)
    const where = `${state} at ${width}`
    for (const [law, what] of seen.broken) note(law, where, what)
    walked.push(where)
  }
  await resize(WIDE)
}

// In a narrow window there's no Edit.
const EDITABLE = WIDTHS.filter((width) => width > 700)

async function both(state: string): Promise<void> {
  await look(state, WIDTHS)
  await edit()
  await look(`${state}, Edit`, EDITABLE)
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
  await js('document.activeElement.blur()') // or the suggestions lie over the page
}

// A dialog is opened in the usual window, which is then made narrower and wider.
async function dialog(state: string, start: () => Promise<unknown>): Promise<void> {
  await start()
  await until(`the dialog ${state}`, () => visible('dialog[open]'))
  await look(state, WIDTHS)
  await click('dialog[open] .Modal__close')
  await until('no dialog', async () => !(await visible('dialog[open]')))
}

// Making the window narrow leaves Edit.
const editing = async (): Promise<void> => {
  if (!(await js('return document.body.classList.contains("editing")'))) await edit()
  await until('Edit', () => js('return document.body.classList.contains("editing")'))
}

let isDone = false

test('every page and dialog is looked at, at every width', async () => {
  const long = 'A spark with a name far too long for any tile, row or dialog it may ever be shown in'
  const longView = 'a view with a name much too long for the sidebar'
  await seed({
    views: ['news', 'Mine', longView],
    labels: ['idle'],
    sparks: [
      ...SPARKS,
      ['Many', 'many', ...Array.from({ length: 20 }, (_, index) => `topic ${index + 1}`)],
      [long, `${base}/${'long/'.repeat(30)}`, 'a label with a name much too long for any chip', 'news'],
      ['Gone', 'gone', 'web'],
      ['', 'bare']
    ],
    checks: { [`${base}/gone`]: { at: 0, offline: true } },
    previews: true,
    prefs: { theme: 'light' }
  })
  // or things are looked at while they fade or move
  await js(`const still = new CSSStyleSheet()
    still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important }')
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still]`)

  for (const name of ['All', 'news', longView, 'Duplicates', 'Empty', 'Offline', 'Unlabeled']) {
    await show(name)
    await both(name)
  }
  await switchTo('Labels')
  await show('web')
  await both('Labels, web')
  await switchTo('Views')
  await show('All')
  await search('+news', '-wiki', 'a')
  await both('search with chips')
  await show('All')
  await search('nothing like this')
  await both('search without a hit')
  await show('All')

  await dialog('About', () => click('[data-action=about]'))
  await editing()
  await dialog('About, Edit', () => click('[data-action=about]'))
  await editing()
  await dialog('Edit spark', () => js(`${tile('Many')}.querySelector('.EditSpark').click()`))
  await editing()
  await dialog('Edit labels', async () => {
    await js(`${tile('Gamma')}.click(); ${tile('Beta')}.click()`)
    await click('#labelBulk')
  })
  await press(Key.ESCAPE)
  await editing()
  await dialog('question: reset settings', () => click('[data-action=ask-reset-settings]'))
  await editing()
  await dialog('question: delete everything', () => click('[data-action=ask-delete-everything]'))
  await editing()
  await show(longView)
  await dialog('Edit view', () => click('#viewFilter'))
  await editing()
  await dialog('question: delete view', async () => {
    await open(longView, Key.CONTROL)
    await press(Key.DELETE)
  })
  await press(Key.ESCAPE)
  await editing()
  await edit()
  await show('Unlabeled')
  await dialog('Add labels', () => click('#viewFilter'))
  isDone = true
})

for (const [law, said] of Object.entries(LAWS))
  test(`at every width ${said}`, () => {
    assert.ok(isDone, `only ${walked.length} looks, the last: ${walked.at(-1)}`)
    const found = [...(broken.get(law) ?? [])].map(([what, where]) => `${what}\n    in ${where.length}: ${where.slice(0, 6).join('; ')}`)
    assert.equal(found.length, 0, `${law}, ${found.length}x:\n${found.slice(0, 30).join('\n')}`)
  })
