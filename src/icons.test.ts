import assert from 'node:assert/strict'
import { test } from 'vitest'

import { addIcons, ICON_RETRY, iconKey, iconsFrom, iconWidth, isSmallIcon, originOf, originOfKey, SiteIcons, sitesOf } from './icons.ts'
import type { KeyValue } from './store.ts'

function memory(): KeyValue & { data: Map<string, unknown>; reads: number; writes: number } {
  const data = new Map<string, unknown>()
  const kv = {
    data,
    reads: 0,
    writes: 0,
    get(keys: string | string[]) {
      kv.reads += 1
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items: Record<string, unknown>) {
      kv.writes += 1
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      return Promise.resolve()
    },
    remove() {
      return Promise.resolve()
    },
    onChanged() {}
  }
  return kv
}

const ICON = 'data:image/png;base64,AAAA'

test('an icon is kept per site, for this browser and the next tab', async () => {
  const kv = memory()
  let now = 1000
  const icons = new SiteIcons(kv, () => now)
  await icons.load(['https://a.example', 'https://b.example'])
  assert.deepEqual(icons.due(['https://a.example', 'https://b.example']), ['https://a.example', 'https://b.example'])
  await icons.save(['https://a.example', 'https://b.example'], new Map([['https://a.example', ICON]]))
  assert.equal(icons.get('https://a.example'), ICON)
  assert.equal(icons.get('https://b.example'), '')
  assert.deepEqual(kv.data.get(iconKey('https://b.example')), { src: '', at: 1000 })
  const next = new SiteIcons(kv, () => now)
  await next.load(['https://a.example', 'https://b.example'])
  assert.equal(next.get('https://a.example'), ICON)
  assert.deepEqual(next.due(['https://a.example', 'https://b.example']), [], 'none found just now: not asked again yet')
  now += ICON_RETRY
  assert.deepEqual(next.due(['https://a.example', 'https://b.example']), ['https://b.example'], 'a week later it is')
})

test('sites read once are not read again until another tab changes them', async () => {
  const kv = memory()
  const icons = new SiteIcons(kv)
  await icons.load(['https://a.example'])
  await icons.save(['https://a.example'], new Map([['https://a.example', ICON]]))
  const reads = kv.reads
  await icons.load(['https://a.example'])
  const writes = kv.writes
  await icons.save([], new Map())
  assert.equal(kv.reads, reads)
  assert.equal(kv.writes, writes, 'nothing looked for, nothing written')
  icons.forget(['https://a.example'])
  assert.equal(icons.get('https://a.example'), '')
  await icons.load(['https://a.example'])
  assert.equal(icons.get('https://a.example'), ICON)
})

test('only images count as icons, stored or found', async () => {
  const kv = memory()
  kv.data.set(iconKey('https://a.example'), { src: 'javascript:alert(1)', at: 1 })
  kv.data.set(iconKey('https://b.example'), 'broken')
  const icons = new SiteIcons(kv)
  await icons.load(['https://a.example', 'https://b.example'])
  assert.equal(icons.get('https://a.example'), '')
  assert.deepEqual(icons.due(['https://b.example']), ['https://b.example'])
  await icons.save(['https://c.example'], new Map([['https://c.example', 'https://c.example/i.png']]))
  assert.equal(icons.get('https://c.example'), '')
})

test('icon keys name their site', () => {
  assert.equal(originOfKey(iconKey('https://a.example')), 'https://a.example')
  assert.equal(originOfKey('thumb:1'), null)
})

// A PNG's header, as wide as asked: enough for iconWidth.
const png = (width: number): string => {
  const bytes = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(bytes)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(width, 20)
  return `data:image/png;base64,${bytes.toString('base64')}`
}

test('a PNG icon tells its width; small ones are worth a bigger one', () => {
  assert.equal(iconWidth(png(32)), 32)
  assert.equal(iconWidth(png(300)), 300)
  assert.equal(iconWidth(ICON), null, 'too short for a header')
  assert.equal(iconWidth(` ${png(32)}`), null, 'only at the start')
  assert.equal(iconWidth('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4='), null)
  assert.equal(isSmallIcon(png(64)), true)
  assert.equal(isSmallIcon(png(96)), false)
  assert.equal(isSmallIcon('data:image/svg+xml,<svg/>'), false, 'any size')
})

test('a small icon is looked for at its site once; nothing bigger found keeps it', async () => {
  const kv = memory()
  const icons = new SiteIcons(kv)
  const small = png(32)
  await icons.load(['https://a.example', 'https://b.example'])
  await icons.save(
    ['https://a.example', 'https://b.example'],
    new Map([
      ['https://a.example', small],
      ['https://b.example', png(96)]
    ])
  )
  assert.deepEqual(icons.upgradable(['https://a.example', 'https://b.example', 'https://c.example']), ['https://a.example'])
  await icons.save(['https://a.example'], new Map(), new Set(['https://a.example']))
  assert.equal(icons.get('https://a.example'), small)
  assert.deepEqual(icons.upgradable(['https://a.example']), [], 'asked once')
  await icons.save(['https://a.example'], new Map([['https://a.example', small]]))
  const next = new SiteIcons(kv)
  await next.load(['https://a.example'])
  assert.deepEqual(next.upgradable(['https://a.example']), [], 'still asked, in the next tab too')
})

test('a site without an icon is asked again a week after it was looked for, not sooner', async () => {
  const week = 7 * 24 * 60 * 60 * 1000
  let now = 5_000
  const icons = new SiteIcons(memory(), () => now)
  await icons.save(['https://a.example'], new Map())
  now += week - 1
  assert.deepEqual(icons.due(['https://a.example']), [])
  now += 1
  assert.deepEqual(icons.due(['https://a.example']), ['https://a.example'])
})

test('a header with one letter of PNG off is no PNG', () => {
  const header = Buffer.from(png(32).split(',')[1] ?? '', 'base64')
  for (const at of [1, 2, 3]) {
    const off = Buffer.from(header)
    off[at] = 0
    assert.equal(iconWidth(`data:image/png;base64,${off.toString('base64')}`), null, `byte ${at}`)
  }
})

test('icons from elsewhere that are none are left out', () => {
  const sites = new Set(['https://a.example', 'https://b.example'])
  assert.deepEqual(iconsFrom(null, sites), new Map())
  assert.deepEqual(iconsFrom({ 'https://a.example': null, 'https://b.example': 5 }, sites), new Map())
})

test('sites are web sites only: http and https', () => {
  assert.equal(originOf('http://a.example/x'), 'http://a.example')
  assert.equal(originOf('https://a.example:8080/x?y'), 'https://a.example:8080')
  for (const url of ['ftp://a.example/', 'xhttp://a.example/', 'httpx://a.example/', 'not a url']) assert.equal(originOf(url), null, url)
  assert.deepEqual(sitesOf(['https://a.example/1', 'ftp://b.example/', 'https://a.example/2']), new Set(['https://a.example']))
})

test('icons from outside go to the sites without one here, small ones only, written once', async () => {
  const kv = memory()
  const big = `data:image/png;base64,${'A'.repeat(64 * 1024)}`
  const fits = `data:image/png;base64,${'A'.repeat(64 * 1024 - 'data:image/png;base64,'.length)}`
  kv.data.set(iconKey('https://a.example'), { src: ICON, at: 1 })
  await addIcons(
    kv,
    new Map([
      ['https://a.example', png(32)],
      ['https://b.example', fits],
      ['https://c.example', big]
    ]),
    7
  )
  assert.deepEqual(kv.data.get(iconKey('https://a.example')), { src: ICON, at: 1 }, 'the icon here stays')
  assert.deepEqual(kv.data.get(iconKey('https://b.example')), { src: fits, at: 7 })
  assert.equal(kv.data.has(iconKey('https://c.example')), false, 'too large')
  const writes = kv.writes
  await addIcons(kv, new Map([['https://a.example', png(32)]]))
  assert.equal(kv.writes, writes, 'nothing new, nothing written')
})
