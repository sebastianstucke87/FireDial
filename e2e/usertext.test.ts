// The user's own words in FireDial's sentences, in a real Firefox: a name stands in its block as text,
// whatever it's made of, and tooltips and aria-labels say the same in plain words.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { click, count, driver, edit, is, js, mouse, node, open, openView, press, retype, seed, tile, until, visible } from './seeded.ts'

const NAME = '<img src=x onerror=alert(1)>'
const TICKS = '`web` <code class="UserText">x</code>'

// What a sentence says, and what of it stands in a block; one that's cut off is as high as any.
const said = (selector: string): Promise<[text: string, blocks: string[]]> =>
  js(`const at = ${node(selector)}; return [at?.textContent ?? '', [...(at?.querySelectorAll('.UserText') ?? [])].map((each) => each.textContent)]`)
const plain = (selector: string): Promise<string[]> => js(`const at = ${node(selector)}; return [at.title, at.getAttribute('aria-label')]`)
const height = (selector: string): Promise<number> => js(`return ${node(selector)}.getBoundingClientRect().height`)
const noMarkup = async (where: string): Promise<void> => {
  assert.equal(await count('img[src="x"], .UserText *'), 0, where)
}
const find = (text: string): Promise<void> => driver.findElement(By.css('#search')).sendKeys(text)
const menuOf = (title: string): Promise<void> =>
  js(`${tile(title)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 400, clientY: 300 }))`)

for (const name of [NAME, TICKS])
  test(`${name} is text in its block: the button, the menu, the question, the lists`, async () => {
    await driver.manage().window().setRect({ width: 1900, height: 900 }) // the button shows its words
    await seed({ views: [name], sparks: [['Alpha', 'alpha', name]] })
    await edit()
    const empty = await height('#trash')
    await open(name)
    await is('the view', openView, name)
    const remove = `Remove from ${name}`
    await is('the button', () => said('#removeFromView span'), [remove, [name]])
    assert.ok(await visible('#removeFromView .UserText'))
    assert.deepEqual(await plain('#removeFromView'), [remove, remove])
    assert.equal(await height('#removeFromView'), empty)

    await menuOf('Alpha')
    await until('the menu', () => visible('.ContextMenu'))
    const entry = '.ContextMenu__item:has(.UserText)'
    assert.deepEqual(await said(entry), [remove, [name]])
    assert.equal(await height(entry), await height('.ContextMenu__item'))
    await noMarkup('the menu')
    await press(Key.ESCAPE)

    // the right-click marked it
    await click('#labelBulk')
    await until('Edit labels', () => visible('#labelModal'))
    await mouse.click('#labelPick input')
    await press(`${name}2`)
    const row = '#labelPick .RuleRow[data-new]'
    await is('a new label', () => said(`${row} span`), [`New label: ${name}2`, [`${name}2`]])
    assert.equal(await js(`return ${node(row)}.getAttribute('aria-label')`), `New label: ${name}2`)
    await noMarkup('the list')
    await click('#labelModal [data-close]')

    await js(
      `[...document.querySelectorAll('.Rail .Group .Name')].find((each) => each.textContent === arguments[0])
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 200, clientY: 300 }))`,
      name
    )
    await js("[...document.querySelectorAll('.ContextMenu__item')].at(-1).click()")
    await until('the question', () => visible('#deleteViewModal'))
    assert.deepEqual(await said('#deleteViewText'), [`Delete ${name} only, or with its spark?`, [name]])
    assert.equal(await js("return document.querySelector('#deleteViewModal').getAttribute('aria-label')"), 'Delete view')
    await noMarkup('the question')
    await click('#deleteViewModal [data-close]')
    await edit()
  })

test('what is typed stands in a block in the suggestions', async () => {
  await seed()
  await find('-news')
  await is('Exclude', () => said('#suggest [data-exclude] span'), ['Exclude news', ['news']])
  await retype('cats')
  // the engine's name comes from the browser
  const [web, blocks] = await said('#suggest .SuggestItem:last-child span')
  assert.match(web, /.: cats$/)
  assert.deepEqual(blocks, [web.slice(0, -': cats'.length), 'cats'])
  await retype(NAME)
  await is('the text', () => said('#suggest [data-word] span'), [`FireDial: ${NAME}`, [NAME]])
  await noMarkup('the suggestions')
  await retype('https://a.example/x')
  await is('the URL', () => said('#suggest [data-url] span'), ['Go to https://a.example/x', ['https://a.example/x']])
})

test('the site an image comes from stands in a block on its button', async () => {
  await seed()
  await edit()
  await js(`${tile('Alpha')}.querySelector('.EditSpark').click()`)
  await until('Edit spark', () => visible('#sparkModal'))
  await js(`const data = new DataTransfer()
    data.setData('text/uri-list', 'https://img.example/a.png')
    document.querySelector('#sparkModal .Drop').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))`)
  await until('the button', () => visible('#sparkModal .Drop__hint button'))
  assert.deepEqual(await said('#sparkModal .Drop__hint button span'), ['Load image from img.example', ['img.example']])
})
