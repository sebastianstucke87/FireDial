import assert from 'node:assert/strict'
import { test } from 'vitest'

import { isPhone, PHONE_PAGE, startOnPhone } from './phone.ts'

test('a browser without bookmarks for extensions is Firefox for Android', () => {
  assert.equal(isPhone({ tabs: {}, action: {} }), true)
  assert.equal(isPhone({ tabs: {}, action: {}, bookmarks: {} }), false)
})

// Only what Firefox for Android has: anything else FireDial asks for there would throw.
function phone(): { start: () => void; click: () => void; restart: () => void; did: string[] } {
  const clicks: (() => void)[] = []
  const starts: (() => void)[] = []
  const did: string[] = []
  const api = {
    action: {
      onClicked: { addListener: (listener: () => void) => void clicks.push(listener) },
      setTitle: ({ title }: { title: string }) => void did.push(`button: ${title}`)
    },
    runtime: { onStartup: { addListener: (listener: () => void) => void starts.push(listener) } },
    tabs: { create: ({ url }: { url: string }) => Promise.resolve(did.push(`tab: ${url}`)) }
  }
  const all = (listeners: (() => void)[]) => (): void => {
    for (const listener of listeners) listener()
  }
  return { start: () => startOnPhone(api), click: all(clicks), restart: all(starts), did }
}

test('the button is called FireDial, and opens nothing by itself', () => {
  const { start, did } = phone()
  start()
  assert.deepEqual(did, ['button: FireDial'])
})

test('a tap on the button opens the phone page, each in a tab of its own', () => {
  const { start, click, did } = phone()
  start()
  did.length = 0
  click()
  click()
  assert.equal(PHONE_PAGE, 'https://firedial.org/mobile/')
  assert.deepEqual(did, [`tab: ${PHONE_PAGE}`, `tab: ${PHONE_PAGE}`])
})

test('the button gets its name back when the browser starts', () => {
  const { start, restart, did } = phone()
  start()
  did.length = 0
  restart()
  assert.deepEqual(did, ['button: FireDial'])
})
