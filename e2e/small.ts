// The small previews sync writes for the phone page, with the clouds of clouds.ts: for Firefox,
// Chrome and Edge, as each shrinks images its own way.

import assert from 'node:assert/strict'
import { By } from 'selenium-webdriver'
import type { WebDriver } from 'selenium-webdriver'
import * as z from 'zod/mini'

import { previewGroups } from '../src/small.ts'
import { parseDoc } from '../src/store.ts'
import { restore } from './checks.ts'
import { cloud, inSync, resetCloud } from './clouds.ts'

const WIDTH = 480 // px, at most

export const smallFiles = (): ReturnType<typeof inSync> => inSync().filter((file) => file.name.startsWith('previews-'))
// Preview id to image, of all files.
export const smallImages = (): Map<string, string> =>
  new Map(smallFiles().flatMap((file) => Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(file.content)))))

// FireDial is open and its sync off. 30 sparks with pictures, one of them an SVG and one an icon.
export async function checkSmallPreviews(
  driver: WebDriver,
  until: (what: string, check: () => Promise<boolean>) => Promise<void>,
  cloudId: 'google-drive' | 'onedrive'
): Promise<void> {
  const run = <T>(code: string, ...args: unknown[]): Promise<T> =>
    driver.executeAsyncScript<T>(`const done = arguments[arguments.length - 1]; ${code}`, ...args)
  // A real one: Firefox asks for access to the cloud only then.
  const click = async (selector: string): Promise<void> => {
    const button = await driver.findElement(By.css(selector))
    await driver.executeScript('arguments[0].scrollIntoView({ block: "center" })', button)
    await button.click()
  }
  const visible = (selector: string): Promise<boolean> =>
    driver.executeScript('return document.querySelector(arguments[0])?.checkVisibility() === true', selector)
  // Stamps as well: OneDrive gets a file's after its content.
  const stored = async (): Promise<ReturnType<typeof parseDoc>> =>
    parseDoc(z.record(z.string(), z.unknown()).parse(await run('browser.storage.local.get(null).then(done)')))
  // The files the sparks here belong in: asked again each time, as the start of sync gives them new ids.
  const names = async (): Promise<string[]> =>
    previewGroups((await stored()).sparks)
      .filter((group) => group.sparks.some((spark) => spark.thumb !== null))
      .map((group) => group.name)
      .toSorted()
  const written = (what: string): Promise<void> =>
    until(what, async () => {
      const there = smallFiles().filter((file) => file.props['stamp'])
      return (
        there
          .map((file) => file.name)
          .toSorted()
          .join() === (await names()).join()
      )
    })

  resetCloud()
  const pictures = await driver.executeScript<string[]>(`return Array.from({ length: 30 }, (_, index) => {
    if (index === 1) return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600"/></svg>')
    const canvas = document.createElement('canvas')
    canvas.width = index === 0 ? 32 : 1300
    canvas.height = index === 0 ? 32 : 800
    const context = canvas.getContext('2d')
    for (let line = 0; line < 40; line++) {
      context.fillStyle = 'hsl(' + (index * 12 + line * 9) + ' 70% 50%)'
      context.fillRect(line * 20, line * 20, 900, 14)
    }
    return canvas.toDataURL('image/png')
  })`)
  await restore(driver, until, {
    prefs: { mergeDuplicates: false },
    views: [],
    sparks: pictures.map((thumb, id) => ({ id, title: `Spark ${id}`, url: `https://example.com/${id}`, labels: [], thumb }))
  })
  const sparks = z
    .array(z.object({ title: z.string(), thumb: z.string() }))
    .parse(await run("browser.storage.local.get('sparks').then(({ sparks }) => done(sparks))"))
  const thumbOf = (title: string): string => sparks.find((spark) => spark.title === title)?.thumb ?? ''

  await click('#editToggle')
  await until('Sync is off', () => visible('#syncOff'))
  await click(`#syncOff [data-cloud=${cloudId}]`)
  await written('the files')

  const images = smallImages()
  const unreadable = images.get(thumbOf('Spark 1')) // an SVG: left out, unless the browser draws it here
  assert.equal(images.size, unreadable === undefined ? 29 : 30)
  const sizes = await run<number[]>(
    `Promise.all(arguments[0].map(async (src) => {
      const image = new Image()
      image.src = src
      await image.decode()
      return image.naturalWidth
    })).then(done)`,
    [...images.values()]
  )
  assert.ok(
    sizes.every((width) => width > 0 && width <= WIDTH),
    sizes.join()
  )
  assert.equal(sizes.filter((width) => width === WIDTH).length >= 28, true, sizes.join())
  for (const { title, thumb } of sparks.filter((spark) => !['Spark 0', 'Spark 1'].includes(spark.title))) {
    const full = inSync().find((file) => file.name === `thumb-${thumb}`)?.content ?? ''
    const small = images.get(thumb) ?? ''
    assert.match(small, /^data:image\/webp;base64,/, title)
    assert.ok(small.length < full.length, title)
  }

  // Nothing out of date: nothing is written.
  const before = cloud.log.filter((each) => each.includes('previews-')).length
  assert.equal(before, (await names()).length)
  // A cloud from before this FireDial: the next sync puts them there.
  for (const file of smallFiles()) cloud.files.delete(file.id)
  await click('[data-sync=now]')
  await written('the files again')
  assert.deepEqual([...smallImages().keys()].toSorted(), [...images.keys()].toSorted())

  await run("browser.runtime.sendMessage({ sync: 'stop' }).then(() => done(), () => done())")
  await until('Sync is off', () => visible('#syncOff'))
}
