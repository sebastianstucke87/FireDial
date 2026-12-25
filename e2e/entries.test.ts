// The built-in entries at the bottom of the sidebar in a real Firefox: Duplicates, Offline and Unlabeled
// open like a view and show their sparks as tiles. Each test seeds first; only the Offline ones
// check pages, so they come in this order.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { By, Key } from 'selenium-webdriver'
import { restore } from './checks.ts'
import {
  base,
  click,
  count,
  drag,
  driver,
  edit,
  home,
  is,
  js,
  mouse,
  open,
  openView,
  press,
  row,
  seed,
  sparks,
  SPARKS,
  stored,
  texts,
  tile,
  tiles,
  undo,
  until,
  visible
} from './seeded.ts'

const ENTRIES = ['Duplicates', 'Offline', 'Unlabeled']
const names = (): Promise<string[]> => texts('.Rail .Group .Name')
const entries = (): Promise<string[]> => texts('#entries .Name')
const countOf = (name: string): Promise<string> => js(`return ${row(name)}.querySelector('small')?.textContent ?? ''`)
const note = (): Promise<string> =>
  js("return [...document.querySelectorAll('.Empty')].filter((each) => each.checkVisibility()).map((each) => each.textContent).join()")
const editing = (): Promise<boolean> => js("return document.querySelector('#app').classList.contains('App--options')")
const opened = async (name: string): Promise<void> => {
  await open(name)
  await is(name, openView, name)
}
// Where each row and the switch are.
const places = (): Promise<string[]> =>
  js(`return [...document.querySelectorAll('.Rail .Group, .Rail .Side')].map((each) => {
    const { x, y, width, height } = each.getBoundingClientRect()
    return [x, y, width, height].map(Math.round).join()
  })`)

// Two groups of duplicates.
const TWINS: typeof SPARKS = [
  ['Docs', 'docs', 'wiki'],
  ['Docs', 'docs?from=mail', 'help'],
  ['Mail', 'mail'],
  ['Mail', 'mail?from=docs']
]
const docs = async (): Promise<string[]> => (await sparks()).filter((spark) => spark.startsWith('Docs'))

test('the entries are at the bottom with icon and count, nothing moves in Edit, and opening one does not turn Edit on', async () => {
  await seed({ views: ['Work'] })
  await is('the rows', names, ['Work', 'All', ...ENTRIES])
  assert.deepEqual(await entries(), ['All', ...ENTRIES])
  assert.equal(await count('#entries .Group__icon svg'), 4)
  assert.deepEqual([await countOf('Duplicates'), await countOf('Unlabeled')], ['1', '1'])
  for (const name of ENTRIES) {
    await opened(name)
    assert.equal(await editing(), false, name)
    const outside = await places()
    await edit()
    await until('Edit', editing)
    assert.deepEqual(await places(), outside, `${name} in Edit`)
    await edit()
  }
})

test('each entry is hidden and shown in the settings, also after a reload; hiding the open one leads elsewhere', async () => {
  await seed({ views: ['Work'] })
  for (const name of ENTRIES) {
    const setting = `[data-setting=show-${name.toLowerCase()}]`
    await opened(name)
    await click(`${setting} [data-value=off]`)
    await is(
      'hidden',
      entries,
      ['All', ...ENTRIES].filter((each) => each !== name)
    )
    await until('another view', async () => (await openView()) !== name)
    await home()
    assert.ok(!(await entries()).includes(name), `${name} stays hidden`)
    await click(`${setting} [data-value=on]`)
    await is('shown', entries, ['All', ...ENTRIES])
    await home()
    await is('stays shown', entries, ['All', ...ENTRIES])
  }
})

test('the entries have no + tile, All and views have one; an empty entry says why, and they are sorted by name', async () => {
  await seed({ views: ['news'], sparks: [['Alpha', 'alpha', 'news']] })
  const sortOff = (): Promise<boolean> => js("return document.querySelector('#viewSort button').disabled")
  for (const name of ['All', 'news']) {
    await opened(name)
    await until(`${name}: the + tile`, () => visible('#sparks .AddSpark'))
    assert.equal(await sortOff(), false, name)
  }
  for (const [name, text] of [
    ['Duplicates', 'No duplicate sparks'],
    ['Offline', 'Not checked yet']
  ] as const) {
    await opened(name)
    await is(name, note, text)
    assert.equal(await count('#sparks .AddSpark'), 0, name)
    assert.equal(await sortOff(), true, name)
  }
  await edit()
  await is('the same in Edit', note, 'Not checked yet')
  await edit()

  await seed({ sparks: [['Alpha', 'alpha', 'news']] })
  await opened('Unlabeled')
  await is('nothing unlabeled', note, 'No unlabeled sparks')
  assert.equal(await count('#sparks .AddSpark'), 0)

  await seed({
    sparks: [
      ['Zulu', 'zulu'],
      ['Echo', 'echo']
    ]
  })
  await opened('Unlabeled')
  await is('by name', tiles, ['Echo', 'Zulu'])
  assert.equal(await sortOff(), true)
})

test('Duplicates counts the groups, frames each as rows and shows the URLs', async () => {
  await seed({ sparks: TWINS })
  await opened('Duplicates')
  assert.equal(await countOf('Duplicates'), '2')
  await is('the twins', tiles, ['Docs', 'Docs', 'Mail', 'Mail'])
  assert.deepEqual(await js("return [...document.querySelectorAll('#sparks .Twins')].map((each) => each.querySelectorAll('.Spark').length)"), [2, 2])
  const boxes = await js<[left: number, top: number][]>(
    "return [...document.querySelectorAll('#sparks .Spark[data-id]')].map((each) => { const box = each.getBoundingClientRect(); return [box.left, box.top] })"
  )
  assert.equal(new Set(boxes.map(([left]) => left)).size, 1, 'one spark to a row')
  const tops = boxes.map(([, top]) => top)
  assert.deepEqual(
    tops,
    tops.toSorted((a, b) => a - b)
  )
  assert.equal(new Set(tops).size, 4)
  const shown = await texts('#sparks .Spark[data-id] .Host')
  assert.ok(shown[1]?.includes('/docs?from=mail'), shown.join())
  assert.ok(shown[3]?.includes('/mail?from=docs'), shown.join())
})

test('twins become one with Merge or by dropping one on the other, with the labels of both, and Undo parts them', async () => {
  await seed({ sparks: TWINS })
  await edit()
  await opened('Duplicates')
  const two = ['Docs', 'Docs', 'Mail', 'Mail']
  await is('the twins', tiles, two)

  await drag(tile('Docs', 1), tile('Mail'))
  await driver.sleep(300) // nothing to wait for
  await is('another group: nothing', tiles, two)
  assert.deepEqual(await docs(), ['Docs: wiki', 'Docs: help'])

  await mouse.click('#sparks .Spark:nth-child(1)')
  await mouse.click('#sparks .Spark:nth-child(2)')
  await mouse.click('#merge')
  await is('merged', tiles, ['Mail', 'Mail'])
  await is('the labels of both', docs, ['Docs: help,wiki'])
  assert.equal(await countOf('Duplicates'), '1')
  await undo()
  await is('two again', tiles, two)

  await drag(tile('Docs', 1), tile('Docs'))
  await is('by dropping', tiles, ['Mail', 'Mail'])
  await is('the labels of both', docs, ['Docs: help,wiki'])
  await undo()
  await is('two again', tiles, two)
})

test('Offline has no count before the first Check; Check, only there, asks for access and lists the gone pages', async () => {
  await seed({
    sparks: [
      ['Here', 'here'],
      ['Gone', 'gone']
    ]
  })
  await js('return browser.permissions.remove({ origins: ["<all_urls>"] })')
  await edit()
  for (const name of ['All', 'Duplicates', 'Unlabeled']) {
    await opened(name)
    assert.notEqual(await js("return document.querySelector('#viewFilter').title"), 'Check', name)
  }
  await opened('Offline')
  assert.equal(await countOf('Offline'), '')
  await is('not checked', note, 'Not checked yet')
  await driver.findElement(By.css('#viewFilter')).click() // a real click: it asks for site access
  await is('the gone page', tiles, ['Gone'])
  await is('counted', () => countOf('Offline'), '1')
  assert.ok(await js('return browser.permissions.contains({ origins: ["<all_urls>"] })'), 'asked in the click')
})

test('Check pressed with Enter turns into Cancel and keeps the focus', async () => {
  await seed()
  await edit()
  await opened('Offline')
  await js(`const check = document.querySelector('#viewFilter')
    check.focus()
    window.seen = []
    new MutationObserver(() => window.seen.push(check.textContent.trim() + ' ' + document.activeElement.id))
      .observe(check, { childList: true, characterData: true, subtree: true })`)
  await press(Key.ENTER)
  await is('went and came', () => js('return window.seen.filter((each, index) => each !== window.seen[index - 1])'), ['Cancel viewFilter', 'Check viewFilter'])
  assert.equal(await js('return document.activeElement.id'), 'viewFilter')
})

test('no offline sparks: the entry says so', async () => {
  await seed({ sparks: [['Here', 'fine']], checks: {} })
  await edit()
  await opened('Offline')
  await driver.findElement(By.css('#viewFilter')).click()
  await is('nothing offline', note, 'No offline sparks')
  await edit()
  await is('the same outside', note, 'No offline sparks')
  assert.equal(await count('#sparks .AddSpark'), 0)
})

test('Back and Forward go between an entry and a view', async () => {
  await seed({ views: ['web'] })
  await opened('Unlabeled')
  await opened('web')
  await driver.navigate().back()
  await is('back in Unlabeled', openView, 'Unlabeled')
  await is('its sparks', tiles, ['Delta'])
  await driver.navigate().back()
  await is('back in All', openView, 'All')
  await driver.navigate().forward()
  await is('forward to Unlabeled', openView, 'Unlabeled')
  await driver.navigate().forward()
  await is('forward to the view', openView, 'web')
  await is('its sparks', tiles, ['Beta', 'Gamma'])
})

// Another tab gives All and the view each other's id.
async function swapIds(): Promise<void> {
  const current = await driver.getWindowHandle()
  await driver.switchTo().newWindow('tab')
  await home()
  await driver.executeAsyncScript(`
    const done = arguments[0]
    browser.storage.local.get(['views', 'rev']).then(({ views, rev }) => {
      const all = views.find((view) => view.kind === 'all')
      const own = views.find((view) => view.kind === 'normal')
      ;[all.id, own.id] = [own.id, all.id]
      return browser.storage.local.set({ views, rev: rev + 1 })
    }).then(done)`)
  await driver.close()
  await driver.switchTo().window(current)
}
const ids = async (): Promise<string> => (await stored<{ id: number; kind: string }[]>('views')).map((view) => `${view.kind} ${view.id}`).join()

test('a page on Offline stays on it, and Back returns to it, when the ids of the views change underneath', async () => {
  await seed({ views: ['web'] })
  await opened('Offline')
  const old = await ids()
  await swapIds()
  assert.notEqual(await ids(), old)
  await driver.sleep(500) // the page hears of the change
  await is('still Offline', openView, 'Offline')
  await opened('web')
  await swapIds()
  await driver.sleep(500)
  await is('still the view', openView, 'web')
  await driver.navigate().back()
  await is('back in Offline', openView, 'Offline')
})

test('data with the views that are gone loads cleanly, from a backup and from storage', async () => {
  const gone = ['unsorted', 'unlabeled', 'offline', 'organize'].map((kind, index) => ({ id: index + 90, kind, title: `old ${kind}`, sort: 'name', order: [] }))
  const clean = async (): Promise<void> => {
    await is('the rows', names, ['web', 'All', ...ENTRIES])
    assert.equal(await visible('#bootError'), false)
  }
  await home()
  await restore(driver, until, {
    prefs: { showDuplicates: true, showUnlabeled: true, showOffline: true },
    views: [...gone, { id: 1, kind: 'normal', title: 'web' }],
    sparks: [{ id: 0, title: 'Beta', url: `${base}/beta`, labels: ['web'] }]
  })
  await clean()
  await driver.executeAsyncScript(
    `const [gone, done] = arguments
    browser.storage.local.get('views').then(({ views }) => browser.storage.local.set({
      views: [...views, ...gone.map((view) => ({ ...view, rule: { all: false, include: [], exclude: [] } }))]
    })).then(done)`,
    gone
  )
  await home()
  await clean()
})
