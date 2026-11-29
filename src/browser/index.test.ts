import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'browser')
  vi.unstubAllGlobals()
  vi.resetModules()
})

test("the browser is picked from the page's scope and the navigator's brands", async () => {
  vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => `chrome-extension://id/${path}` } })
  vi.stubGlobal('navigator', { userAgentData: { brands: [{ brand: 'Chromium' }, { brand: 'Microsoft Edge' }] } })
  vi.resetModules()
  const { currentBrowser } = await import('./index.ts')
  const picked = currentBrowser()
  assert.equal(picked.product, 'Edge')
  assert.deepEqual([...picked.closedSites], ['https://microsoftedge.microsoft.com'])
})
