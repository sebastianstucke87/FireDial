import assert from 'node:assert/strict'
import { test } from 'vitest'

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
  checkLimits,
  defaultPrefs,
  duplicateGroups,
  findByAddress,
  LabelName,
  mergeDuplicates,
  mergeSparks,
  sameAddress,
  ThumbId,
  emptyDoc,
  isVanilla,
  keepOrganize,
  keepOrganizeId,
  keepWords,
  knowsWords,
  knownLabels,
  labelProblem,
  LimitError,
  LIMITS,
  listOf,
  makeView,
  nextViewName,
  restoreOrganize,
  readShown,
  normalizePrefs,
  normalizeUrl,
  removeLabels,
  searchUrl,
  shownName,
  similarGroups,
  sparkSchema,
  splitWords,
  SparkId,
  SparkUrl,
  textSchema,
  toHexColor,
  toLabel,
  toLabelName,
  toLabelNames,
  toSparkUrl,
  unmarked,
  validItems,
  viewSchema,
  ViewId
} from './model.ts'
import type { Doc, Spark, View } from './model.ts'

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
  for (const text of ['', 'firefox', 'how to tie a tie', 'a.example with words', 'word:word', '@engine cats']) assert.equal(searchUrl(text), null, text)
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
    [196, 236, 296]
  )
  assert.equal(normalizePrefs({ groupWidth: 312.4 }).groupWidth, 312)
  assert.equal(normalizePrefs({ groupWidth: 20 }).groupWidth, 180)
  assert.equal(normalizePrefs({ groupWidth: 5000 }).groupWidth, 400)
  assert.equal(normalizePrefs({ groupWidth: 0 }).groupWidth, 236)
  assert.equal(normalizePrefs({ groupWidth: 'wide' }).groupWidth, 236)
})

test('the list in Organize is a whole number of px, from 180 to 400, and the default otherwise', () => {
  for (const [raw, expected] of [
    [undefined, 300],
    ['wide', 300],
    [35, 300],
    [242.4, 242],
    [180, 180],
    [179, 300],
    [400, 400],
    [401, 300]
  ] as const) {
    assert.equal(normalizePrefs({ organizeWidth: raw }).organizeWidth, expected, String(raw))
  }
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
    organizeWidth: 300,
    theme: 'system',
    color: 'firedial',
    customColor: '#3f3f46',
    showTitle: true,
    showIcons: false,
    showCounts: true,
    layout: 'wide',
    showLabels: true,
    showAll: true,
    showOrganize: true,
    viewSort: 'manual',
    labelColor: 'monochrome',
    mergeDuplicates: true
  })
  assert.deepEqual(emptyDoc().prefs, defaultPrefs())
  const accents = (['firedial', 'rose', 'berry', 'violet', 'ocean', 'teal', 'forest', 'custom'] as const).map((color) => accentOf({ ...defaultPrefs(), color }))
  assert.deepEqual(accents, ['#c2410c', '#be123c', '#a3307a', '#6d28d9', '#1d4ed8', '#0f766e', '#166534', '#3f3f46'])
  assert.deepEqual([normalizePrefs({ showTitle: 'x' }).showTitle, normalizePrefs({ showCounts: 'x' }).showCounts], [true, true])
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

test('Organize shows unless it was hidden, also for settings from before it; the views gone leave no setting', () => {
  assert.equal(normalizePrefs({ columns: 5 }).showOrganize, true)
  assert.equal(normalizePrefs({ showOrganize: 'x' }).showOrganize, true)
  assert.equal(normalizePrefs({ showOrganize: false }).showOrganize, false)
  const old = normalizePrefs({ showUnlabeled: false, showOffline: false })
  assert.deepEqual(old, normalizePrefs({}))
  assert.equal(Object.keys(old).filter((key) => /unlabeled|offline/i.test(key)).length, 0)
})

test('an Organize that an older FireDial made a normal view turns back into Organize', () => {
  const shape = (doc: Doc): [number, string, string][] => doc.views.map((view) => [view.id, view.kind, view.title])
  const fresh = (): Doc => {
    const doc = emptyDoc()
    const old = doc.views[1]
    assert.ok(old)
    old.kind = 'normal'
    old.title = name('ORGANIZE')
    old.rule.exclude = []
    return doc
  }
  const doc = fresh()
  canonicalize(doc)
  assert.deepEqual(shape(doc), [
    [0, 'all', 'All'],
    [1, 'organize', 'ORGANIZE']
  ])
  assert.equal(doc.nextViewId, 2)
  // One the user made stays: it has a rule, or sparks of its own.
  for (const change of [
    (each: Doc) => {
      if (each.views[1]) each.views[1].rule.all = true
    },
    (each: Doc) => {
      if (each.views[1]) each.views[1].rule.include = [name('x')]
    },
    (each: Doc) => {
      if (each.views[1]) each.views[1].rule.exclude = [name('x')]
    },
    (each: Doc) => void allocSpark(each, { title: toLabel('a'), url: SparkUrl.parse('https://a.example'), thumb: null, labels: [name('organize')] })
  ]) {
    const kept = fresh()
    change(kept)
    canonicalize(kept)
    assert.deepEqual(shape(kept), [
      [0, 'all', 'All'],
      [4, 'organize', 'Organize 2'],
      [1, 'normal', 'ORGANIZE']
    ])
  }
  // All stays All, whatever it's called and whatever its rule says.
  const everything = emptyDoc()
  const [all] = everything.views
  assert.ok(all)
  all.title = name('Organize')
  all.rule.all = false
  everything.views = [all]
  canonicalize(everything)
  assert.deepEqual(shape(everything), [
    [0, 'all', 'Organize'],
    [4, 'organize', 'Organize']
  ])
  // Another title is another view.
  const other = fresh()
  if (other.views[1]) other.views[1].title = name('Gone')
  if (other.views[1]) other.views[1].rule.exclude = []
  canonicalize(other)
  assert.deepEqual(
    other.views.map((view) => view.kind),
    ['all', 'organize', 'normal']
  )
  // Where Organize is, a normal view called so is another one.
  const both = emptyDoc()
  both.views.push(makeView(ViewId.parse(7), 'normal', name('Organize')))
  canonicalize(both)
  assert.deepEqual(shape(both), [
    [0, 'all', 'All'],
    [1, 'organize', 'Organize 2'],
    [7, 'normal', 'Organize']
  ])
})

const MARK = 'FireDial: Organize'
const HIDDEN = 'FireDial: Organize hidden'
const readView = (view: object): View => viewSchema().parse({ id: 9, kind: 'normal', title: 'Tidy', ...view })

test('a view with the mark is Organize, whatever its id, title and rule, and keeps what an older FireDial put there', () => {
  for (const mark of [MARK, HIDDEN]) {
    const doc = emptyDoc()
    const theirs = allocSpark(doc, { title: toLabel('a'), url: SparkUrl.parse('https://a.example/'), thumb: null, labels: [name('Tidy')] })
    const rule = { all: true, include: ['web'], exclude: [mark, 'old'], words: [] }
    doc.views = [...doc.views.slice(0, 1), readView({ sort: 'date', order: [theirs.id, 77], rule })]
    canonicalize(doc)
    const [, organize, ...others] = doc.views
    assert.ok(organize)
    assert.deepEqual(others, [])
    assert.deepEqual([organize.id, organize.kind, organize.title, organize.sort, organize.order], [9, 'organize', 'Tidy', 'date', [theirs.id]])
    assert.deepEqual(organize.rule, { all: true, include: ['web'], exclude: ['old', MARK], words: [] })
    assert.deepEqual(theirs.labels, ['Tidy'])
    assert.deepEqual(knownLabels(doc), ['Tidy'])
  }
})

test('two views that are Organize become one: the first, or the first with a name of its own', () => {
  const titles = (...views: View[]): string[] => {
    const doc = { ...emptyDoc(), views }
    canonicalize(doc)
    return doc.views.filter((view) => view.kind === 'organize').map((view) => `${view.id} ${view.title}`)
  }
  const organize = (id: number, title: string): View => makeView(ViewId.parse(id), 'organize', name(title))
  const marked = readView({ rule: { exclude: [MARK] } })
  assert.deepEqual(titles(organize(1, 'Organize'), marked), ['9 Tidy'])
  assert.deepEqual(titles(marked, organize(1, 'Organize')), ['9 Tidy'])
  assert.deepEqual(titles(organize(1, 'Neat'), marked), ['1 Neat'])
  assert.deepEqual(titles(organize(1, 'organize'), organize(2, 'Organize')), ['1 organize'])
})

test('the mark says whether Organize is hidden, as long as the settings don’t', () => {
  const doc = emptyDoc()
  for (const isShown of [false, true]) {
    doc.prefs.showOrganize = isShown
    canonicalize(doc)
    assert.deepEqual(doc.views[1]?.rule.exclude, [isShown ? MARK : HIDDEN])
    for (const [stored, expected] of [
      [undefined, isShown],
      [null, isShown],
      ['x', isShown],
      [{ columns: 4 }, isShown],
      [{ showOrganize: false }, true],
      [{ showOrganize: true }, true]
    ] as const) {
      const prefs = defaultPrefs()
      readShown(prefs, stored, doc.views)
      assert.equal(prefs.showOrganize, expected, JSON.stringify(stored))
    }
  }
})

test('Organize never has the title of a normal view: it gets the next free number', () => {
  const doc = emptyDoc()
  const long = 'x'.repeat(LIMITS.label)
  for (const title of ['Work', 'work 2', long]) allocView(doc, title)
  const organize = doc.views[1]
  assert.ok(organize)
  for (const [title, expected] of [
    ['WORK', 'WORK 3'],
    ['Free', 'Free'],
    [long, `${'x'.repeat(LIMITS.label - 5)} 2`]
  ] as const) {
    organize.title = name(title)
    canonicalize(doc)
    assert.equal(organize.title, expected)
    assert.equal(labelProblem(organize.title), null)
  }
})

test('no label is called as the marks, and none in a list of labels', () => {
  assert.equal(labelProblem(' firedial:  organize '), 'A label can’t be called firedial: organize')
  assert.equal(labelProblem(HIDDEN), `A label can’t be called ${HIDDEN}`)
  assert.equal(labelProblem(`${MARK} it`), null)
  assert.equal(readView({ title: MARK }).title, 'View')
  assert.deepEqual(readView({ rule: { include: [MARK, 'a'], exclude: ['a', 'firedial: organize', 5], words: [] } }).rule, {
    all: false,
    include: ['a'],
    exclude: ['a'],
    words: []
  })
  assert.deepEqual(readView({ rule: { exclude: [MARK, 'A', 'a'] } }).rule.exclude, ['A', MARK])
  assert.deepEqual(toLabelNames([MARK, HIDDEN, 'a']), ['a'])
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

test('similar: the same title, whatever the case and spaces; sparks without one are not', () => {
  assert.deepEqual(similar(['Foo  Bar', 'https://a.example/'], ['foo bar ', 'https://b.example/'], ['Foo', 'https://c.example/']), [[0, 1]])
  assert.deepEqual(similar(['', 'https://a.example/'], ['', 'https://b.example/'], ['  ', 'https://c.example/'], [' ', 'https://d.example/']), [])
  assert.deepEqual(similar(), [])
})

test('similar: the same page, whatever the scheme, www or a slash at the end', () => {
  assert.ok(pair('https://a.example/x', 'http://a.example/x'))
  assert.ok(pair('https://www.a.example/x', 'https://a.example/x/'))
  assert.ok(pair('https://a.example', 'https://A.example/'))
  assert.ok(pair('https://a.example/x', 'https://a.example/x'))
  assert.ok(!pair('https://a.example/x', 'https://a.example/y'))
  assert.ok(!pair('https://a.example/x', 'https://a.example/x/y'))
  assert.ok(!pair('https://a.example/x/y', 'https://a.example/xy'))
  assert.ok(!pair('https://a.example/', 'https://b.example/'))
  assert.ok(!pair('https://sub.a.example/', 'https://a.example/'))
  assert.ok(!pair('https://a.www.example/', 'https://a.example/'), 'www only in front')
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
      ['b', 'http://www.a.example'],
      ['B', 'https://b.example/?x=1'],
      ['c', 'https://b.example/'],
      ['d', 'https://c.example/'],
      ['d', 'https://d.example/'],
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
      ['b', 'https://1.example/'],
      ['', 'https://www.ant.example/?a'],
      ['', 'https://ant.example/'],
      ['B', 'https://2.example/'],
      ['b', 'https://3.example/']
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
  assert.deepEqual([allocView(doc, 'a').id, allocView(doc, 'b').id, doc.nextViewId], [4, 7, 8])
})

test('a new view is numbered one above the highest "New View #n"', () => {
  const titles = ['New View #2', 'x New View #20', 'New View #30x', 'New View #12', 'Other']
  const views = titles.flatMap((title, id) => {
    const name = toLabelName(title)
    return name ? [makeView(ViewId.parse(id), 'normal', name)] : []
  })
  assert.equal(nextViewName(views), 'New View #13')
})

test('a doc always has All and Organize once, and each normal title and kept label once', () => {
  const doc: Doc = { ...emptyDoc(), views: [], labels: [name('a'), name('b'), name('A')], nextViewId: 5 }
  canonicalize(doc)
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.kind, view.title]),
    [
      [7, 'all', 'All'],
      [10, 'organize', 'Organize']
    ]
  )
  assert.equal(doc.nextViewId, 11)
  assert.deepEqual(doc.labels, ['a', 'b'])
  const work = name('Work')
  doc.views.push(
    makeView(ViewId.parse(20), 'normal', work),
    makeView(ViewId.parse(21), 'normal', name('work')),
    makeView(ViewId.parse(22), 'all', work),
    makeView(ViewId.parse(23), 'organize', work)
  )
  canonicalize(doc)
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.title]),
    [
      [7, 'All'],
      [20, 'Work'],
      [23, 'Work 2']
    ],
    'of two Organize the one with a name of its own, which no normal view has'
  )
})

test('a missing Organize comes right after All, wherever that is; a missing All comes first', () => {
  const kinds = (doc: Doc): string[] => doc.views.map((view) => view.kind)
  const moved = emptyDoc()
  const work = allocView(moved, 'Work')
  const [all, organize] = moved.views
  assert.ok(all && organize)
  moved.views = [work, all]
  canonicalize(moved)
  assert.deepEqual(kinds(moved), ['normal', 'all', 'organize'])
  moved.views = [work, organize]
  canonicalize(moved)
  assert.deepEqual(kinds(moved), ['all', 'normal', 'organize'])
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
  assert.throws(() => checkLimits(labels(LIMITS.labels + 1)), new LimitError(`FireDial keeps at most ${LIMITS.labels} labels without a spark`))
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
  assert.match(labelProblem('x'.repeat(LIMITS.label + 1)) ?? '', /at most 400 characters/)
  assert.equal(labelProblem('äöü'), null, 'characters, not bytes')
  for (const text of ['', '   ']) assert.equal(labelProblem(text), 'A label needs a name', text)
  assert.equal(labelProblem('a,b'), 'A label has no comma')
})

test('a spark keeps each valid label once whatever the case, at most 50', () => {
  assert.deepEqual(sparkWith(0, 'docs', 'Docs', 'two words', '', 7, 'a,b').labels, ['docs', 'two words'])
  const many = Array.from({ length: LIMITS.labelsPerSpark + 1 }, (_, index) => `label${index}`)
  assert.equal(sparkWith(0, ...many).labels.length, LIMITS.labelsPerSpark)
  assert.deepEqual(sparkSchema().parse({ id: 0, title: 's', url: 'https://a.example/' }).labels, [], 'sparks from before labels')
  assert.deepEqual(sparkSchema().parse({ id: 0, title: 's', url: 'https://a.example/', labels: 'docs' }).labels, [])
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
  assert.equal(normalizePrefs({ showAll: false }).showOrganize, true, 'each on its own')
  assert.equal(normalizePrefs({ showAll: 'no' }).showAll, true)
  assert.equal(normalizePrefs({ labelColor: 'colorful' }).labelColor, 'colorful')
  assert.equal(normalizePrefs({ labelColor: 'rainbow' }).labelColor, defaultPrefs().labelColor)
})

test('the one setting for the built-in views from an older FireDial carries over to All, not to Organize', () => {
  const old = normalizePrefs({ showBuiltIn: false })
  assert.equal(old.showAll, false)
  assert.equal(old.showOrganize, true)
  assert.equal('showBuiltIn' in old, false, 'and goes')
  assert.equal(normalizePrefs({ showBuiltIn: true }).showAll, true)
  assert.equal(normalizePrefs({ showBuiltIn: false, showAll: true }).showAll, true, 'a newer one wins')
  assert.deepEqual(normalizePrefs(null), defaultPrefs())
})

test('All and Organize get back their own rules', () => {
  const doc = emptyDoc()
  const word = name('x')
  for (const view of doc.views) view.rule = { all: view.kind === 'organize', include: [word], exclude: [word], words: [] }
  canonicalize(doc)
  assert.deepEqual(
    doc.views.map((view) => view.rule),
    [
      { all: true, include: [], exclude: [], words: [] },
      { all: true, include: ['x'], exclude: ['x', MARK], words: [] }
    ],
    'that of Organize keeps what an older FireDial has in it'
  )
})

test('a list leaves out views of a kind that is gone; one without a kind, or an unknown one, is normal', () => {
  const read = (view: object): string[] => validItems(viewSchema(), [{ id: 3, title: 'x', ...view }]).map((each) => each.kind)
  for (const kind of ['unsorted', 'unlabeled', 'offline']) assert.deepEqual(read({ kind }), [], kind)
  for (const kind of ['all', 'organize', 'normal']) assert.deepEqual(read({ kind }), [kind], kind)
  for (const view of [{}, { kind: undefined }, { kind: null }, { kind: 'odd' }, { kind: 5 }]) assert.deepEqual(read(view), ['normal'], JSON.stringify(view))
  assert.deepEqual(
    listOf(viewSchema())
      .parse([{ id: 1, kind: 'offline' }, { id: 2 }])
      .map((view) => view.id),
    [2]
  )
})

test('the words of a rule: any text, each once and tidied; typed, a comma separates them', () => {
  const read = (words: unknown): string[] => viewSchema().parse({ id: 0, title: 'x', rule: { words } }).rule.words
  assert.deepEqual(read([' by  bus', 'By Bus', 'a, b', '', ' ', 5, 'x'.repeat(LIMITS.label + 1)]), ['by bus', 'a, b', 'x'.repeat(LIMITS.label)])
  assert.deepEqual(read('rome'), [])
  assert.deepEqual(splitWords(' rome, by  bus,, Rome'), ['rome', 'by bus'])
})

test('a normal view called Organize that searches for words is the user’s own', () => {
  const rule = { all: false, include: [], exclude: [], words: ['x'] }
  const views = [{ kind: 'normal' as const, title: name('Organize'), rule }]
  restoreOrganize(views, [])
  assert.equal(views[0]?.kind, 'normal')
})

test('a rule names as many labels as it likes', () => {
  const many = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => `l${index}`)
  const { rule } = viewSchema().parse({ id: 0, title: 'x', rule: { all: true, include: [...many, 'L0', 5], exclude: many } })
  assert.deepEqual(rule, { all: true, include: many, exclude: many, words: [] })
  assert.deepEqual(viewSchema().parse({ id: 0, title: 'x', rule: { include: 'a' } }).rule, { all: false, include: [], exclude: [], words: [] })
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
    [isLayout, 'list', 'grid'],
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

test('Organize gone from the cloud gets back its id where that’s free, and no view after it gets that id', () => {
  const ids = (nextViewId: number, own: number, taken?: number): number[] => {
    const doc = { ...emptyDoc(), nextViewId }
    if (taken !== undefined) doc.views.push(makeView(ViewId.parse(taken), 'normal', name('Theirs')))
    keepOrganizeId(doc, { ...emptyDoc(), views: [makeView(ViewId.parse(own), 'organize', name('Organize'))] })
    return [...doc.views.map((view) => view.id), doc.nextViewId]
  }
  assert.deepEqual(ids(5, 9), [0, 9, 10])
  assert.deepEqual(ids(20, 9), [0, 9, 20])
  assert.deepEqual(ids(20, 9, 9), [0, 1, 9, 20])
})

test('Organize gone from the cloud keeps its name and stays hidden; the name gives way to a view called so', () => {
  const own = emptyDoc()
  own.prefs.showOrganize = false
  for (const view of own.views) if (view.kind === 'organize') view.title = name('Tidy')
  for (const [isThere, expected, mark] of [
    [false, 'Tidy 2', HIDDEN],
    [true, 'Organize', MARK]
  ] as const) {
    const doc = emptyDoc()
    allocView(doc, 'Tidy')
    keepOrganize(doc, isThere, own, null)
    assert.deepEqual([doc.views[1]?.title, doc.views[1]?.rule.exclude], [expected, [mark]])
  }
})

test('without a title, only the scheme and a leading www. drop from the shown address', () => {
  const shown = (url: string): string => shownName({ id: SparkId.parse(0), title: '', url, labels: [] })
  assert.equal(shown('https://a.example/www.b'), 'a.example/www.b')
  assert.equal(shown('a.example/re:x'), 'a.example/re:x')
})

test('a normal view compares as it is, even with the mark excluded', () => {
  const view = makeView(ViewId.parse(1), 'normal', LabelName.parse('a'))
  view.rule = { ...view.rule, exclude: [LabelName.parse(MARK)] }
  assert.deepEqual(unmarked(view).rule.exclude, [MARK])
})

test('what is stored knows words if any of its views has them', () => {
  assert.equal(knowsWords([{ rule: {} }, { rule: { words: [] } }]), true)
  assert.equal(knowsWords([{ rule: {} }]), false)
  assert.equal(knowsWords([]), false)
  assert.equal(knowsWords('views'), false)
})

test('each view keeps its own words here, one that is not here keeps those it came with', () => {
  const view = (id: number, word: string): View => {
    const made = makeView(ViewId.parse(id), 'normal', LabelName.parse(`v${id}`))
    made.rule = { ...made.rule, words: [word] }
    return made
  }
  const doc = { ...emptyDoc(), views: [view(1, 'x'), view(2, 'y'), view(3, 'new')] }
  keepWords(doc, { ...emptyDoc(), views: [view(1, 'a'), view(2, 'b')] })
  assert.deepEqual(
    doc.views.map((each) => each.rule.words),
    [['a'], ['b'], ['new']]
  )
})

test('a numbered title at the length limit has no space before the number', () => {
  const long = LabelName.parse(`${'a'.repeat(LIMITS.label - 6)} bbbbb`)
  const doc = { ...emptyDoc(), views: [makeView(ViewId.parse(1), 'normal', long), makeView(ViewId.parse(2), 'organize', long)] }
  canonicalize(doc)
  assert.equal(doc.views.find((view) => view.kind === 'organize')?.title, `${'a'.repeat(LIMITS.label - 6)} 2`)
})
