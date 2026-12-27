// What the page works out from the sparks before it draws anything: which there are by label, those
// alike, URLs as people read them, and how many label chips fit.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { emptyDoc, LabelName, makeView, SparkId, SparkUrl, toLabel, ViewId } from './model.ts'
import type { Doc, Spark } from './model.ts'
import { chipsThatFit, contentsOf, hostOf, letterOf, shortUrl } from './contents.ts'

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
  const { sparks } = contentsOf(doc)
  assert.deepEqual(ids(sparks), [1, 5, 3, 2, 0, 4])
  assert.deepEqual(doc.sparks, before, 'the doc keeps its own order')
})

test('contents: every label A to Z, also a view’s and one without a spark', () => {
  const doc = docWith(['a', 'https://a.example/', ['news', 'Art']])
  doc.views.push(makeView(ViewId.parse(5), 'normal', name('Music')))
  doc.labels = [name('Zebra'), name('NEWS')]
  const { names, byLabel } = contentsOf(doc)
  assert.deepEqual(
    names.map((each) => each.toLowerCase()),
    ['art', 'music', 'news', 'zebra']
  )
  assert.deepEqual([names[0], names[1], names[3]], ['Art', 'Music', 'Zebra'])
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
  assert.deepEqual(contentsOf(emptyDoc()), { names: [], sparks: [], byLabel: new Map(), unlabeled: [], similar: [] })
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

test('the host of a URL, without www', () => {
  assert.equal(hostOf('https://www.example.com:8080/a'), 'example.com')
  assert.equal(hostOf('https://awww.example.com/'), 'awww.example.com')
  assert.equal(hostOf('https://a.www.example.com/'), 'a.www.example.com')
  assert.equal(hostOf('not a URL'), '')
})

test('the letter of a spark: its name, else its host', () => {
  assert.equal(letterOf({ title: ' News', url: 'https://example.com/' }), 'N')
  for (const url of ['https://www.example.com/', 'HTTP://example.com', 'file:///example', 'example.com']) assert.equal(letterOf({ title: ' ', url }), 'e')
  assert.equal(letterOf({ title: '', url: 'a-https://www.b' }), 'a')
})
