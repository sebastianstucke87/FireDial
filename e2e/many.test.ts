// Hundreds of sparks in a real Firefox: those out of sight aren't laid out, and take their room all
// the same, in every shape, so the scrollbar stays and Back finds the place again.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restore } from './checks.ts'
import { base, click, count, driver, is, js, openView, row, until } from './seeded.ts'

const SPARKS = 600
const FAR = "document.querySelectorAll('#sparks .Spark[data-id]')[450]"
// Whether what's in the tile far down is laid out.
const laidOut = (): Promise<boolean> => js(`return ${FAR}.querySelector('.Title').checkVisibility({ contentVisibilityAuto: true })`)
const scrolled = (): Promise<number> => js("return document.querySelector('#main').scrollTop")
const room = (): Promise<number> => js("return document.querySelector('#main').scrollHeight")
const farTop = (): Promise<number> => js(`return ${FAR}.getBoundingClientRect().top`)
const drawn = (): Promise<unknown> => driver.executeAsyncScript('const done = arguments[0]; requestAnimationFrame(() => requestAnimationFrame(() => done()))')
// How much the tiles differ in height, the ones never laid out included.
const spread = (): Promise<number> =>
  js(`const heights = [...document.querySelectorAll('#sparks .Spark[data-id]')].map((tile) => tile.getBoundingClientRect().height)
    return Math.max(...heights) - Math.min(...heights)`)

for (const layout of ['tiles', 'square', 'wide', 'list', 'rows']) {
  test(`${layout}: sparks out of sight aren't laid out, take their room, and Back finds the place again`, async () => {
    await driver.manage().window().setRect({ width: 1400, height: 900 })
    // by name, the first 100 have no label: the chips' room is then measured on a tile far down
    const sparks = Array.from({ length: SPARKS }, (_, id) => ({ id, title: `Spark ${id}`, url: `${base}/${id}`, labels: id < 100 ? [] : ['web'] }))
    await restore(driver, until, { prefs: { layout, mergeDuplicates: false }, views: [], labels: [], sparks })
    await click('.Rail .Row') // All
    await is('All', () => count('#sparks .Spark[data-id]'), SPARKS)
    await drawn()
    assert.equal(await laidOut(), false, 'far down, not laid out')
    assert.ok((await spread()) < 0.5, 'all as high')
    const before = await room()

    await js(`${FAR}.scrollIntoView()`)
    await drawn()
    assert.equal(await laidOut(), true, 'in sight, laid out')
    assert.ok(Math.abs((await room()) - before) < 2, 'the scrollbar stays')
    assert.equal(await js(`return ${FAR}.querySelector('.Chip')?.textContent`), 'web')
    assert.equal(
      await js(`const tile = ${FAR}; tile.classList.add('Spark--drop'); const shown = getComputedStyle(tile).contentVisibility
        tile.classList.remove('Spark--drop'); return shown`),
      'visible',
      'the drop marker, outside the tile, is not cut off'
    )
    const [place, top] = [await scrolled(), await farTop()]

    await js(`${row('Unlabeled')}.click()`)
    await is('Unlabeled', () => count('#sparks .Spark[data-id]'), 100)
    await driver.navigate().back()
    await until('All again', async () => (await openView()) === 'All' && (await count('#sparks .Spark[data-id]')) === SPARKS)
    await drawn()
    assert.ok(Math.abs((await scrolled()) - place) < 2, `scrolled as before: ${await scrolled()}, was ${place}`)
    assert.ok(Math.abs((await farTop()) - top) < 2, 'the same spark at the same place')

    // another width, other heights in the shapes with a preview: those out of sight follow
    await driver.manage().window().setRect({ width: 1100, height: 900 })
    await until('all as high in a narrower window', async () => (await spread()) < 0.5)
  })
}

test('the first spark in sight stays there in a wider or narrower window', async () => {
  const sparks = Array.from({ length: SPARKS }, (_, id) => ({ id, title: `Spark ${id}`, url: `${base}/${id}`, labels: [] }))
  await driver.manage().window().setRect({ width: 1400, height: 900 })
  await restore(driver, until, { prefs: { layout: 'tiles', mergeDuplicates: false }, views: [], labels: [], sparks })
  await click('.Rail .Row') // All
  await is('All', () => count('#sparks .Spark[data-id]'), SPARKS)
  await js(`${FAR}.scrollIntoView()`)
  await drawn()
  const top = await farTop()
  for (const width of [1100, 900, 1250, 1400]) {
    const before = await js<number>('return innerWidth')
    await driver.manage().window().setRect({ width, height: 900 })
    await until('the new width', async () => (await js<number>('return innerWidth')) !== before)
    await until(`at its place, ${width} px wide`, async () => Math.abs((await farTop()) - top) < 2)
  }
})
