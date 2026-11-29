// Imported first by the background script and the new tab page, before anything else runs. The
// rest of FireDial does nothing when it's loaded, so tests can load it as it is.

import * as z from 'zod/mini'

import { adapt } from './browser/factory.ts'

// Extension pages forbid eval, which zod would otherwise try.
z.config({ jitless: true })

// On Chrome, browser.* is chrome.*: the rest of FireDial uses browser.* only.
adapt(globalThis)
