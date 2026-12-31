// The phone page (dist/mobile) in a real Chrome of a phone's size, at https://firedial.org/mobile/
// as it will be there: the proxy of clouds.ts answers for firedial.org, Google and Microsoft.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import chrome from 'selenium-webdriver/chrome.js'
import type chromium from 'selenium-webdriver/chromium.js'
import { save, startClouds, stopClouds } from './clouds.ts'

export const PHONE = 'https://firedial.org/mobile/'
const TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2'
}

// site.isDown: no connection to firedial.org either.
export const site = { isDown: false }

function serve(url: URL, response: ServerResponse): Promise<boolean> {
  if (site.isDown) {
    response.socket?.destroy()
    return Promise.resolve(true)
  }
  const file = url.pathname.startsWith('/mobile/') ? `dist/mobile/${url.pathname.slice('/mobile/'.length) || 'index.html'}` : ''
  const isThere = file !== '' && !file.includes('..') && existsSync(file)
  response.writeHead(isThere ? 200 : 404, { 'content-type': TYPES[extname(file)] ?? 'text/plain' })
  response.end(isThere ? readFileSync(file) : '')
  return Promise.resolve(true)
}

export interface Phone {
  driver: chromium.ChromiumWebDriver
  quit: () => Promise<void>
}

export async function startPhone({ width = 360, height = 740 } = {}): Promise<Phone> {
  const port = await startClouds(serve)
  const profile = mkdtempSync(join(tmpdir(), 'firedial-phone-'))
  const options = new chrome.Options().addArguments(
    '--headless=new',
    `--user-data-dir=${profile}`,
    `--proxy-server=http://127.0.0.1:${port}`,
    '--ignore-certificate-errors', // the proxy's own
    '--no-first-run',
    '--disable-component-update' // Chrome's own errands
  )
  if (process.platform === 'linux') options.addArguments('--no-sandbox') // see chromium.ts
  process.env['SE_FORCE_BROWSER_DOWNLOAD'] = 'true'
  const driver = chrome.Driver.createSession(options)
  await driver.sendDevToolsCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
  await driver.sendDevToolsCommand('Emulation.setTouchEmulationEnabled', { enabled: true })
  const quit = async (): Promise<void> => {
    await driver.quit()
    stopClouds()
    rmSync(profile, { recursive: true, force: true, maxRetries: 20 })
  }
  return { driver, quit }
}

export interface Given {
  title: string
  url?: string
  labels?: string[]
  preview?: string // its data URL
}

let version = 0

// What FireDial on a computer synced: these sparks and settings.
// views: the names of the user's own views, each of its own label.
export function syncedIs(
  sparks: readonly Given[],
  prefs: Record<string, unknown> = {},
  icons: Record<string, string> = {},
  views: readonly string[] = []
): void {
  version += 1
  const items = sparks.map(({ title, url = `https://${title.toLowerCase()}.example/`, labels = [], preview }, id) => {
    if (preview) save(`thumb-t${id}`, preview, {}, 'sync')
    return { id, title, url, labels, thumb: preview ? `t${id}` : null }
  })
  const own = views.map((title, at) => ({ id: at + 1, kind: 'normal', title }))
  const doc = {
    views: own.length ? [{ id: 0, kind: 'all', title: 'All' }, ...own] : [],
    sparks: items,
    prefs,
    nextIds: { view: own.length + 1, spark: sparks.length }
  }
  const [device, savedAt] = ['Firefox on Windows', Date.now()]
  const props = { version: String(version), device, savedAt: String(savedAt), sparks: String(items.length) }
  save('state.json', JSON.stringify({ version, device, savedAt, doc }), props, 'sync')
  if (Object.keys(icons).length) save('icons.json', JSON.stringify(icons), { stamp: `s${version}` }, 'sync')
}
