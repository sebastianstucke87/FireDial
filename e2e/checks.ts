// Checks that run the same in every browser, on FireDial's page.

import assert from 'node:assert/strict'
import { By } from 'selenium-webdriver'
import type { WebDriver } from 'selenium-webdriver'

type Until = (what: string, check: () => Promise<boolean>) => Promise<void>

const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGO4o6ZGEmIY1TCqQW3YagAAE6ooEEB2dq0AAAAASUVORK5CYII='

// The welcome is open and there are no bookmarks: importing says so and leads back to the welcome.
export async function checkNoticeAboveWelcome(driver: WebDriver, until: Until): Promise<void> {
  await driver.findElement(By.css('#welcomeModal [value=bookmarks]')).click()
  // What a click in the middle of the notification would hit.
  const above = (): Promise<boolean> =>
    driver.executeScript(`
      const stack = document.querySelector('#firedial-toasts')
      if (!stack || !document.querySelector('#welcomeModal').open) return false
      const box = stack.getBoundingClientRect()
      return stack.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))`)
  await until('the notification above the welcome', above)
  const notice = await driver.findElement(By.css('#firedial-toasts > :last-child')).getShadowRoot()
  assert.equal(await (await notice.findElement(By.css('span'))).getText(), 'No bookmarks to import')
  await (await notice.findElement(By.css('button'))).click()
  await until('the notification dismissed', () => driver.executeScript("return document.querySelector('#firedial-toasts') === null"))
  assert.equal(await driver.executeScript("return document.querySelector('#welcomeModal').open"), true, 'the welcome stays')
}

// A spark was just highlighted. An icon that comes late redraws the sparks: the new tile carries on
// with the highlight, which still ends.
export async function checkHighlightOutlivesRedraw(driver: WebDriver, until: Until): Promise<void> {
  await until('the highlight', () => driver.executeScript("return document.querySelector('.Spark--reveal') !== null"))
  const [before, after] = await driver.executeAsyncScript<[number, number | null]>(
    `
    const [src, done] = arguments
    const old = document.querySelector('.Spark--reveal')
    const at = (tile) => {
      const reveal = tile?.getAnimations().find((animation) => animation.animationName === 'reveal')
      return reveal ? reveal.currentTime - reveal.effect.getTiming().delay : null
    }
    const before = at(old)
    new MutationObserver((_, observer) => {
      if (old.isConnected) return
      observer.disconnect()
      done([before, at(document.querySelector('.Spark--reveal'))])
    }).observe(document.querySelector('#sparks'), { childList: true })
    browser.storage.local.set({ ['icon:' + new URL(old.href).origin]: { src, at: Date.now() } })`,
    ICON
  )
  assert.ok(after !== null, 'highlighted after the redraw')
  assert.ok(after >= before, `carries on: ${before} ms, then ${after} ms`)
  await until('the end of the highlight', () => driver.executeScript("return document.querySelector('.Spark--reveal') === null"))
}
