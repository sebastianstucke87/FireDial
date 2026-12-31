// The page at every height of the window, in Firefox. Chrome and Edge do the same in chromium-suite.ts.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkHeights } from './heights.ts'
import { driver, edit, js, seed, until, visible } from './seeded.ts'

test('at every height of the window everything is in reach, without a second scrollbar', () => checkHeights(driver, until))

test('a window made low during Edit leaves Edit, and has none', async () => {
  await seed()
  await edit()
  await until('Edit', () => visible('#options'))
  await driver.manage().window().setRect({ width: 1400, height: 450 })
  await until('no Edit', async () => !(await js<boolean>("return document.body.classList.contains('editing')")))
  assert.equal(await visible('#options'), false)
  assert.equal(await visible('#editToggle'), false)
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await until('the Edit button', () => visible('#editToggle'))
  assert.equal(await visible('#options'), false)
})
