import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as z from 'zod/mini'

import { backupName, exportParts, importSummary, parseBackup, readBackup } from './backup.ts'
import { addTo, allocView, emptyDoc, LabelName, LimitError, LIMITS, SparkId, ThumbId, toLabel, toSparkUrl } from './model.ts'
import type { Doc, Prefs, Filter, Spark, View } from './model.ts'
import type { ImportedSpark, ImportedView } from './store.ts'

// Small limits: the limit tests then build 1,000 sparks, not 100,000, which matters for mutation testing.
Object.assign(LIMITS, { views: 20, sparks: 1000, labels: 100 })

function sampleDoc(): Doc {
  const doc = emptyDoc()
  const url = toSparkUrl('https://a.example/')
  assert.ok(url)
  const work = allocView(doc, 'Work')
  work.rule.include = [LabelName.parse('Docs')]
  work.sort = 'name'
  doc.sparks.push({ id: SparkId.parse(0), title: toLabel('a'), url, thumb: ThumbId.parse('x'), labels: [LabelName.parse('Trip to Rome')] })
  addTo(doc.sparks, work)
  return doc
}

const file = (views: unknown[], sparks: unknown[]): object => ({ format: 'firedial', views, sparks })

test('an export imports back, views with their rule, sort and order', () => {
  const doc = sampleDoc()
  doc.views.find((view) => view.title === 'Work')?.order.push(SparkId.parse(0))
  doc.prefs.viewSort = 'name'
  const parts = exportParts(doc, new Map([[ThumbId.parse('x'), 'data:image/png;base64,AAAA']]))
  const parsed = parseBackup(JSON.parse(parts.join('')))
  assert.deepEqual(
    parsed.views.map(({ kind, title, sort, rule, order }) => [kind, title, sort, rule.include, order]),
    [
      ['all', 'All', 'name', [], []],
      ['normal', 'Work', 'name', ['Docs', 'Work'], [0]]
    ]
  )
  assert.deepEqual(
    parsed.views.map((view) => view.key),
    doc.views.map((view) => view.id)
  )
  assert.equal(parsed.prefs.viewSort, 'name')
  assert.deepEqual(
    parsed.sparks.map(({ key, title, url, src, labels }) => [key, title, url, src, labels]),
    [[0, 'a', 'https://a.example/', 'data:image/png;base64,AAAA', ['Trip to Rome', 'Work']]]
  )
  assert.equal(parsed.skipped, 0)
})

test('a backup keeps the valid labels, each once, and drops the others', () => {
  const parsed = parseBackup(
    file(
      [],
      [
        { id: 0, title: 'a', url: 'https://a.example/', labels: ['Docs', 'docs', 'two words', 'a,b', '', 42] },
        { id: 1, title: 'b', url: 'https://b.example/' },
        { id: 2, title: 'c', url: 'https://c.example/', labels: 'docs' }
      ]
    )
  )
  assert.deepEqual(
    parsed.sparks.map((spark) => spark.labels),
    [['Docs', 'two words', 'a,b'], [], []]
  )
})

test('broken views are left out, missing parts get defaults', () => {
  const parsed = parseBackup(
    file(
      [{ kind: 'normal', title: 'Fine' }, { kind: 'normal', title: '   ' }, 'x', { kind: 'all', title: 'Every', sort: 'up' }],
      [{ id: 0, title: 'a', url: 'https://a.example/' }]
    )
  )
  assert.deepEqual(
    parsed.views.map(({ kind, title, sort, order }) => [kind, title, sort, order]),
    [
      ['normal', 'Fine', 'name', []],
      ['normal', 'View', 'name', []],
      ['all', 'Every', 'name', []]
    ]
  )
})

test('#13: cuts long titles, skips long URLs and reports them', () => {
  const parsed = parseBackup(
    file(
      [],
      [
        { id: 0, title: 'x'.repeat(LIMITS.label + 50), url: 'https://a.example/' },
        { id: 1, title: 'too long', url: `https://a.example/${'x'.repeat(LIMITS.url)}` }
      ]
    )
  )
  assert.equal(parsed.sparks[0]?.title.length, LIMITS.label)
  assert.equal(parsed.sparks.length, 1)
  assert.equal(parsed.skipped, 1)
})

test('refuses files of another format, and old ones with groups', () => {
  assert.throws(() => parseBackup({ hello: 'world' }), /Unknown file format/)
  assert.throws(() => parseBackup(null), /Unknown file format/)
  assert.throws(() => parseBackup({ format: 'firedial', groups: [], sparks: [{ groupId: 0, title: 'A', url: 'https://a.example/' }] }), /Unknown file format/)
  for (const text of ['', '{"format":"firedial","sparks":[', '<!doctype html>']) assert.throws(() => readBackup(text), /^Error: Unknown file format$/)
  assert.equal(readBackup(JSON.stringify(file([], [{ title: 'A', url: 'https://a.example/' }]))).sparks.length, 1)
})

test('views, labels or settings without a spark are a backup too', () => {
  assert.deepEqual(
    parseBackup(file([{ kind: 'normal', title: 'Empty' }], [])).views.map((view) => view.title),
    ['Empty']
  )
  assert.deepEqual(parseBackup({ ...file([], []), labels: ['kept'] }).labels, ['kept'])
  assert.equal(parseBackup({ ...file([], []), prefs: { theme: 'dark' } }).prefs.theme, 'dark')
})

test('a file with nothing to read is not imported: it would only delete what is there', () => {
  const nothing = /^Error: The file has no sparks that can be read, so nothing was restored$/
  assert.throws(() => parseBackup(file([], [])), nothing)
  assert.throws(() => parseBackup(file([{ kind: 'all', title: 'All' }], [])), nothing)
  assert.throws(() => parseBackup(file([], [{ url: '' }])), nothing)
  assert.throws(() => parseBackup(file([{ kind: 'normal', title: 'Trip' }], [{ url: '' }])), nothing, 'its sparks are broken')
})

test('backups are named by the local time, automatic ones say so', () => {
  const when = new Date(1999, 11, 31, 23, 59, 59)
  assert.equal(backupName(when, false), 'firedial_1999-12-31_235959.json')
  assert.equal(backupName(when, true), 'firedial_1999-12-31_235959_autobackup.json')
  assert.equal(backupName(new Date(2026, 0, 2, 3, 4, 5), false), 'firedial_2026-01-02_030405.json')
})

test('the import summary counts in the right number', () => {
  assert.equal(importSummary(1, 1, 0), 'Restored 1 view with 1 spark')
  assert.equal(importSummary(3, 292, 0), 'Restored 3 views with 292 sparks')
  assert.equal(importSummary(2, 5, 1), 'Restored 2 views with 5 sparks, skipped 1 (URL empty or too long)')
})

test('an export lists every spark, those without a picture with an empty one', () => {
  const doc = sampleDoc()
  const url = toSparkUrl('https://b.example/')
  assert.ok(url)
  doc.sparks.push({ id: SparkId.parse(1), title: toLabel('b'), url, thumb: null, labels: [] })
  const parsed = parseBackup(JSON.parse(exportParts(doc, new Map([[ThumbId.parse('x'), 'data:image/png;base64,AAAA']])).join('')))
  assert.deepEqual(
    parsed.sparks.map(({ title, src }) => [title, src]),
    [
      ['a', 'data:image/png;base64,AAAA'],
      ['b', '']
    ]
  )
})

test('the limits themselves are allowed, one more is refused with the numbers', () => {
  const spark = { title: 's', url: 'https://a.example/' }
  const views = (count: number): unknown[] => Array.from({ length: count }, (_, id) => ({ kind: 'normal', title: `v${id}` }))
  assert.equal(parseBackup(file(views(LIMITS.views), [spark])).views.length, LIMITS.views)
  assert.throws(
    () => parseBackup(file(views(LIMITS.views + 1), [spark])),
    new RegExp(`The file has ${LIMITS.views + 1} views, FireDial holds at most ${LIMITS.views}`)
  )
  const sparks = (count: number): (typeof spark)[] => Array.from({ length: count }, () => spark)
  assert.equal(parseBackup(file([], sparks(LIMITS.sparks))).sparks.length, LIMITS.sparks)
  assert.throws(
    () => parseBackup(file([], sparks(LIMITS.sparks + 1))),
    new RegExp(`The file has ${LIMITS.sparks + 1} sparks, FireDial holds at most ${LIMITS.sparks}`)
  )
  assert.throws(() => parseBackup(file([], sparks(LIMITS.sparks + 1))), LimitError)
})

test('an export has no version number: an import goes by what is in the file', () => {
  const exported: unknown = JSON.parse(exportParts(sampleDoc(), new Map()).join(''))
  assert.ok(exported !== null && typeof exported === 'object' && !('version' in exported))
  assert.equal(parseBackup({ format: 'firedial', version: 99, views: [], sparks: [{ title: 'a', url: 'https://a.example/' }] }).sparks.length, 1)
})

test('an imported preview that is no image is left out', () => {
  const file = {
    format: 'firedial',
    views: [],
    sparks: [
      { id: 0, title: 'a', url: 'https://a.example/', thumb: 'data:text/html,<p>' },
      { id: 1, title: 'b', url: 'https://b.example/', thumb: 'https://b.example/b.png' }
    ]
  }
  assert.deepEqual(
    parseBackup(file).sparks.map((spark) => spark.src),
    ['', '']
  )
})

test('offline checks go into a backup and come back, for the sparks’ URLs only', () => {
  const checks = new Map([
    ['https://a.example/', { at: 5, offline: true }],
    ['https://elsewhere.example/', { at: 5, offline: true }]
  ])
  const parsed = parseBackup(JSON.parse(exportParts(sampleDoc(), new Map(), new Map(), checks).join('')))
  assert.deepEqual([...parsed.checks], [['https://a.example/', { at: 5, offline: true }]])
  const without = parseBackup(JSON.parse(exportParts(sampleDoc(), new Map()).join('')))
  assert.equal(without.checks.size, 0)
  assert.equal(parseBackup({ format: 'firedial', views: [], sparks: [{ id: 0, title: 'a', url: 'https://a.example/' }], checks: 'x' }).checks.size, 0)
})

test('views that are none are left out', () => {
  assert.deepEqual(parseBackup({ format: 'firedial', views: [null, 'x', 5], sparks: [{ title: 'a', url: 'https://a.example/' }] }).views, [])
})

const withIcons = (icons: unknown): unknown => ({ format: 'firedial', views: [], sparks: [{ id: 0, title: 'a', url: 'https://a.example/' }], icons })

test('icons go into a backup and come back: images only, small ones, of the sparks’ sites', () => {
  const icon = 'data:image/png;base64,AAAA'
  const icons = new Map([
    ['https://a.example', icon],
    ['https://elsewhere.example', icon]
  ])
  const parsed = parseBackup(JSON.parse(exportParts(sampleDoc(), new Map(), icons).join('')))
  assert.deepEqual([...parsed.icons], [['https://a.example', icon]])
  const odd = { 'https://a.example': 'javascript:alert(1)' }
  assert.equal(parseBackup(withIcons(odd)).icons.size, 0)
  const large = { 'https://a.example': `data:image/png;base64,${'A'.repeat(70_000)}` }
  assert.equal(parseBackup(withIcons(large)).icons.size, 0)
})

test('merging duplicates: a file says whether, one from before keeps what is set here', () => {
  const sparks = [{ title: 'A', url: 'https://a.example/' }]
  const withPrefs = (prefs: unknown): unknown => ({ format: 'firedial', views: [], sparks, prefs })
  for (const here of [false, true]) {
    assert.equal(parseBackup(file([], sparks), here).prefs.mergeDuplicates, here, 'no settings at all')
    assert.equal(parseBackup(withPrefs(null), here).prefs.mergeDuplicates, here, 'settings of nothing')
    assert.equal(parseBackup(withPrefs({ columns: 4 }), here).prefs.mergeDuplicates, here, 'settings from before')
    for (const there of [false, true]) {
      assert.equal(parseBackup(withPrefs({ mergeDuplicates: there }), here).prefs.mergeDuplicates, there)
    }
  }
  assert.equal(readBackup(JSON.stringify(withPrefs({ columns: 4 })), true).prefs.mergeDuplicates, true)
  assert.equal(parseBackup(withPrefs({ columns: 4 })).prefs.mergeDuplicates, false, 'unasked: as read')
})

test('a file without settings reads like one from before all of them', () => {
  const sparks = [{ title: 'A', url: 'https://a.example/' }]
  const { prefs } = parseBackup({ format: 'firedial', views: [], sparks, prefs: {} })
  assert.equal(prefs.showDuplicates, true)
  assert.deepEqual(parseBackup(file([], sparks)).prefs, prefs)
  for (const odd of [null, 'x', 5, [], [1]]) assert.deepEqual(parseBackup({ format: 'firedial', views: [], sparks, prefs: odd }).prefs, prefs)
})

// Each field of a backup, taken out and then of a wrong type: what the import makes of it, while
// all else stays as it was. An older or damaged file differs in just that. A new field doesn't
// compile until it's here.
type Without<Fields, Result> = { readonly [Name in keyof Fields]-?: { readonly broken: unknown; readonly becomes: Result } }

const ICON = 'data:image/png;base64,AAAA'
const RULE = { all: true, include: ['Docs'], exclude: ['Old'], words: ['rome'], order: ['text rome', 'label old', 'label docs'] }
const SPARK = { id: 7, title: 'a', url: 'https://a.example/', thumb: ICON, labels: ['Work'] }
const VIEW = { id: 9, kind: 'normal', title: 'Work', sort: 'date', order: [7], rule: RULE }
// Every setting, none as it would be without it.
const SAVED: Prefs = {
  columns: 7,
  density: 1,
  groupWidth: 300,
  theme: 'dark',
  color: 'custom',
  customColor: '#12ab3f',
  showTitle: false,
  showIcons: true,
  showCounts: false,
  layout: 'list',
  showLabels: false,
  showAll: false,
  showDuplicates: false,
  showEmpty: false,
  showOffline: false,
  showUnlabeled: false,
  subtleAccent: true,
  builtInIcons: true,
  viewSort: 'name',
  labelListSort: 'date',
  labelSort: 'date',
  labelColor: 'solid',
  mergeDuplicates: true
}
const FILE = {
  format: 'firedial',
  prefs: SAVED,
  views: [VIEW, { ...VIEW, id: 3, title: 'Home' }],
  labels: ['kept', 'Trip to Rome'],
  arranged: ['Trip to Rome', 'kept'],
  icons: { 'https://a.example': ICON },
  checks: { 'https://a.example/': { at: 5, offline: true } },
  sparks: [SPARK, { ...SPARK, id: 2, title: 'b', url: 'https://b.example/' }]
}
const whole = parseBackup(FILE)

// The same object without the field, and with it broken.
function damaged(from: object, name: string, broken: unknown): object[] {
  assert.ok(name in from, name)
  return [Object.fromEntries(Object.entries(from).filter(([key]) => key !== name)), { ...from, [name]: broken }]
}

test('a backup whose settings lack one, or have it broken: that one takes its default', () => {
  const fields: { readonly [Name in keyof Prefs]: { readonly broken: unknown; readonly becomes: Prefs[Name] } } = {
    columns: { broken: 'x', becomes: 5 },
    density: { broken: {}, becomes: 3 },
    groupWidth: { broken: 'x', becomes: 236 },
    theme: { broken: 'pink', becomes: 'system' },
    color: { broken: 5, becomes: 'firedial' },
    customColor: { broken: 'red', becomes: '#3f3f46' },
    showTitle: { broken: 'x', becomes: true },
    showIcons: { broken: 1, becomes: false },
    showCounts: { broken: null, becomes: true },
    layout: { broken: 'round', becomes: 'wide' },
    showLabels: { broken: 'x', becomes: true },
    showAll: { broken: 'x', becomes: true },
    showDuplicates: { broken: 'x', becomes: true },
    showEmpty: { broken: 0, becomes: true },
    showOffline: { broken: 1, becomes: true },
    showUnlabeled: { broken: null, becomes: true },
    subtleAccent: { broken: 'x', becomes: false },
    builtInIcons: { broken: 'x', becomes: false },
    viewSort: { broken: 'address', becomes: 'manual' },
    labelListSort: { broken: 'address', becomes: 'name' },
    labelSort: { broken: 'manual', becomes: 'name' },
    labelColor: { broken: 'x', becomes: 'monochrome' },
    mergeDuplicates: { broken: 'x', becomes: false }
  }
  assert.deepEqual(whole.prefs, SAVED)
  for (const [name, { broken, becomes }] of Object.entries(fields)) {
    assert.notDeepEqual(Object.entries(SAVED).find(([key]) => key === name)?.[1], becomes, `${name}: saved as something else`)
    for (const prefs of damaged(SAVED, name, broken))
      assert.deepEqual(parseBackup({ ...FILE, prefs }), { ...whole, prefs: { ...SAVED, [name]: becomes } }, name)
  }
})

test('a backup whose view lacks a field, or has it broken: that field takes its default', () => {
  const none: Filter = { all: false, include: [], exclude: [], words: [], order: [] }
  const fields: Without<View, Partial<ImportedView>> = {
    id: { broken: null, becomes: { key: Infinity } },
    kind: { broken: 'x', becomes: { kind: 'normal' } },
    title: { broken: {}, becomes: { title: LabelName.parse('View') } },
    sort: { broken: 'up', becomes: { sort: 'name' } },
    order: { broken: ['x'], becomes: { order: [] } },
    rule: { broken: 'x', becomes: { rule: none } }
  }
  const rule: Without<Omit<Filter, 'strict'>, Partial<Filter>> = {
    all: { broken: 'x', becomes: { all: false } },
    // the order goes on without the chips that went
    include: { broken: 'Docs', becomes: { include: [], order: ['text rome', 'label old'] } },
    exclude: { broken: 5, becomes: { exclude: [], order: ['text rome', 'label docs'] } },
    words: { broken: {}, becomes: { words: [], order: ['label old', 'label docs'] } },
    order: { broken: 'text rome', becomes: { order: [] } }
  }
  const [view, other] = whole.views
  assert.ok(view && other)
  const all: ImportedView = { ...view, kind: 'all' }
  for (const [name, { broken, becomes }] of Object.entries(fields)) {
    // of kind all, so that kind too is seen to change
    for (const item of damaged({ ...VIEW, kind: 'all' }, name, broken)) {
      assert.deepEqual(parseBackup({ ...FILE, views: [item, FILE.views[1]] }), { ...whole, views: [{ ...all, ...becomes }, other] }, name)
    }
  }
  for (const [name, { broken, becomes }] of Object.entries(rule)) {
    for (const item of damaged(RULE, name, broken)) {
      const views: ImportedView[] = [{ ...view, rule: { ...view.rule, ...becomes } }, other]
      assert.deepEqual(parseBackup({ ...FILE, views: [{ ...VIEW, rule: item }, FILE.views[1]] }), { ...whole, views }, `rule: ${name}`)
    }
  }
})

test('a strict rule stays one, and anything but true is none', () => {
  const [view, other] = whole.views
  assert.ok(view && other)
  const read = (strict: unknown): unknown => parseBackup({ ...FILE, views: [{ ...VIEW, rule: { ...RULE, strict } }, FILE.views[1]] })
  assert.deepEqual(read(true), { ...whole, views: [{ ...view, rule: { ...view.rule, strict: true } }, other] })
  for (const none of [false, 'x', null]) assert.deepEqual(read(none), whole)
})

test('a backup whose spark lacks a field, or has it broken: a default, and without a URL it is skipped', () => {
  const fields: Without<Spark, Partial<ImportedSpark> | null> = {
    id: { broken: 'x', becomes: { key: Infinity } },
    title: { broken: [], becomes: { title: toLabel('') } },
    url: { broken: {}, becomes: null },
    thumb: { broken: 5, becomes: { src: '' } },
    labels: { broken: 'Work', becomes: { labels: [] } }
  }
  const [spark, other] = whole.sparks
  assert.ok(spark && other)
  for (const [name, { broken, becomes }] of Object.entries(fields)) {
    const wanted: typeof whole = becomes
      ? { ...whole, sparks: [{ ...spark, ...becomes }, other] }
      : { ...whole, sparks: [other], skipped: 1, icons: new Map(), checks: new Map() } // its icon and check go too
    for (const item of damaged(SPARK, name, broken)) assert.deepEqual(parseBackup({ ...FILE, sparks: [item, FILE.sparks[1]] }), wanted, name)
  }
})

test('a backup that lacks a part, or has it broken: the lists of labels, settings, icons and checks can miss, the rest is no backup', () => {
  const { prefs } = parseBackup({ ...FILE, prefs: {} })
  const parts: Without<typeof FILE, Partial<typeof whole> | null> = {
    format: { broken: 'other', becomes: null },
    prefs: { broken: 'x', becomes: { prefs } },
    views: { broken: {}, becomes: null },
    labels: { broken: 'kept', becomes: { labels: [] } },
    arranged: { broken: 5, becomes: { arranged: [] } },
    icons: { broken: 'x', becomes: { icons: new Map() } },
    checks: { broken: [5], becomes: { checks: new Map() } },
    sparks: { broken: {}, becomes: null }
  }
  for (const [name, { broken, becomes }] of Object.entries(parts)) {
    for (const data of damaged(FILE, name, broken)) {
      if (becomes) assert.deepEqual(parseBackup(data), { ...whole, ...becomes }, name)
      else assert.throws(() => parseBackup(data), /^Error: Unknown file format$/, name)
    }
  }
  // The same fields an export writes: nothing in it, such as a version, that no import reads.
  const Exported = z.object({ views: z.array(z.looseObject({})), sparks: z.array(z.looseObject({})) })
  const exported: unknown = JSON.parse(exportParts(sampleDoc(), new Map()).join(''))
  const { views, sparks } = Exported.parse(exported)
  const names = (value: unknown): string[] => Object.keys(z.looseObject({}).parse(value)).toSorted()
  assert.deepEqual(names(exported), names(FILE))
  assert.deepEqual(names(views[0]), names(VIEW))
  assert.deepEqual(names(sparks[0]), names(SPARK))
})

test('labels kept without a spark go into a backup and come back, each valid one once, more than a spark holds', () => {
  const doc = sampleDoc()
  doc.labels = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => LabelName.parse(`l${index}`))
  assert.deepEqual(parseBackup(JSON.parse(exportParts(doc, new Map()).join(''))).labels, doc.labels)
  for (const list of ['labels', 'arranged'] as const) assert.deepEqual(parseBackup({ ...FILE, [list]: ['a', 'A', '', 'x,y', 5, 'b'] })[list], ['a', 'x,y', 'b'])
  const many = (count: number): unknown => ({ ...FILE, labels: Array.from({ length: count }, (_, index) => `l${index}`) })
  assert.equal(parseBackup(many(LIMITS.labels)).labels.length, LIMITS.labels)
  assert.throws(() => parseBackup(many(LIMITS.labels + 1)), new LimitError(`The file has ${LIMITS.labels + 1} labels, FireDial holds at most ${LIMITS.labels}`))
})

test('a file from an older FireDial: the views gone are left out, their settings count', () => {
  const old = (kind: string, title: string): unknown => ({ id: 1, kind, title, sort: 'name', order: [], rule: {} })
  const { labels: _, ...file } = FILE
  const parsed = parseBackup({
    ...file,
    prefs: { ...SAVED, showOffline: true },
    views: [old('all', 'All'), old('unlabeled', 'Unlabeled'), old('unsorted', 'Unsorted'), old('offline', 'Offline'), old('organize', 'Organize'), VIEW]
  })
  assert.deepEqual(
    parsed.views.map((view) => [view.kind, view.title]),
    [
      ['all', 'All'],
      ['normal', 'Work']
    ]
  )
  assert.deepEqual(parsed.prefs, { ...SAVED, showOffline: true })
  assert.deepEqual(parsed.labels, [])
})

test('the import summary counts merged duplicates', () => {
  assert.equal(importSummary(1, 4, 0, 1), 'Restored 1 view with 4 sparks, merged 1 duplicate')
  assert.equal(importSummary(1, 4, 2, 3), 'Restored 1 view with 4 sparks, merged 3 duplicates, skipped 2 (URL empty or too long)')
})
