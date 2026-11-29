// Imported first by the background script and the new tab page, before anything else runs. The
// rest of FireDial does nothing when it's loaded, so tests can load it as it is.

import './jitless.ts'

import { adapt } from './browser/factory.ts'

// On Chrome, browser.* is chrome.*: the rest of FireDial uses browser.* only.
adapt(globalThis)
