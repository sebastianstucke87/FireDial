// Runs before the phone page is painted: in the color and theme shown last, so a dark FireDial
// doesn't flash light. Only how it looks, never data.

import { keptLook, showLook } from './look.ts'

showLook(keptLook())
