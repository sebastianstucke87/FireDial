// The browser FireDial runs in; the rest of FireDial uses browser.* only and asks currentBrowser
// what differs. start.ts has given Chrome its browser.* by then.

import { browserFor } from './factory.ts'
import type { Browser } from './shared.ts'

export { allSites, menuTitle } from './shared.ts'
export type { BookmarkTree } from './shared.ts'

export function currentBrowser(): Browser {
  return browserFor(globalThis, Reflect.get(navigator, 'userAgentData'))
}
