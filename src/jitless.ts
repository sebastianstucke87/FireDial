// Extension pages forbid eval, which zod would otherwise try. Loaded first: by start.ts on
// FireDial's pages, and before each test file, so the tests run zod as FireDial does.

import * as z from 'zod/mini'

z.config({ jitless: true })
