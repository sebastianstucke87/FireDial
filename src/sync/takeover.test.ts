// One write of an older FireDial put into the state, step by step. The whole way there and back: bridge.test.ts.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { emptyDoc, LabelName, makeView, normalViews, SparkId, SparkUrl, toLabel, ViewId } from '../model.ts'
import type { Doc, Filter } from '../model.ts'
import { docItems } from '../store.ts'
import { lacking } from './olderfiredial.ts'
import { read } from './read.ts'
import type { State } from './state.ts'
import { keepIds, sameIds, seedOf, setTaken, takenIn, takeOver, timeOf, understood, writeAt } from './takeover.ts'
import type { Both, Served } from './takeover.ts'
import type { OldWrite, Stored, Version } from './versions.ts'
import { write } from './write.ts'

type Item = readonly [id: number, title: string, site?: string]

const name = (text: string): LabelName => LabelName.parse(text)
const names = (...texts: string[]): LabelName[] => texts.map(name)
const url = (site: string): SparkUrl => SparkUrl.parse(`https://${site}.example/`)

// Sparks with their id, title and site; views with their id and title.
function docOf(sparks: readonly Item[], views: readonly Item[] = [], change: (doc: Doc) => void = () => undefined): Doc {
  const doc = emptyDoc()
  for (const [id, title, site = title] of sparks) doc.sparks.push({ id: SparkId.parse(id), title: toLabel(title), url: url(site), thumb: null, labels: [] })
  for (const [id, title] of views) doc.views.push(makeView(ViewId.parse(id), 'normal', name(title)))
  doc.nextSparkId = Math.max(0, ...sparks.map(([id]) => id + 1))
  doc.nextViewId = Math.max(1, ...views.map(([id]) => id + 1))
  change(doc)
  return doc
}
// The state after these docs, each with its time.
function stateOf(...docs: [time: number, doc: Doc][]): State {
  const state: State = new Map()
  for (const [time, doc] of docs) write(state, doc, { at: { time, by: `client ${time}` } })
  return state
}
const bothOf = (...docs: [time: number, doc: Doc][]): Both => ({ state: stateOf(...docs), recent: new Map() })
const sparksIn = (doc: Doc): string[] => doc.sparks.map(({ id, title }) => `${id} ${title}`)
const viewsIn = (doc: Doc): string[] => normalViews(doc.views).map(({ id, title }) => `${id} ${title}`)
const sparksOf = ({ state }: Both): string[] => sparksIn(read(state))

const versionOf = (order: number, at: number, mark: number | null = null): Version => ({ id: `rev-${order}`, order, at, number: order, mark })
const oldWrite = (order: number, at: number, doc: Stored, base: OldWrite['base'] = null): OldWrite => ({ version: versionOf(order, at), doc, base })
const servedAt = (order: number, latest: number, doc: Doc): Served => ({ doc: docItems(doc), order, latest })

// ---- what it can't know ----

test('an older one without the list of labels: those of here stay, but for one its sparks lost there', () => {
  const own = docOf([[1, 'a']], [], (doc) => {
    doc.labels = names('Work', 'Unused')
    doc.arranged = names('Unused', 'Work')
    for (const spark of doc.sparks) spark.labels = names('Work')
  })
  const same = understood(lacking(own, ['labels', 'arranged']), own, null)
  assert.deepEqual([same.labels, same.arranged], [names('Work', 'Unused'), names('Unused', 'Work')])
  const without = structuredClone(own)
  for (const spark of without.sparks) spark.labels = []
  assert.deepEqual(understood(lacking(without, ['labels', 'arranged']), own, null).labels, names('Unused'))
  const known = understood(docItems({ ...own, labels: [], arranged: [] }), own, null)
  assert.deepEqual([known.labels, known.arranged], [[], []], 'one that knows them decides')
})

test('a label with a comma stays in the list, though an older one shows no spark with it', () => {
  const own = docOf([[1, 'a']], [], (doc) => {
    doc.labels = names('red, blue')
    for (const spark of doc.sparks) spark.labels = names('red, blue')
  })
  assert.deepEqual(understood(lacking(docOf([[1, 'a']]), ['labels']), own, null).labels, names('red, blue'))
})

test('settings an older one does not know stay, the others are as it says', () => {
  const own = docOf([], [], ({ prefs }) => void Object.assign(prefs, { showDuplicates: false, labelSort: 'date', columns: 4 }))
  const theirs = docOf([], [], ({ prefs }) => void Object.assign(prefs, { columns: 6 }))
  const { showDuplicates, labelSort, columns } = understood(lacking(theirs, ['showDuplicates', 'labelSort']), own, null).prefs
  assert.deepEqual([showDuplicates, labelSort, columns], [false, 'date', 6])
  assert.equal(understood({}, own, null).prefs.columns, 4, 'no settings at all')
})

test('Line stays when one from before it takes it for Panel; any other layout counts', () => {
  const layoutAfter = (own: Doc['prefs']['layout'], theirs: Doc['prefs']['layout'], lacks: string[]): string => {
    const [here, there] = [own, theirs].map((layout) => docOf([], [], ({ prefs }) => void (prefs.layout = layout)))
    assert.ok(here && there)
    return understood(lacking(there, lacks), here, null).prefs.layout
  }
  assert.equal(layoutAfter('rows', 'wide', ['viewSort']), 'rows')
  assert.equal(layoutAfter('rows', 'wide', []), 'wide', 'one that knows it decides')
  assert.equal(layoutAfter('rows', 'list', ['viewSort']), 'list')
  assert.equal(layoutAfter('list', 'wide', ['viewSort']), 'wide')
})

test('texts, order of the chips and strict stay when it does not know them; one that does decides', () => {
  const rule: Filter = { all: true, include: names('bus'), exclude: [], words: ['rome'], order: ['text rome', 'label bus'], strict: true }
  const own = docOf([], [[5, 'Trip']], (doc) => normalViews(doc.views).forEach((view) => (view.rule = structuredClone(rule))))
  const ruleOf = (doc: Doc): Filter | undefined => normalViews(doc.views)[0]?.rule
  assert.deepEqual(ruleOf(understood(lacking(own, ['words', 'order', 'strict']), own, null)), rule)
  assert.deepEqual(ruleOf(understood(lacking(own, ['order', 'strict']), own, null)), rule)
  const plain = docOf([], [[5, 'Trip']])
  assert.deepEqual(ruleOf(understood(docItems(plain), own, null)), { all: false, include: names('Trip'), exclude: [], words: [], order: [], strict: true })
})

test('labels and views with a comma come back from what was synced last, unless it knows them', () => {
  const own = docOf([[1, 'a']], [[5, 'cats, dogs']], (doc) => {
    for (const spark of doc.sparks) spark.labels = names('red, blue', 'x')
  })
  const theirs = docOf([[1, 'a']], [[5, 'View']], (doc) => {
    for (const spark of doc.sparks) spark.labels = names('x')
  })
  const labelsAndViews = (doc: Doc): unknown => [doc.sparks[0]?.labels, viewsIn(doc)]
  assert.deepEqual(labelsAndViews(understood(lacking(theirs, ['arranged']), own, own)), [names('red, blue', 'x'), ['5 cats, dogs']])
  assert.deepEqual(labelsAndViews(understood(docItems(theirs), own, own)), [names('x'), ['5 View']])
  assert.deepEqual(labelsAndViews(understood(lacking(theirs, ['arranged']), own, null)), [names('x'), ['5 View']])
})

// ---- how far the versions are taken in ----

test('how far a file is taken in goes to the others too; the later one counts, each file has its own', () => {
  const both = bothOf()
  assert.deepEqual(takenIn(both.state, 'f'), { order: 0, time: 0 })
  setTaken(both, 'f', 7, 70)
  setTaken(both, 'f', 5, 90)
  for (const state of [both.state, both.recent]) assert.deepEqual(takenIn(state, 'f'), { order: 7, time: 70 })
  assert.deepEqual(takenIn(both.state, 'g'), { order: 0, time: 0 })
  assert.deepEqual(both.recent.get('o')?.get('taken f'), { value: [7, 70], at: { time: 7, by: '' } }, 'the same in every browser')
  assert.deepEqual(takenIn(new Map([['o', new Map([['taken f', { value: 'broken', at: { time: 1, by: '' } }]])]]), 'f'), { order: 0, time: 0 })
  assert.deepEqual(takenIn(new Map([['o', new Map([['taken f', { value: [], at: { time: 1, by: '' } }]])]]), 'f'), { order: 0, time: 0 })
})

test('its changes count after all it had seen, and not before the cloud got them', () => {
  const base = (mark: number | null, at: number): OldWrite['base'] => ({ version: versionOf(1, at, mark), doc: {} })
  assert.equal(timeOf(oldWrite(2, 500, {}, base(400, 100)), 0, 0), 500)
  assert.equal(timeOf(oldWrite(2, 500, {}, base(900, 100)), 0, 0), 901, 'a clock ahead')
  assert.equal(timeOf(oldWrite(2, 500, {}, base(900, 100)), 2000, 3000), 901, 'only what it had seen')
  assert.equal(timeOf(oldWrite(2, 500, {}, base(null, 600)), 0, 3000), 601)
  assert.equal(timeOf(oldWrite(2, 500, {}, base(null, 600)), 700, 3000), 701)
  assert.equal(timeOf(oldWrite(2, 500, {}), 2000, 800), 801, 'nobody knows what it had seen')
})

test('two versions of the same second get different ids', () => {
  assert.equal(seedOf(versionOf(1_000_123, 1_000_000)), 1_000_123)
  assert.equal(seedOf(versionOf(3, 1_000_000)), 1_000_003)
  assert.equal(seedOf(versionOf(500_000, 1_000_000)), 1_500_000)
})

// ---- changes from another time ----

test('a change from before: what was changed later stays, the rest comes, and all of it goes to the others', () => {
  const both = bothOf([10, docOf([[1, 'a'], [2, 'b']])], [100, docOf([[1, 'later', 'a'], [2, 'b']])]) // prettier-ignore
  writeAt(both, docOf([[1, 'old', 'a'], [2, 'new', 'b']]), 50) // prettier-ignore
  assert.deepEqual(sparksOf(both), ['1 later', '2 new'])
  assert.deepEqual(both.recent.get('s2')?.get('title'), { value: 'new', at: { time: 50, by: 'old' } })
})

test('a deletion from before leaves what was changed later, and takes what it had seen', () => {
  const start = docOf([[1, 'a'], [2, 'b'], [3, 'c']]) // prettier-ignore
  const later = docOf([[1, 'later', 'a'], [2, 'b'], [3, 'c']]) // prettier-ignore
  const both = bothOf([10, start], [100, later])
  writeAt(both, docOf([[3, 'c']]), 50)
  assert.deepEqual(sparksOf(both), ['1 later', '3 c'])
  assert.equal(both.recent.get('s1')?.get('title'), undefined, 'the others are not told of it')
  writeAt(both, docOf([[3, 'c']]), 100)
  assert.deepEqual(sparksOf(both), ['3 c'], 'at the same time it counts')
})

// ---- the same id twice ----

test('an id that is another spark here: what it did to its own goes to that one, by its URL', () => {
  const was = docOf([[1, 'a'], [2, 'theirs']]) // prettier-ignore
  const theirs = docOf([[1, 'a'], [2, 'renamed', 'theirs']]) // prettier-ignore
  sameIds(was, theirs, docOf([[1, 'a'], [2, 'ours'], [900, 'theirs']])) // prettier-ignore
  assert.deepEqual(sparksIn(was), ['1 a', '900 theirs'])
  assert.deepEqual(sparksIn(theirs), ['1 a', '900 renamed'])
})

test('an id that is another spark here, and its own is nowhere: nothing happens to either', () => {
  const [was, theirs] = [docOf([[1, 'a'], [2, 'theirs']]), docOf([[1, 'a']])] // prettier-ignore
  sameIds(was, theirs, docOf([[1, 'a'], [2, 'ours']])) // prettier-ignore
  assert.deepEqual([sparksIn(was), sparksIn(theirs)], [['1 a'], ['1 a']])
})

test('a spark whose URL was changed here is still the same one; one it knew is no other one', () => {
  const [was, theirs] = [docOf([[1, 'a'], [2, 'b']]), docOf([[1, 'a']])] // prettier-ignore
  sameIds(was, theirs, docOf([[1, 'b', 'b'], [2, 'b', 'new']])) // prettier-ignore
  assert.deepEqual([sparksIn(was), sparksIn(theirs)], [['2 b'], []])
  const gone = docOf([[1, 'a']])
  sameIds(gone, docOf([]), docOf([]))
  assert.deepEqual(sparksIn(gone), ['1 a'], 'one gone here')
})

test('an id that is another view here: what it did to its own goes to that one, by its name', () => {
  const [was, theirs] = [docOf([], [[5, 'Trip'], [6, 'Same']]), docOf([], [[5, 'Journey'], [6, 'Same']])] // prettier-ignore
  sameIds(was, theirs, docOf([], [[5, 'Work'], [6, 'Same'], [900, 'Trip']])) // prettier-ignore
  assert.deepEqual([viewsIn(was), viewsIn(theirs)], [['900 Trip', '6 Same'], ['900 Journey', '6 Same']]) // prettier-ignore
})

test('a view renamed here, or gone here, is still the same one', () => {
  for (const current of [
    docOf([], [[5, 'Work']]),
    docOf(
      [],
      [
        [5, 'Work'],
        [6, 'Trip']
      ]
    ),
    docOf([], [[6, 'Trip']])
  ]) {
    // prettier-ignore
    const [was, theirs] = [docOf([], [[5, 'Trip'], [6, 'Home']]), docOf([], [[5, 'Journey'], [6, 'Home']])] // prettier-ignore
    sameIds(was, theirs, current)
    assert.deepEqual([viewsIn(was), viewsIn(theirs)], [['5 Trip', '6 Home'], ['5 Journey', '6 Home']]) // prettier-ignore
  }
})

test('a spark or view that is itself here stays itself, with others of the same URL or name', () => {
  for (const title of ['b', 'renamed here']) {
    const [was, theirs] = [docOf([[2, 'b']], [[5, 'Trip']]), docOf([[2, 'new', 'b']], [[5, 'Journey']])]
    sameIds(was, theirs, docOf([[2, title, 'b'], ...(title === 'b' ? [[900, 'b'] as const] : [])], [[5, 'Trip'], [901, 'Trip']])) // prettier-ignore
    assert.deepEqual([sparksIn(was), sparksIn(theirs)], [['2 b'], ['2 new']])
    assert.deepEqual([viewsIn(was), viewsIn(theirs)], [['5 Trip'], ['5 Journey']])
  }
  const [was, theirs] = [docOf([[2, 'b']], [[5, 'Trip']]), docOf([], [])]
  sameIds(was, theirs, docOf([[900, 'b']], [[901, 'Trip']]))
  assert.deepEqual([sparksIn(was), viewsIn(was)], [['2 b'], ['5 Trip']], 'gone here: the others are not it')
})

test('of several new ones here, its own is the one with the URL or the name', () => {
  const [was, theirs] = [docOf([[2, 'theirs']], [[5, 'Trip']]), docOf([[2, 'theirs']], [[5, 'Trip']])]
  sameIds(was, theirs, docOf([[2, 'ours'], [800, 'x'], [900, 'theirs']], [[5, 'Work'], [801, 'X'], [901, 'Trip']])) // prettier-ignore
  assert.deepEqual([sparksIn(was), viewsIn(was)], [['900 theirs'], ['901 Trip']])
})

// ---- the ids of what's new ----

const nextIds = ({ nextSparkId, nextViewId }: Doc): number[] => [nextSparkId, nextViewId]

test('new sparks and views keep their ids, also when they are there already', () => {
  const state = stateOf([10, docOf([[1, 'a'], [2, 'new']], [[5, 'Trip']])]) // prettier-ignore
  const [was, theirs, current] = [docOf([[1, 'a']]), docOf([[1, 'a'], [2, 'new'], [3, 'other']], [[5, 'Trip'], [6, 'New']]), read(state)] // prettier-ignore
  keepIds(state, was, theirs, current, 1000)
  assert.deepEqual(nextIds(current), [0, 0])
  assert.deepEqual(viewsIn(was), ['5 Trip'], 'one that is there already is only changed')
})

test('a new view with the id of another one from an older one gets an id of its own; one renamed here is the same', () => {
  for (const [by, title, nextViewId] of [
    ['old', 'ours', 5000],
    ['old', 'theirs', 0],
    ['client', 'ours', 0]
  ] as const) {
    // prettier-ignore
    const state: State = new Map()
    write(state, docOf([], [[5, title]]), { at: { time: 10, by } })
    const [was, current] = [docOf([]), read(state)]
    keepIds(state, was, docOf([], [[5, 'theirs']]), current, Date.UTC(2026, 0) + 5_000_500)
    assert.equal(current.nextViewId, nextViewId)
    assert.deepEqual(viewsIn(was), nextViewId ? [] : [`5 ${title}`])
  }
})

test('sparks and views it knew are not new, and those it has not are not its own', () => {
  const state = stateOf([10, docOf([[1, 'a', 'changed']], [[5, 'Trip'], [6, 'ours']])]) // prettier-ignore
  const [was, theirs, current] = [docOf([[1, 'a']], [[5, 'Trip']]), docOf([[1, 'a']], [[5, 'Trip']]), read(state)]
  keepIds(state, was, theirs, current, 1000)
  assert.deepEqual(nextIds(current), [0, 0])
  assert.deepEqual(viewsIn(was), ['5 Trip'])
})

test('a new spark with the id of another one: they get ids from the time it was written, the same whoever does it', () => {
  const state = stateOf([10, docOf([[1, 'a'], [2, 'ours']])]) // prettier-ignore
  const ids = (seed: number, nextSparkId = 0): number | undefined => {
    const [was, theirs, current] = [docOf([[1, 'a']]), docOf([[1, 'a'], [2, 'theirs']]), read(state)] // prettier-ignore
    theirs.nextSparkId = nextSparkId
    keepIds(state, was, theirs, current, seed)
    return nextIds(current)[0]
  }
  assert.equal(ids(1000), 8_943_001)
  assert.equal(ids(200_000), 714_858_177)
  assert.equal(ids(1000, 2_000_000), 9_919_001, 'after those it gave out')
  const [was, current] = [docOf([[1, 'a']]), read(state)]
  was.nextSparkId = 3_000_000
  keepIds(state, was, docOf([[2, 'theirs']]), current, 1000)
  assert.equal(current.nextSparkId, 10_919_001)
})

test('a new spark with the id of one deleted here is another one too', () => {
  const state = stateOf([10, docOf([[1, 'a'], [2, 'gone']])], [20, docOf([[1, 'a']])]) // prettier-ignore
  const current = read(state)
  keepIds(state, docOf([[1, 'a']]), docOf([[1, 'a'], [2, 'theirs']]), current, 1000) // prettier-ignore
  assert.equal(current.nextSparkId, 8_943_001)
})

test('a new view with the id of one deleted here gets one from the clock, after all there are', () => {
  const state = stateOf([10, docOf([], [[5, 'gone'], [6, 'b']])], [20, docOf([], [[6, 'b']])]) // prettier-ignore
  const nextViewId = (next: number): number => {
    const current = read(state)
    current.nextViewId = next
    keepIds(state, docOf([], [[6, 'b']]), docOf([], [[5, 'theirs'], [6, 'b']]), current, Date.UTC(2026, 0) + 5_000_500) // prettier-ignore
    return current.nextViewId
  }
  assert.equal(nextViewId(7), 5000)
  assert.equal(nextViewId(9000), 9000)
})

// ---- one write ----

test('one write: what it changed in the version it started from is made here, once however often it is taken in', () => {
  const start = docOf([[1, 'a'], [2, 'b'], [3, 'c']]) // prettier-ignore
  const both = bothOf([10, start], [100, docOf([[1, 'a'], [2, 'b'], [3, 'c'], [4, 'ours']])]) // prettier-ignore
  const base = { version: versionOf(1, 15, 10), doc: docItems(start) }
  const old = oldWrite(2, 200, docItems(docOf([[1, 'renamed', 'a'], [3, 'c'], [5, 'theirs']])), base) // prettier-ignore
  takeOver(both, old, 'f', servedAt(5, 100, docOf([[1, 'a']]))) // what was known here says nothing then
  assert.deepEqual(sparksOf(both), ['1 renamed', '3 c', '4 ours', '5 theirs'])
  assert.deepEqual(takenIn(both.state, 'f'), { order: 2, time: 200 })
  assert.deepEqual(both.recent.get('s1')?.get('title')?.at, { time: 200, by: 'old' })
  const before = JSON.stringify(sparksOf(both))
  takeOver(both, old, 'f', null)
  assert.equal(JSON.stringify(sparksOf(both)), before)
})

test('one write whose start is gone, later than what was known: nothing counts as deleted, what is new or changed comes', () => {
  const known = docOf([[1, 'a'], [2, 'b']], [[5, 'Trip'], [6, 'Work']]) // prettier-ignore
  const both = bothOf([10, known])
  const doc = docItems(docOf([[2, 'renamed', 'b'], [3, 'theirs']], [[6, 'Job']], ({ prefs }) => void (prefs.columns = 7))) // prettier-ignore
  takeOver(both, oldWrite(9, 200, doc), 'f', servedAt(8, 10, known))
  assert.deepEqual(sparksOf(both).toSorted(), ['1 a', '2 renamed', '3 theirs'])
  assert.deepEqual(viewsIn(read(both.state)).toSorted(), ['5 Trip', '6 Job'])
  assert.equal(read(both.state).prefs.columns, 7)
})

test('one write whose start is gone, from before what was known: only its new sparks come', () => {
  const known = docOf([[1, 'a'], [2, 'b']], [[5, 'Trip'], [6, 'Work']], (doc) => (doc.labels = names('kept'))) // prettier-ignore
  const both = bothOf([10, known])
  const change = (doc: Doc): void => {
    doc.prefs.columns = 7
    doc.labels = names('theirs')
    doc.arranged = names('theirs')
  }
  const doc = docItems(docOf([[2, 'renamed', 'b'], [3, 'theirs']], [[6, 'Job'], [7, 'New']], change)) // prettier-ignore
  takeOver(both, oldWrite(8, 200, doc), 'f', servedAt(8, 10, known))
  const is = read(both.state)
  assert.deepEqual(sparksIn(is), ['1 a', '2 b', '3 theirs'], 'in the same order')
  assert.deepEqual(viewsIn(is), ['5 Trip', '6 Work'])
  assert.deepEqual([is.prefs.columns, is.labels, is.arranged], [5, names('kept'), []])
})

test('one write whose start is gone, with nothing known here: it only counts as taken in', () => {
  const both = bothOf([10, docOf([[1, 'a']])])
  takeOver(both, oldWrite(8, 200, docItems(docOf([[2, 'theirs']]))), 'f', null)
  assert.deepEqual(sparksOf(both), ['1 a'])
  assert.deepEqual(takenIn(both.state, 'f'), { order: 8, time: 200 })
})

test('one write after a clock far ahead: its changes count after what it had seen all the same', () => {
  const start = docOf([[1, 'a']])
  const both = bothOf([9000, start])
  takeOver(both, oldWrite(2, 200, docItems(docOf([[1, 'renamed', 'a']]))), 'f', servedAt(1, 9000, start))
  assert.deepEqual(sparksOf(both), ['1 renamed'])
  assert.equal(takenIn(both.state, 'f').time, 9001)
  // The next one started from it: a second later on the cloud's clock is not after that.
  const base = { version: versionOf(2, 200), doc: docItems(docOf([[1, 'renamed', 'a']])) }
  takeOver(both, oldWrite(3, 201, docItems(docOf([[1, 'again', 'a']])), base), 'f', null)
  assert.deepEqual(sparksOf(both), ['1 again'])
})

test('one write with a new spark that has the id of another: its id comes from its version', () => {
  const start = docOf([[1, 'a']])
  const both = bothOf([10, docOf([[1, 'a'], [2, 'ours']])]) // prettier-ignore
  const base = { version: versionOf(1, 15, 10), doc: docItems(start) }
  takeOver(both, oldWrite(1000, 1000, docItems(docOf([[1, 'a'], [2, 'theirs']])), base), 'f', null) // prettier-ignore
  assert.deepEqual(sparksOf(both), ['1 a', '2 ours', '8943001 theirs'])
})

test('one write to a spark whose id is another one here goes to its own', () => {
  const start = docOf([[2, 'theirs']])
  const both = bothOf([10, docOf([[2, 'ours'], [900, 'theirs']])]) // prettier-ignore
  const base = { version: versionOf(1, 15, 10), doc: docItems(start) }
  takeOver(both, oldWrite(2, 200, docItems(docOf([[2, 'renamed', 'theirs']])), base), 'f', null)
  assert.deepEqual(sparksOf(both), ['2 ours', '900 renamed'])
})
