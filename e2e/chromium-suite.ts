// FireDial in a real Chrome or Edge: what differs from Firefox, and the core of the page. The
// browser's own context menu can't be driven from here, so the menu is checked for its entries only.
// chrome.test.ts and edge.test.ts run it.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import type chromium from 'selenium-webdriver/chromium.js'
import * as z from 'zod/mini'

import {
  checkDrops,
  checkHighlightOutlivesRedraw,
  checkNoticeAboveWelcome,
  checkPreviews,
  checkSidebar,
  checkViewChips,
  checkViewSort,
  restore
} from './checks.ts'
import { startChromium, until as untilIn } from './chromium.ts'
import { startClouds, stopClouds } from './clouds.ts'
import type { Chromium } from './chromium.ts'
import { checkHeights } from './heights.ts'
import { checkSmallPreviews } from './small.ts'
import { checkTour, checkTourOnEmpty } from './tour.ts'
import type { TourSession } from './tour.ts'

// name: the browser as the test titles call it.
export function chromiumTests(browser: Chromium, name: string): void {
  // Every site's page, and its icon: a red square.
  const ICON = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGO4o6ZGEmIY1TCqQW3YagAAE6ooEEB2dq0AAAAASUVORK5CYII=', 'base64')
  const server = createServer((request, response) => {
    if (request.url === '/favicon.ico') {
      response.setHeader('content-type', 'image/png')
      response.end(ICON)
      return
    }
    if (request.url === '/gone') response.statusCode = 404
    response.setHeader('content-type', 'text/html')
    response.end(`<!doctype html><title>Page ${request.url ?? ''}</title><link rel="icon" href="/favicon.ico"><p id="text">hello</p>`)
  }).listen(0, '127.0.0.1')

  let driver: chromium.ChromiumWebDriver
  let newtab = ''
  let downloads = ''
  let quit = (): Promise<void> => Promise.resolve()
  let base = ''

  const js = <T>(code: string, ...args: unknown[]): Promise<T> => driver.executeScript<T>(code, ...args)
  const run = <T>(code: string, ...args: unknown[]): Promise<T> =>
    driver.executeAsyncScript<T>(`const done = arguments[arguments.length - 1]; ${code}`, ...args)
  const until = (what: string, check: () => Promise<boolean>): Promise<void> => untilIn(driver, what, check)
  const press = (...keys: string[]): Promise<void> =>
    driver
      .actions()
      .sendKeys(...keys)
      .perform()
  const click = (selector: string): Promise<void> => js('document.querySelector(arguments[0]).click()', selector)
  const sparkTitles = (): Promise<string[]> => js("return [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((title) => title.textContent)")
  const sparkCount = async (): Promise<number> => (await sparkTitles()).length

  // FireDial's folder in Other bookmarks: its bookmarks' titles, without the data ones.
  const bookmarked = (): Promise<string[]> =>
    run(`browser.bookmarks.getChildren('2').then(async (nodes) => {
      const root = nodes.find((node) => node.title === 'FireDial' && !node.url)
      const children = root ? await browser.bookmarks.getChildren(root.id) : []
      done(children.filter((node) => !node.url.startsWith('https://firedial.invalid/')).map((node) => node.title))
    })`)

  const home = async (): Promise<void> => {
    await driver.get(newtab)
    await until('the page', () => js("return document.querySelector('#sparks .AddSpark') !== null"))
  }

  async function addSpark(path: string): Promise<void> {
    const before = await sparkCount()
    await driver.findElement(By.css('#sparks .AddSpark')).click()
    await press(`${base}/${path}`, Key.ENTER)
    await until('the spark', async () => (await sparkCount()) === before + 1)
  }

  before(async () => {
    await new Promise((resolve) => server.once('listening', resolve))
    const address: string | AddressInfo | null = server.address()
    assert.ok(address !== null && typeof address === 'object')
    base = `http://127.0.0.1:${address.port}`
    ;({ driver, newtab, downloads, quit } = await startChromium(browser, { hosts: `127.0.0.1:${address.port}` }))
    await driver.manage().window().setRect({ width: 1400, height: 900 })
    await home()
  })

  after(async () => {
    await quit()
    server.close()
  })

  test(`a fresh install in ${name} starts empty with a welcome, and the examples are bookmarks in Other bookmarks`, async () => {
    const fresh = await startChromium(browser, { defaults: true })
    try {
      const titles = z
        .object({ sparks: z.array(z.object({ title: z.string() })) })
        .parse(JSON.parse(readFileSync('src/defaults.json', 'utf8')))
        .sparks.map((spark) => spark.title)
      // The welcome may come after the tab opened: the tab follows the stored flag.
      await fresh.driver.get(fresh.newtab)
      await untilIn(fresh.driver, 'the welcome', () => fresh.driver.executeScript<boolean>("return document.querySelector('#welcomeModal').open"), 30_000)
      await checkNoticeAboveWelcome(fresh.driver, (what, check) => untilIn(fresh.driver, what, check))
      await fresh.driver.executeScript("document.querySelector('[data-action=load-examples]').click()")
      const shown = (): Promise<number> => fresh.driver.executeScript("return document.querySelectorAll('#sparks .Spark[data-id]').length")
      await untilIn(fresh.driver, 'the defaults', async () => (await shown()) === titles.length)
      const marks = (): Promise<string[]> =>
        fresh.driver.executeAsyncScript(`const done = arguments[0]; browser.bookmarks.getChildren('2').then(async (nodes) => {
          const root = nodes.find((node) => node.title === 'FireDial')
          done(root ? (await browser.bookmarks.getChildren(root.id)).filter((node) => !node.url.startsWith('https://firedial.invalid/')).map((node) => node.title) : [])
        })`)
      await untilIn(fresh.driver, 'the bookmarks', async () => (await marks()).length === titles.length)
      assert.deepEqual(await marks(), titles)
    } finally {
      await fresh.quit()
    }
  })

  test(`a spark added in FireDial is a bookmark, and a bookmark edited in ${name} changes the spark`, async () => {
    await addSpark('one')
    await addSpark('two')
    await until('the bookmarks', async () => (await bookmarked()).length === 2)
    assert.deepEqual(await bookmarked(), await sparkTitles())
    await run(`browser.bookmarks.getChildren('2').then(async (nodes) => {
      const root = nodes.find((node) => node.title === 'FireDial')
      const [one] = await browser.bookmarks.getChildren(root.id)
      await browser.bookmarks.update(one.id, { title: 'Renamed in ${name}' })
      done()
    })`)
    await until('the rename', async () => (await sparkTitles()).includes(`Renamed in ${name}`))
  })

  test('a click on the notification of an added spark highlights it in a new tab, also when the sparks are redrawn', async () => {
    const fireDial = await driver.getWindowHandle()
    const before = await driver.getAllWindowHandles()
    // What the notification sends when clicked.
    await js(`
      const viewId = Number(document.querySelector('.Rail .Row--active').dataset.id)
      const sparkId = Number(document.querySelector('#sparks .Spark[data-id]').dataset.id)
      void browser.runtime.sendMessage({ viewId, sparkId })`)
    await until('the new tab', async () => (await driver.getAllWindowHandles()).length === before.length + 1)
    const opened = (await driver.getAllWindowHandles()).find((handle) => !before.includes(handle))
    assert.ok(opened)
    await driver.switchTo().window(opened)
    await checkHighlightOutlivesRedraw(driver, until)
    await driver.close()
    await driver.switchTo().window(fireDial)
  })

  test('the sort button sorts the views too, on their own; a drag goes back to their own order', async () => {
    await home()
    await checkViewSort(driver, until)
  })

  test('the spark dialog marks the labels that put the spark into views, and removes them like any other', async () => {
    await home()
    await checkViewChips(driver, until)
  })

  // A browser of its own, with site access, for a check that restores its own sparks.
  async function withOwn(check: typeof checkSidebar, proxy = 0): Promise<void> {
    const own = await startChromium(browser, { access: true, proxy })
    try {
      await own.driver.manage().window().setRect({ width: 1400, height: 900 })
      await own.driver.get(own.newtab)
      const shown = (what: string, ready: () => Promise<boolean>): Promise<void> => untilIn(own.driver, what, ready)
      await shown('the page', () => own.driver.executeScript("return document.querySelector('#sparks .AddSpark') !== null"))
      await check(own.driver, shown, base)
    } finally {
      await own.quit()
    }
  }

  test(`the sidebar merges labels and duplicates by drag and drop, checks for gone pages and goes Back in ${name}`, () => withOwn(checkSidebar))

  test(`in ${name}, drops add to a view's filter, make views of sparks and labels, and Match all refuses a label`, () => withOwn(checkDrops))

  test(`in ${name}, Refresh takes a page's picture, and none of an error page`, () => withOwn(checkPreviews))

  test(`in ${name}, a preview shrunk for its tile is sharpened, a small icon not`, () =>
    withOwn(async (own, shown, site) => {
      const drawn = (width: number, height: number): Promise<string> =>
        own.executeScript(
          "const canvas = Object.assign(document.createElement('canvas'), { width: arguments[0], height: arguments[1] }); canvas.getContext('2d').fillRect(0, 0, 10, 10); return canvas.toDataURL()",
          width,
          height
        )
      await restore(own, shown, {
        prefs: { mergeDuplicates: false },
        views: [],
        labels: [],
        sparks: [
          { id: 0, title: 'Preview', url: `${site}/preview`, labels: [], thumb: await drawn(640, 360) },
          { id: 1, title: 'Icon', url: `${site}/icon`, labels: [], thumb: await drawn(16, 16) }
        ]
      })
      const filter = (title: string): Promise<string> =>
        own.executeScript(
          "const spark = [...document.querySelectorAll('#sparks .Spark[data-id]')].find((each) => each.querySelector('.Title').textContent === arguments[0]); const img = spark?.querySelector('.Thumb img'); return img?.complete ? getComputedStyle(img).filter : ''",
          title
        )
      await shown('the filter', async () => (await filter('Preview')).includes('#sharpen'))
      await shown('the icon without a filter', async () => (await filter('Icon')) === 'none') // one look: a tile may be drawn anew
    }))

  // At 125% most window sizes are no whole px of the page's: over one the scrollbar once stuck out.
  test(`in ${name} at 125%, the page never gets scrollbars, whatever part of a px the window ends on`, async () => {
    await run('browser.tabs.setZoom(1.25).then(() => done())')
    try {
      await home()
      await js(`document.querySelector('#sparks').style.minHeight = '3000px'
        window.framesWithBars = 0
        window.sizesSeen = new Set()
        const look = () => {
          const { clientWidth, clientHeight } = document.documentElement
          window.sizesSeen.add(innerWidth + 'x' + innerHeight)
          if (innerWidth > clientWidth || innerHeight > clientHeight) window.framesWithBars++
          requestAnimationFrame(look)
        }
        look()`)
      await until('our scrollbar', () => js("return !document.querySelector('#main + .Scrollbar').hidden"))
      const found: string[] = []
      for (let more = 0; more < 5; more++)
        for (const { width, height } of [
          { width: 1400 + more, height: 900 },
          { width: 1400, height: 900 + more }
        ]) {
          await driver.manage().window().setRect({ width, height })
          await js('window.framesWithBars = 0')
          await driver.sleep(200)
          const frames = await js<number>('return window.framesWithBars')
          if (frames) found.push(`${width}x${height}: ${frames} frames`)
        }
      assert.deepEqual(found, [])
      assert.ok((await js<number>('return window.sizesSeen.size')) > 4, 'the page followed the window')
    } finally {
      await run('browser.tabs.setZoom(1).then(() => done())')
      await driver.manage().window().setRect({ width: 1400, height: 900 })
      await home()
    }
  })

  test(`in ${name}, at every height of the window everything is in reach, without a second scrollbar`, () => withOwn(checkHeights))

  test(`${name} writes small previews for the phone, to Google Drive and to OneDrive`, async () => {
    const port = await startClouds()
    try {
      await withOwn(async (own, shown) => {
        await checkSmallPreviews(own, shown, 'google-drive')
        await checkSmallPreviews(own, shown, 'onedrive')
      }, port)
    } finally {
      stopClouds()
    }
  })

  // A browser of its own, with the clouds as its proxy, for the tour.
  async function withTour(defaults: boolean, check: (session: TourSession) => Promise<void>): Promise<void> {
    const port = await startClouds()
    try {
      const own = await startChromium(browser, { access: true, proxy: port, defaults })
      try {
        await own.driver.manage().window().setRect({ width: 1400, height: 900 })
        await check({ driver: own.driver, newtab: own.newtab, downloads: own.downloads, until: (what, ready) => untilIn(own.driver, what, ready) })
      } finally {
        await own.quit()
      }
    } finally {
      stopClouds()
    }
  }

  test(`in ${name}, the tour leaves storage, bookmarks, cloud and downloads as they were; only its settings stay`, () => withTour(false, checkTour))

  test(`in ${name}, a fresh install is as empty after the tour as before, with its welcome`, () => withTour(true, checkTourOnEmpty))

  // Runs code in the extension's background worker, over the DevTools protocol: WebDriver can't.
  async function inBackground(expression: string): Promise<unknown> {
    const capabilities = await driver.getCapabilities()
    const { debuggerAddress } = z.object({ debuggerAddress: z.string() }).parse(capabilities.get(browser === 'edge' ? 'ms:edgeOptions' : 'goog:chromeOptions'))
    const targets = z
      .array(z.object({ type: z.string(), url: z.string(), webSocketDebuggerUrl: z.string() }))
      .parse(await (await fetch(`http://${debuggerAddress}/json/list`)).json())
    const worker = targets.find((target) => target.type === 'service_worker' && target.url.startsWith(new URL('/', newtab).href))
    assert.ok(worker, 'the background worker runs')
    const socket = new WebSocket(worker.webSocketDebuggerUrl)
    try {
      return await new Promise((resolve, reject) => {
        socket.addEventListener('error', reject)
        socket.addEventListener('open', () => {
          socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
        })
        socket.addEventListener('message', (event) => {
          const message = z.looseObject({ id: z.optional(z.number()) }).parse(JSON.parse(String(event.data)))
          if (message.id !== 1) return // an event
          const reply = z.object({ result: z.object({ result: z.object({ value: z.optional(z.unknown()) }) }) }).parse(message)
          resolve(reply.result.result.value)
        })
      })
    } finally {
      socket.close()
    }
  }

  test(`${name}'s context menu has Add to FireDial with Add view and Delete from FireDial`, async () => {
    await home()
    // The browser tells no titles: noted as the menu is built again.
    await inBackground(`{
      const create = browser.menus.create.bind(browser.menus)
      globalThis.titles = {}
      browser.menus.create = (entry, ...rest) => {
        globalThis.titles[entry.id] = entry.title
        return create(entry, ...rest)
      }
    }`)
    // any change of the settings builds it again
    await run("browser.storage.local.get('prefs').then(({ prefs }) => browser.storage.local.set({ prefs: { ...prefs, rebuild: 1 } })).then(() => done())")
    await until('the menu built anew', async () => (await inBackground("'add-to-new-view' in globalThis.titles")) === true)
    const titles = z.record(z.string(), z.optional(z.string())).parse(await inBackground('globalThis.titles'))
    assert.equal(titles['add-root'], 'Add to FireDial')
    assert.equal(titles['add-to-new-view'], 'Add view')
    assert.equal(titles['remove-from-firedial'], 'Delete from FireDial')
  })

  test('About shows the version and offers the browser bookmarks', async () => {
    await home()
    await click('#editToggle')
    await click('[data-action="about"]')
    assert.match(await js<string>("return document.querySelector('#aboutVersion').textContent"), /^FireDial 20\d\d\.\d{1,2}\.\d{1,2}\.\d{1,4}$/)
    assert.equal(await js<string>('return document.querySelector(\'[data-action="import-bookmarks"]\').textContent'), 'Import bookmarks')
  })

  test(`Export saves the backup through ${name}`, async () => {
    await home()
    await click('#editToggle')
    await click('[data-action="export"]')
    const saved = (): string[] => {
      try {
        return readdirSync(downloads).filter((name) => name.endsWith('.json'))
      } catch {
        return []
      }
    }
    await until('the file', () => Promise.resolve(saved().length === 1))
    const [file] = saved()
    assert.match(file ?? '', /^firedial_\d{4}-\d{2}-\d{2}_\d{6}\.json$/)
    const backup = z.object({ sparks: z.array(z.unknown()) }).parse(JSON.parse(readFileSync(join(downloads, file ?? ''), 'utf8')))
    assert.equal(backup.sparks.length, 2)
  })

  test(`the search bar searches with ${name}'s default engine`, async () => {
    await home()
    await driver.findElement(By.id('search')).click()
    await press('firedial cats', Key.ARROW_DOWN, Key.ENTER)
    await until('the search', async () => (await driver.getCurrentUrl()).includes('firedial+cats'))
  })

  test(`a spark gets its site's icon from ${name}'s own copy, once the site was visited`, async () => {
    await home()
    const before = await sparkCount()
    await driver.findElement(By.css('#sparks .AddSpark')).click()
    await press('http://icons.example/', Key.ENTER)
    await until('the spark', async () => (await sparkCount()) === before + 1)
    const shown = (): Promise<boolean> =>
      js(
        "return [...document.querySelectorAll('#sparks .Spark[data-id]')].some((spark) => spark.href.startsWith('http://icons.example') && spark.querySelector('.Thumb img') !== null)"
      )
    assert.equal(await shown(), false, 'no icon before the visit')
    // Visited in another tab; back in FireDial's, it looks in the browser's copies.
    const fireDial = await driver.getWindowHandle()
    await driver.switchTo().newWindow('tab')
    await driver.get('http://icons.example/')
    await until('the visit', async () => (await driver.getTitle()).startsWith('Page'))
    await driver.close()
    await driver.switchTo().window(fireDial)
    await until('the icon', shown)
  })
}
