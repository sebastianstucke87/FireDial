// Previews in a real Firefox: taken from the page again, cleared, and set by hand in the spark dialog.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { By, Key, until as becomes } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'
import { ICON, restore, rightClickOn } from './checks.ts'
import { count, driver, edit, home, is, js, node, press, seed, stored, texts, tile, toasts, told, undo, until, visible } from './seeded.ts'

const svg = (color: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${color}"/></svg>`
const dataUrl = (color: string): string => `data:image/svg+xml;base64,${Buffer.from(svg(color)).toString('base64')}`

// /page…: a plain page; /status-404…: the same as an error; /file…: a download; /late…: answers after 2 s; /slow…: one that never finishes loading; /picture.svg; /huge.png: says it is over 20 MB.
const hits: string[] = []
// While holding, what an icon lookup asks for gets no answer until its host is let go: then, not found.
let holding = false
const held: { host: string; answer: () => void }[] = []
const letGoOf = new Set<string>()
function letGoIcons(host: string): void {
  letGoOf.add(host)
  for (const each of held.filter((one) => one.host === host)) each.answer()
}
const server = createServer((request, response) => {
  const url = request.url ?? ''
  hits.push(url)
  if (holding && (url === '/' || url === '/favicon.ico')) {
    const host = request.headers.host?.split(':')[0] ?? ''
    const answer = (): void => void response.writeHead(404).end()
    if (letGoOf.has(host)) answer()
    else held.push({ host, answer })
  } else if (url.startsWith('/picture')) {
    response.setHeader('content-type', 'image/svg+xml')
    response.end(svg('#c00'))
  } else if (url.startsWith('/huge')) {
    response.writeHead(200, { 'content-type': 'image/png', 'content-length': String(20 * 1024 ** 2 + 1) })
    response.write('x')
  } else if (url.startsWith('/file')) {
    response.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="a.zip"' })
    response.end('x')
  } else if (url.startsWith('/late')) {
    response.setHeader('content-type', 'text/html')
    setTimeout(() => response.end('<!doctype html><title>Late</title><h1>Late</h1>'), 2000)
  } else {
    response.statusCode = Number(/^\/status-(\d+)/.exec(url)?.[1] ?? 200)
    response.setHeader('content-type', 'text/html')
    if (url.startsWith('/slow')) response.write('<!doctype html><title>Slow</title><body style="background:#06c">')
    else response.end(`<!doctype html><title>Page ${url}</title><body style="background:#0a5"><h1>${url}</h1>`)
  }
}).listen(0, '127.0.0.1')

const folder = mkdtempSync(join(tmpdir(), 'firedial-previews-'))
const file = (name: string, content: string | Buffer): string => {
  const path = join(folder, name)
  writeFileSync(path, content)
  return path
}
let site = ''

// seed() puts sparks on the server of seeded.ts: these go to the one here, which counts and can be slow.
async function seedHere(sparks: [title: string, path: string][]): Promise<void> {
  await seed()
  await restore(driver, until, {
    prefs: { mergeDuplicates: false },
    views: [],
    labels: [],
    sparks: sparks.map(([title, path], id) => ({ id, title, url: path.startsWith('http') ? path : `${site}/${path}`, labels: [], thumb: ICON }))
  })
  await until('the sparks', async () => (await count('#sparks .Spark[data-id]')) === sparks.length)
}

before(async () => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  const address: string | AddressInfo | null = server.address()
  assert.ok(address !== null && typeof address === 'object')
  site = `http://127.0.0.1:${address.port}`
})

after(() => {
  server.closeAllConnections()
  server.close()
  rmSync(folder, { recursive: true, force: true })
})

// Each spark's preview as stored, '' for none.
async function previews(): Promise<string[]> {
  const sparks = await stored<{ thumb: string | null }[]>('sparks')
  const found: string[] = []
  for (const spark of sparks) found.push(spark.thumb ? await stored<string>(`thumb:${spark.thumb}`) : '')
  return found
}
const kinds = async (): Promise<string[]> =>
  (await previews()).map((src) => (src === '' ? 'none' : src === ICON ? 'old' : src.startsWith('data:image/') ? 'new' : src))

// The access prompt wants a real click.
const real = async (selector: string): Promise<void> => driver.findElement(By.css(selector)).click()
const entry = async (name: string): Promise<void> => {
  for (const item of await driver.findElements(By.css('.ContextMenu__item'))) if ((await item.getText()) === name) return item.click()
  assert.fail(`no ${name} in the menu`)
}
const menu = async (title: string, name: string): Promise<void> => {
  await rightClickOn(driver, tile(title))
  await entry(name)
}
const dialog = (): Promise<string> => js("return document.querySelector('dialog[open]')?.textContent ?? ''")
const tally = (): Promise<string> => js("return document.querySelector('#history').checkVisibility() ? document.querySelector('#tally b').textContent : ''")
const card = (): Promise<boolean> => visible('#refreshCard')
const cardText = (): Promise<string> => js("return document.querySelector('#refreshText').textContent")
const windows = (): Promise<string[]> => driver.getAllWindowHandles()
const oneTab = (): Promise<void> => until('the page’s tab closed', async () => (await windows()).length === 1)

// In Edit, with these marked, from the Previews button.
async function bulk(titles: string[], name: string): Promise<void> {
  await edit()
  for (const title of titles) await js(`${tile(title)}.click()`)
  await previewsMenu(name)
}
// By keyboard: the menu's entries don't take the mouse (the last test).
async function previewsMenu(name: string): Promise<void> {
  await js("document.querySelector('#previewBulk').focus()")
  await press(Key.ENTER)
  await until('the menu', async () => (await js<string>('return document.activeElement.ariaLabel')).startsWith('Refresh'))
  if (name.startsWith('Clear')) await press(Key.ARROW_DOWN)
  assert.equal(await js('return document.activeElement.ariaLabel'), name)
  await press(Key.ENTER)
}

test("'Refresh preview' takes the page again, in a tab that closes; only the Undo field says it; Undo", async () => {
  await seedHere([['Alpha', 'page-one']])
  hits.length = 0
  await menu('Alpha', 'Refresh preview')
  await is('a new preview', kinds, ['new'])
  assert.ok(hits.includes('/page-one'), 'the page was opened')
  await oneTab()
  await is('the card gone', card, false)
  await is('beside Undo', tally, '1 refreshed')
  assert.equal(await toasts(), '', 'the result is in sight')
  await undo()
  await is('undone', kinds, ['old'])
})

// Headless Firefox captures every page, error pages too: so its capture is made to fail, on the
// first calls, as for a page it won't give. Gone with the next load of FireDial.
const failCaptures = (times: number): Promise<void> =>
  js(
    `const real = browser.tabs.captureTab.bind(browser.tabs)
    let left = arguments[0]
    browser.tabs.captureTab = (...args) => (left-- > 0 ? Promise.reject(new Error('not this page')) : real(...args))`,
    times
  )

test('a page that can’t be captured keeps its preview, and the result says so', async () => {
  await seedHere([['Alpha', 'page-kept']])
  await failCaptures(1)
  await menu('Alpha', 'Refresh preview')
  await told('No preview could be taken')
  await oneTab()
  assert.deepEqual(await kinds(), ['old'])
})

test('one of several that can’t be captured: how many of them were refreshed', async () => {
  await seedHere([
    ['Alpha', 'page-d'],
    ['Beta', 'page-e']
  ])
  await edit()
  await js(`${tile('Alpha')}.click()`)
  await js(`${tile('Beta')}.click()`)
  await failCaptures(1)
  await previewsMenu('Refresh previews')
  await told('Refreshed 1 of 2 previews')
  await oneTab()
  assert.deepEqual(await kinds(), ['old', 'new'])
})

const GONE = 'http://127.0.0.1:1/' // nobody answers there
for (const [what, path] of [
  ['a site that doesn’t answer', GONE],
  ['a page that’s gone', 'status-404'],
  ['a server error', 'status-503'],
  ['a download', 'file']
] as const)
  test(`${what}: the preview stays, it isn't one of the error`, async () => {
    await seedHere([['Alpha', path]])
    await menu('Alpha', 'Refresh preview')
    await told('No preview could be taken')
    await oneTab()
    assert.deepEqual(await kinds(), ['old'])
  })

test('a page behind a login, a late one, or one that never finishes loading is taken as it is', async () => {
  for (const path of ['status-403', 'late', 'slow']) {
    await seedHere([['Alpha', path]])
    await menu('Alpha', 'Refresh preview')
    await is(path, kinds, ['new'])
    await oneTab()
  }
})

test("'Refresh previews' of several: each page in a tab, and how many; Undo takes them all back", async () => {
  await seedHere([
    ['Alpha', 'page-a'],
    ['Beta', 'page-b'],
    ['Gamma', 'page-c']
  ])
  hits.length = 0
  await bulk(['Alpha', 'Beta'], 'Refresh previews')
  await is('the card', card, true)
  assert.match(await cardText(), /^Refreshing previews/)
  await is('both new, the third as it was', kinds, ['new', 'new', 'old'])
  await oneTab()
  assert.ok(hits.includes('/page-a') && hits.includes('/page-b') && !hits.includes('/page-c'))
  await is('how many', tally, '2 refreshed')
  assert.equal(await toasts(), '')
  await undo()
  await is('undone', kinds, ['old', 'old', 'old'])
})

test("the card's Cancel stops it: the tab closes and the rest is left alone", async () => {
  await seedHere([
    ['Alpha', 'slow-a'],
    ['Beta', 'slow-b']
  ])
  hits.length = 0
  await bulk(['Alpha', 'Beta'], 'Refresh previews')
  await until('the first page', async () => hits.includes('/slow-a') && (await card()))
  await real('#refreshCard [data-action="cancel-refresh"]')
  await is('the card gone', card, false)
  await oneTab()
  assert.ok(!hits.includes('/slow-b'), 'the second was never opened')
  assert.deepEqual(await kinds(), ['old', 'old'])
  assert.equal(await toasts(), '', 'cancelled ones are no failures')
})

test("closing the page's tab stops it", async () => {
  await seedHere([
    ['Alpha', 'slow-c'],
    ['Beta', 'slow-d']
  ])
  hits.length = 0
  const [home = ''] = await windows()
  await bulk(['Alpha', 'Beta'], 'Refresh previews')
  await until('the page in its tab', async () => hits.includes('/slow-c') && (await windows()).length === 2)
  const other = (await windows()).find((handle) => handle !== home) ?? ''
  await driver.switchTo().window(other)
  await driver.close()
  await driver.switchTo().window(home)
  await is('the card gone', card, false)
  assert.ok(!hits.includes('/slow-d'))
  assert.deepEqual(await kinds(), ['old', 'old'])
})

test('from 15 on it asks first: Cancel opens nothing, Refresh goes through them', async () => {
  const titles = Array.from({ length: 15 }, (_, at) => `S${at}`)
  await seedHere(titles.map((title) => [title, `slow-${title}`]))
  hits.length = 0
  await bulk(titles, 'Refresh previews')
  await until('the question', async () => (await dialog()).includes('Refresh 15 previews? Each page opens in a tab for a few seconds.'))
  await driver.findElement(By.xpath("//dialog[@open]//button[normalize-space(.)='Cancel']")).click()
  await is('closed', dialog, '')
  assert.equal(await card(), false)
  assert.equal(hits.length, 0)
  await previewsMenu('Refresh previews')
  await until('the question again', async () => (await dialog()).includes('Refresh 15 previews?'))
  await driver.findElement(By.xpath("//dialog[@open]//button[normalize-space(.)='Refresh']")).click()
  await until('the progress', async () => (await card()) && hits.includes('/slow-S0'))
  await real('#refreshCard [data-action="cancel-refresh"]')
  await is('the card gone', card, false)
  await oneTab()
})

test("'Clear preview' from the menu, and 'Clear previews' of several; Undo", async () => {
  await seed({ previews: true })
  await menu('Alpha', 'Clear preview')
  await is('one cleared', async () => (await kinds()).filter((kind) => kind === 'none').length, 1)
  await is('beside Undo', tally, '1 cleared')
  assert.equal(await toasts(), '')
  await is('its letter instead', () => count('#sparks .Spark[data-id] .Letter'), 1)
  await undo()
  await is('back', async () => (await kinds()).filter((kind) => kind === 'none').length, 0)
  await bulk(['Alpha', 'Beta'], 'Clear previews')
  await is('two cleared', tally, '2 cleared')
  assert.deepEqual((await kinds()).slice(0, 3), ['none', 'none', 'old'])
  await undo()
  await is('both back', async () => (await kinds()).filter((kind) => kind === 'none').length, 0)
})

// The spark dialog of the one spark, Alpha, whose preview is the old one.
async function openDialog(path = 'page-dialog'): Promise<void> {
  await seed({ sparks: [['Alpha', path]], previews: true })
  await menu('Alpha', 'Edit spark')
  await until('the dialog', async () => (await count('#sparkModal[open]')) === 1)
}
const shown = (): Promise<string> => js("return document.querySelector('#sparkModal .Drop img')?.getAttribute('src') ?? ''")
const upload = async (path: string): Promise<void> => driver.findElement(By.css('#sparkModal input[name=file]')).sendKeys(path)
// What the page gets when something is dropped onto the preview.
const drop = (fill: string): Promise<void> =>
  js(`const data = new DataTransfer()
    ${fill}
    document.querySelector('#sparkModal .Drop').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))`)
const aFile = (color: string): string => `data.items.add(new File([${JSON.stringify(svg(color))}], 'a.svg', { type: 'image/svg+xml' }))`

// Save: the preview is stored with the spark, and Undo brings the old one back.
async function saveAndUndo(src: string): Promise<void> {
  await real('#sparkSave')
  await is('stored with the spark', previews, [src])
  await driver.wait(becomes.elementLocated(By.css('#sparks .Spark[data-id] .Thumb img')))
  await is('shown', () => js<string>(`return ${node('#sparks .Spark[data-id] .Thumb img')}.getAttribute('src')`), src)
  await undo()
  await is('undone', previews, [ICON])
}

test('Upload sets a preview, stored with the spark on Save', async () => {
  await openDialog()
  await upload(file('up.svg', svg('#111')))
  await is('in the dialog', shown, dataUrl('#111'))
  assert.deepEqual(await previews(), [ICON], 'not before Save')
  await saveAndUndo(dataUrl('#111'))
})

test('a large picture is stored smaller in steps: a fine pattern turns even grey, and no preview is filtered', async () => {
  await openDialog()
  // Lines one pixel wide, black and white, four times as wide as a preview is stored.
  await drop(`const canvas = Object.assign(document.createElement('canvas'), { width: 2600, height: 400 })
    const paint = canvas.getContext('2d')
    for (let x = 0; x < canvas.width; x += 2) paint.fillRect(x, 0, 1, canvas.height)
    paint.globalCompositeOperation = 'destination-over'
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, canvas.width, canvas.height)
    const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), (char) => char.charCodeAt(0))
    data.items.add(new File([bytes], 'lines.png', { type: 'image/png' }))`)
  await until('the picture', async () => (await shown()).startsWith('data:image/webp'))
  const [darkest, lightest] = await driver.executeAsyncScript<[number, number]>(
    `const [src, done] = arguments
    const img = new Image()
    img.onload = () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight })
      const paint = canvas.getContext('2d')
      paint.drawImage(img, 0, 0)
      const reds = paint.getImageData(0, 0, canvas.width, canvas.height).data.filter((_, at) => at % 4 === 0)
      done([reds.reduce((low, red) => Math.min(low, red)), reds.reduce((high, red) => Math.max(high, red))])
    }
    img.src = src`,
    await shown()
  )
  assert.ok(darkest > 96 && lightest < 160, `grey from ${darkest} to ${lightest}`)
  await real('#sparkSave')
  await until('the tile', () => js(`return ${node('#sparks .Spark[data-id] .Thumb img')}?.naturalWidth === 640`))
  assert.equal(await js<string>(`return getComputedStyle(${node('#sparks .Spark[data-id] .Thumb img')}).filter`), 'none')
})

test('an image file dropped onto the preview', async () => {
  await openDialog()
  await drop(aFile('#222'))
  await is('in the dialog', shown, dataUrl('#222'))
  await saveAndUndo(dataUrl('#222'))
})

test('a pasted image', async () => {
  await openDialog()
  // Large enough to be shown as it is.
  const picture = await js<string>("return Object.assign(document.createElement('canvas'), { width: 320, height: 200 }).toDataURL()")
  // Firefox's own clipboard, then the keys.
  await driver.setContext(firefox.Context.CHROME)
  await driver.executeAsyncScript(
    `const [url, done] = arguments
    const tools = Cc['@mozilla.org/image/tools;1'].getService(Ci.imgITools)
    const bytes = atob(url.split(',')[1])
    const image = tools.decodeImageFromArrayBuffer(Uint8Array.from(bytes, (each) => each.charCodeAt(0)).buffer, 'image/png')
    const data = Cc['@mozilla.org/widget/transferable;1'].createInstance(Ci.nsITransferable)
    data.init(null)
    data.addDataFlavor('application/x-moz-nativeimage')
    data.setTransferData('application/x-moz-nativeimage', image)
    Services.clipboard.setData(data, null, Services.clipboard.kGlobalClipboard)
    done()`,
    picture
  )
  await driver.setContext(firefox.Context.CONTENT)
  await upload(file('before.svg', svg('#333')))
  await is('something else first', shown, dataUrl('#333'))
  await driver.actions().keyDown(Key.CONTROL).sendKeys('v').keyUp(Key.CONTROL).perform()
  await until('the pasted one', async () => (await shown()).startsWith('data:image/png'))
  const src = await shown()
  await saveAndUndo(src)
})

test("'Refresh' in the dialog takes the page's picture; only Save keeps it", async () => {
  await openDialog()
  await real('#sparkModal [data-action="refresh-thumb"]')
  await until('a new one', async () => (await shown()).startsWith('data:image/') && (await shown()) !== ICON)
  await oneTab()
  assert.deepEqual(await previews(), [ICON], 'not before Save')
  assert.equal(await toasts(), '')
  await saveAndUndo(await shown())
})

test("'Clear' in the dialog", async () => {
  await openDialog()
  await real('#sparkModal [data-action="clear-thumb"]')
  await is('no picture', shown, '')
  await is('nothing left to clear', () => js('return document.querySelector(\'#sparkModal [data-action="clear-thumb"]\').disabled'), true)
  await real('#sparkSave')
  await is('stored without', previews, [''])
  await undo()
  await is('undone', previews, [ICON])
})

test("an image dragged from a web page as a link loads only on 'Load image from <site>'", async () => {
  await openDialog()
  hits.length = 0
  await drop(`data.setData('text/uri-list', ${JSON.stringify(`${site}/picture.svg`)})`)
  await is('the button', () => texts('#sparkModal .Drop__hint button'), ['Load image from 127.0.0.1'])
  assert.equal(await shown(), '')
  assert.ok(!hits.includes('/picture.svg'), 'not loaded by itself')
  await real('#sparkModal .Drop__hint button')
  await is('loaded', shown, dataUrl('#c00'))
  await saveAndUndo(dataUrl('#c00'))
})

test("a file or a linked image over 20 MB: 'Previews can't be over 20 MB', and the preview stays", async () => {
  const huge = file('huge.png', Buffer.alloc(20 * 1024 ** 2 + 1))
  await openDialog()
  const before = await shown()
  await upload(huge)
  await told("Previews can't be over 20 MB")
  assert.equal(await shown(), before)
  // a fresh page, without that notification
  await openDialog('again')
  await is('no notification left', toasts, '')
  await drop(`data.setData('text/uri-list', ${JSON.stringify(`${site}/huge.png`)})`)
  await real('#sparkModal .Drop__hint button')
  await told("Previews can't be over 20 MB")
  assert.deepEqual(await previews(), [ICON])
})

test('the Previews menu takes a mouse click', async () => {
  await seed({ previews: true })
  await edit()
  await js(`${tile('Alpha')}.click()`)
  await real('#previewBulk')
  await until('the menu', () => visible('#previewMenu .Dropdown__option'))
  // What a click in the middle of each entry would hit.
  const hit = (): Promise<string[]> =>
    js(`return [...document.querySelectorAll('#previewMenu .Dropdown__option')].map((option) => {
      const box = option.getBoundingClientRect()
      return option.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) ? option.ariaLabel : 'something else'
    })`)
  await is('the entries under the pointer', hit, ['Refresh preview', 'Clear preview'])
})

test('while the sites’ icons are looked up, a card says how far it is', async () => {
  const other = site.replace('127.0.0.1', 'localhost')
  await seedHere([
    ['Alpha', 'page-one'],
    ['Beta', `${other}/page-two`]
  ])
  holding = true
  await edit()
  await real('[data-setting="previews"] [data-value="icon"]')
  const progress = (): Promise<string> =>
    js("return document.querySelector('#iconCard').checkVisibility() ? document.querySelector('#iconCardText').textContent : ''")
  await is('none answered', progress, 'Finding icons 0%')
  letGoIcons('127.0.0.1')
  await is('one of two', progress, 'Finding icons 50%')
  letGoIcons('localhost')
  await is('the card gone', progress, '')
})

// A picture of two colors, red above and blue below, and what a tile shows beside or around it.
const twoColors = (width: number, height: number): string =>
  `data:image/svg+xml;base64,${Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><linearGradient id="g" x2="0" y2="1"><stop stop-color="#c02020"/><stop offset="1" stop-color="#2020c0"/></linearGradient><rect width="100%" height="100%" fill="url(#g)"/></svg>`
  ).toString('base64')}`
async function seedPictures(pictures: [title: string, src: string][], prefs: object = {}): Promise<void> {
  await seed()
  await restore(driver, until, {
    prefs: { mergeDuplicates: false, ...prefs },
    views: [],
    labels: [],
    sparks: pictures.map(([title, thumb], id) => ({ id, title, url: `${site}/${title}`, labels: [], thumb }))
  })
}
const background = (title: string, property: 'backgroundImage' | 'backgroundPosition'): Promise<string> =>
  js(
    `const box = ${tile(title)}?.querySelector('.Thumb') // '' while the sparks aren't drawn
    return box ? getComputedStyle(box)[arguments[0]] : ''`,
    property
  )
const filled = (title: string): Promise<void> => until(`${title} filled`, async () => (await background(title, 'backgroundImage')).includes('linear-gradient'))
const SIDES = '0% 50%, 100% 50%'
const ABOVE_AND_BELOW = '50% 0%, 50% 100%'

test('beside a preview its edges carry on, above and below a wide one; kept for the next load, the old colors go', async () => {
  await home()
  await driver.executeAsyncScript("browser.storage.local.set({ thumbColors: { old: '#000000' } }).then(arguments[0])")
  await seedPictures([
    ['Square', twoColors(200, 200)],
    ['Wide', twoColors(320, 100)]
  ])
  await filled('Square')
  await filled('Wide')
  assert.equal(await background('Square', 'backgroundPosition'), SIDES)
  assert.equal(await background('Wide', 'backgroundPosition'), ABOVE_AND_BELOW)
  await is('both fills stored', async () => Object.keys((await stored<object | undefined>('thumbFills')) ?? {}).length, 2)
  await is('the old colors gone', () => stored<object | null>('thumbColors'), null) // null: not there
  // a fill only storage knows: shown after the reload, so it isn't worked out again
  await driver.executeAsyncScript(`const done = arguments[0]
    browser.storage.local.get('thumbFills').then(({ thumbFills }) => {
      for (const fill of Object.values(thumbFills)) fill.wide = 'linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))'
      return browser.storage.local.set({ thumbFills })
    }).then(done)`)
  await driver.navigate().refresh()
  await is('the stored fill', () => background('Square', 'backgroundImage'), 'linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))')
})

test('a square box has its own fill: in the square layout', async () => {
  // Narrower than 16:9 and wider than a square: at the sides in the one, above and below in the other.
  await seedPictures([['Between', twoColors(280, 200)]])
  await filled('Between')
  assert.equal(await background('Between', 'backgroundPosition'), SIDES)
  await seedPictures([['Between', twoColors(280, 200)]], { layout: 'square' })
  await filled('Between')
  assert.equal(await background('Between', 'backgroundPosition'), ABOVE_AND_BELOW)
})
