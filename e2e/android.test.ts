// FireDial as Firefox for Android runs it. That browser doesn't know some of the manifest's permissions and keys and leaves
// them out, and with them what they give an extension; so this desktop Firefox gets the manifest without them.

import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import firefox from 'selenium-webdriver/firefox.js'
import * as z from 'zod/mini'

import { startFirefox, until } from './firefox.ts'

const PHONE_PAGE = 'https://firedial.org/mobile/'
const NOT_ON_ANDROID = new Set(['bookmarks', 'identity', 'menus', 'search'])
const Manifest = z.looseObject({ permissions: z.array(z.string()) })

const folder = mkdtempSync(join(tmpdir(), 'firedial-android-'))
let driver: firefox.Driver

before(async () => {
  cpSync('dist/firefox', folder, { recursive: true })
  const path = join(folder, 'manifest.json')
  const { permissions, chrome_url_overrides: _newtab, chrome_settings_overrides: _home, ...manifest } = Manifest.parse(JSON.parse(readFileSync(path, 'utf8')))
  writeFileSync(path, JSON.stringify({ ...manifest, permissions: permissions.filter((each) => !NOT_ON_ANDROID.has(each)) }))
  // No page is loaded from the web: a tab's URL is enough here.
  driver = startFirefox({ 'network.proxy.type': 1, 'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 9 })
  await driver.installAddon(folder, true)
  await driver.setContext(firefox.Context.CHROME)
})

after(async () => {
  await driver.quit()
  rmSync(folder, { recursive: true, force: true })
})

const ITEM = "document.querySelector('#unified-extensions-panel .unified-extensions-item[data-extensionid^=firedial]')"
const run = (code: string): Promise<unknown> => driver.executeScript(code)
const tabs = async (): Promise<string[]> => z.array(z.string()).parse(await run('return gBrowser.tabs.map((tab) => tab.linkedBrowser.currentURI.spec)'))

async function tapButton(): Promise<void> {
  await run("document.getElementById('unified-extensions-button').click()")
  await until(
    driver,
    'the list of extensions',
    async () => (await run(`return document.getElementById('unified-extensions-panel')?.state === 'open' && Boolean(${ITEM})`)) === true
  )
  await run(`${ITEM}.querySelector('.unified-extensions-item-action-button').click()`)
}

const EXTENSION = "WebExtensionPolicy.getActiveExtensions().find((each) => each.id.startsWith('firedial')).extension"

test('the button is called FireDial', async () => {
  const name = `return ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs').ExtensionParent.apiManager.global.browserActionFor(${EXTENSION}).action.getProperty(null, 'title')`
  await until(driver, 'the name', async () => (await run(name)) === 'FireDial')
})

test('a tap on the button opens the phone page in a new tab, and nothing else happens', async () => {
  const before = await tabs()
  await tapButton()
  await until(driver, 'the phone page', async () => (await tabs()).includes(PHONE_PAGE))
  assert.deepEqual(await tabs(), [...before, PHONE_PAGE])
})

// Firefox stops it after half a minute without work, on a phone also to save memory.
test('a tap wakes the stopped background', async () => {
  await driver.executeAsyncScript(`const done = arguments[0]; ${EXTENSION}.terminateBackground({ ignoreDevToolsAttached: true }).then(() => done())`)
  assert.equal(await run(`return ${EXTENSION}.backgroundState`), 'stopped')
  const before = await tabs()
  await tapButton()
  await until(driver, 'one more phone page', async () => (await tabs()).length > before.length)
  await until(driver, 'its URL', async () => (await tabs()).at(-1) === PHONE_PAGE)
  assert.deepEqual(await tabs(), [...before, PHONE_PAGE])
})

test('nothing of FireDial fails there', async () => {
  const errors = await run(`return Services.console.getMessageArray()
    .filter((each) => each instanceof Ci.nsIScriptError && !(each.flags & Ci.nsIScriptError.warningFlag) && /moz-extension:/.test(each.sourceName))
    .map((each) => each.errorMessage)`)
  assert.deepEqual(errors, [])
})
