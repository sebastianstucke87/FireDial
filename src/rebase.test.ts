import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  addLabels,
  allocSpark,
  allocView,
  arrangeLabels,
  deleteLabels,
  emptyDoc,
  LabelName,
  labelsByAge,
  newThumbId,
  normalViews,
  renameLabel,
  SparkId,
  SparkUrl,
  toLabel,
  ViewId
} from './model.ts'
import type { Doc } from './model.ts'
import { becomes, rebase } from './rebase.ts'

const view = (doc: Doc, title: string): Doc['views'][number] => doc.views.find((each) => each.title === title) ?? assert.fail(title)
const names = (...labels: string[]): LabelName[] => labels.map((text) => LabelName.parse(text))
const wear = (doc: Doc, title: string, ...labels: string[]): Doc['sparks'][number] =>
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null, labels: names(...labels) })

test('rebase gives new ids to sparks made on both sides', () => {
  const base: Doc = emptyDoc()
  const local = structuredClone(base)
  const remote = structuredClone(base)
  const url = SparkUrl.parse('https://a.example/')
  allocSpark(local, { title: toLabel('mine'), url, thumb: null })
  allocSpark(remote, { title: toLabel('theirs'), url, thumb: newThumbId() })
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title]),
    [
      [0, 'theirs'],
      [1, 'mine']
    ]
  )
  assert.equal(doc.nextSparkId, 2)
})

test('rebase: what was made here and dragged keeps its age, with new ids after the remote doc made some too', () => {
  const base = emptyDoc()
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  const add = (doc: Doc, name: string): void => {
    allocSpark(doc, { title: toLabel(name), url: SparkUrl.parse(`https://${name}.example/`), thumb: null })
    allocView(doc, name)
  }
  for (const name of ['first', 'second', 'third']) add(local, name)
  local.sparks.reverse()
  local.views.reverse()
  add(remote, 'theirs')
  const doc = rebase(base, local, remote)
  const byAge = (items: readonly { id: number; title: string }[]): string[] => items.toSorted((a, b) => a.id - b.id).map((item) => item.title)
  assert.deepEqual(byAge(doc.sparks), ['theirs', 'first', 'second', 'third'])
  assert.deepEqual(byAge(doc.views.filter((view) => view.kind === 'normal')), ['theirs', 'first', 'second', 'third'])
  assert.deepEqual(
    doc.sparks.map((spark) => spark.title).filter((title) => title !== 'theirs'),
    ['third', 'second', 'first'],
    'dragged as here'
  )
})

test('rebase of nothing changed here: the remote doc, with ids never going back', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  allocSpark(local, { title: toLabel('gone'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  allocView(local, 'Gone')
  local.sparks = []
  local.views = local.views.slice(0, 1)
  const remote = structuredClone(base)
  remote.prefs.columns = 7
  const doc = rebase(base, base, remote)
  assert.deepEqual(doc, remote)
  const kept = rebase(local, local, remote)
  assert.equal(kept.nextSparkId, 1)
  assert.equal(kept.nextViewId, 4)
  assert.equal(kept.prefs.columns, 7)
})

test('rebase keeps the ids made here when the remote doc made none', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  allocSpark(local, { title: toLabel('mine'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  allocView(local, 'Mine')
  const remote = structuredClone(base)
  remote.prefs.columns = 7
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title]),
    [[0, 'mine']]
  )
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.title]),
    [
      [0, 'All'],
      [3, 'Mine']
    ]
  )
  assert.equal(doc.nextSparkId, 1)
  assert.equal(doc.nextViewId, 4)
  assert.equal(doc.prefs.columns, 7)
})

test('rebase: only what’s new here gets a new id, a change to something known keeps its own', () => {
  const url = SparkUrl.parse('https://a.example/')
  const base = emptyDoc()
  allocSpark(base, { title: toLabel('old'), url, thumb: null })
  allocView(base, 'Old')
  const local = structuredClone(base)
  const old = local.sparks[0] ?? assert.fail('no spark')
  old.title = toLabel('edited')
  allocSpark(local, { title: toLabel('mine'), url, thumb: null })
  const mineView = allocView(local, 'Mine')
  mineView.order = [SparkId.parse(1)]
  const oldView = local.views.find((view) => view.title === 'Old') ?? assert.fail('no view')
  oldView.title = LabelName.parse('Older')
  const remote = structuredClone(base)
  allocSpark(remote, { title: toLabel('theirs'), url, thumb: null })
  allocView(remote, 'Theirs')
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((spark) => [spark.id, spark.title]),
    [
      [0, 'edited'],
      [1, 'theirs'],
      [2, 'mine']
    ]
  )
  assert.deepEqual(
    doc.views.map((view) => [view.id, view.title]),
    [
      [0, 'All'],
      [3, 'Older'],
      [6, 'Theirs'],
      [9, 'Mine']
    ]
  )
  assert.equal(doc.nextSparkId, 3)
  assert.equal(doc.nextViewId, 10)
})

test('rebase: a new order made here wins, otherwise the remote one stays', () => {
  const url = SparkUrl.parse('https://a.example/')
  const base = emptyDoc()
  for (const title of ['a', 'b']) allocSpark(base, { title: toLabel(title), url, thumb: null })
  for (const title of ['X', 'Y']) allocView(base, title)
  const remote = structuredClone(base)
  remote.sparks.reverse()
  remote.views = [...remote.views.slice(0, 1), ...remote.views.slice(1).reverse()]
  const added = structuredClone(base)
  allocSpark(added, { title: toLabel('c'), url, thumb: null })
  allocView(added, 'Z')
  const kept = rebase(base, added, remote)
  assert.deepEqual(
    kept.sparks.map((spark) => spark.title),
    ['b', 'a', 'c']
  )
  assert.deepEqual(
    kept.views.map((view) => view.title),
    ['All', 'Y', 'X', 'Z']
  )
  const moved = structuredClone(base)
  moved.sparks.reverse()
  moved.views = [...moved.views.slice(0, 1), ...moved.views.slice(1).reverse()]
  const remoteChanged = structuredClone(base)
  remoteChanged.prefs.columns = 7
  const mine = rebase(base, moved, remoteChanged)
  assert.deepEqual(
    mine.sparks.map((spark) => spark.title),
    ['b', 'a']
  )
  assert.deepEqual(
    mine.views.map((view) => view.title),
    ['All', 'Y', 'X']
  )
})

test('rebase: labels kept without a spark come and go on both sides; without a change here, the remote ones count', () => {
  const doc = (...labels: string[]): Doc => ({ ...emptyDoc(), labels: labels.map((text) => LabelName.parse(text)) })
  const base = doc('stays', 'gone here', 'gone there')
  assert.deepEqual(rebase(base, doc('stays', 'gone there', 'mine'), doc('stays', 'gone here', 'theirs')).labels, ['stays', 'theirs', 'mine'])
  assert.deepEqual(rebase(base, base, doc('theirs')).labels, ['theirs'])
  assert.deepEqual(rebase(base, doc(), base).labels, [])
  assert.deepEqual(rebase(base, doc('STAYS', 'gone here', 'gone there'), base).labels, ['STAYS', 'gone here', 'gone there'], 'spelled anew')
})

test('rebase: a label made here is the newest, also when no label was listed before', () => {
  const base = emptyDoc()
  wear(base, 'one', 'z', 'a')
  const local = structuredClone(base)
  addLabels(local.sparks, names('new'))
  local.labels = names('z', 'a', 'new') // as every change lists them
  assert.deepEqual(labelsByAge(rebase(base, local, structuredClone(base))), ['z', 'a', 'new'])
})

test('rebase: the same new view on both sides is one; one with another filter, or a second one of its own, is not', () => {
  const base = emptyDoc()
  allocView(base, 'Old')
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  const theirs = ['Work', 'Trip', 'Old'].map((title) => allocView(remote, title))
  const [trip, , , , second] = ['Trip', 'Work', 'work', 'Mine', 'Old'].map((title) => allocView(local, title))
  assert.ok(trip && second)
  trip.rule.words = ['rome']
  second.sort = 'date'
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.views.map((view) => view.title),
    ['All', 'Old', 'Work', 'Trip', 'Old', 'Trip', 'Work', 'Mine']
  )
  assert.deepEqual(
    doc.views.slice(2, 5).map((view) => view.id),
    theirs.map((view) => view.id)
  )
  assert.deepEqual([doc.views[4]?.sort, doc.views[5]?.rule.words], ['date', ['rome']])
  assert.equal(new Set(doc.views.map((view) => view.id)).size, doc.views.length)
  assert.deepEqual(rebase(base, base, doc).views, doc.views)
})

test('rebase: a label whose last sparks went on both sides is still there; one deleted on a side is not', () => {
  const base = emptyDoc()
  for (const title of ['a', 'b'])
    allocSpark(base, {
      title: toLabel(title),
      url: SparkUrl.parse(`https://${title}.example/`),
      thumb: null,
      labels: ['Trip', 'gone'].map((text) => LabelName.parse(text))
    })
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  local.sparks.shift()
  remote.sparks.pop()
  for (const spark of remote.sparks) spark.labels = spark.labels.slice(0, 1)
  const doc = rebase(base, local, remote)
  assert.deepEqual([doc.sparks, doc.labels], [[], ['Trip']])
})

test('rebase of an edit that keeps the order', () => {
  const base = emptyDoc()
  allocSpark(base, { title: toLabel('a'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  const local = structuredClone(base)
  const [spark] = local.sparks
  if (spark) spark.title = toLabel('edited')
  const remote = structuredClone(base)
  remote.prefs.columns = 7
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.sparks.map((each) => each.title),
    ['edited']
  )
  assert.equal(doc.prefs.columns, 7)
})

test('rebase: a view made here gets no id an older FireDial gives its Unlabeled or Offline meanwhile', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  allocView(local, 'Mine')
  // Its own id only where that and the next two are free there.
  for (const [nextViewId, expected] of [
    [1, 3],
    [2, 6],
    [4, 6],
    [5, 7]
  ] as const) {
    const doc = rebase(base, local, { ...structuredClone(base), nextViewId })
    assert.equal(view(doc, 'Mine').id, expected)
    assert.equal(doc.nextViewId, expected + 1)
  }
})

test('rebase: the labels keep the order another browser gave them while some were renamed or deleted here', () => {
  const base: Doc = { ...emptyDoc(), labels: names('a', 'b', 'c'), arranged: names('a', 'b', 'c') }
  const remote: Doc = { ...structuredClone(base), arranged: names('c', 'b', 'a') }
  const local = structuredClone(base)
  deleteLabels(local, ['b'])
  assert.deepEqual(arrangeLabels(rebase(base, local, remote), 'manual'), ['c', 'a'])
  local.arranged = names('c', 'a')
  remote.arranged = names('b', 'a', 'c')
  assert.deepEqual(arrangeLabels(rebase(base, local, remote), 'manual'), ['c', 'a'], 'moved here as well: the last one counts')
  renameLabel(base, 'b', 'x')
  assert.deepEqual(rebase(remote, { ...base, arranged: names('a', 'x', 'c') }, { ...remote, arranged: remote.arranged }).arranged, ['a', 'x', 'c'], 'only here')
})

test('rebase: a renamed label is as old as it was, also when the other browser changed something else', () => {
  const base: Doc = { ...emptyDoc(), labels: names('a', 'b') }
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  renameLabel(local, 'a', 'x')
  remote.prefs.columns = 4
  assert.deepEqual(rebase(base, local, remote).labels, ['x', 'b'])
})

test('rebase: an order here that only lacks a label leaves the order the remote doc got meanwhile', () => {
  const base: Doc = { ...emptyDoc(), labels: names('a', 'b', 'c'), arranged: names('a', 'b', 'c') }
  const local: Doc = { ...structuredClone(base), arranged: names('a', 'c') }
  const remote: Doc = { ...structuredClone(base), arranged: names('c', 'b', 'a') }
  assert.deepEqual(rebase(base, local, remote).arranged, ['c', 'b', 'a'])
})

test('rebase: of two views alike, the one deleted here goes and the other stays itself', () => {
  const base = emptyDoc()
  allocView(base, 'Trip')
  const kept = allocView(base, 'Trip').id
  const local = structuredClone(base)
  local.views = local.views.filter((each) => each.kind === 'all' || each.id === kept)
  const doc = rebase(base, local, structuredClone(base))
  assert.deepEqual(
    normalViews(doc.views).map((each) => each.id),
    [kept]
  )
})

test('rebase: All is the same one whatever its id', () => {
  const base = emptyDoc()
  const local = structuredClone(base)
  const remote = structuredClone(base)
  for (const all of local.views) all.sort = 'date'
  for (const all of remote.views) all.id = ViewId.parse(7)
  remote.nextViewId = 8
  assert.deepEqual(
    rebase(base, local, remote).views.map(({ id, kind, sort }) => [id, kind, sort]),
    [[7, 'all', 'date']]
  )
})

test('a doc becomes another one as a copy, and its ids never go back', () => {
  const target = emptyDoc()
  allocSpark(target, { title: toLabel('a'), url: SparkUrl.parse('https://a.example/'), thumb: null })
  allocView(target, 'Trip')
  target.labels = names('kept')
  target.arranged = names('kept')
  target.prefs.columns = 7
  const doc = { ...emptyDoc(), nextSparkId: 9, nextViewId: 2 }
  becomes(target)(doc)
  assert.deepEqual(doc, { ...target, nextSparkId: 9 })
  assert.notEqual(doc.sparks, target.sparks)
  const behind = emptyDoc()
  becomes({ ...target, nextSparkId: 0, nextViewId: 0 })(behind)
  assert.deepEqual([behind.nextSparkId, behind.nextViewId], [0, emptyDoc().nextViewId])
})

test('a spark changed on both sides has both changes', () => {
  const base = emptyDoc()
  wear(base, 'one')
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  for (const spark of local.sparks) spark.title = toLabel('renamed')
  for (const spark of remote.sparks) spark.url = SparkUrl.parse('https://moved.example/')
  assert.deepEqual(
    rebase(base, local, remote).sparks.map(({ title, url }) => [title, url]),
    [['renamed', 'https://moved.example/']]
  )
})

test('a view known before and changed on both sides is compared with what it was, not with a new one', () => {
  const base = emptyDoc()
  allocView(base, 'Trip').sort = 'date'
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  view(local, 'Trip').title = LabelName.parse('Journey')
  view(remote, 'Trip').sort = 'name'
  assert.equal(view(rebase(base, local, remote), 'Journey').sort, 'name')
})

test('the same view made on both sides has the sort either side gave it', () => {
  const base = emptyDoc()
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  allocView(local, 'Trip')
  allocView(remote, 'Trip').sort = 'date'
  const trips = normalViews(rebase(base, local, remote).views)
  assert.deepEqual(
    trips.map(({ title, kind, sort }) => [title, kind, sort]),
    [['Trip', 'normal', 'date']]
  )
})

test('All is found by its kind, wherever the other side has it', () => {
  const base = emptyDoc()
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  for (const all of local.views.filter((each) => each.kind === 'all')) all.sort = 'date'
  allocView(remote, 'First')
  remote.views.reverse()
  const doc = rebase(base, local, remote)
  assert.deepEqual(
    doc.views.map(({ title, sort }) => [title, sort === 'date']),
    [
      ['First', false],
      ['All', true]
    ]
  )
})

test('settings changed on either side are kept', () => {
  const base = emptyDoc()
  const [local, remote] = [structuredClone(base), structuredClone(base)]
  local.prefs.columns = 6
  remote.prefs.mergeDuplicates = !base.prefs.mergeDuplicates
  const { prefs } = rebase(base, local, remote)
  assert.deepEqual([prefs.columns, prefs.mergeDuplicates], [6, !base.prefs.mergeDuplicates])
})
