// What changes to labels do: views, filters, sparks and the labels kept without a spark follow.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  addTo,
  allocSpark,
  allocView,
  arrange,
  arrangeLabels,
  deleteLabels,
  emptyDoc,
  includeLabels,
  isOnePage,
  joinLabels,
  joinViews,
  keepingLabels,
  keepLabels,
  knownLabels,
  LabelName,
  LimitError,
  LIMITS,
  makeView,
  membersOf,
  moveLabels,
  newView,
  normalizeOrders,
  removeLabels,
  renameLabel,
  renameView,
  SparkId,
  SparkUrl,
  toLabel,
  ViewId,
  viewsOfLabel,
  withOwnLabel
} from './model.ts'
import type { Doc, Item, Filter, Shelf, Spark, View, ViewSort } from './model.ts'
import { labelsLeft } from './older.ts'

const name = (text: string): LabelName => LabelName.parse(text)

// A shelf from its views' filters and its sparks' labels, each spark titled by its labels. A view asks for
// its own label too, unless it asks for all or strict is given: true for the filter as it is, false for one
// from before strict.
function shelf(views: Record<string, Partial<Record<keyof Filter, string[] | boolean>>>, sparks: string[], labels: string[] = []): Shelf<Item> {
  const list = (value: string[] | boolean | undefined): LabelName[] => (Array.isArray(value) ? value.map(name) : [])
  return {
    views: [
      makeView(ViewId.parse(100), 'all', name('All')),
      ...Object.entries(views).map(([title, { all, include, exclude, words, order, strict }], id) => {
        const view = makeView(ViewId.parse(id), 'normal', name(title))
        const rule = { all: all === true, include: list(include), exclude: list(exclude), words: list(words), order: list(order) }
        view.rule = strict === false ? rule : strict || all ? { ...rule, strict: true as const } : withOwnLabel({ ...view, rule })
        return view
      })
    ],
    sparks: sparks.map((text, id) => ({
      id: SparkId.parse(id),
      title: text,
      url: `https://s${id}.example/`,
      labels: text.split(' ').filter(Boolean).map(name)
    })),
    labels: labels.map(name)
  }
}

const viewIn = (of: Shelf<Item>, title: string): View => of.views.find((view) => view.title === title) ?? assert.fail(`no view ${title}`)
// A filter in one line: any +Work +news -old ?rome
const chipsOf = ({ all, include, exclude, words, strict }: Filter): string =>
  [
    all ? 'all' : 'any',
    ...include.map((each) => `+${each}`),
    ...exclude.map((each) => `-${each}`),
    ...words.map((each) => `?${each}`),
    ...(strict ? [] : ['(loose)'])
  ].join(' ')
const chips = (of: Shelf<Item>, title: string): string => chipsOf(viewIn(of, title).rule)
const viewTitles = (of: Shelf<Item>): string[] => of.views.filter((view) => view.kind === 'normal').map((view) => view.title)
const shown = (of: Shelf<Item>, title: string): string[] => membersOf(of, viewIn(of, title)).map((spark) => spark.title)
const labels = (of: Shelf<Item>): string[] => of.sparks.map((spark) => spark.labels.join(' '))
const fifty = Array.from({ length: LIMITS.labelsPerSpark }, (_, index) => `l${index}`)

test('a label is known on a spark, in a rule or kept: each once, as a rule spells it, alphabetically', () => {
  const of = shelf({ Work: { include: ['bus'] }, Fun: { all: true, exclude: ['Zoo'] } }, ['work car', 'Car'], ['BUS', 'kept'])
  assert.deepEqual(knownLabels(of), ['bus', 'car', 'kept', 'Work', 'Zoo'], 'a name of a view alone is none')
  assert.deepEqual(knownLabels({ views: of.views, sparks: [] }), ['bus', 'Work', 'Zoo'], 'a shelf that brings no kept ones')
  const loose = shelf({ Old: { all: true, include: ['a', 'b'], strict: false } }, [])
  assert.deepEqual(knownLabels(loose), ['a', 'b', 'Old'], 'a view from before asks for its own without saying so')
})

test('labels become one, whatever their case: on sparks, in rules and among the kept ones', () => {
  const of = shelf({ Trip: { include: ['bus', 'Train', 'walk'], exclude: ['TRAM', 'car'] } }, ['Bus tram', 'train', 'walk'], ['bus', 'Boat'])
  joinLabels(of, ['BUS', 'train', 'tram'], name('Transit'))
  assert.deepEqual(labels(of), ['Transit', 'Transit', 'walk'])
  assert.equal(chips(of, 'Trip'), 'any +Trip +Transit +walk -car')
  assert.deepEqual(of.labels, ['Transit', 'Boat'])
})

test('a shelf without kept labels gets none by a change', () => {
  const { views, sparks } = shelf({}, ['a'])
  const of: Shelf<Item> = { views, sparks }
  joinLabels(of, ['a'], name('b'))
  keepLabels(of, [name('a')])
  deleteLabels(of, ['b'])
  assert.equal(of.labels, undefined)
})

// The views called so become one, the first of them; how many excluded labels are dropped.
const merge = (of: Shelf<Item>, ...titles: string[]): number =>
  joinViews(
    of,
    titles.map((title) => viewIn(of, title))
  )

test('merged views are one with the filters of all; no label changes, on a spark or without one', () => {
  const of = shelf({ a: {}, Other: { include: ['b'] }, b: { include: ['x'] }, c: {} }, ['a', 'b y', 'x'], ['kept'])
  const [first, before] = [viewIn(of, 'a'), knownLabels(of)]
  assert.equal(merge(of, 'a', 'b', 'c'), 0)
  assert.deepEqual(viewTitles(of), ['a', 'Other'])
  assert.equal(viewIn(of, 'a'), first)
  assert.equal(chips(of, 'a'), 'any +a +b +x +c')
  assert.deepEqual(labels(of), ['a', 'b y', 'x'])
  assert.deepEqual(shown(of, 'a'), ['a', 'b y', 'x'])
  assert.deepEqual(knownLabels(of), before)
  assert.equal(chips(of, 'Other'), 'any +Other +b')
  assert.equal(merge(of, 'a'), 0, 'one alone')
  assert.equal(joinViews(of, []), 0)
  assert.equal(chips(of, 'a'), 'any +a +b +x +c')
})

test('labels become one: every view stays with its name, only their chips change', () => {
  const of = shelf({ A: { include: ['b'] }, B: { include: ['a', 'c'] }, Other: { include: ['A'] } }, ['A', 'b', 'c'])
  joinLabels(of, ['b'], name('A'))
  assert.deepEqual(viewTitles(of), ['A', 'B', 'Other'])
  assert.deepEqual([chips(of, 'A'), chips(of, 'B'), chips(of, 'Other')], ['any +A', 'any +A +c', 'any +Other +A'])
  assert.deepEqual(shown(of, 'B'), ['A', 'b', 'c'])
  assert.deepEqual(knownLabels(of), ['A', 'c', 'Other'], 'B is gone, though a view is called so')
})

test('a view that asks for all of one thing merges like one that asks for any', () => {
  for (const [first, second, wanted] of [
    ['Trip', 'Rest', 'any +Trip +c +b +a'],
    ['Rest', 'Trip', 'any +a +Trip +c +b']
  ] as const) {
    const of = shelf({ Rest: { all: true, include: ['a'], exclude: ['b'] }, Trip: { include: ['c', 'b'] } }, ['a', 'a b', 'c', 'x', 'Trip', 'Rest'])
    assert.equal(merge(of, first, second), 0, 'b is asked for by the other')
    assert.equal(chips(of, first), wanted)
    assert.deepEqual(shown(of, first), ['a', 'a b', 'c', 'Trip'])
  }
})

test('one that needs all of several is not merged with another filter: nothing is lost by it', () => {
  const both = { all: true, include: ['a', 'b'], words: ['zoo'] }
  const refused = new LimitError("Views with Match all can't be merged")
  for (const other of [{}, { include: ['a'] }, { all: true, include: ['a', 'c'] }, { ...both, exclude: ['x'] }, { all: true, exclude: ['x'] }]) {
    const of = shelf({ Work: both, Other: other, Old: { ...both, strict: false } }, ['a b zoo', 'a'])
    const before = structuredClone(of)
    assert.throws(() => merge(of, 'Work', 'Other'), refused)
    assert.throws(() => merge(of, 'Other', 'Work'), refused)
    assert.throws(() => merge(of, 'Old', 'Work'), refused, 'one from before shows its own label besides')
    assert.throws(() => merge(of, 'Work', 'Old'), refused)
    assert.deepEqual(of, before)
  }
  const same = shelf({ Work: both, Twin: { all: true, include: ['B', 'A'], words: ['Zoo'] } }, ['a b zoo', 'a'])
  assert.equal(merge(same, 'Work', 'Twin'), 0)
  assert.equal(chips(same, 'Work'), 'all +a +b ?zoo', 'the same filter twice')
})

test('merged with a view of every spark, that is what is left', () => {
  for (const [first, second] of [
    ['Work', 'Every'],
    ['Every', 'Work']
  ] as const) {
    const of = shelf({ Work: { all: true, include: ['a', 'b'] }, Every: { all: true } }, ['a b', 'c'])
    assert.equal(merge(of, first, second), 0)
    assert.equal(chips(of, first), 'all')
    assert.deepEqual(shown(of, first), ['a b', 'c'])
  }
})

test('a view of all sparks that needs its label keeps needing it after a join', () => {
  const of = shelf({ Rest: { all: true, include: ['bus'] } }, ['bus', 'car'])
  joinLabels(of, ['bus'], name('Rest'))
  assert.deepEqual(viewIn(of, 'Rest').rule.include, ['Rest'])
  assert.deepEqual(shown(of, 'Rest'), ['bus'], 'not all of them')
})

test('merged views: the one that stays keeps its order, the sparks that came go to its end', () => {
  const of = shelf({ A: {}, B: {} }, ['A', 'B', 'A x', 'B x'])
  for (const view of of.views) view.sort = 'manual'
  viewIn(of, 'B').order = [SparkId.parse(3), SparkId.parse(1)]
  merge(of, 'B', 'A')
  normalizeOrders(of)
  assert.deepEqual(
    arrange(of, viewIn(of, 'B')).map((spark) => spark.id),
    [3, 1, 0, 2]
  )
})

test('All is no part of a join, even when a label is called like it', () => {
  const of = shelf({ Work: {} }, ['All', 'Work'])
  joinLabels(of, ['all'], name('Work'))
  assert.deepEqual(
    of.views.map((view) => [view.kind, view.title]),
    [
      ['all', 'All'],
      ['normal', 'Work']
    ]
  )
  assert.deepEqual(labels(of), ['Work', 'Work'])
})

test('labels becoming one make room; a label a full spark has no room for is refused', () => {
  const full = shelf({}, [fifty.join(' ')])
  joinLabels(full, ['l0', 'l1'], name('one'))
  assert.equal(full.sparks[0]?.labels.length, LIMITS.labelsPerSpark - 1)
  assert.equal(full.sparks[0].labels[0], 'one')
  const of = shelf({ A: {} }, [fifty.join(' ')])
  assert.throws(() => addTo(of.sparks, viewIn(of, 'A')), new LimitError(`A spark has at most ${LIMITS.labelsPerSpark} labels`))
})

test('labels become one: a rule that includes one of them no longer excludes the other', () => {
  for (const all of [false, true]) {
    const rule = { all, include: ['a', 'x'], exclude: ['b', 'c'] }
    const of = shelf({ V: rule, Rest: { exclude: ['b', 'c'] } }, ['a x', 'b', 'c'])
    const before = shown(of, 'V')
    joinLabels(of, ['b'], name('a'))
    assert.equal(chips(of, 'V'), all ? 'all +a +x -c' : 'any +V +a +x -c')
    assert.deepEqual(viewIn(of, 'Rest').rule.exclude, ['a', 'c'], 'one that includes neither still excludes both')
    for (const title of before) assert.ok(shown(of, 'V').includes(title))
  }
})

test('labels become one: a view goes on leaving out what it did', () => {
  const plain = shelf({ Rest: { all: true, exclude: ['bus', 'car'] } }, ['bus', 'car'])
  joinLabels(plain, ['bus'], name('Rest'))
  assert.equal(chips(plain, 'Rest'), 'all -Rest -car')
  const left = (labels: string[]): string => {
    const of = shelf({ Work: { include: ['a'], exclude: ['x'], strict: true } }, labels)
    joinLabels(of, ['x'], name('Work'))
    return chips(of, 'Work')
  }
  assert.equal(left(['a Work', 'a', 'x']), 'any +a -Work', 'also where the label is what the view is called')
})

test('a view from before whose label is gone shows what its filter says from now on', () => {
  const start = (): Shelf<Item> => shelf({ Old: { all: true, include: ['a', 'b'], strict: false } }, ['old', 'a b', 'c'])
  const merged = start()
  joinLabels(merged, ['old'], name('c'))
  assert.equal(chips(merged, 'Old'), 'all +a +b')
  assert.deepEqual(knownLabels(merged), ['a', 'b', 'c'])
  const other = start()
  joinLabels(other, ['c'], name('old'))
  assert.equal(chips(other, 'Old'), 'all +a +b (loose)', 'its own takes in another one')
  assert.deepEqual(shown(other, 'Old'), ['old', 'a b', 'c'])
  const deleted = start()
  deleteLabels(deleted, ['OLD'])
  assert.equal(chips(deleted, 'Old'), 'all +a +b')
  assert.deepEqual(knownLabels(deleted), ['a', 'b', 'c'])
  const renamed = start()
  renameLabel(renamed, 'old', 'New')
  assert.equal(chips(renamed, 'New'), 'all +a +b (loose)')
  assert.deepEqual(shown(renamed, 'New'), ['old', 'a b'])
})

test('a renamed label is spelled as typed, and as the other one where that name is in use', () => {
  const of = shelf({ Trip: {} }, ['bus', 'Car'], ['Kept'])
  assert.equal(renameLabel(of, 'bus', '  BUS  line '), 'BUS line')
  assert.deepEqual(labels(of), ['BUS line', 'Car'])
  assert.equal(renameLabel(of, 'bus line', 'Bus Line'), 'Bus Line', 'its own name, another case')
  assert.equal(renameLabel(of, 'Bus Line', 'car'), 'Car')
  assert.deepEqual(labels(of), ['Car', 'Car'])
  assert.equal(renameLabel(of, 'car', 'TRIP'), 'Trip')
  assert.deepEqual(shown(of, 'Trip'), ['bus', 'Car'])
  assert.equal(renameLabel(of, 'kept', 'Still kept'), 'Still kept')
  assert.deepEqual(of.labels, ['Still kept'])
  assert.throws(() => renameLabel(of, 'trip', '  '), new LimitError('Add a name'))
  assert.throws(() => renameLabel(of, 'trip', 'x'.repeat(LIMITS.label + 1)), new LimitError(`Names can't be over ${LIMITS.label} characters`))
  assert.deepEqual(viewTitles(of), ['Trip'])
})

test('a view renamed to the name of another: two views, and their labels are one', () => {
  const of = shelf({ Bus: { include: ['tram'] }, Trip: { include: ['car'], exclude: ['old'] } }, ['tram old', 'car', 'Bus', 'Trip'])
  const [bus, trip] = [viewIn(of, 'Bus'), viewIn(of, 'Trip')]
  renameView(of, bus, 'trip')
  assert.deepEqual(viewTitles(of), ['Trip', 'Trip'], 'spelled as the label is')
  assert.deepEqual([chipsOf(bus.rule), chipsOf(trip.rule)], ['any +Trip +tram', 'any +Trip +car -old'])
  assert.deepEqual(labels(of), ['tram old', 'car', 'Trip', 'Trip'])
  assert.deepEqual(knownLabels(of), ['car', 'old', 'tram', 'Trip'])
})

test('one of two views of the same name gets another: the label stays as it is, the new one comes in', () => {
  const start = (rule: Partial<Record<keyof Filter, string[] | boolean>> = {}): { of: Shelf<Item>; view: View; other: View } => {
    const of = shelf({ A: {}, B: rule }, ['A', 'x'])
    const [other, view] = [viewIn(of, 'A'), viewIn(of, 'B')]
    view.title = other.title
    return { of, view, other }
  }
  const { of, view, other } = start({ include: ['A'], strict: true })
  renameView(of, view, 'New')
  assert.deepEqual(viewTitles(of), ['A', 'New'])
  assert.deepEqual([chipsOf(other.rule), chipsOf(view.rule)], ['any +A', 'any +A +New'])
  assert.deepEqual(labels(of), ['A', 'x'])
  assert.deepEqual(shown(of, 'New'), ['A'])

  const all = start({ all: true, include: ['A', 'x'], strict: false })
  renameView(all.of, all.view, 'New')
  assert.equal(chipsOf(all.view.rule), 'all +A +x', 'one more needed would show less')

  const spelled = start({ include: ['A'], strict: true })
  renameView(spelled.of, spelled.view, 'a')
  assert.deepEqual([spelled.view.title, chipsOf(spelled.view.rule), labels(spelled.of).join()], ['a', 'any +a', 'a,x'], 'the same name in another case')
})

test('a renamed label takes along every view called so, whatever the case, and leaves the others', () => {
  const of = shelf({ Trip: {}, TRIP: { include: ['x'] }, Car: { include: ['trip'] } }, ['Trip', 'x', 'Car'])
  assert.equal(renameLabel(of, 'trip', 'Tour'), 'Tour')
  assert.deepEqual(viewTitles(of), ['Tour', 'Tour', 'Car'])
  assert.equal(renameLabel(of, 'tour', 'car'), 'Car', 'where there is a view called so, too')
  assert.deepEqual(viewTitles(of), ['Car', 'Car', 'Car'])
  assert.deepEqual(labels(of), ['Car', 'x', 'Car'])
})

test('deleted labels go from sparks, rules and the kept ones; the sparks and the views stay', () => {
  const of = shelf({ Trip: {}, Work: { include: ['bus', 'x'], exclude: ['Trip', 'y'] } }, ['Trip bus', 'Work', 'BUS'], ['bus', 'kept'])
  deleteLabels(of, ['trip', 'Bus'])
  assert.deepEqual(viewTitles(of), ['Trip', 'Work'])
  assert.deepEqual([chips(of, 'Trip'), chips(of, 'Work')], ['any', 'any +Work +x -y'])
  assert.deepEqual(shown(of, 'Trip'), [])
  assert.deepEqual(labels(of), ['', 'Work', ''])
  assert.deepEqual(of.labels, ['kept'])
  assert.deepEqual(knownLabels(of), ['kept', 'Work', 'x', 'y'])
  addTo(of.sparks.slice(0, 1), viewIn(of, 'Trip'))
  assert.deepEqual([chips(of, 'Trip'), shown(of, 'Trip').length, labels(of)[0]], ['any +Trip', 1, 'Trip'], 'a spark dropped on it brings the label back')
})

test('a view that asked only for deleted labels shows nothing now, not everything', () => {
  const of = shelf({ Docs: { all: true, include: ['web', 'x'], exclude: ['old'] } }, ['web x', 'Docs', 'other'])
  deleteLabels(of, ['web'])
  assert.equal(chips(of, 'Docs'), 'all +x -old', 'it still needs another one')
  deleteLabels(of, ['X'])
  assert.equal(chips(of, 'Docs'), 'any -old')
  assert.deepEqual(shown(of, 'Docs'), [])
  const rest = shelf({ Rest: { all: true, exclude: ['old', 'web'] } }, ['web', 'old'])
  deleteLabels(rest, ['old'])
  assert.equal(chips(rest, 'Rest'), 'all -web', 'one that needed none stays as it was')
})

test('a view of all sparks that searches for words keeps doing so without the labels it needed', () => {
  const of = shelf({ Docs: { all: true, include: ['web'], words: ['rome'], order: [] } }, ['web', 'rome', 'other'])
  deleteLabels(of, ['web'])
  assert.equal(chips(of, 'Docs'), 'all ?rome')
  assert.deepEqual(shown(of, 'Docs'), ['rome'])
})

test('merged views search for the words of all, each once', () => {
  const of = shelf({ A: { words: ['rome', 'bus'] }, B: { words: ['Bus', 'zoo'] } }, ['rome', 'zoo'])
  merge(of, 'A', 'B')
  assert.deepEqual(viewIn(of, 'A').rule.words, ['rome', 'bus', 'zoo'])
  assert.deepEqual(labels(of), ['rome', 'zoo'])
  const one = shelf({ A: { all: true, words: ['rome'] }, B: { words: ['zoo'] } }, ['rome', 'zoo'])
  merge(one, 'A', 'B')
  assert.equal(chips(one, 'A'), 'any +B ?rome ?zoo')
})

test('what a merged view leaves out goes on being left out, unless another one shows it', () => {
  const join = (sparks: string[]): string => {
    const of = shelf({ A: { include: ['x'], exclude: ['Q', 'r'] }, B: { include: ['y', 'R'] } }, sparks)
    const dropped = merge(of, 'A', 'B')
    return `${chips(of, 'A')}, ${dropped} dropped`
  }
  assert.equal(join(['x', 'x q', 'y']), 'any +A +x +B +y +R -Q, 0 dropped')
  assert.equal(join(['x', 'x q', 'y q']), 'any +A +x +B +y +R, 1 dropped')
  const both = shelf({ A: { include: ['x'], exclude: ['B'] }, B: { exclude: ['x'] } }, ['x B', 'x', 'B'])
  assert.equal(merge(both, 'A', 'B'), 2, 'x B shows now, as neither leaves out what the other asks for')
})

// A seeded random number from 0 to 1 (mulberry32): the same merges on every run.
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

test('random merges change no label, lose no spark, and show the same now and later while nothing is dropped', () => {
  const next = random(1)
  const some = (from: string[], share: number): LabelName[] => from.filter(() => next() < share).map(name)
  const pool = ['a', 'b', 'c', 'd']
  // Every mix of the labels, with and without each word.
  const every = Array.from({ length: 16 }, (_, mix) =>
    ['', 'news', 'shop'].map((word, at) => ({
      id: SparkId.parse(mix * 3 + at),
      title: `t ${word}`,
      url: `https://x${mix * 3 + at}.example/`,
      labels: pool.filter((_label, bit) => mix & (1 << bit)).map(name)
    }))
  ).flat()
  const ids = (sparks: readonly Item[], views: View[]): number[] =>
    [...new Set(views.flatMap((view) => membersOf({ views: [], sparks: [...sparks] }, view).map((spark) => spark.id)))].sort((a, b) => a - b)
  const count = { clean: 0, refused: 0, dropped: 0 }
  for (let run = 0; run < 600; run++) {
    const views = ['V1', 'V2', 'V3'].slice(0, 2 + (run % 2)).map((title, at) => {
      const include = some(pool, 0.3)
      const exclude = some(pool, 0.12).filter((label) => !include.includes(label))
      const words = ['news', 'shop'].filter(() => next() < 0.2)
      return {
        ...makeView(ViewId.parse(at + 1), 'normal', name(title)),
        rule: { all: next() < 0.2, include, exclude, words, order: [], strict: true as const }
      }
    })
    const sparks = structuredClone(every.filter(() => next() < 0.6))
    const of: Shelf<Item> = { views, sparks, labels: [] }
    const [today, tomorrow] = [ids(sparks, views), ids(every, views)]
    const said = JSON.stringify(views.map((view) => view.rule))
    const before = structuredClone(sparks)
    let dropped = 0
    try {
      dropped = joinViews(of, views)
    } catch (error) {
      assert.ok(error instanceof LimitError, said)
      assert.ok(
        views.some(({ rule }) => rule.all),
        said
      )
      count.refused += 1
      continue
    }
    assert.deepEqual(sparks, before, said)
    const [left] = of.views
    assert.ok(left)
    assert.equal(of.views.length, 1)
    const after = ids(sparks, [left])
    for (const id of today) assert.ok(after.includes(id), said)
    if (dropped) {
      count.dropped += 1
      continue
    }
    assert.deepEqual(after, today, said)
    if (views.some(({ rule }) => rule.exclude.length)) continue
    count.clean += 1
    assert.deepEqual(ids(every, [left]), tomorrow, said)
  }
  assert.ok(count.clean > 100 && count.refused > 50 && count.dropped > 10, JSON.stringify(count))
})

test('sparks of one page lose no URL when merged', () => {
  const on = (...urls: string[]): boolean => isOnePage(urls.map((url, id) => ({ id: SparkId.parse(id), title: 't', url, labels: [] })))
  assert.equal(on(), true)
  assert.equal(on('https://a.example/x'), true)
  assert.equal(on('https://a.example/x', 'http://a.example/x/', 'https://a.example/x?q=1#top'), true)
  assert.equal(on('https://a.example/x', 'https://www.a.example/x'), false)
  assert.equal(on('https://a.example/x', 'https://a.example/y'), false)
  assert.equal(on('https://a.example/x?id=1', 'https://a.example/x?id=2'), false)
  assert.equal(on('https://a.example/x?id=1', 'https://a.example/x', 'https://a.example/x?id=1&q=2'), true)
  assert.equal(on('https://a.example/x', 'https://a.example/x#a', 'https://a.example/x#b'), false)
  assert.equal(on('https://a.example/', 'https://a.example/', 'https://b.example/'), false)
})

test('labels a change left without a spark are kept, each once, and those still known are not', () => {
  const of = shelf({ Work: { include: ['ruled'] } }, ['a b', 'B'], ['kept'])
  const before = knownLabels(of)
  removeLabels(of.sparks.slice(0, 1), ['a', 'b'])
  keepLabels(of, [...before, name('A')])
  assert.deepEqual(of.labels, ['kept', 'a'])
  keepLabels(of, before)
  assert.deepEqual(of.labels, ['kept', 'a'], 'nothing new')
})

test('whatever is done, only the labels meant to go do', () => {
  const of = shelf({ Work: { include: ['ruled'] } }, ['a b', 'c'], ['kept'])
  const result = keepingLabels(of, ['B', 'kept'], () => {
    of.views = []
    of.sparks = []
    of.labels = []
    return 'done'
  })
  assert.equal(result, 'done')
  assert.deepEqual(of.labels, ['a', 'c', 'Work', 'ruled'])
})

test('a view includes more labels, each once, and no longer excludes them', () => {
  const work = viewIn(shelf({ Work: { include: ['a'], exclude: ['B', 'c'] } }, []), 'Work')
  includeLabels(work, ['A', 'b', 'work', 'd', 'D'].map(name))
  assert.equal(chipsOf(work.rule), 'any +Work +a +b +d -c')
  assert.deepEqual(work.rule.order, ['label work', 'label a', 'label b', 'label c', 'label d'])
  work.rule = { ...work.rule, words: ['x'] }
  includeLabels(work, [name('e')])
  assert.deepEqual(work.rule.words, ['x'])
})

test('a view of all sparks only stops excluding a label: another included one would take sparks out', () => {
  const of = shelf({ Rest: { all: true, include: ['a'], exclude: ['b', 'c'] } }, ['a', 'a b', 'a c'])
  includeLabels(viewIn(of, 'Rest'), ['b', 'd'].map(name))
  assert.equal(chips(of, 'Rest'), 'all +a -c')
  assert.deepEqual(shown(of, 'Rest'), ['a', 'a b'])
})

test('the filter is all there is: a spark with the own label needs to pass it too', () => {
  const of = shelf({ Loose: { all: true, include: ['x'], strict: false }, Work: { include: ['x'], strict: true } }, ['loose', 'work', 'x', 'work x'])
  assert.deepEqual(shown(of, 'Loose'), ['loose', 'x', 'work x'], 'from before: its own always show')
  assert.deepEqual(shown(of, 'Work'), ['x', 'work x'])
  const [, , , both] = of.sparks
  assert.ok(both)
  const puts = (label: string): string[] => viewsOfLabel(of.views, both, name(label)).map((view) => view.title)
  assert.deepEqual(puts('work'), [], "its own label isn't what puts it there")
  assert.deepEqual(puts('x'), ['Loose', 'Work'])
})

test('a new view asks for its own label, and a rule from before gets it as its first chip', () => {
  const of = shelf({ New: {} }, ['new', 'x'])
  assert.equal(chipsOf(newView(of, ViewId.parse(50), 'Trip').rule), 'any +Trip')
  const before = (rule: Partial<Record<keyof Filter, string[] | boolean>>): Filter =>
    withOwnLabel(viewIn(shelf({ Work: { ...rule, strict: rule.strict ?? false } }, []), 'Work'))
  assert.equal(chipsOf(before({})), 'any +Work')
  assert.equal(chipsOf(before({ include: ['x', 'WORK'], exclude: ['work', 'y'], words: ['z'] })), 'any +x +WORK -y ?z')
  assert.deepEqual(before({ include: ['x'], words: ['z'], order: ['text z', 'label x'] }).order, ['label work', 'text z', 'label x'])
  assert.deepEqual(before({ include: ['x'] }).order, [])
  assert.equal(chipsOf(before({ all: true, include: ['x'], words: ['z'] })), 'all +x ?z (loose)', 'one more needed would show less')
  assert.equal(chipsOf(before({ all: true, include: ['x'], exclude: ['y'] })), 'any +Work +x -y', 'one thing needed is any of one')
  assert.equal(chipsOf(before({ all: true, words: ['z'] })), 'any +Work ?z')
  assert.equal(chipsOf(before({ all: true, exclude: ['y'] })), 'all -y')
  assert.equal(chipsOf(before({ include: ['x'], strict: true })), 'any +x', 'taken off by the user')
  assert.equal(chipsOf(withOwnLabel(of.views[0] ?? assert.fail())), 'all (loose)', 'All has none')
})

test('a strict filter goes on through renames, a label deleted, and labels included', () => {
  const start = (): Shelf<Item> => shelf({ Work: { include: ['Work', 'x'], exclude: ['z'], strict: true } }, ['work', 'x', 'z work'])
  const ruleOf = (of: Shelf<Item>, title: string): Filter => viewIn(of, title).rule
  const renamed = start()
  renameView(renamed, viewIn(renamed, 'Work'), 'Job')
  assert.deepEqual(ruleOf(renamed, 'Job'), { all: false, include: ['Job', 'x'], exclude: ['z'], words: [], order: [], strict: true })
  assert.deepEqual(shown(renamed, 'Job'), ['work', 'x'])

  const excluding = shelf({ Work: { include: ['x'], exclude: ['Work'], strict: true } }, ['work x', 'x'])
  renameView(excluding, viewIn(excluding, 'Work'), 'Job')
  assert.deepEqual(ruleOf(excluding, 'Job').exclude, ['Job'])
  assert.deepEqual(shown(excluding, 'Job'), ['x'])

  const less = start()
  deleteLabels(less, ['x'])
  assert.deepEqual(ruleOf(less, 'Work'), { all: false, include: ['Work'], exclude: ['z'], words: [], order: [], strict: true })

  const more = shelf({ Work: { include: ['x'], strict: true }, Loose: { include: ['x'] } }, [])
  includeLabels(viewIn(more, 'Work'), [name('work'), name('y')])
  assert.deepEqual(ruleOf(more, 'Work'), { all: false, include: ['x', 'work', 'y'], exclude: [], words: [], order: [], strict: true })
  includeLabels(viewIn(more, 'Loose'), [name('loose'), name('y')])
  assert.deepEqual(ruleOf(more, 'Loose').include, ['Loose', 'x', 'y'], 'it has its own already')
})

test('two views from before that become one show the sparks of both', () => {
  const of = shelf({ A: { include: ['x'], strict: false }, B: { include: ['y'], strict: false } }, ['a', 'x', 'y', 'b', 'c'])
  for (const view of of.views) view.rule = withOwnLabel(view)
  merge(of, 'A', 'B')
  assert.equal(chips(of, 'A'), 'any +A +x +B +y')
  assert.deepEqual(shown(of, 'A'), ['a', 'x', 'y', 'b'])
})

test('a spark added to a view gets its label, and the filter asks for it again', () => {
  const add = (rule: Partial<Record<keyof Filter, string[] | boolean>>, title = 'x'): string => {
    const of = shelf({ Work: { strict: true, ...rule } }, [title, 'other'])
    const [spark] = of.sparks
    assert.ok(spark)
    assert.equal(addTo([], viewIn(of, 'Work')), 0)
    const before = chips(of, 'Work')
    assert.equal(before, chipsOf({ ...viewIn(of, 'Work').rule }), 'nothing without a spark')
    addTo([spark], viewIn(of, 'Work'))
    assert.ok(spark.labels.some((label) => label.toLowerCase() === 'work'))
    return `${chips(of, 'Work')}: ${shown(of, 'Work').length}`
  }
  assert.equal(add({ include: ['web'] }), 'any +web +Work: 1')
  assert.equal(add({ include: ['web'] }, 'work'), 'any +web +Work: 1', 'one that has the label already')
  assert.equal(add({}), 'any +Work: 1', 'an empty filter')
  assert.equal(add({ include: ['web'], exclude: ['WORK'] }), 'any +web +Work: 1')
  assert.equal(add({ include: ['work', 'web'] }), 'any +work +web: 1')
  assert.equal(add({ all: true, include: ['web'] }), 'any +web +Work: 1', 'all of one is any of it')
  assert.equal(add({ all: true, include: ['web', 'news'] }), 'all +web +news: 0', 'one more needed would show less')
  assert.equal(add({ all: true, exclude: ['work', 'old'] }), 'all -old: 2')
  assert.equal(add({ all: true, include: ['web', 'news'], strict: false }), 'all +web +news (loose): 1')
})

const ordered = (labels: string[], arranged: string[] = []): Doc => ({ ...emptyDoc(), labels: labels.map(name), arranged: arranged.map(name) })
const wear = (doc: Doc, ...labels: string[]): Spark =>
  allocSpark(doc, { title: toLabel('s'), url: SparkUrl.parse(`https://s${doc.nextSparkId}.example/`), thumb: null, labels: labels.map(name) })

test('labels are listed as views are: by name, the newest first, or in their own order with new ones last', () => {
  const doc = ordered(['c', 'A', 'b', 'd'], ['b', 'gone', 'C'])
  assert.deepEqual(arrangeLabels(doc, 'name'), ['A', 'b', 'c', 'd'])
  assert.deepEqual(arrangeLabels(doc, 'date'), ['d', 'b', 'A', 'c'])
  assert.deepEqual(arrangeLabels(doc, 'manual'), ['b', 'c', 'A', 'd'])
  assert.deepEqual(arrangeLabels(ordered(['c', 'A', 'b']), 'manual'), ['c', 'A', 'b'], 'nothing moved yet: as they came')
})

test('a label not listed yet is as old as the first spark with it, and one only a view asks for the newest', () => {
  const doc = ordered(['z'])
  allocView(doc, 'View')
  const [first, second] = [wear(doc, 'm', 'z'), wear(doc, 'a', 'm')]
  doc.sparks = [second, first]
  assert.deepEqual(arrangeLabels(doc, 'manual'), ['z', 'm', 'a', 'View'])
  assert.deepEqual(arrangeLabels(doc, 'date'), ['View', 'a', 'm', 'z'])
})

test('labels move together, in their order, before or after another one, and the list is in its own order from then on', () => {
  const move = (names: string[], target: string, after: boolean, sort: ViewSort = 'name'): string[] => {
    const doc = ordered(['d', 'c', 'b', 'a'])
    doc.prefs.labelListSort = sort
    moveLabels(doc, names.map(name), name(target), after)
    assert.equal(doc.prefs.labelListSort, 'manual')
    return arrangeLabels(doc, 'manual')
  }
  assert.deepEqual(move(['d', 'B'], 'a', false), ['b', 'd', 'a', 'c'])
  assert.deepEqual(move(['a'], 'C', true), ['b', 'c', 'a', 'd'])
  assert.deepEqual(move(['a'], 'd', false, 'manual'), ['a', 'd', 'c', 'b'])
  assert.deepEqual(move(['a', 'c'], 'c', true), ['a', 'b', 'c', 'd'], 'onto one of them: as shown')
  assert.deepEqual(move(['a'], 'none', true), ['a', 'b', 'c', 'd'])
})

test('a label keeps its place when it is renamed, or another becomes one with it; one deleted has none', () => {
  const doc = ordered(['a', 'b', 'c', 'd'], ['d', 'c', 'b', 'a'])
  assert.equal(renameLabel(doc, 'c', 'x'), 'x')
  assert.deepEqual(
    [doc.labels, doc.arranged],
    [
      ['a', 'b', 'x', 'd'],
      ['d', 'x', 'b', 'a']
    ]
  )
  joinLabels(doc, ['a', 'd'], name('b'))
  assert.deepEqual(
    [doc.labels, doc.arranged],
    [
      ['b', 'x'],
      ['x', 'b']
    ]
  )
  assert.equal(renameLabel(doc, 'x', 'X'), 'X')
  assert.deepEqual(
    [doc.labels, doc.arranged],
    [
      ['b', 'X'],
      ['X', 'b']
    ]
  )
  deleteLabels(doc, ['x'])
  assert.deepEqual([doc.labels, doc.arranged], [['b'], ['b']])
})

test('labels new in a change are listed after the others, and one meant to go stays while a spark has it', () => {
  const doc = ordered(['z'])
  wear(doc, 'm')
  keepingLabels(doc, ['m', 'z'], () => {
    doc.labels = []
    wear(doc, 'a')
  })
  assert.deepEqual(doc.labels, ['m', 'a'])
})

test('a change of nothing leaves the list of labels as it is, also when some are not listed yet', () => {
  const doc = ordered(['z'])
  wear(doc, 'm')
  const before = structuredClone(doc)
  keepingLabels(doc, [], () => undefined)
  assert.deepEqual(doc, before)
  keepingLabels(doc, [], () => {
    doc.sparks = []
  })
  assert.deepEqual(doc.labels, ['z', 'm'], 'the last spark with it gone')
})

test('a doc that says nothing about the list keeps the labels nobody had, and those it still has', () => {
  const [own, next] = [ordered(['kept', 'both', 'lost']), emptyDoc()]
  wear(own, 'both', 'lost')
  wear(next, 'BOTH', 'new')
  assert.deepEqual(labelsLeft(own, next, false), ['kept', 'both'])
})

test('a label not listed yet is as old as the oldest spark with it, not the last one read', () => {
  const doc = ordered([])
  wear(doc, 'm')
  wear(doc, 'b')
  wear(doc, 'm')
  assert.deepEqual(arrangeLabels(doc, 'manual'), ['m', 'b'])
})

test('a label made in a change comes after those the sparks had before it', () => {
  const doc = ordered([])
  wear(doc, 'm')
  keepingLabels(doc, [], () => doc.labels.push(name('new')))
  assert.deepEqual(doc.labels, ['m', 'new'])
})

test('a label renamed in a change keeps its place in the list', () => {
  const doc = ordered(['a', 'b', 'c'])
  keepingLabels(doc, ['b'], () => renameLabel(doc, 'b', 'x'))
  assert.deepEqual(doc.labels, ['a', 'x', 'c'])
})

test('a label nobody has stays when only its capitals or spaces change', () => {
  for (const typed of ['kept label', 'Kept  label']) {
    const doc = ordered(['a', 'Kept label', 'b'])
    keepingLabels(doc, ['Kept label'], () => renameLabel(doc, 'Kept label', typed))
    assert.deepEqual(doc.labels, ['a', typed.replace('  ', ' '), 'b'])
  }
})

test('a new label is listed at once, and a change of nothing lists none', () => {
  const doc = ordered([])
  wear(doc, 'm')
  keepingLabels(doc, [], () => undefined)
  assert.deepEqual(doc.labels, [])
  keepingLabels(doc, [], () => wear(doc, 'new'))
  assert.deepEqual(doc.labels, ['m', 'new'])
})

test('a label never moved stays in its place when one that was moved becomes one with it', () => {
  const doc = ordered(['a', 'b', 'c', 'd'], ['b', 'a'])
  joinLabels(doc, [name('b')], name('d'))
  assert.deepEqual(arrangeLabels(doc, 'manual'), ['a', 'c', 'd'])
})

test('thousands of labels move at once without a wait', () => {
  const labels = Array.from({ length: 10_000 }, (_, index) => `l${index}`)
  const doc = ordered(labels)
  doc.prefs.labelListSort = 'manual'
  const started = performance.now()
  moveLabels(doc, labels.slice(0, 5000).map(name), name('l9999'), true)
  assert.ok(performance.now() - started < 2000)
  assert.deepEqual([doc.arranged[0], doc.arranged[5000], doc.arranged.at(-1)], ['l5000', 'l0', 'l4999'])
})

test('thousands of labels are merged and deleted without a wait', () => {
  const labels = Array.from({ length: 10_000 }, (_, index) => `l${index}`)
  const doc = ordered(labels)
  wear(doc, ...labels.slice(0, 30))
  const started = performance.now()
  joinLabels(doc, labels.slice(1, 5000).map(name), name('l0'))
  deleteLabels(doc, labels.slice(5000, 9000))
  assert.ok(performance.now() - started < 2000)
  assert.deepEqual([doc.labels.length, doc.labels[0], doc.labels[1], doc.sparks[0]?.labels], [1001, 'l0', 'l9000', ['l0']])
})

test('only what an older FireDial wrote keeps the labels with a comma it does not have', () => {
  const [own, next] = [ordered(['x', 'a, b']), emptyDoc()]
  wear(own, 'a, b', 'c, d')
  assert.deepEqual(labelsLeft(own, next, true), ['x', 'a, b', 'c, d'])
  assert.deepEqual(labelsLeft(own, next, false), ['x'])
})

test('one view alone is not joined with anything: its filter stays as it is', () => {
  const of = shelf({ Work: { include: ['a', 'b'], all: true, strict: false } }, [])
  assert.equal(merge(of, 'Work'), 0)
  assert.equal(chips(of, 'Work'), 'all +a +b (loose)')
})

test('a view of all sparks stays so while words or labels are left of what it asked for', () => {
  const of = shelf({ V: { include: ['a', 'b'], words: ['x'], all: true } }, [])
  deleteLabels(of, ['a'])
  assert.equal(chips(of, 'V'), 'all +b ?x')
})
