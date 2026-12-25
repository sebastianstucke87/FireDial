// What Organize works out before it draws anything: its lists, URLs as people read them, the range
// Shift marks, and the place Back returns to.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { emptyDoc, LabelName, makeView, SparkId, SparkUrl, toLabel, ViewId } from './model.ts'
import type { Doc, Spark } from './model.ts'
import { chipsThatFit, contentsOf, nameOf, rangeOf, shortUrl, toPlace } from './contents.ts'

const name = (text: string): LabelName => LabelName.parse(text)

// Sparks given as [title, URL, labels], their places in the list being their ids.
function docWith(...sparks: (readonly [string, string, string[]?])[]): Doc {
  return {
    ...emptyDoc(),
    sparks: sparks.map(([title, url, labels = []], id) => ({
      id: SparkId.parse(id),
      title: toLabel(title),
      url: SparkUrl.parse(url),
      labels: labels.map(name),
      thumb: null
    }))
  }
}
const ids = (sparks: readonly Spark[] | undefined): number[] | undefined => sparks?.map((spark) => spark.id)

test('contents: the sparks by the name they show, the older first when it is the same', () => {
  const doc = docWith(
    ['zoo', 'https://z.example/'],
    ['', 'https://www.moon.example/x'],
    ['Page 10', 'https://a.example/'],
    ['page 9', 'https://b.example/'],
    ['ZOO', 'https://c.example/'],
    ['nine', 'https://d.example/']
  )
  doc.sparks.reverse()
  const before = [...doc.sparks]
  const { sparks, byId } = contentsOf(doc)
  assert.deepEqual(ids(sparks), [1, 5, 3, 2, 0, 4])
  assert.equal(byId.size, 6)
  for (const spark of doc.sparks) assert.equal(byId.get(spark.id), spark)
  assert.deepEqual(doc.sparks, before, 'the doc keeps its own order')
})

test('contents: every label A to Z, also a view’s and one without a spark', () => {
  const doc = docWith(['a', 'https://a.example/', ['news', 'Art']])
  doc.views.push(makeView(ViewId.parse(5), 'normal', name('Music')))
  doc.labels = [name('Zebra'), name('NEWS')]
  const { labels, byLabel } = contentsOf(doc)
  assert.deepEqual([...labels.keys()], ['art', 'music', 'news', 'zebra'])
  assert.deepEqual([labels.get('art'), labels.get('music'), labels.get('zebra')], ['Art', 'Music', 'Zebra'])
  assert.deepEqual([...byLabel.keys()].sort(), ['art', 'news'], 'only those a spark has')
})

test('contents: the sparks of a label by name, whatever its case, each once; those without any', () => {
  const doc = docWith(
    ['c', 'https://c.example/', ['News', 'news']],
    ['b', 'https://b.example/'],
    ['a', 'https://a.example/', ['NEWS', 'Art']],
    ['A 2', 'https://a2.example/']
  )
  const { byLabel, unlabeled } = contentsOf(doc)
  assert.deepEqual(ids(byLabel.get('news')), [2, 0])
  assert.deepEqual(ids(byLabel.get('art')), [2])
  assert.deepEqual(ids(unlabeled), [3, 1])
})

test('contents: the groups of duplicates', () => {
  const doc = docWith(['b', 'https://a.example/'], ['c', 'https://c.example/'], ['a', 'https://a.example/?x=1'])
  assert.deepEqual(contentsOf(doc).similar.map(ids), [[2, 0]])
  assert.deepEqual(contentsOf(emptyDoc()), { labels: new Map(), sparks: [], byId: new Map(), byLabel: new Map(), unlabeled: [], similar: [] })
})

test('a URL as people read it: without https, www and the slash at the end', () => {
  assert.equal(shortUrl('https://www.a.example/'), 'a.example')
  assert.equal(shortUrl('http://a.example/x/'), 'a.example/x')
  assert.equal(shortUrl('https://a.example:8080/x/y'), 'a.example:8080/x/y')
  assert.equal(shortUrl('https://my.www.example/www.x'), 'my.www.example/www.x', 'www only in front')
  assert.equal(shortUrl('https://user@a.example/'), 'a.example')
})

test('a URL as people read it: other schemes stay', () => {
  assert.equal(shortUrl('about:config'), 'about:config')
  assert.equal(shortUrl('file:///C:/x.html'), 'file:/C:/x.html')
  assert.equal(shortUrl('web+https://a.example/x'), 'web+https:/x')
  assert.equal(shortUrl('httpsx:x'), 'httpsx:x')
})

test('a URL as people read it: whole, it shows all that tells two duplicates apart', () => {
  assert.equal(shortUrl('https://a.example/x?a=1&b=2#top'), 'a.example/x')
  assert.equal(shortUrl('https://a.example/x?a=1&b=2#top', true), 'a.example/x?a=1&b=2#top')
  assert.equal(shortUrl('https://www.a.example/', true), 'www.a.example/')
  assert.equal(shortUrl('http://a.example/?u=https://b.example/', true), 'http://a.example/?u=https://b.example/')
  assert.equal(shortUrl('https://a.example/caf%C3%A9?q=100%', true), 'a.example/caf%C3%A9?q=100%', 'a % that encodes nothing')
  assert.equal(shortUrl('https://a.example/caf%C3%A9', true), 'a.example/café')
})

test('a URL as people read it: letters instead of their codes, where they are any', () => {
  assert.equal(shortUrl('https://a.example/caf%C3%A9'), 'a.example/café')
  assert.equal(shortUrl('https://a.example/100%/x/'), 'a.example/100%/x')
  assert.equal(shortUrl('not a url/'), 'not a url/')
})

test('a range: from one to the other, whichever comes first', () => {
  const items = ['a', 'b', 'c', 'd']
  assert.deepEqual(rangeOf(items, 'b', 'd'), ['b', 'c', 'd'])
  assert.deepEqual(rangeOf(items, 'a', 'c'), ['a', 'b', 'c'])
  assert.deepEqual(rangeOf(items, 'c', 'a'), ['a', 'b', 'c'])
  assert.deepEqual(rangeOf(items, 'b', 'b'), ['b'])
})

test('a range: without the first only the other, without the other nothing', () => {
  const items = ['a', 'b', 'c']
  assert.deepEqual(rangeOf(items, null, 'b'), ['b'])
  assert.deepEqual(rangeOf(items, 'gone', 'b'), ['b'])
  assert.deepEqual(rangeOf(items, 'a', 'gone'), [])
  assert.deepEqual(rangeOf(items, null, 'gone'), [])
  assert.deepEqual(rangeOf([], 'a', 'b'), [])
})

test('a place from the browser’s history', () => {
  for (const kind of ['all', 'duplicates', 'offline', 'unlabeled']) {
    assert.deepEqual(toPlace({ picked: { kind }, at: [0, 120.5] }), { picked: { kind }, at: [0, 120.5] })
  }
  const label = { picked: { kind: 'label', name: 'News' }, at: [10, 0] }
  assert.deepEqual(toPlace(label), label)
  assert.deepEqual(toPlace({ ...label, more: 1 }), label, 'anything else in it is left out')
})

test('chips are shown while they fit, with room for the count of the others', () => {
  assert.equal(chipsThatFit([], 20, 100), 0)
  assert.equal(chipsThatFit([48, 48], 20, 100), 2, 'exactly full, with the gap between them')
  assert.equal(chipsThatFit([48, 49], 20, 100), 1, 'one px too wide')
  assert.equal(chipsThatFit([30, 30, 30, 30], 20, 100), 2, '30 + 4 + 30 + 4 + 20 = 88')
  assert.equal(chipsThatFit([36, 36, 36], 20, 100), 2, 'exactly full, with the count')
  assert.equal(chipsThatFit([36, 37, 36], 20, 100), 1, 'no room left for the count')
  assert.equal(chipsThatFit([36, 37, 23], 20, 100), 1)
  assert.equal(chipsThatFit([36, 37, 19], 20, 100), 3, 'the last needs less than the count')
})

test('a chip wider than the room is cut short, not left out, while enough of it shows', () => {
  assert.equal(chipsThatFit([500], 20, 100), 1)
  assert.equal(chipsThatFit([500], 20, 10), 1, 'nothing would stand for it but a count')
  assert.equal(chipsThatFit([500, 20], 20, 64), 1, '64 - 20 - 4 = 40')
  assert.equal(chipsThatFit([500, 20], 20, 63), 0)
  assert.equal(chipsThatFit([20, 500], 20, 100), 1, 'only the first is')
})

test('what is no place is none', () => {
  const picked = { kind: 'offline' }
  for (const value of [
    null,
    undefined,
    'offline',
    {},
    { picked },
    { at: [0, 0] },
    { picked, at: [0] },
    { picked, at: [0, 0, 0] },
    { picked, at: [0, '1'] },
    { picked, at: [NaN, 0] },
    { picked: { kind: 'label' }, at: [0, 0] },
    { picked: { kind: 'label', name: 1 }, at: [0, 0] },
    { picked: { kind: 'other', name: 'News' }, at: [0, 0] }
  ]) {
    assert.equal(toPlace(value), null, JSON.stringify(value))
  }
})

test('the name a spark shows: its title, without one its URL as people read it', () => {
  const [titled, bare] = docWith(['News', 'https://www.a.example/'], ['', 'https://www.b.example/']).sparks
  assert.ok(titled && bare)
  assert.equal(nameOf(titled), 'News')
  assert.equal(nameOf(bare), 'b.example')
})
