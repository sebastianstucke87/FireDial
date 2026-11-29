// Picks the browser FireDial runs in: the only place that looks at which one it is.
//
// Chrome has chrome.* where Firefox has browser.* (newer Chrome has browser.* too). With Manifest
// V3 both return promises, so on Chrome browser is chrome, with the menus Chrome calls
// contextMenus. The rest of FireDial uses browser.* only.

import * as z from 'zod/mini'

import { chromeFor } from './chrome.ts'
import { edge } from './edge.ts'
import { firefox } from './firefox.ts'
import type { Browser } from './shared.ts'

interface Api {
  runtime: { getURL(path: string): string }
}

interface Scope<T extends Api> {
  browser?: T | undefined
  chrome?: T | undefined
}

// Whether the scope is Chrome's, told by the address of FireDial's own pages; gives it the
// browser.* FireDial expects if so. Once, from start.ts.
export function adapt<T extends Api>(scope: Scope<T>): boolean {
  const api = scope.browser ?? scope.chrome
  if (!api || !isChromium(scope)) return false
  const adapted = new Proxy(api, {
    get: (target, key) => Reflect.get(target, key === 'menus' ? 'contextMenus' : key)
  })
  Object.defineProperty(scope, 'browser', { value: adapted, configurable: true, writable: true })
  return true
}

// Whether the scope is Chrome's, adapted or not.
function isChromium<T extends Api>(scope: Scope<T>): boolean {
  return (scope.browser ?? scope.chrome)?.runtime.getURL('').startsWith('chrome-extension:') ?? false
}

// "Chrome", "Edge", "Brave": the browser made from Chromium, as its brands name it.
export function productOf(userAgentData: unknown): string {
  // Chrome's navigator.userAgentData, which TypeScript doesn't know yet.
  const { brands } = z.catch(z.object({ brands: z.array(z.object({ brand: z.string() })) }), { brands: [] }).parse(userAgentData)
  const brand = brands.map((each) => each.brand).find((name) => !/chromium|not.?a.?brand/i.test(name))
  return (brand ?? 'Chrome').replace(/^(Google|Microsoft) /, '')
}

// Browsers made from Chromium count as Chrome, but Edge, which differs.
function chromiumFor(product: string): Browser {
  return product === 'Edge' ? edge() : chromeFor(product)
}

// Node, where the tests run, counts as Firefox.
export function browserFor<T extends Api>(scope: Scope<T>, userAgentData: unknown): Browser {
  return isChromium(scope) ? chromiumFor(productOf(userAgentData)) : firefox()
}
