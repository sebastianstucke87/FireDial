// A fresh install: FireDial starts empty and welcomes; Load examples brings the views and sparks in
// src/defaults.json, each spark with its image.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import type firefox from 'selenium-webdriver/firefox.js'
import * as z from 'zod/mini'

import { checkNoticeAboveWelcome } from './checks.ts'
import { installFireDial, NEWTAB, startFirefox, until } from './firefox.ts'

const defaults = z
  .object({ views: z.array(z.object({ title: z.string() })), sparks: z.array(z.object({ title: z.string() })) })
  .parse(JSON.parse(readFileSync('src/defaults.json', 'utf8')))
const titles = defaults.sparks.map((spark) => spark.title)
let driver: firefox.Driver

const js = <T>(code: string): Promise<T> => driver.executeScript<T>(code)
const stored = <T>(key: string): Promise<T> =>
  driver.executeAsyncScript<T>('const [key, done] = arguments; browser.storage.local.get(key).then((found) => done(found[key]))', key)

before(async () => {
  driver = startFirefox()
  await installFireDial(driver, { defaults: true })
  await driver.get(NEWTAB)
})

after(async () => {
  await driver.quit()
})

test('a fresh install starts empty with a welcome, in every new tab while there is no spark; Load examples brings the default views and sparks, each with its image', async () => {
  await until(driver, 'the welcome', () => js<boolean>("return document.querySelector('#welcomeModal').open"))
  assert.equal(await js<number>("return document.querySelectorAll('#sparks .Spark[data-id]').length"), 0, 'empty')
  await driver.findElement({ css: '#welcomeModal .Modal__close' }).click()
  await driver.navigate().refresh()
  await until(driver, 'the welcome again, still empty', () => js<boolean>("return document.querySelector('#welcomeModal').open"))
  await driver.findElement({ css: '#welcomeModal [value=bookmarks]' }).click()
  await until(driver, 'the import question', () =>
    js<boolean>("return document.querySelector('#welcomeModal').open === false && document.querySelector('dialog[open]') !== null")
  )
  await driver.findElement({ css: 'dialog[open] .Modal__actions [data-close]' }).click()
  await until(driver, 'the welcome back after Cancel', () => js<boolean>("return document.querySelector('#welcomeModal').open"))
  // Without the bookmarks Firefox starts with, there is nothing to import.
  await driver.executeAsyncScript(`
    const done = arguments[0]
    browser.bookmarks.getTree().then(async ([root]) => {
      for (const top of root.children) for (const node of top.children) await browser.bookmarks.removeTree(node.id)
      done()
    })`)
  await checkNoticeAboveWelcome(driver, (what, check) => until(driver, what, check))
  await driver.navigate().refresh()
  await until(driver, 'the welcome after an import that brought nothing', () => js<boolean>("return document.querySelector('#welcomeModal').open"))
  const warns = (): Promise<boolean> => js("return document.querySelector('#welcomeModal [value=examples] .icon').checkVisibility()")
  assert.equal(await warns(), false, 'nothing there to replace: it asks nothing')
  // A label without a spark is something to replace.
  const reopened = async (labels: string[]): Promise<void> => {
    await driver.executeAsyncScript('const [labels, done] = arguments; browser.storage.local.set({ labels }).then(done)', labels)
    await driver.navigate().refresh()
    await until(driver, 'the welcome', () => js<boolean>("return document.querySelector('#welcomeModal').open"))
  }
  await reopened(['kept'])
  assert.equal(await warns(), true, 'now it asks, and says so with a !')
  await reopened([])
  await driver.findElement({ css: '#welcomeModal [value=examples]' }).click()
  await until(
    driver,
    'the images',
    async () => (await js<number>("return document.querySelectorAll('#sparks .Spark[data-id] .Thumb img').length")) === titles.length
  )
  assert.deepEqual(
    (await stored<{ title: string }[]>('views')).map((view) => view.title),
    defaults.views.map((view) => view.title)
  )
  assert.deepEqual(
    (await stored<{ title: string }[]>('sparks')).map((spark) => spark.title),
    titles
  )
  const wikipedia = (await stored<{ title: string; labels: string[] }[]>('sparks')).find((spark) => spark.title === 'Wikipedia')
  assert.deepEqual(wikipedia?.labels, ['Open Web', 'knowledge', 'wiki'], 'with their labels')
  await driver.navigate().refresh()
  await until(driver, 'the sparks', async () => (await js<number>("return document.querySelectorAll('#sparks .Spark[data-id]').length")) === titles.length)
  assert.equal(await js<boolean>("return document.querySelector('#welcomeModal').open"), false, 'asked once')
})

test('the defaults are bookmarks too', async () => {
  const bookmarks = (): Promise<string[]> =>
    driver.executeAsyncScript(`
    const done = arguments[arguments.length - 1]
    browser.bookmarks.search({ title: 'FireDial' }).then(async ([root]) => done(root ? (await browser.bookmarks.getSubTree(root.id))[0].children.filter((node) => !node.url.startsWith('https://firedial.invalid/')).map((node) => node.title) : []))`)
  await until(driver, 'the bookmarks', async () => (await bookmarks()).length === titles.length)
  assert.deepEqual(await bookmarks(), titles)
})
