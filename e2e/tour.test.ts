// The tour keeps nothing, in Firefox; chromium-suite.ts runs the same in Chrome and Edge.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import firefox from 'selenium-webdriver/firefox.js'

import { startClouds, stopClouds } from './clouds.ts'
import { installFireDial, NEWTAB, startFirefox, until } from './firefox.ts'
import { checkTour, checkTourOnEmpty } from './tour.ts'
import type { TourSession } from './tour.ts'

let port = 0
before(async () => {
  port = await startClouds()
})
after(stopClouds)

// A Firefox of its own, with the clouds as its proxy and site access granted when asked.
async function withFirefox(defaults: boolean, check: (session: TourSession) => Promise<void>): Promise<void> {
  const downloads = mkdtempSync(join(tmpdir(), 'firedial-tour-'))
  const driver = startFirefox({
    'extensions.webextOptionalPermissionPrompts': false,
    'browser.download.dir': downloads,
    'browser.download.folderList': 2,
    'browser.download.useDownloadDir': true,
    'browser.download.alwaysOpenPanel': false,
    'network.proxy.type': 1,
    'network.proxy.http': '127.0.0.1',
    'network.proxy.http_port': port,
    'network.proxy.ssl': '127.0.0.1',
    'network.proxy.ssl_port': port,
    'network.proxy.failover_direct': false,
    'network.stricttransportsecurity.preloadlist': false,
    'security.cert_pinning.enforcement_level': 0
  })
  try {
    await driver.setContext(firefox.Context.CHROME)
    await driver.executeScript(
      "Cc['@mozilla.org/security/certoverride;1'].getService(Ci.nsICertOverrideService).setDisableAllSecurityChecksAndLetAttackersInterceptMyData(true)"
    )
    await driver.setContext(firefox.Context.CONTENT)
    await installFireDial(driver, { defaults })
    await driver.manage().window().setRect({ width: 1400, height: 900 })
    await check({ driver, newtab: NEWTAB, downloads, until: (what, ready) => until(driver, what, ready) })
  } finally {
    await driver.quit()
    rmSync(downloads, { recursive: true, force: true })
  }
}

test('the tour leaves storage, bookmarks, cloud and downloads as they were; only its settings stay', () => withFirefox(false, checkTour))

test('after the tour a fresh install is as empty as before, with its welcome', () => withFirefox(true, checkTourOnEmpty))
