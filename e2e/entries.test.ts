// The built-in entries at the bottom of the sidebar in a real Firefox: Duplicates, Empty, Offline and Unlabeled
// open like a view and show their sparks as tiles, Empty the views and labels without any. Each test seeds first; only the Offline ones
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
  node,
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

const ENTRIES = ['Duplicates', 'Empty', 'Offline', 'Unlabeled']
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
  assert.equal(await count('#entries .Group__icon svg'), 5)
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
    ['Empty', 'No empty views or labels'],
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
  const urls = (await stored<{ title: string; url: string }[]>('sparks')).filter(({ title }) => title === 'Docs').map(({ url }) => url)
  assert.ok(urls.length === 1 && urls[0]?.endsWith('/docs?from=mail'), urls.join())
  assert.equal(await countOf('Duplicates'), '1')
  await undo()
  await is('two again', tiles, two)

  await drag(tile('Docs', 1), tile('Docs'))
  await is('by dropping', tiles, ['Mail', 'Mail'])
  await is('the labels of both', docs, ['Docs: help,wiki'])
  await undo()
  await is('two again', tiles, two)
})

test('Offline has no count before the first Check all; Check all, only there, asks for access and lists the gone pages', async () => {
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
    assert.notEqual(await js("return document.querySelector('#viewFilter').title"), 'Check all', name)
  }
  await opened('Offline')
  assert.equal(await countOf('Offline'), '')
  await is('not checked', note, 'Not checked yet')
  await driver.findElement(By.css('#viewFilter')).click() // a real click: it asks for site access
  await is('the gone page', tiles, ['Gone'])
  await is('counted', () => countOf('Offline'), '1')
  assert.ok(await js('return browser.permissions.contains({ origins: ["<all_urls>"] })'), 'asked in the click')
})

test('Check all pressed with Enter turns into Cancel and keeps the focus', async () => {
  await seed()
  await edit()
  await opened('Offline')
  await js(`const check = document.querySelector('#viewFilter')
    check.focus()
    window.seen = []
    new MutationObserver(() => window.seen.push(check.textContent.trim() + ' ' + document.activeElement.id))
      .observe(check, { childList: true, characterData: true, subtree: true })`)
  await press(Key.ENTER)
  await is('went and came', () => js('return window.seen.filter((each, index) => each !== window.seen[index - 1])'), [
    'Cancel viewFilter',
    'Check all viewFilter'
  ])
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

// Empty: each head and tile, the marked ones with a star.
const empties = (): Promise<string[]> =>
  js(
    "return [...document.querySelectorAll('.GroupHead, .ViewTile')].map((each) => (each.ariaLabel ?? each.textContent) + (each.matches('.Spark--selected') ? '*' : ''))"
  )
const emptyOne = (name: string): string => `.ViewTile[aria-label="${name}"]`
const dialog = (): Promise<string> => js("return document.querySelector('dialog[open] .Confirm, dialog[open] p')?.textContent ?? ''")
const ALL_EMPTY = ['Views', 'Boats, view', 'Labels', 'Boats, label', 'Kites, label', 'Old job, label']
async function seedEmpty(): Promise<void> {
  await seed({ views: ['Work', 'Boats'], labels: ['Old job', 'Kites'], sparks: [['Alpha', 'alpha', 'Work']] })
  await opened('Empty')
  await is('views, then labels', empties, ALL_EMPTY)
}

test('Empty lists the views and labels without a spark; a click opens one', async () => {
  await seedEmpty()
  assert.equal(await countOf('Empty'), '4')
  await click(emptyOne('Kites, label'))
  await is('the label', openView, 'Kites')
  await opened('Empty')
  await js(`${node(emptyOne('Boats, view'))}.focus()`)
  await press(Key.SPACE)
  await is('the view, by key', openView, 'Boats')
})

test('in Edit the tiles of Empty are marked, deleted with one question and undone', async () => {
  await seedEmpty()
  await edit()
  await click(emptyOne('Boats, view'))
  await click(emptyOne('Old job, label'))
  await is('both marked', empties, ['Views', 'Boats, view*', 'Labels', 'Boats, label', 'Kites, label', 'Old job, label*'])
  await click('.Side [data-side=labels]')
  await is('the other list leaves the marks', empties, ['Views', 'Boats, view*', 'Labels', 'Boats, label', 'Kites, label', 'Old job, label*'])
  await click('#trash')
  await is('one question', dialog, 'Delete 1 view and 1 label?')
  await click('#deleteViewModal [value=view]')
  await is('gone', empties, ['Labels', 'Boats, label', 'Kites, label'])
  await undo()
  await is('back', empties, ALL_EMPTY)
  await driver.actions().keyDown(Key.CONTROL).sendKeys('a').keyUp(Key.CONTROL).perform()
  await is('all marked', empties, ['Views', 'Boats, view*', 'Labels', 'Boats, label*', 'Kites, label*', 'Old job, label*'])
  await press(Key.ESCAPE)
  await click(emptyOne('Boats, label'))
  await js(`${node(emptyOne('Old job, label'))}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`)
  await is('a range', empties, ['Views', 'Boats, view', 'Labels', 'Boats, label*', 'Kites, label*', 'Old job, label*'])
})

test('Delete empty empties Empty: what has sparks stays', async () => {
  await seedEmpty()
  assert.equal(await js("return document.querySelector('#viewFilter').textContent.trim()"), 'Delete empty')
  await click('#viewFilter')
  await is('one question', dialog, 'Delete 1 view and 3 labels?')
  await click('#deleteViewModal [value=view]')
  await is('nothing left', note, 'No empty views or labels')
  await is('the others', names, ['Work', 'All', ...ENTRIES])
  assert.equal(await js("return document.querySelector('#viewFilter').disabled"), true)
})

test('a tile of Empty dragged onto Delete deletes it, a label onto a view joins its filter', async () => {
  await seedEmpty()
  await edit()
  await drag(node(emptyOne('Kites, label')), node('#trash'))
  await is(
    'the label is gone',
    empties,
    ALL_EMPTY.filter((each) => each !== 'Kites, label')
  )
  await click('.Side [data-side=views]')
  await drag(node(emptyOne('Old job, label')), row('Work'))
  await is(
    'in the filter',
    async () => (await stored<{ title: string; rule: { include: string[] } }[]>('views')).find((view) => view.title === 'Work')?.rule.include,
    ['Work', 'Old job']
  )
})

test('in Empty the arrows go from group to group, and the names show also with those of sparks hidden', async () => {
  await seedEmpty()
  const focused = (): Promise<string> => js('return document.activeElement.ariaLabel ?? document.activeElement.id')
  await js(`${node(emptyOne('Boats, view'))}.focus()`)
  await press(Key.ARROW_DOWN)
  assert.equal(await focused(), 'Boats, label', 'below, though its row had room')
  await press(Key.ARROW_RIGHT)
  await press(Key.ARROW_UP)
  assert.equal(await focused(), 'Boats, view')
  await click('[data-setting=titles] [data-value=off]')
  await is('off', () => js('return document.documentElement.dataset.titles'), 'off')
  for (const layout of ['wide', 'tiles', 'rows']) {
    await js('document.documentElement.dataset.layout = arguments[0]', layout)
    assert.ok(await js("return document.querySelector('.ViewTile .Title').offsetWidth > 20"), layout)
  }
})
