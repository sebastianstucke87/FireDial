// Every picture of FireDial in the README and the stores, made anew from the build: nothing is edited by hand.
// Run after npm run build: node scripts/screenshots.ts [name...], names: views search explain tidy edit promo.
// - Five screenshots, 2560x1600 (1280x800 at 2x), for the README into browsers/shared/screenshots/. views, search and
//   edit are the page with the examples, each one feature in a theme, color and shape of its own; explain and tidy are
//   composed of pieces of it.
// - What each store takes, all of it, into browsers/<browser>/store/: the screenshots, numbered in the order to upload
//   them (Chrome and Edge only take 1280x800), and for Chrome and Edge the promo tiles, 440x280 and 1400x560.
// Each starts in a browser of its own, so none depends on another. The sites' icons are in screenshot-icons.json, as
// they were when fetched: take one out to fetch it anew. OUT=folder puts everything there instead of
// browsers/, to look at it first.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { By, Key } from 'selenium-webdriver'
import * as z from 'zod/mini'

import { restore } from '../e2e/checks.ts'
import { startChromium, until } from '../e2e/chromium.ts'
import { loadIcons } from '../src/favicons.ts'

const only = process.argv.slice(2)
const wants = (name: string): boolean => !only.length || only.includes(name)
const out = process.env['OUT'] ?? 'browsers'
const ORDER = ['views', 'search', 'explain', 'edit', 'tidy'] // of the screenshots in the stores
const ICONS = 'scripts/screenshot-icons.json'
for (const folder of ['shared', 'chrome/store', 'edge/store', 'firefox/store']) mkdirSync(`${out}/${folder}/screenshots`, { recursive: true })

let driver: Awaited<ReturnType<typeof startChromium>>['driver']
const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
const click = (selector: string): Promise<unknown> => js('document.querySelector(arguments[0]).click()', selector)
const keys = (...typed: string[]): Promise<void> =>
  driver
    .actions()
    .sendKeys(...typed)
    .perform()
const see = (what: string, code: string, ...args: unknown[]): Promise<unknown> => until(driver, what, () => js<boolean>(code, ...args))
const viewport = (width: number, height: number, scale: number): Promise<void> =>
  driver.sendDevToolsCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })

const isEditing = (): Promise<boolean> => js("return document.body.classList.contains('editing')")
async function edit(on: boolean): Promise<void> {
  if (on !== (await isEditing())) await click('#editToggle')
}
// for code that runs in the page: the entry of the sidebar called so
const ROW = "const row = (name) => [...document.querySelectorAll('.Rail .Row')].find((each) => each.querySelector('.Name').textContent === name)"
const open = (name: string): Promise<unknown> => js(`${ROW}; row(arguments[0]).click()`, name)

// These sparks a second time, each at another page of its site: as bookmarks in FireDial's folder.
async function twice(names: string[]): Promise<void> {
  await driver.executeAsyncScript(
    `const [names, done] = arguments
    ;(async () => {
      const { sparks } = await chrome.storage.local.get('sparks')
      const [folder] = (await chrome.bookmarks.search({ title: 'FireDial' })).filter((node) => !node.url)
      for (const name of names) {
        const { url } = sparks.find((spark) => spark.title === name)
        await chrome.bookmarks.create({ parentId: folder.id, title: name, url: url + 'about' })
      }
      done()
    })()`,
    names
  )
  await see('the duplicates', `${ROW}; return row('Duplicates').querySelector('small').textContent === arguments[0]`, String(names.length))
}

interface Look {
  theme: 'light' | 'dark'
  color: string // one of the settings' colors, or #rrggbb for the custom one
  shape: string
  labels: 'hide' | 'monochrome' | 'solid' | 'colorful'
  previews: 'shot' | 'icon'
  columns: number
}
async function look({ theme, color, shape, labels, previews, columns }: Look): Promise<void> {
  await edit(true)
  const isCustom = color.startsWith('#')
  for (const [setting, value] of Object.entries({ theme, color: isCustom ? 'custom' : color, labels, previews }))
    await click(`[data-setting="${setting}"] [data-value="${value}"]`)
  if (isCustom)
    await js(
      "const input = document.querySelector('#customColor'); input.value = arguments[0]; for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }))",
      color
    )
  await js("[...document.querySelectorAll('#layoutPick .Dropdown__option')].find((each) => each.textContent === arguments[0]).click()", shape)
  await see('room for the columns', `return document.querySelector('#columns').max >= ${columns}`) // the range's end follows the shape
  await js(
    "const range = document.querySelector('#columns'); range.value = arguments[0]; for (const type of ['input', 'change']) range.dispatchEvent(new Event(type, { bubbles: true }))",
    columns
  )
  await stored('columns', columns)
}

// The page stores one change after the other: this setting stored, all before it are as well.
const stored = (pref: string, value: unknown): Promise<unknown> =>
  see(`${pref} stored`, 'const [pref, value] = arguments; return chrome.storage.local.get("prefs").then(({ prefs }) => prefs?.[pref] === value)', pref, value)

// The counts and the built-in views in the sidebar.
async function extras(value: 'on' | 'off'): Promise<void> {
  for (const setting of ['counts', 'all', 'show-duplicates', 'show-empty', 'show-offline', 'show-unlabeled'])
    await click(`[data-setting="${setting}"] [data-value="${value}"]`)
  await stored('showUnlabeled', value === 'on')
}

const capture = async (...files: string[]): Promise<void> => {
  // The first-visit nudge (a chevron) would sit on what it points at, a notification on the sparks.
  await js(`document.querySelectorAll('.ScrollEdge--fresh').forEach((edge) => edge.classList.remove('ScrollEdge--fresh'))
    document.querySelector('#firedial-toasts')?.remove()`)
  await driver.sleep(1200)
  const picture = await driver.takeScreenshot()
  for (const file of files) writeFileSync(`${out}/${file}`, picture, 'base64')
}

async function save(name: string): Promise<void> {
  const numbered = `store/screenshots/${ORDER.indexOf(name) + 1}-${name}.png`
  await capture(`shared/screenshots/${name}.png`, `firefox/${numbered}`)
  await viewport(1280, 800, 1)
  await capture(`chrome/${numbered}`, `edge/${numbered}`)
  await viewport(1280, 800, 2)
  console.log(name)
}

// The site icons, fetched here (a fresh profile has none cached, nor site access), as the page keeps them: PNGs of 96 px
// at most. A site without one has '', and shows its letter.
async function siteIcons(): Promise<void> {
  const urls = await js<string[]>("return chrome.storage.local.get('sparks').then(({ sparks }) => sparks.map((spark) => spark.url))")
  const origins = [...new Set(urls.flatMap((url) => (/^https?:/.test(url) ? [new URL(url).origin] : [])))]
  const icons = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(ICONS, 'utf8')))
  const missing = origins.filter((origin) => !(origin in icons))
  if (missing.length) {
    const found = await loadIcons(missing, async (response) => {
      const type = response.headers.get('content-type')?.split(';')[0] ?? ''
      return type.startsWith('image/') ? `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}` : null
    })
    for (const origin of missing) icons[origin] = await png(found.get(origin) ?? '')
    writeFileSync(ICONS, `${JSON.stringify(Object.fromEntries(Object.entries(icons).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`)
    console.log(`fetched: ${missing.join(', ')}`)
  }
  await driver.executeAsyncScript(
    `const [icons, done] = arguments
    chrome.storage.local.set(Object.fromEntries(Object.entries(icons).map(([origin, src]) => ['icon:' + origin, { src, at: Date.now() }]))).then(() => done())`,
    icons
  )
}
function png(src: string): Promise<string> {
  return driver.executeAsyncScript(
    `const [src, done] = arguments
    const img = new Image()
    img.src = src
    img.decode().then(() => {
      const [width, height] = [img.naturalWidth || 96, img.naturalHeight || 96]
      const scale = Math.min(1, 96 / Math.max(width, height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      done(canvas.toDataURL('image/png'))
    }).catch(() => done(''))`,
    src
  )
}

// Each has FireDial with the examples to itself.
const scenes: Record<string, () => Promise<void>> = {
  // FireDial at its plainest: views and previews, no counts, no built-in views.
  async views() {
    await look({ theme: 'light', color: 'firedial', shape: 'Rectangle', labels: 'hide', previews: 'shot', columns: 5 })
    await open('Open Web')
    await extras('off')
    await edit(false)
    await driver.navigate().refresh() // forgets what there is to undo, whose box would lie on the sparks
    await see('the images', "return document.querySelectorAll('#sparks .Spark[data-id] .Thumb img').length > 0")
    await open('Open Web')
    await js('document.activeElement?.blur()')
    await save('views')
  },

  // What's typed finds sparks, views and labels at once.
  async search() {
    await look({ theme: 'dark', color: '#a3e635', shape: 'Panel', labels: 'monochrome', previews: 'shot', columns: 4 })
    await open('All')
    await edit(false)
    await driver.findElement(By.css('#search')).click()
    await keys('environment')
    await see('what is found', "return document.querySelectorAll('#sparks .GroupHead').length > 1")
    await keys(Key.ESCAPE) // closes what's suggested, which lies on the first sparks
    await save('search')
  },
  explain,
  tidy,

  // Sparks marked, what can be done with them, and the settings.
  async edit() {
    await look({ theme: 'dark', color: '#22d3ee', shape: 'Rectangle', labels: 'hide', previews: 'icon', columns: 5 })
    await click('[data-setting="color"] [data-value="custom"]') // closes the picker
    await twice(['Debian', 'GIMP', 'KDE', 'Linux Mint', 'Mastodon', 'OpenStreetMap', 'Wikipedia', 'Wiktionary'])
    await open('Duplicates')
    for (const name of ['KDE', 'Mastodon'])
      await js(
        "for (const each of document.querySelectorAll('#sparks .Spark[data-id]')) if (each.querySelector('.Title').textContent === arguments[0]) each.click()",
        name
      )
    await js(`for (let box = document.querySelector('[data-setting="theme"]'); box; box = box.parentElement) box.scrollTop = 0`)
    await js('document.activeElement?.blur()')
    await save('edit')
  },
  promo: promoTile
}

type Box = [x: number, y: number, width: number, height: number]
const box = '(({ x, y, width, height }) => [x, y, width, height])'
const TALL = 1000 // the page the pieces are cut from
const WIDE = 350 // each piece in the picture
const PAD = 12 // of the sidebar's card
const COLOR = process.env['COLOR'] ?? 'firedial'

// How it works, in three steps: bookmarks of all kinds with their labels, one label picked and one left out, the
// bookmarks that fit. Only these two labels and 2D are in color, which FireDial itself doesn't do.
const [SHOWN, HIDDEN, VIEW] = ['Game', '3D', 'Online 2D Games']
const COLORS = { [SHOWN]: ['var(--accent)', 'var(--on-accent)'], '2D': ['var(--accent)', 'var(--on-accent)'], [HIDDEN]: ['#18181b', '#fff'] }
const BOOKMARKS: [title: string, url: string, ...labels: string[]][] = [
  ['GIMP', 'https://www.gimp.org/', '2D', 'Art'],
  ['LibreOffice', 'https://www.libreoffice.org/', 'Office'],
  ['Xonotic', 'https://xonotic.org/', HIDDEN, SHOWN],
  ['Hedgewars', 'https://www.hedgewars.org/', '2D', SHOWN],
  ['Audacity', 'https://www.audacityteam.org/', 'Music'],
  ['SuperTux', 'https://www.supertux.org/', SHOWN]
]
async function explain(): Promise<void> {
  await viewport(1280, TALL, 2)
  const all = { include: [], exclude: [], words: [], order: [] }
  await restore(driver, (what, isIt) => until(driver, what, isIt), {
    prefs: { groupWidth: 358 }, // the sidebar as wide as a spark
    views: ['Art', 'Music', VIEW].map((title, id) => ({
      id: id + 10,
      kind: 'normal',
      title,
      rule: { ...all, all: true, strict: true, ...(title === VIEW ? { include: [SHOWN], exclude: [HIDDEN] } : { include: [title] }) }
    })),
    sparks: BOOKMARKS.map(([title, url, ...labels], id) => ({ id, title, url, labels }))
  })
  await siteIcons()
  await driver.navigate().refresh()
  await see('the page', "return document.querySelector('.Rail .Row--active') !== null")
  await look({ theme: 'light', color: COLOR, shape: 'Panel', labels: 'monochrome', previews: 'icon', columns: 3 })
  await click('[data-setting="counts"] [data-value="off"]')
  await open(VIEW)
  await viewport(1280, 800, 2) // the filter's box as low as its labels
  await click('#viewFilter')
  await see('its filter', "return document.querySelector('#viewModal').open")
  const picture = async (): Promise<string> => {
    await js(
      `document.activeElement?.blur()
      for (const chip of document.querySelectorAll('.Chip')) {
        const [fill, text] = arguments[0][chip.textContent.trim()] ?? []
        if (!fill) continue
        chip.style.setProperty('--chip-bg', fill)
        chip.style.setProperty('--chip-text', text)
      }`,
      COLORS
    )
    await js("for (const count of document.querySelectorAll('.PickRow small')) count.textContent = ''")
    await driver.sleep(700)
    return `data:image/png;base64,${await driver.takeScreenshot()}`
  }
  const boxes = (): Promise<Record<string, Box>> =>
    js(
      `return Object.fromEntries([...document.querySelectorAll('#sparks .Spark[data-id]')].map((each) => [each.querySelector('.Title').textContent, ${box}(each.getBoundingClientRect())]))`
    )
  const dialog = { image: await picture(), box: await js<Box>(`return ${box}(document.querySelector('#viewModal').getBoundingClientRect())`) }
  await keys(Key.ESCAPE)
  await viewport(1280, TALL, 2)
  await edit(false)
  // The sidebar lies on a card of the picture, as the filter's box does.
  await js("document.querySelector('.Rail').style.cssText = '--bg: #fff; background: #fff'")
  const rail = await js<Box>(
    `${ROW}
    const [first, last] = [document.querySelector('.Side'), row(arguments[0])].map((each) => each.getBoundingClientRect())
    return [first.x, first.y, first.width, last.bottom - first.y]`,
    VIEW
  )
  const view = { image: await picture(), boxes: await boxes() }
  await open('All')
  const everything = { image: await picture(), boxes: await boxes() }

  const labeled = BOOKMARKS.map(([name]) => piece('all', everything.boxes, name))
  const filtered = Object.keys(view.boxes).map((name) => piece('view', view.boxes, name))
  const [x, y, width, height] = dialog.box
  await columns({ all: everything.image, view: view.image, dialog: dialog.image }, [
    ['Add labels', 'Label your bookmarks', labeled.join('')],
    ['Add filter', 'Pick labels to show or hide', cut('dialog', [x + 1, y + 1, width - 2, height - 2], 0.66, 24)],
    ['View', 'Find bookmarks in one click', card(cut('view flat', rail, (WIDE - 2 * PAD) / rail[2], 12)) + filtered.join('')]
  ])
  await save('explain')
}

// A piece of one of the page's pictures.
function cut(image: string, [x, y, width, height]: Box, scale: number, radius: number): string {
  return `<div class="${image}" style="width:${width * scale}px;height:${height * scale}px;border-radius:${radius * scale}px;background-position:${-x * scale}px ${-y * scale}px;background-size:${1280 * scale}px auto"></div>`
}
function piece(image: string, from: Record<string, Box>, name: string): string {
  const found = from[name]
  if (!found) throw new Error(`no spark ${name}`)
  return cut(image, found, WIDE / found[2], 16)
}
const card = (content: string): string => `<div class="card">${content}</div>`

// The shared colors and fonts, for a page of its own: the fonts within, as it has no address to load them from.
const tokens = readFileSync('shared/tokens.css', 'utf8').replaceAll(
  /url\('(fonts\/[^']+)'\)/g,
  (_, file: string) => `url(data:font/woff2;base64,${readFileSync(`shared/${file}`).toString('base64')})`
)

// Three columns, each a title, a line and pieces of the pictures, on a page of its own.
async function columns(images: Record<string, string>, parts: [title: string, line: string, pieces: string][]): Promise<void> {
  await viewport(1280, 800, 2)
  await driver.get('about:blank')
  await driver.executeAsyncScript(
    `const [html, done] = arguments
    document.body.innerHTML = html
    Promise.all([document.fonts.load('700 32px Onest'), document.fonts.load('400 19px Onest')]).then(() => done())`,
    `<style>
      ${tokens}
      * { box-sizing: border-box }
      body { margin: 0; height: 800px; overflow: hidden; display: grid; grid-template-columns: repeat(3, 1fr); gap: 0 32px; padding: 56px 40px 0; background: var(--bg); color: var(--text); font-family: Onest }
      section { display: flex; flex-direction: column; align-items: center; gap: 14px }
      h2 { margin: 0; font-size: 32px; font-weight: 700; letter-spacing: -0.02em }
      p { margin: -6px 0 20px; font-size: 19px; color: var(--muted); white-space: nowrap }
      div { flex: none; box-shadow: 0 1px 3px #0001, 0 6px 20px #0000000f }
      .card { width: ${WIDE}px; padding: ${PAD}px; border-radius: 16px; background: #fff }
      ${Object.entries(images)
        .map(([name, image]) => `.${name} { background-image: url(${image}) }`)
        .join('\n')}
      .flat { box-shadow: none }
    </style>
    ${parts.map(([title, line, pieces]) => `<section><h2>${title}</h2><p>${line}</p>${pieces}</section>`).join('')}`
  )
}

// The built-in views that say what to tidy up: what each lists, and its button. Offline has sites that Mozilla and
// Canonical closed, on names that are still theirs: a domain given up may belong to anyone (two were blocked as malicious).
const TIDY: [title: string, url: string, ...labels: string[]][] = [
  ['Firefox Hello', 'https://hello.firefox.com/', 'Web'],
  ['Thimble', 'https://thimble.mozilla.org/', 'Web'],
  ['Ubuntu One', 'https://one.ubuntu.com/', 'Web'],
  ['GIMP', 'https://gimp.org/docs/', 'Art'],
  ['Image editor', 'https://gimp.org/docs', 'Art'],
  ['Manual', 'https://gimp.org/docs?ref=mail', 'Art'],
  ['Audacity', 'https://audacityteam.org/', 'Music'],
  ['Audacity', 'https://audacityteam.org/#news', 'Music'],
  ['Hedgewars', 'https://www.hedgewars.org/'],
  ['LibreOffice', 'https://www.libreoffice.org/'],
  ['Xonotic', 'https://xonotic.org/']
]
async function tidy(): Promise<void> {
  await viewport(1280, TALL, 2)
  await restore(driver, (what, isIt) => until(driver, what, isIt), {
    prefs: { groupWidth: 358, mergeDuplicates: false },
    views: [],
    sparks: TIDY.map(([title, url, ...labels], id) => ({ id, title, url, labels })),
    checks: Object.fromEntries(TIDY.map(([, url, label], id) => [url, { at: Date.now(), offline: id < 3 && label !== undefined }]))
  })
  await siteIcons()
  await driver.navigate().refresh()
  await see('the page', "return document.querySelector('.Rail .Row--active') !== null")
  await look({ theme: 'light', color: COLOR, shape: 'Panel', labels: 'hide', previews: 'icon', columns: 3 })
  for (const setting of ['counts', 'all']) await click(`[data-setting="${setting}"] [data-value="off"]`)
  await edit(false)
  // The sidebar on a card, as in explain; duplicates as wide as a piece.
  await js(`document.querySelector('.Rail').style.cssText = '--bg: #fff; background: #fff'
    document.head.insertAdjacentHTML('beforeend', '<style>.Narrow { max-width: ${WIDE}px } .Narrow .Twins { background: #fff; border-color: #fff }</style>')`)
  const images: Record<string, string> = {}
  const parts: [string, string, string][] = []
  for (const [name, line] of [
    ['Duplicates', 'Merge what you have twice'],
    ['Offline', 'Delete pages that are gone'],
    ['Unlabeled', 'Label what you missed']
  ] as const) {
    await open(name)
    await js("document.querySelector('#sparks').classList.toggle('Narrow', arguments[0])", name === 'Duplicates')
    // Frames with the icon of Offline, not the letters FireDial shows.
    if (name === 'Offline')
      await js(`${ROW}
      for (const thumb of document.querySelectorAll('#sparks .Spark[data-id] .Thumb')) {
        const icon = row('Offline').querySelector('svg').cloneNode(true)
        icon.style.cssText = 'width: 36px; height: 36px; color: #c4c4cb'
        thumb.replaceChildren(icon)
        thumb.style.cssText = 'display: grid; place-items: center; background: none; box-shadow: inset 0 0 0 2px #c4c4cb'
      }`)
    // A label yet to be given.
    if (name === 'Unlabeled')
      await js(`for (const host of document.querySelectorAll('#sparks .Spark[data-id] .Host'))
        host.insertAdjacentHTML('afterend', '<div class="Chips" style="display: flex"><span class="Chip">' + '\\u2003?\\u2003' + '</span></div>')`)
    await driver.sleep(700)
    const [rows, button, ...found] = await js<Box[]>(
      `${ROW}
      const boxOf = (each) => ${box}(each.getBoundingClientRect())
      const [first, last] = [row('Duplicates'), row('Unlabeled')].map((each) => each.getBoundingClientRect())
      const button = [...document.querySelectorAll('button')].find((each) => each.checkVisibility() && ['Merge duplicates', 'Check all', 'Label all'].includes(each.textContent.trim()))
      const groups = [...document.querySelectorAll('#sparks .Twins')]
      return [[first.x, first.y, first.width, last.bottom - first.y], boxOf(button), ...(groups.length ? groups : [...document.querySelectorAll('#sparks .Spark[data-id]')]).map(boxOf)]`
    )
    if (!rows || !button || found.length < 2) throw new Error(`${name}: pieces missing`)
    images[name] = `data:image/png;base64,${await driver.takeScreenshot()}`
    parts.push([
      name,
      line,
      card(cut(`${name} flat`, rows, (WIDE - 2 * PAD) / rows[2], 12)) +
        cut(`${name} flat`, [button[0] - 1, button[1] - 1, button[2] + 2, button[3] + 2], 1, button[3] / 2 + 1) +
        found.map((each) => cut(name, each, WIDE / each[2], 16)).join('')
    ])
  }
  await columns(images, parts)
  await save('tidy')
}

// The logo, what FireDial is, and tiles in the app's shape: on the brand's orange, as the store asks for a solid color.
async function promoTile(): Promise<void> {
  const symbol = /<symbol id="i-logo"[\s\S]*?<\/symbol>/.exec(readFileSync('shared/logo.svg', 'utf8'))?.[0] ?? ''
  const tileOf = (name: string, color: string, drawing = ''): string =>
    `<div><i style="background:${color}"><svg viewBox="0 0 24 24">${drawing}</svg></i>${name}</div>`
  const three = [
    tileOf('News', '#22d3ee', '<path d="M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7.5 9h6M7.5 12.5h6M7.5 16h4"/>'),
    tileOf('Music', '#a3e635', '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
    tileOf('Recipes', '#facc15', '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>')
  ]
  const games = tileOf(
    'Games',
    '#c4a7fd',
    '<path d="M6 11h4M8 9v4M15 12h.01M18 10h.01M17.3 5H6.7a4 4 0 0 0-4 3.6C2.6 9.4 2 14.5 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.4-1.4a2 2 0 0 1 1.4-.6h4.4a2 2 0 0 1 1.4.6L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.5-.6-6.6-.7-7.4a4 4 0 0 0-4-3.6z"/>'
  )
  const travel = tileOf('Travel', '#7db4fc', '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>')
  const [blue, violet] = [tileOf('', '#2563eb'), tileOf('', '#7c3aed')] // cut off at the sides
  await promoOf('small', 440, 1, [blue, ...three, violet], symbol)
  await promoOf('large', 700, 2, [blue, games, ...three, travel, violet], symbol)
}

// width: at a height of 280; scale: how much larger the picture is.
async function promoOf(size: 'small' | 'large', width: number, scale: number, cards: string[], symbol: string): Promise<void> {
  await viewport(width, 280, scale)
  await driver.get('about:blank')
  await driver.executeAsyncScript(
    `const [html, done] = arguments
    document.body.innerHTML = html
    document.fonts.load('600 25px Onest').then(() => done())`,
    `<style>
      ${tokens}
      * { box-sizing: border-box }
      body { margin: 0; height: 280px; overflow: hidden; display: flex; flex-direction: column; align-items: center; padding-top: 28px; background: var(--firedial); color: var(--on-accent); font-family: Onest }
      .Logo { width: 250px; flex: none }
      .Logo__flame { fill: none; stroke: #fff; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
      p { margin: 16px 0 24px; font-size: 25px; font-weight: 600; letter-spacing: -0.01em; white-space: nowrap }
      section { display: flex; gap: 12px }
      div { width: ${width > 440 ? 120 : 126}px; height: 91px; flex: none; border-radius: 12px; padding: 4px; background: #fff; color: var(--text); font: 500 12px/17px Onest; text-align: center }
      i { display: grid; place-items: center; height: 66px; border-radius: 9px }
      i svg { width: 32px; fill: none; stroke: var(--text); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
    </style>
    <svg width="0" height="0" style="position:absolute">${symbol}</svg>
    <svg class="Logo" viewBox="0 0 207 63" overflow="visible"><use href="#i-logo"/></svg>
    <p>Speed dial for your bookmarks</p>
    <section>${cards.join('')}</section>`
  )
  await capture(`chrome/store/promo-${size}.png`, `edge/store/promo-${size}.png`)
  console.log(`promo-${size}`)
}

for (const [name, scene] of Object.entries(scenes)) {
  if (!wants(name)) continue
  const chrome = await startChromium('chrome', { defaults: true })
  driver = chrome.driver
  try {
    await viewport(1280, 800, 2)
    await driver.get(chrome.newtab)
    await see('the welcome', "return document.querySelector('#welcomeModal').open")
    await click('#welcomeModal [value=examples]')
    await see('the images', "return document.querySelectorAll('#sparks .Spark[data-id] .Thumb img').length > 0")
    await siteIcons()
    await scene()
  } finally {
    await chrome.quit()
  }
}
