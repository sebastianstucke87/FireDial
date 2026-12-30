import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, vi } from 'vitest'

import {
  percent,
  isBlocked,
  isColor,
  isLabelColor,
  isLayout,
  isSparkId,
  isTheme,
  isViewId,
  accentOf,
  addLabels,
  allocSpark,
  allocView,
  canonicalize,
  chipKey,
  chipOrder,
  checkLimits,
  defaultPrefs,
  deleteLabels,
  duplicateGroups,
  findByAddress,
  LabelName,
  mergeDuplicates,
  mergeSparks,
  sameAddress,
  ThumbId,
  emptyDoc,
  isVanilla,
  includeLabels,
  joinLabels,
  joinViews,
  keepExtra,
  knowsExtra,
  labelProblem,
  nameTyped,
  LimitError,
  LIMITS,
  listOf,
  makeView,
  nextViewName,
  normalizePrefs,
  normalizeUrl,
  toTexts,
  removeLabels,
  searchUrl,
  shownName,
  similarGroups,
  sparkSchema,
  SparkId,
  SparkUrl,
  textSchema,
  toHexColor,
  toLabel,
  toLabelName,
  toSparkUrl,
  validItems,
  viewSchema,
  ViewId,
  cut,
  keepPlaces,
  moveInView,
  normalizeOrders,
  withOwnLabel,
  addTo,
  labelKey,
  sameLabel
} from './model.ts'
import type { Doc, Spark, View } from './model.ts'
import { isCalledView, keepSparkCommas, keepViewCommas } from './older.ts'

// Small limits: the limit tests then build 1,000 sparks, not 100,000, which matters for mutation testing.
Object.assign(LIMITS, { views: 20, sparks: 1000, labels: 100 })

test('the search box opens what looks like an address', () => {
  assert.equal(searchUrl('https://a.example/x?y=1'), 'https://a.example/x?y=1')
  assert.equal(searchUrl('about:debugging#/runtime/this-firefox'), 'about:debugging#/runtime/this-firefox')
  assert.equal(searchUrl('file:///C:/a.txt'), 'file:///C:/a.txt')
  assert.equal(searchUrl('example.com'), 'https://example.com')
  assert.equal(searchUrl('  example.com/a/b  '), 'https://example.com/a/b')
  assert.equal(searchUrl('localhost:3000/x'), 'http://localhost:3000/x')
  assert.equal(searchUrl('192.168.1.10:5001'), 'http://192.168.1.10:5001')
})

test('and searches for everything else', () => {
  for (const text of [
    '',
    'firefox',
    'how to tie a tie',
    'a.example with words',
    'word:word',
    '@engine cats',
    '-node.js',
    '-example.com',
    '+example.com',
    '-https://-node.js'
  ])
    assert.equal(searchUrl(text), null, text)
})

test('hex colors can be typed in several ways', () => {
  assert.equal(toHexColor('#4F46E5'), '#4f46e5')
  assert.equal(toHexColor('4f46e5'), '#4f46e5')
  assert.equal(toHexColor('#abc'), '#aabbcc')
  for (const text of ['', '#12', '#12345', '#ggg000', 'red']) assert.equal(toHexColor(text), null, text)
})

test('graphite lives on as the custom color', () => {
  const prefs = normalizePrefs({ color: 'graphite' })
  assert.equal(prefs.color, 'custom')
  assert.equal(prefs.customColor, '#3f3f46')
})

test('settings of an older version are dropped', () => {
  assert.ok(!('previews' in normalizePrefs({ previews: 'fill' })))
})

test('a new FireDial starts with the wide layout', () => {
  assert.equal(normalizePrefs({}).layout, 'wide')
})

test('columns stop at 8', () => {
  assert.equal(normalizePrefs({ columns: 12 }).columns, 8)
})

test('FireDial is vanilla until something in it changed', () => {
  assert.equal(isVanilla(emptyDoc()), true)
  const changes = [
    (doc: ReturnType<typeof emptyDoc>) => {
      doc.prefs.showCounts = false
    },
    (doc: ReturnType<typeof emptyDoc>) => {
      doc.prefs.customColor = '#123456'
    },
    (doc: ReturnType<typeof emptyDoc>) => {
      allocView(doc, 'Second')
    },
    (doc: ReturnType<typeof emptyDoc>) => {
      const [all] = doc.views
      if (all) all.sort = 'date'
    },
    (doc: ReturnType<typeof emptyDoc>) => {
      const url = toSparkUrl('https://a.example/')
      if (url) allocSpark(doc, { title: toLabel('a'), url, thumb: null })
    },
    (doc: ReturnType<typeof emptyDoc>) => {
      doc.labels.push(LabelName.parse('kept'))
    }
  ]
  for (const change of changes) {
    const doc = emptyDoc()
    change(doc)
    assert.equal(isVanilla(doc), false)
  }
})

test('the group sidebar width is in pixels, and the old three steps become their widths', () => {
  assert.equal(normalizePrefs({}).groupWidth, 236)
  assert.deepEqual(
    [1, 2, 3].map((step) => normalizePrefs({ groupWidth: step }).groupWidth),
    [220, 236, 296]
  )
  assert.equal(normalizePrefs({ groupWidth: 312.4 }).groupWidth, 312)
  assert.equal(normalizePrefs({ groupWidth: 20 }).groupWidth, 220)
  assert.equal(normalizePrefs({ groupWidth: 5000 }).groupWidth, 400)
  assert.equal(normalizePrefs({ groupWidth: 0 }).groupWidth, 236)
  assert.equal(normalizePrefs({ groupWidth: 'wide' }).groupWidth, 236)
})

test('text from outside: numbers count, labels and addresses are trimmed', () => {
  assert.equal(textSchema().parse(5), '5')
  assert.equal(textSchema().parse({}), '')
  assert.equal(toLabel('  a  '), 'a')
  assert.equal(toSparkUrl('  https://a.example/ '), 'https://a.example/')
  assert.equal(sparkSchema().parse({ id: 0, title: ' a ', url: ' https://a.example/ ' }).url, 'https://a.example/')
  assert.equal(toHexColor(' #ABC '), '#aabbcc')
})

test('an address someone typed gets https:// unless it has a scheme', () => {
  assert.equal(normalizeUrl(' example.com '), 'https://example.com')
  assert.equal(normalizeUrl(' mailto:a@example.com '), 'mailto:a@example.com')
  assert.equal(normalizeUrl('web+app.x-y:z'), 'web+app.x-y:z')
  assert.equal(normalizeUrl('example.com/x:y'), 'https://example.com/x:y')
  assert.equal(normalizeUrl('1a:b'), 'https://1a:b')
})

test('the search box tells addresses from searches exactly', () => {
  assert.equal(searchUrl('http://a b'), null)
  assert.equal(searchUrl('http://example.com'), 'http://example.com')
  assert.equal(searchUrl('example.com/?u=http://x'), 'https://example.com/?u=http://x')
  assert.equal(searchUrl('!!example.com'), null)
  assert.equal(searchUrl('example.com>'), null)
  assert.equal(searchUrl('[::1]:8080'), 'http://[::1]:8080')
  assert.equal(searchUrl('example.com/localhost'), 'https://example.com/localhost')
  assert.equal(searchUrl('192.168.10.10:5001'), 'http://192.168.10.10:5001')
})

test('the default settings, and the accent of each color', () => {
  assert.deepEqual(defaultPrefs(), {
    columns: 5,
    density: 3,
    groupWidth: 236,
    theme: 'system',
    color: 'firedial',
    customColor: '#3f3f46',
    showTitle: true,
    showIcons: false,
    showCounts: true,
    layout: 'wide',
    showLabels: true,
    showAll: true,
    showDuplicates: true,
    showEmpty: true,
    showOffline: true,
    showUnlabeled: true,
    viewSort: 'manual',
    labelListSort: 'name',
    labelSort: 'name',
    labelColor: 'monochrome',
    mergeDuplicates: true
  })
  assert.deepEqual(emptyDoc().prefs, defaultPrefs())
  assert.equal(accentOf({ ...defaultPrefs(), color: 'custom' }), '#3f3f46')
  assert.deepEqual([normalizePrefs({ showTitle: 'x' }).showTitle, normalizePrefs({ showCounts: 'x' }).showCounts], [true, true])
})

test('the named colors are those of the stylesheet', () => {
  const tokens = readFileSync('shared/tokens.css', 'utf8')
  for (const color of ['firedial', 'rose', 'berry', 'violet', 'ocean', 'teal', 'forest'] as const)
    assert.ok(tokens.includes(`  --${color}: ${accentOf({ ...defaultPrefs(), color })};`), color)
})

test('settings from before merging duplicates came keep duplicates', () => {
  assert.equal(normalizePrefs({ columns: 5 }).mergeDuplicates, false)
  assert.equal(normalizePrefs({ mergeDuplicates: 'x' }).mergeDuplicates, false)
  assert.equal(normalizePrefs({ mergeDuplicates: true }).mergeDuplicates, true)
})

test('views keep their own order unless a sort that views have is set', () => {
  for (const sort of ['manual', 'name', 'date']) assert.equal(normalizePrefs({ viewSort: sort }).viewSort, sort)
  for (const raw of [{ columns: 5 }, { viewSort: 'address' }, { viewSort: 1 }]) assert.equal(normalizePrefs(raw).viewSort, 'manual')
})

test('the sparks in labels go by name unless a sort that labels have is set', () => {
  for (const sort of ['name', 'address', 'date']) assert.equal(normalizePrefs({ labelSort: sort }).labelSort, sort)
  for (const raw of [{ columns: 5 }, { labelSort: 'manual' }, { labelSort: 1 }]) assert.equal(normalizePrefs(raw).labelSort, 'name')
})

test('Duplicates, Empty, Offline and Unlabeled show unless hidden, also with a broken value', () => {
  for (const key of ['showDuplicates', 'showEmpty', 'showOffline', 'showUnlabeled'] as const) {
    assert.equal(normalizePrefs({ columns: 5 })[key], true, key)
    assert.equal(normalizePrefs({ [key]: 'x' })[key], true, key)
    assert.equal(normalizePrefs({ [key]: false })[key], false, key)
  }
})

const at = (text: string): SparkUrl => SparkUrl.parse(text)
const thumb = (text: string): ThumbId => ThumbId.parse(text)

test('the same address: as Firefox stores it, # and www count', () => {
  assert.equal(sameAddress('https://a.example'), sameAddress('https://a.example/'))
  assert.equal(sameAddress('HTTPS://A.example/x'), 'https://a.example/x')
  assert.notEqual(sameAddress('https://a.example/'), sameAddress('https://www.a.example/'))
  assert.notEqual(sameAddress('https://a.example/'), sameAddress('http://a.example/'))
  assert.notEqual(sameAddress('https://a.example/#x'), sameAddress('https://a.example/'))
  assert.equal(sameAddress('not a url'), 'not a url')
  const doc = emptyDoc()
  const spark = allocSpark(doc, { title: toLabel('A'), url: at('https://a.example'), thumb: null })
  assert.equal(findByAddress(doc.sparks, 'https://a.example/'), spark)
  assert.equal(findByAddress(doc.sparks, 'https://b.example/'), undefined)
})

test('duplicates are found by address, in All order', () => {
  const doc = emptyDoc()
  const [a, b, c, d] = ['https://a.example/', 'https://b.example/', 'https://a.example', 'https://b.example/'].map((url, index) =>
    allocSpark(doc, { title: toLabel(String(index)), url: at(url), thumb: null })
  )
  allocSpark(doc, { title: toLabel('alone'), url: at('https://c.example/'), thumb: null })
  assert.deepEqual(duplicateGroups(doc.sparks), [
    [a, c],
    [b, d]
  ])
})

test('merging duplicates: labels of all, the highest place, the newest name, the sharpest preview', () => {
  const doc = emptyDoc()
  const work = allocView(doc, 'Work')
  const home = allocView(doc, 'Home')
  const other = allocSpark(doc, { title: toLabel('Other'), url: at('https://o.example/'), thumb: null, labels: [work.title] })
  const old = allocSpark(doc, { title: toLabel('Old'), url: at('https://a.example/'), thumb: thumb('small'), labels: [work.title] })
  const sharp = allocSpark(doc, { title: toLabel('Sharp'), url: at('https://a.example'), thumb: thumb('big'), labels: [home.title, work.title] })
  const plain = allocSpark(doc, { title: toLabel('Newest'), url: at('https://a.example/'), thumb: null, labels: [] })
  canonicalize(doc)
  work.sort = 'manual'
  work.order = [sharp.id, other.id, old.id]
  const gone = mergeDuplicates(
    doc,
    new Map([
      [thumb('small'), 10],
      [thumb('big'), 20]
    ])
  )
  assert.equal(gone, 2)
  assert.deepEqual(work.order, [plain.id, other.id, plain.id], 'every place one of them had')
  canonicalize(doc)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title, spark.thumb, spark.labels]),
    [
      [other.id, 'Other', null, ['Work']],
      [plain.id, 'Newest', 'big', ['Work', 'Home']]
    ]
  )
  assert.deepEqual(work.order, [plain.id, other.id], 'the highest place')
  assert.deepEqual(home.order, [plain.id])
  assert.deepEqual(doc.views.find((view) => view.kind === 'all')?.order, [other.id, plain.id])
})

test('merging duplicates: age, not place, picks the name; of equally sharp previews the newer', () => {
  const doc = emptyDoc()
  const older = allocSpark(doc, { title: toLabel('Older'), url: at('https://a.example/'), thumb: thumb('old') })
  const newer = allocSpark(doc, { title: toLabel('Newer'), url: at('https://a.example/'), thumb: thumb('new') })
  const oldest = allocSpark(doc, { title: toLabel('Oldest'), url: at('https://b.example/'), thumb: thumb('sharp') })
  const newest = allocSpark(doc, { title: toLabel('Newest'), url: at('https://b.example/'), thumb: thumb('blurry') })
  doc.sparks = [newer, older, newest, oldest] // moved: All's order isn't their age
  const sharpness = new Map([
    [thumb('old'), 5],
    [thumb('new'), 5],
    [thumb('sharp'), 9],
    [thumb('blurry'), 1]
  ])
  assert.equal(mergeDuplicates(doc, sharpness), 2)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.title, spark.thumb]),
    [
      ['Newer', 'new'],
      ['Newest', 'sharp']
    ]
  )
})

test('merging duplicates: keep names the one whose name stays, equally sharp previews go by age', () => {
  const doc = emptyDoc()
  const first = allocSpark(doc, { title: toLabel('First'), url: at('https://a.example/'), thumb: thumb('one') })
  const second = allocSpark(doc, { title: toLabel('Second'), url: at('https://a.example/'), thumb: thumb('two') })
  assert.equal(mergeDuplicates(doc, new Map(), first.id), 1)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title, spark.thumb]),
    [[first.id, 'First', 'two']]
  )
  assert.equal(second.title, 'Second')
  assert.equal(mergeDuplicates(doc, new Map()), 0, 'nothing left to merge')
})

test('merging duplicates: no preview never wins, labels stop at the limit', () => {
  const doc = emptyDoc()
  const many = Array.from({ length: LIMITS.labelsPerSpark }, (_, index) => LabelName.parse(`l${index}`))
  allocSpark(doc, { title: toLabel('A'), url: at('https://a.example/'), thumb: thumb('one'), labels: many })
  allocSpark(doc, { title: toLabel('B'), url: at('https://a.example/'), thumb: null, labels: [LabelName.parse('extra')] })
  mergeDuplicates(doc, new Map())
  const [merged] = doc.sparks
  assert.ok(merged)
  assert.equal(merged.thumb, 'one')
  assert.equal(merged.labels.length, LIMITS.labelsPerSpark)
  assert.ok(merged.labels.includes(LabelName.parse('extra')), 'the kept one comes first')
})

// The groups of similar sparks, given as [title, URL], by their places in the list.
function similar(...sparks: (readonly [string, string])[]): number[][] {
  const items = sparks.map(([title, url], id) => ({ id: SparkId.parse(id), title, url, labels: [] }))
  return similarGroups(items).map((group) => group.map((spark) => spark.id))
}
const pair = (a: string, b: string): boolean => similar(['a', a], ['b', b]).length === 1

test('similar: the same title on one domain, whatever the case and spaces; sparks without one are not', () => {
  assert.deepEqual(similar(['Foo  Bar', 'https://a.example/1'], ['foo bar ', 'https://a.example/2'], ['Foo', 'https://a.example/3']), [[0, 1]])
  assert.deepEqual(similar(['', 'https://a.example/1'], ['', 'https://a.example/2'], ['  ', 'https://a.example/3'], [' ', 'https://a.example/4']), [])
  assert.deepEqual(similar(), [])
})

test('similar: the same title on different domains is not: subdomain and port count, http or https does not', () => {
  const named = (a: string, b: string): boolean => similar(['a', a], ['a', b]).length === 1
  assert.ok(named('https://a.example/x', 'http://a.example/y'))
  assert.ok(named('https://a.example:443/x', 'https://A.example/y'))
  assert.ok(named('file:///C:/x', 'file:///C:/y'))
  assert.ok(named('about:config', 'about:addons'))
  assert.ok(!named('https://a.example/x', 'https://b.example/x'))
  assert.ok(!named('https://a.example/x', 'https://www.a.example/x'))
  assert.ok(!named('https://a.example/x', 'https://sub.a.example/x'))
  assert.ok(!named('https://a.example/x', 'https://a.example:8080/x'))
  assert.ok(!named('file:///C:/x', 'about:config'))
  assert.ok(!named('file:///C:/x', 'https://file/x'))
})

test('similar: the same page, whatever the scheme or a slash at the end', () => {
  assert.ok(pair('https://a.example/x', 'http://a.example/x'))
  assert.ok(pair('https://a.example/x', 'https://a.example/x/'))
  assert.ok(!pair('https://www.a.example/x', 'https://a.example/x'))
  assert.ok(pair('https://a.example', 'https://A.example/'))
  assert.ok(pair('https://a.example/x', 'https://a.example/x'))
  assert.ok(!pair('https://a.example/x', 'https://a.example/y'))
  assert.ok(!pair('https://a.example/x', 'https://a.example/x/y'))
  assert.ok(!pair('https://a.example/x/y', 'https://a.example/xy'))
  assert.ok(!pair('https://a.example/', 'https://b.example/'))
  assert.ok(!pair('https://sub.a.example/', 'https://a.example/'))
  assert.ok(!pair('https://a.example:8080/', 'https://a.example/'))
  assert.ok(!pair('ftp://a.example/', 'https://a.example/'), 'another scheme is another page')
  assert.ok(!pair('ftp://www.a.example/', 'ftp://a.example/'))
  assert.ok(!pair('web+https://a.example/', 'https://a.example/'))
  assert.ok(!pair('httpsx://a.example/', 'https://a.example/'))
})

test('similar: one URL has all the parameters of the other, in any order, and the part after # counts as one', () => {
  assert.ok(pair('https://a.example/x', 'https://a.example/x?utm=1'))
  assert.ok(pair('https://a.example/x?b=2&a=1', 'https://a.example/x?a=1&b=2&c=3'))
  assert.ok(pair('https://a.example/x?b=2&a=1&c=3', 'https://a.example/x?a=1&b=2'))
  assert.ok(!pair('https://a.example/x?a=1', 'https://a.example/x?a=2'))
  assert.ok(!pair('https://a.example/x?a=1&c=1', 'https://a.example/x?a=1&b=1'))
  assert.ok(!pair('https://a.example/x?a=b', 'https://a.example/x?ab'))
  assert.ok(pair('https://a.example/x#top', 'https://a.example/x'))
  assert.ok(pair('https://a.example/x?a=1#', 'https://a.example/x?a=1'))
  assert.ok(pair('https://a.example/x?a=1#', 'https://a.example/x?a=1#y'), 'an empty one is none')
  assert.ok(!pair('https://a.example/x#one', 'https://a.example/x#two'))
  assert.ok(!pair('https://a.example/x?a=1', 'https://a.example/x#a=1'))
  assert.ok(!pair('https://a.example/x?a=1', 'https://a.example/x#two'))
})

test('similar: of many URLs of one page, only those that have all the parameters of another', () => {
  const video = 'https://a.example/watch'
  // They share a parameter, and each has one of its own.
  const apart = [`${video}?list=1&v=1`, `${video}?list=1&v=2`, `${video}?v=3&list=1`, `${video}?list=2&v=4`]
  const named = (urls: string[]): (readonly [string, string])[] => urls.map((url, index) => [`Video ${index}`, url])
  assert.deepEqual(similar(...named(apart)), [])
  // Each parameter is shared, but never all of them.
  assert.deepEqual(similar(...named([`${video}?a=1&b=1`, `${video}?a=1&b=2`, `${video}?a=2&b=1`])), [])
  // All in another one, whose rarest parameter isn't the first, whichever of the two comes first.
  assert.deepEqual(similar(...named([...apart, `${video}?list=1&v=2&t=5`])), [[1, 4]])
  assert.deepEqual(similar(...named([`${video}?t=5&list=1&v=2`, ...apart])), [[0, 2]])
  // Only the shared one: all that have it.
  assert.deepEqual(similar(...named([...apart, `${video}?list=1`])), [[0, 1, 2, 4]])
  // None: every one of that page, and no other page.
  assert.deepEqual(similar(...named([...apart, video, 'https://a.example/other?list=1&v=1'])), [[0, 1, 2, 3, 4]])
  assert.deepEqual(similar(...named([video, ...apart])), [[0, 1, 2, 3, 4]])
})

test('similar: an address that is none only matches itself', () => {
  assert.ok(pair('not a url', 'not a url'))
  assert.ok(!pair('not a url', 'not a url/'))
  assert.ok(!pair('not a url', 'https://a.example/'))
})

test('similar: what is linked by others is one group, however long the chain', () => {
  // 0–1 by page, 1–2 by title, 2–3 by page; 4 and 5 by title; 6 by nothing.
  assert.deepEqual(
    similar(
      ['a', 'https://a.example/'],
      ['b', 'http://a.example'],
      ['B', 'https://a.example/b?x=1'],
      ['c', 'https://a.example/b'],
      ['d', 'https://c.example/1'],
      ['d', 'https://c.example/2'],
      ['e', 'https://e.example/']
    ),
    [
      [0, 1, 2, 3],
      [4, 5]
    ]
  )
  // Two pages that differ meet through the plain one, first and last in the list.
  assert.deepEqual(similar(['a', 'https://a.example/#1'], ['b', 'https://a.example/#2'], ['c', 'https://a.example/']), [[0, 1, 2]])
  assert.deepEqual(similar(['c', 'https://a.example/'], ['a', 'https://a.example/#1'], ['b', 'https://a.example/#2']), [[1, 2, 0]])
})

test('similar: groups and their sparks go by name, by the address without one, then by age', () => {
  assert.deepEqual(
    similar(
      ['zoo', 'https://a.example/'],
      ['Yak', 'https://a.example/?a'],
      ['b', 'https://1.example/1'],
      ['', 'https://ant.example/?a'],
      ['', 'https://ant.example/'],
      ['B', 'https://1.example/2'],
      ['b', 'https://1.example/3']
    ),
    [
      [4, 3],
      [2, 5, 6],
      [1, 0]
    ]
  )
  const same = (id: number): { id: SparkId; title: string; url: string; labels: never[] } => ({
    id: SparkId.parse(id),
    title: 'x',
    url: 'https://x.example/',
    labels: []
  })
  assert.deepEqual(
    similarGroups([same(3), same(1), same(2)]).map((group) => group.map((spark) => spark.id)),
    [[1, 2, 3]]
  )
})

test('sparks of one page become one with the URL that has all the parameters, others keep their own', () => {
  for (const [urls, left] of [
    [['docs', 'docs?from=mail'], 'docs?from=mail'],
    [['docs?a=1', 'docs', 'docs?a=1&b=2#top'], 'docs?a=1&b=2#top'],
    [['docs/', 'docs'], 'docs/'],
    [['docs', 'manual?from=mail'], 'docs'],
    [['docs', 'docs?id=1', 'docs?id=2'], 'docs']
  ] as const) {
    const doc = emptyDoc()
    for (const path of urls) allocSpark(doc, { title: toLabel('s'), url: at(`https://a.example/${path}`), thumb: null })
    mergeSparks(
      doc,
      doc.sparks.map((spark) => spark.id)
    )
    assert.deepEqual(
      doc.sparks.map((spark) => spark.url),
      [`https://a.example/${left}`]
    )
  }
})

test('sparks that become one: the first of them stays, with the labels of all, in the first place one of them had', () => {
  const doc = emptyDoc()
  const work = allocView(doc, 'Work')
  const make = (title: string, image: string | null, ...labels: string[]): Spark =>
    allocSpark(doc, { title: toLabel(title), url: at(`https://${title}.example/`), thumb: image === null ? null : thumb(image), labels: labels.map(name) })
  const [a, b, c, d] = [make('a', 'one', 'Work', 'x'), make('b', null, 'Work'), make('c', null, 'work', 'y'), make('d', 'two', 'z')]
  canonicalize(doc)
  work.sort = 'manual'
  work.order = [b.id, a.id, c.id]
  mergeSparks(doc, [c.id, d.id, a.id])
  canonicalize(doc)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title, spark.url, spark.thumb, spark.labels]),
    [
      [c.id, 'c', 'https://c.example/', 'two', ['work', 'y', 'z', 'x']],
      [b.id, 'b', 'https://b.example/', null, ['Work']]
    ],
    'without a preview it takes the first one there is'
  )
  assert.deepEqual(doc.views[0]?.order, [c.id, b.id])
  assert.deepEqual(work.order, [b.id, c.id])
})

test('a spark that has a preview keeps it when others become part of it; without any there is none', () => {
  for (const [images, left] of [
    [['mine', 'other'], 'mine'],
    [[null, null], null]
  ] as const) {
    const doc = emptyDoc()
    for (const image of images) allocSpark(doc, { title: toLabel('s'), url: at('https://s.example/'), thumb: image && thumb(image) })
    mergeSparks(
      doc,
      doc.sparks.map((spark) => spark.id)
    )
    assert.deepEqual(
      doc.sparks.map((spark) => spark.thumb),
      [left]
    )
  }
})

test('fewer than two sparks to become one change nothing, nor do more labels than fit', () => {
  const doc = emptyDoc()
  const url = at('https://a.example/')
  const many = Array.from({ length: LIMITS.labelsPerSpark }, (_, index) => name(`l${index}`))
  const [a, b] = [
    allocSpark(doc, { title: toLabel('a'), url, thumb: null, labels: many }),
    allocSpark(doc, { title: toLabel('b'), url, thumb: thumb('b'), labels: [name('x')] })
  ]
  const before = structuredClone(doc)
  for (const ids of [[], [a.id], [a.id, a.id], [a.id, SparkId.parse(99)], [SparkId.parse(98), SparkId.parse(99)]]) mergeSparks(doc, ids)
  assert.deepEqual(doc, before)
  assert.throws(() => mergeSparks(doc, [a.id, b.id]), LimitError)
  assert.deepEqual(doc, before)
})

test('new views get the next ids an older FireDial leaves free', () => {
  const doc = emptyDoc()
  // Two are left out each time: an older FireDial gives them to its Unlabeled and Offline.
  assert.deepEqual([allocView(doc, 'a').id, allocView(doc, 'b').id, doc.nextViewId], [3, 6, 7])
})

test('a new view is numbered one above the highest "New View #n"', () => {
  const titles = ['New View #2', 'x New View #20', 'New View #30x', 'New View #12', 'Other']
  const views = titles.flatMap((title, id) => {
    const name = toLabelName(title)
    return name ? [makeView(ViewId.parse(id), 'normal', name)] : []
  })
  assert.equal(nextViewName(views), 'New View #13')
})

test('a doc always has All once, each other view once by its id, and each kept label once', () => {
  const doc: Doc = { ...emptyDoc(), views: [], labels: [name('a'), name('b'), name('A')], nextViewId: 5 }
  canonicalize(doc)
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.kind, view.title]),
    [[7, 'all', 'All']]
  )
  assert.equal(doc.nextViewId, 8)
  assert.deepEqual(doc.labels, ['a', 'b'])
  const work = name('Work')
  doc.views.push(makeView(ViewId.parse(20), 'normal', work), makeView(ViewId.parse(21), 'normal', name('work')), makeView(ViewId.parse(22), 'all', work))
  doc.views.push(makeView(ViewId.parse(20), 'normal', name('Again')))
  canonicalize(doc)
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.title]),
    [
      [7, 'All'],
      [20, 'Work'],
      [21, 'work']
    ],
    'two may be called the same'
  )
})

test('a missing All comes first; one that is there stays where it is', () => {
  const kinds = (doc: Doc): string[] => doc.views.map((view) => view.kind)
  const moved = emptyDoc()
  const work = allocView(moved, 'Work')
  const [all] = moved.views
  assert.ok(all)
  moved.views = [work, all]
  canonicalize(moved)
  assert.deepEqual(kinds(moved), ['normal', 'all'])
  moved.views = [work]
  canonicalize(moved)
  assert.deepEqual(kinds(moved), ['all', 'normal'])
})

test('the limits themselves are allowed, one more is not', () => {
  const doc = emptyDoc()
  const url = SparkUrl.parse('https://a.example/')
  const fill = (views: number, sparks: number): void => {
    doc.views = Array.from({ length: views }, (_, id) => makeView(ViewId.parse(id), 'normal', name(`v${id}`)))
    doc.sparks = Array.from({ length: sparks }, (_, id) => ({ id: SparkId.parse(id), title: toLabel('s'), url, thumb: null, labels: [] }))
  }
  fill(LIMITS.views, 0)
  checkLimits(doc)
  fill(LIMITS.views + 1, 0)
  assert.throws(() => checkLimits(doc), new LimitError(`FireDial holds at most ${LIMITS.views} views`))
  fill(1, LIMITS.sparks)
  checkLimits(doc)
  fill(1, LIMITS.sparks + 1)
  assert.throws(() => checkLimits(doc), new LimitError(`FireDial holds at most ${LIMITS.sparks} sparks`))
  const labels = (count: number): Doc => ({ ...emptyDoc(), labels: Array.from({ length: count }, (_, index) => name(`l${index}`)) })
  checkLimits(labels(LIMITS.labels))
  assert.throws(() => checkLimits(labels(LIMITS.labels + 1)), new LimitError(`FireDial holds at most ${LIMITS.labels} labels`))
})

function name(text: string): LabelName {
  const label = toLabelName(text)
  assert.ok(label, text)
  return label
}

const sparkWith = (id: number, ...labels: unknown[]): Spark => sparkSchema().parse({ id, title: 's', url: 'https://a.example/', thumb: null, labels })

test('a label keeps its case and spaces, tidied', () => {
  assert.equal(toLabelName('  Trip   to Rome '), 'Trip to Rome')
  assert.equal(toLabelName('#docs:api'), '#docs:api')
})

test('a label holds its limits exactly', () => {
  assert.equal(labelProblem('x'.repeat(LIMITS.label)), null)
  assert.match(labelProblem('x'.repeat(LIMITS.label + 1)) ?? '', /^Names can't be over 400 characters$/)
  assert.equal(labelProblem('äöü'), null, 'characters, not bytes')
  for (const text of ['', '   ']) assert.equal(labelProblem(text), 'Add a name', text)
  assert.equal(labelProblem('a, b'), null)
})

test('a name typed comes back tidy, or the error says what is wrong with it', () => {
  assert.equal(nameTyped('  a, b '), 'a, b')
  assert.throws(() => nameTyped(' '), new LimitError('Add a name'))
  assert.throws(() => nameTyped('x'.repeat(LIMITS.label + 1)), new LimitError("Names can't be over 400 characters"))
})

test('a spark keeps each valid label once whatever the case, and all of them: two browsers may have added more than the limit', () => {
  assert.deepEqual(sparkWith(0, 'docs', 'Docs', 'two words', '', 7, 'a,b').labels, ['docs', 'two words', 'a,b'])
  const many = Array.from({ length: LIMITS.labelsPerSpark + 1 }, (_, index) => `label${index}`)
  assert.equal(sparkWith(0, ...many).labels.length, LIMITS.labelsPerSpark + 1)
  assert.deepEqual(sparkSchema().parse({ id: 0, title: 's', url: 'https://a.example/' }).labels, [], 'sparks from before labels')
  assert.deepEqual(sparkSchema().parse({ id: 0, title: 's', url: 'https://a.example/', labels: 'docs' }).labels, [])
})

test('labels are the same in a Turkish browser', () => {
  const asTurkish = vi.spyOn(String.prototype, 'toLocaleLowerCase').mockImplementation(function (this: string) {
    return this.replaceAll('I', 'ı').toLowerCase()
  })
  assert.equal(labelKey('WIKI in Turkey'), 'wiki in turkey')
  assert.equal(sameLabel('HILFE', 'hilfe'), true)
  assert.equal(asTurkish.mock.calls.length, 0)
})

test('adding and removing on a selection counts only the sparks that changed', () => {
  const sparks = [sparkWith(0, 'docs'), sparkWith(1), sparkWith(2, 'docs api')]
  assert.equal(addLabels(sparks, [name('Docs')]), 2)
  assert.equal(addLabels(sparks, [name('docs')]), 0)
  assert.equal(removeLabels(sparks, ['DOCS']), 3)
  assert.deepEqual(
    sparks.map((spark) => spark.labels),
    [[], [], ['docs api']]
  )
  assert.equal(removeLabels(sparks, ['docs']), 0)
})

test('adding to a full spark changes no spark at all', () => {
  const full = Array.from({ length: LIMITS.labelsPerSpark }, (_, index) => `label${index}`)
  const sparks = [sparkWith(0), sparkWith(1, ...full)]
  assert.throws(() => addLabels(sparks, [name('more')]), LimitError)
  assert.deepEqual(sparks[0]?.labels, [])
  assert.equal(addLabels(sparks, [name('label0')]), 1, 'one it has already fits')
})

test('label settings fall back to their defaults', () => {
  assert.equal(normalizePrefs({}).showLabels, true)
  assert.equal(normalizePrefs({}).showAll, true)
  assert.equal(normalizePrefs({ showAll: false }).showAll, false)
  assert.equal(normalizePrefs({ showAll: false }).showDuplicates, true, 'each on its own')
  assert.equal(normalizePrefs({ showAll: 'no' }).showAll, true)
  assert.equal(normalizePrefs({ labelColor: 'colorful' }).labelColor, 'colorful')
  assert.equal(normalizePrefs({ labelColor: 'rainbow' }).labelColor, defaultPrefs().labelColor)
})

test('the one setting for the built-in views from an older FireDial carries over to All, not to the other entries', () => {
  const old = normalizePrefs({ showBuiltIn: false })
  assert.equal(old.showAll, false)
  assert.equal(old.showDuplicates, true)
  assert.equal('showBuiltIn' in old, false, 'and goes')
  assert.equal(normalizePrefs({ showBuiltIn: true }).showAll, true)
  assert.equal(normalizePrefs({ showBuiltIn: false, showAll: true }).showAll, true, 'a newer one wins')
  assert.deepEqual(normalizePrefs(null), defaultPrefs())
})

test('All is called All and has its own rule again, whatever was stored', () => {
  const doc = emptyDoc()
  const word = name('x')
  const [all] = doc.views
  assert.ok(all)
  all.title = name('Everything')
  all.rule = { all: false, include: [word], exclude: [word], words: [word], order: ['text x', 'label x'] }
  canonicalize(doc)
  assert.deepEqual([all.title, all.rule], ['All', { all: true, include: [], exclude: [], words: [], order: [] }])
})

test('a list leaves out views of a kind that is gone; one without a kind, or an unknown one, is normal', () => {
  const read = (view: object): string[] => validItems(viewSchema(), [{ id: 3, title: 'x', ...view }]).map((each) => each.kind)
  for (const kind of ['unsorted', 'unlabeled', 'offline', 'organize']) assert.deepEqual(read({ kind }), [], kind)
  for (const kind of ['all', 'normal']) assert.deepEqual(read({ kind }), [kind], kind)
  for (const view of [{}, { kind: undefined }, { kind: null }, { kind: 'odd' }, { kind: 5 }]) assert.deepEqual(read(view), ['normal'], JSON.stringify(view))
  assert.deepEqual(
    listOf(viewSchema())
      .parse([{ id: 1, kind: 'offline' }, { id: 2 }])
      .map((view) => view.id),
    [2]
  )
})

test('the words of a rule: any text, each once and tidied', () => {
  const read = (words: unknown): string[] => viewSchema().parse({ id: 0, title: 'x', rule: { words } }).rule.words
  assert.deepEqual(read([' by  bus', 'By Bus', 'a, b', '', ' ', 5, 'x'.repeat(LIMITS.label + 1)]), ['by bus', 'a, b', 'x'.repeat(LIMITS.label)])
  assert.deepEqual(read('rome'), [])
})

test('a rule names as many labels as it likes', () => {
  const many = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => `l${index}`)
  const { rule } = viewSchema().parse({ id: 0, title: 'x', rule: { all: true, include: [...many, 'L0', 5], exclude: many } })
  assert.deepEqual(rule, { all: true, include: many, exclude: many, words: [], order: [] })
  assert.deepEqual(viewSchema().parse({ id: 0, title: 'x', rule: { include: 'a' } }).rule, { all: false, include: [], exclude: [], words: [], order: [] })
})

test('local addresses get http, with the whole IP address', () => {
  assert.equal(searchUrl('10.0.0.12:8080'), 'http://10.0.0.12:8080')
  assert.equal(searchUrl('1.2.3.example'), 'https://1.2.3.example')
})

test('sparks with a local, browser or script URL are copied, never opened', () => {
  for (const url of [
    'file:///C:/a.txt',
    'about:config',
    'chrome://settings',
    'javascript:alert(1)',
    ' JavaScript:alert(1)',
    'vbscript:x',
    'data:text/html,<script>',
    'blob:https://a.example/1'
  ])
    assert.equal(isBlocked(url), true, url)
  for (const url of ['https://a.example', 'http://localhost:3000', 'ftp://a.example', 'https://a.example/?u=javascript:x'])
    assert.equal(isBlocked(url), false, url)
})

test('the checks tell valid ids and choices from anything else', () => {
  for (const isId of [isSparkId, isViewId]) {
    assert.deepEqual([0, 7].map(isId), [true, true])
    assert.deepEqual([-1, 1.5, '3', null].map(isId), [false, false, false, false])
  }
  const checks = [
    [isTheme, 'dark', 'dim'],
    [isColor, 'teal', 'graphite'],
    [isLayout, 'rows', 'grid'],
    [isLabelColor, 'solid', 'rainbow']
  ] as const
  for (const [check, valid, other] of checks) assert.deepEqual([check(valid), check(other), check(undefined)], [true, false, false])
})

test('a progress text is in whole percent, rounded down, and without a total just what is going on', () => {
  assert.equal(percent('Syncing', 1, 3), 'Syncing 33%')
  assert.equal(percent('Deleting', 199, 200), 'Deleting 99%')
  assert.equal(percent('Importing', 5, 5), 'Importing 100%')
  assert.equal(percent('Deleting', 0, 0), 'Deleting')
})

test('without a title, only the scheme and a leading www. drop from the shown address', () => {
  const shown = (url: string): string => shownName({ id: SparkId.parse(0), title: '', url, labels: [] })
  assert.equal(shown('https://a.example/www.b'), 'a.example/www.b')
  assert.equal(shown('a.example/re:x'), 'a.example/re:x')
})

test('what is stored knows words, or an order, if any of its views has them', () => {
  assert.equal(knowsExtra([{ rule: {} }, { rule: { words: [] } }], 'words'), true)
  assert.equal(knowsExtra([{ rule: {} }, { rule: { words: [] } }], 'order'), false)
  assert.equal(knowsExtra([{ rule: {} }, { rule: { words: [], order: [] } }], 'order'), true)
  assert.equal(knowsExtra([{ order: [], rule: { order: 'x' } }], 'order'), false, 'the order of the sparks is another one')
  for (const stored of [[{ rule: {} }], [], 'views']) assert.equal(knowsExtra(stored, 'words'), false)
})

// A view with this filter.
const viewWith = (id: number, title: string, rule: Partial<Record<'include' | 'exclude' | 'words' | 'order', string[]> & { all: boolean }>): View => {
  const { all = false, include = [], exclude = [], words = [], order = [] } = rule
  return { ...makeView(ViewId.parse(id), 'normal', name(title)), rule: { all, include: include.map(name), exclude: exclude.map(name), words, order } }
}

test('each view keeps its own words here, one that is not here keeps those it came with', () => {
  const view = (id: number, word: string): View => viewWith(id, `v${id}`, { words: [word] })
  const doc = { ...emptyDoc(), views: [view(1, 'x'), view(2, 'y'), view(3, 'new')] }
  keepExtra(doc, { ...emptyDoc(), views: [view(1, 'a'), view(2, 'b')] }, 'words')
  assert.deepEqual(
    doc.views.map((each) => each.rule.words),
    [['a'], ['b'], ['new']]
  )
})

test('each view keeps its own order of chips here, for those its rule still has', () => {
  const doc = {
    ...emptyDoc(),
    views: [viewWith(1, 'v1', { include: ['a', 'c'], words: ['x'] }), viewWith(2, 'v2', { include: ['a', 'b'], order: ['label b', 'label a'] })]
  }
  const own = { ...emptyDoc(), views: [viewWith(1, 'v1', { include: ['a', 'b'], words: ['x'], order: ['text x', 'label b', 'label a'] })] }
  keepExtra(doc, own, 'order')
  assert.deepEqual(
    doc.views.map((each) => each.rule),
    [
      { all: false, include: ['a', 'c'], exclude: [], words: ['x'], order: ['text x', 'label a', 'label c'] },
      { all: false, include: ['a', 'b'], exclude: [], words: [], order: ['label b', 'label a'] }
    ]
  )
  assert.deepEqual(own.views[0]?.rule.order, ['text x', 'label b', 'label a'], 'what is here stays')
})

test('strict goes with the order: kept here when the other side knows neither, whatever its words', () => {
  const strict = { ...viewWith(1, 'v1', { include: ['a'] }), rule: { ...viewWith(1, 'v1', { include: ['a'] }).rule, strict: true as const } }
  const after = (extra: 'words' | 'order', own: View): boolean | undefined => {
    const doc = { ...emptyDoc(), views: [viewWith(1, 'v1', { include: ['a'] })] }
    keepExtra(doc, { ...emptyDoc(), views: [own] }, extra)
    return doc.views[0]?.rule.strict
  }
  assert.equal(after('order', strict), true)
  assert.equal(after('words', strict), true)
  assert.equal(after('order', viewWith(1, 'v1', { include: ['a'] })), undefined)
})

const orderIn = (view: View | undefined): string[] => view?.rule.order ?? assert.fail('no view')

test('a chip is known by what it is and its text, whatever the case', () => {
  assert.equal(chipKey('label', ' Trip  to Rome'), 'label trip to rome')
  assert.equal(chipKey('text', 'Rome'), 'text rome')
})

test('the chips of a rule show in its order, then those it does not name: included, excluded, texts', () => {
  const chips = (order: string[]): string[] => chipOrder(viewWith(1, 'v', { include: ['B', 'a'], exclude: ['c'], words: ['Rome', 'a'], order }).rule)
  assert.deepEqual(chips([]), ['label b', 'label a', 'label c', 'text rome', 'text a'])
  assert.deepEqual(chips(['text a', 'label c', 'label gone', 'text a']), ['text a', 'label c', 'label b', 'label a', 'text rome'])
})

test('the stored order of a rule names its chips and nothing else; a missing or broken one is none', () => {
  const read = (order?: unknown): string[] =>
    viewSchema().parse({ id: 0, title: 'x', rule: { include: ['A', 'b'], exclude: ['c'], words: ['Rome'], order } }).rule.order
  assert.deepEqual(read(['text rome', 'label b', 7, 'label gone', 'text rome', 'x'.repeat(1000)]), ['text rome', 'label b', 'label a', 'label c'])
  for (const broken of [undefined, null, 'text rome', {}, [], [7], ['label gone']]) assert.deepEqual(read(broken), [], JSON.stringify(broken))
  assert.deepEqual(read(['label a', 'label b', 'label c', 'text rome']), [], 'as the lists have them')
  assert.deepEqual(read(['label a']), [], 'the start of that')
  assert.deepEqual(read(['label a', 'label b', 'text rome', 'label c']), ['label a', 'label b', 'text rome', 'label c'], 'only the end differs')
})

test('a changed rule keeps its order without what went, with what came at the end', () => {
  const doc = emptyDoc()
  doc.views.push(viewWith(1, 'v', { include: ['a', 'new'], words: ['x'], order: ['text x', 'label gone', 'label a'] }))
  doc.views.push(viewWith(2, 'plain', { include: ['a', 'b'], order: ['label a', 'label b'] }))
  canonicalize(doc)
  assert.deepEqual(doc.views.map(orderIn), [[], ['label v', 'text x', 'label a', 'label new'], []])
})

test('a renamed label keeps its place among the chips, one that joins another takes the first of the two', () => {
  const rule = { include: ['a', 'b'], exclude: ['c'], words: ['A'], order: ['label c', 'label b', 'text a', 'label a'] }
  const renamed = { views: [viewWith(1, 'v', rule)], sparks: [] }
  joinLabels(renamed, ['B'], name('Zoo'))
  joinLabels(renamed, ['c'], name('a new one'))
  assert.deepEqual(orderIn(renamed.views[0]), ['label a new one', 'label zoo', 'text a', 'label a'])
  const joined = { views: [viewWith(1, 'v', rule)], sparks: [] }
  joinLabels(joined, ['b'], name('a'))
  assert.deepEqual(joined.views[0]?.rule, { all: false, include: ['a'], exclude: ['c'], words: ['A'], order: ['label c', 'label a', 'text a'] })
  const plain = { views: [viewWith(1, 'v', { ...rule, order: [] })], sparks: [] }
  joinLabels(plain, ['A'], name('Zoo'))
  assert.deepEqual(orderIn(plain.views[0]), [])
})

test('views that become one have the chips of the first, then those of the next', () => {
  const join = (first: string[], second: string[]): string[] => {
    const shelf = {
      views: [
        viewWith(1, 'A', { include: ['a1', 'B'], exclude: ['no'], words: ['x'], order: first }),
        viewWith(2, 'B', { include: ['b1', 'b2'], words: ['x', 'y'], order: second })
      ],
      sparks: []
    }
    joinViews(shelf, shelf.views)
    return orderIn(shelf.views[0])
  }
  assert.deepEqual(join(['text x', 'label b', 'label no', 'label a1'], []), ['text x', 'label b', 'label no', 'label a1', 'label b1', 'label b2', 'text y'])
  assert.deepEqual(join([], ['text y', 'label b2']), ['label a1', 'label b', 'label no', 'text x', 'text y', 'label b2', 'label b1'])
  assert.deepEqual(join([], []), [], 'none had an order of its own')
})

test('deleted labels leave the order of the other chips', () => {
  const shelf = {
    views: [viewWith(1, 'v', { include: ['a', 'b'], exclude: ['c'], words: ['b'], order: ['text b', 'label c', 'label b', 'label a'] })],
    sparks: []
  }
  deleteLabels(shelf, ['B'])
  assert.deepEqual(orderIn(shelf.views[0]), ['text b', 'label c', 'label a'])
  deleteLabels(shelf, ['c'])
  assert.deepEqual(orderIn(shelf.views[0]), ['text b', 'label a'])
  deleteLabels(shelf, ['a'])
  assert.deepEqual(orderIn(shelf.views[0]), [])
})

test('labels a view includes besides show last, one it excluded stays in its place', () => {
  const view = viewWith(1, 'v', { include: ['a'], exclude: ['b'], words: ['x'] })
  includeLabels(view, [name('B'), name('c')])
  assert.deepEqual(view.rule, { all: false, include: ['a', 'B', 'c'], exclude: [], words: ['x'], order: ['label a', 'label b', 'text x', 'label c'] })
  const all = viewWith(2, 'all', { all: true, include: ['a'], exclude: ['b'], words: ['x'], order: ['text x', 'label b', 'label a'] })
  includeLabels(all, [name('b'), name('c')])
  assert.deepEqual(orderIn(all), ['text x', 'label a'])
})

test('a host with a port has no scheme, so it opens as a web address', () => {
  assert.equal(normalizeUrl('localhost:3000'), 'http://localhost:3000')
  assert.equal(normalizeUrl('example.com:8080/x'), 'https://example.com:8080/x')
  assert.equal(normalizeUrl('192.168.1.10:5001'), 'http://192.168.1.10:5001')
  assert.equal(normalizeUrl('[::1]:8080'), 'http://[::1]:8080')
  assert.equal(normalizeUrl('localhost'), 'http://localhost')
  assert.equal(normalizeUrl('localhost.example.com'), 'https://localhost.example.com')
  for (const url of ['mailto:x', 'tel:123', 'about:config', 'sms:123?body=a', 'https://a.example:8080/']) assert.equal(normalizeUrl(url), url, url)
})

test('a script URL is blocked however it is written, as the browser reads it', () => {
  for (const url of ['java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', 'FI\rLE:///C:/a.txt'])
    assert.equal(isBlocked(url), true, JSON.stringify(url))
})

test('text that can not be parsed as a URL is never opened', () => {
  for (const url of ['', 'a.example', 'http://a b']) assert.equal(isBlocked(url), true, url)
})

test('cutting text at a length limit never leaves half a character', () => {
  const start = 'a'.repeat(LIMITS.label - 1)
  assert.equal(toLabel(`${start}\u{1F525}`), start)
  assert.deepEqual(toTexts([`${start}\u{1F525}`]), [start])
  assert.equal(toLabel(`${start.slice(1)}\u{1F525}`), `${start.slice(1)}\u{1F525}`)
})

test('a cut takes only the half of an emoji at its end, never one before it', () => {
  assert.equal(cut('\u{1f600}abc', 3), '\u{1f600}a')
})

test('a URL whose scheme only ends like a blocked one is opened', () => {
  assert.equal(isBlocked('metadata:x'), false)
})

test('a host with several dots or a one-digit port is an address, not a scheme', () => {
  assert.equal(normalizeUrl('a.b.example:8080'), 'https://a.b.example:8080')
  assert.equal(normalizeUrl('localhost:8/x'), 'http://localhost:8/x')
})

const ids = (...numbers: number[]): SparkId[] => numbers.map((id) => SparkId.parse(id))

function threeSparks(): Doc {
  const doc = emptyDoc()
  for (const title of ['a', 'b', 'c']) allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null })
  normalizeOrders(doc)
  return doc
}

test('dragged sparks go before or after the target, or to the end; dropped on one of themselves nothing moves', () => {
  const moved = (which: number[], target: number | null, after: boolean): number[] => {
    const doc = threeSparks()
    const [all] = doc.views
    assert.ok(all)
    moveInView(doc, all, ids(...which), target === null ? null : SparkId.parse(target), after)
    assert.deepEqual(
      doc.sparks.map((spark) => spark.id),
      all.order
    )
    return all.order
  }
  assert.deepEqual(moved([2], 0, false), [2, 0, 1])
  assert.deepEqual(moved([2], 0, true), [0, 2, 1])
  assert.deepEqual(moved([0], null, false), [1, 2, 0])
  assert.deepEqual(moved([0, 1], 1, true), [0, 1, 2])
})

test('sparks that come back to their places keep the new order of the others', () => {
  assert.deepEqual(keepPlaces(ids(1, 2, 3), ids(4, 3, 1)), ids(3, 2, 1, 4))
})

// What's stored here, and what a FireDial from before wrote: the same view, its sparks the other way round.
function written(words: string[]): { own: Doc; read: Doc; kept: View; view: View } {
  const own = threeSparks()
  const kept = allocView(own, 'V')
  kept.rule = { ...kept.rule, words, order: [] }
  kept.order = ids(0, 1, 2)
  const read = structuredClone(own)
  const view = read.views[1]
  assert.ok(view)
  view.order = ids(2, 0)
  return { own, read, kept, view }
}

test('only a view whose words were lost gets its sparks back in their places', () => {
  for (const [words, extra, order] of [
    [['w'], 'words', [2, 1, 0]],
    [['w'], 'order', [2, 0]],
    [[], 'words', [2, 0]]
  ] as const) {
    const { own, read, view } = written([...words])
    keepExtra(read, own, extra)
    assert.deepEqual(view.order, order, `${words.length} ${extra}`)
  }
})

test('a label left out in this browser only is not left out again by what an older FireDial wrote', () => {
  const { own, read, kept, view } = written([])
  kept.rule = { ...kept.rule, exclude: [LabelName.parse('old')] }
  keepExtra(read, own, 'words')
  assert.deepEqual(view.rule.exclude, [])
})

test('a filter that asks for any stays so after an older FireDial wrote it', () => {
  const { own, read, kept, view } = written(['w'])
  kept.rule = { ...kept.rule, all: true }
  view.rule = { ...view.rule, all: false }
  keepExtra(read, own, 'words')
  assert.equal(view.rule.all, false)
})

test('a view is called View when an older FireDial would call it so: its name has a comma, or is that', () => {
  const doc = emptyDoc()
  const called = (title: string): boolean => isCalledView(allocView(doc, title))
  assert.deepEqual(['Work', 'a, b', 'view'].map(called), [false, true, true])
})

test('a spark gets its label with a comma back, but no more labels than fit', () => {
  const own = threeSparks()
  const read = structuredClone(own)
  const [kept] = own.sparks
  const [spark] = read.sparks
  assert.ok(kept && spark)
  kept.labels = [LabelName.parse('a, b')]
  spark.labels = Array.from({ length: LIMITS.labelsPerSpark }, (_, at) => LabelName.parse(`l${at}`))
  keepSparkCommas(read, own)
  assert.equal(spark.labels.length, LIMITS.labelsPerSpark)
  assert.equal(spark.labels[0], 'a, b')
})

test('a filter with a comma label gets its chips back in the order they had', () => {
  const own = emptyDoc()
  const kept = allocView(own, 'V')
  kept.rule = { ...kept.rule, include: [LabelName.parse('V'), LabelName.parse('a, b')], order: ['label a, b', 'label v'] }
  const read = structuredClone(own)
  const view = read.views[1]
  assert.ok(view)
  view.rule = { ...view.rule, include: [LabelName.parse('V')], order: [] }
  keepViewCommas(read, own)
  assert.deepEqual(view.rule.order, ['label a, b', 'label v'])
})

test('views an older FireDial calls View and still has are not added again', () => {
  const own = emptyDoc()
  allocView(own, 'a, b')
  allocView(own, 'c, d')
  const read = structuredClone(own)
  keepViewCommas(read, own)
  assert.equal(read.views.length, 3)
})

test('a filter from before gets the own label as its first chip only when it has an order and lacks it', () => {
  const doc = emptyDoc()
  const view = allocView(doc, 'Work')
  const label = (text: string): LabelName => LabelName.parse(text)
  const old = { all: false, include: [label('x'), label('Work')], exclude: [], words: ['w'] }
  view.rule = { ...old, order: ['text w', 'label x', 'label work'] }
  assert.deepEqual(withOwnLabel(view).order, ['text w', 'label x', 'label work'])
  view.rule = { ...old, order: [] }
  assert.deepEqual(withOwnLabel(view).order, [])
})

test('adding no sparks to a view leaves its filter alone', () => {
  const view = allocView(emptyDoc(), 'Work')
  view.rule = { ...view.rule, include: [LabelName.parse('x')] }
  addTo([], view)
  assert.deepEqual(view.rule.include, ['x'])
})

test('adding a spark to a view that asks for its own label already leaves its filter alone', () => {
  const doc = threeSparks()
  const view = allocView(doc, 'Work')
  view.rule = { ...view.rule, all: true }
  addTo(doc.sparks, view)
  assert.equal(view.rule.all, true)
})
