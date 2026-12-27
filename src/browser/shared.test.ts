import assert from 'node:assert/strict'
import { test } from 'vitest'

import { menuTitle } from './shared.ts'

test('a menu shows an ampersand in a name instead of taking it for an access key', () => {
  assert.equal(menuTitle('R&D'), 'R&&D')
  assert.equal(menuTitle('&& &'), '&&&& &&')
})

test('a menu shows "%s" in a name instead of putting the selected text there', () => {
  assert.equal(menuTitle('100%s'), '100%\u2060s')
  assert.equal(menuTitle('%%s %s'), '%%\u2060s %\u2060s')
  assert.equal(menuTitle('&%s'), '&&%\u2060s')
})

test('a name without either goes into the menu unchanged', () => {
  assert.equal(menuTitle('50% off, %S <b>'), '50% off, %S <b>')
  assert.equal(menuTitle('Work'), 'Work')
})
