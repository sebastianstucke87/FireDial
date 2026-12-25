// What changes to labels do: views, rules, sparks and the labels kept without a spark follow.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  arrange,
  deleteLabels,
  deleteView,
  droppedFilters,
  emptyDoc,
  includeLabels,
  isOnePage,
  joinLabels,
  keepLabels,
  knownLabels,
  LabelName,
  LimitError,
  LIMITS,
  makeView,
  membersOf,
  normalizeOrders,
  removeLabels,
  renameLabel,
  renameView,
  SparkId,
  SparkUrl,
  toLabel,
  ViewId,
  viewsOfLabel
} from './model.ts'
import type { Doc, Item, Rule, Shelf, View } from './model.ts'

const name = (text: string): LabelName => LabelName.parse(text)

// A shelf from its views' rules and its sparks' labels, each spark titled by its labels.
function shelf(views: Record<string, Partial<Record<keyof Rule, string[] | boolean>>>, sparks: string[], labels: string[] = []): Shelf<Item> {
  const list = (value: string[] | boolean | undefined): LabelName[] => (Array.isArray(value) ? value.map(name) : [])
  return {
    views: [
      makeView(ViewId.parse(100), 'all', name('All')),
      ...Object.entries(views).map(([title, { all, include, exclude, words, order, strict }], id) => ({
        ...makeView(ViewId.parse(id), 'normal', name(title)),
        rule: {
          all: all === true,
          include: list(include),
          exclude: list(exclude),
          words: list(words),
          order: list(order),
          ...(strict === true ? { strict } : {})
        }
      }))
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
const viewTitles = (of: Shelf<Item>): string[] => of.views.filter((view) => view.kind === 'normal').map((view) => view.title)
const shown = (of: Shelf<Item>, title: string): string[] => membersOf(of, viewIn(of, title)).map((spark) => spark.title)
const labels = (of: Shelf<Item>): string[] => of.sparks.map((spark) => spark.labels.join(' '))
const fifty = Array.from({ length: LIMITS.labelsPerSpark }, (_, index) => `l${index}`)

test('a label is known on a spark, as a title, in a rule or kept: each once, as a view spells it, alphabetically', () => {
  const of = shelf({ Work: { include: ['bus'] }, Fun: { all: true, exclude: ['Zoo'] } }, ['work car', 'Car'], ['BUS', 'kept'])
  assert.deepEqual(knownLabels(of), ['bus', 'car', 'Fun', 'kept', 'Work', 'Zoo'])
  assert.deepEqual(knownLabels({ views: of.views, sparks: [] }), ['bus', 'Fun', 'Work', 'Zoo'], 'a shelf that brings no kept ones')
})

test('labels become one, whatever their case: on sparks, in rules and among the kept ones', () => {
  const of = shelf({ Trip: { include: ['bus', 'Train', 'walk'], exclude: ['TRAM', 'car'] } }, ['Bus tram', 'train', 'walk'], ['bus', 'Boat'])
  assert.equal(joinLabels(of, ['BUS', 'train', 'tram'], name('Transit')), undefined, 'none of them has a view')
  assert.deepEqual(labels(of), ['Transit', 'Transit', 'walk'])
  assert.deepEqual(viewIn(of, 'Trip').rule, { all: false, include: ['Transit', 'walk'], exclude: ['car'], words: [], order: [] })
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

test('view and view: the one called so stays, and includes what the other one does', () => {
  const of = shelf({ Bus: { include: ['bike', 'Line'] }, Transit: { include: ['tram', 'BIKE'], exclude: ['old'] } }, [
    'Bus',
    'bike',
    'Line old',
    'tram',
    'Transit',
    'x'
  ])
  const transit = viewIn(of, 'Transit')
  assert.equal(joinLabels(of, ['bus'], name('Transit')), transit)
  assert.deepEqual(viewTitles(of), ['Transit'])
  assert.deepEqual(transit.rule, { all: false, include: ['bike', 'Line', 'tram'], exclude: ['old'], words: [], order: [] }, 'in the order of the views')
  assert.deepEqual(labels(of), ['Transit', 'bike', 'Line old Transit', 'tram', 'Transit', 'x'], 'one its rule leaves out gets the label')
  assert.deepEqual(shown(of, 'Transit'), ['Bus', 'bike', 'Line old', 'tram', 'Transit'])
})

test('view and view with a new name: the first one stays, and its own label is not in its rule', () => {
  const of = shelf({ A: { include: ['b'] }, B: { include: ['a', 'c'] }, Other: { include: ['A'] } }, ['A', 'b', 'c'])
  const first = viewIn(of, 'A')
  assert.equal(joinLabels(of, ['a', 'b'], name('Both')), first)
  assert.deepEqual(viewTitles(of), ['Both', 'Other'])
  assert.deepEqual(first.rule, { all: false, include: ['c'], exclude: [], words: [], order: [] })
  assert.deepEqual(shown(of, 'Both'), ['A', 'b', 'c'])
  assert.deepEqual(shown(of, 'Other'), ['A', 'b'], 'the rules of other views follow')
})

test('view and plain label: the view stays with its rule and takes the new name', () => {
  for (const [from, to] of [
    [['bus'], 'Trip'],
    [['trip'], 'Bus'],
    [['trip', 'bus'], 'New']
  ] as const) {
    const of = shelf({ Trip: { include: ['bus', 'car'], exclude: ['old'] } }, ['bus old', 'Trip', 'car', 'car old'])
    const trip = viewIn(of, 'Trip')
    assert.equal(joinLabels(of, from, name(to)), trip)
    assert.equal(trip.title, to)
    assert.deepEqual(trip.rule, { all: false, include: ['car'], exclude: ['old'], words: [], order: [] })
    assert.deepEqual(labels(of), [`${to} old`, to, 'car', 'car old'])
  }
})

test('a view of all sparks keeps its rule when it takes in another one, and no spark drops out', () => {
  for (const [from, to] of [
    ['Rest', 'Trip'],
    ['Trip', 'Rest']
  ] as const) {
    const of = shelf({ Rest: { all: true, include: ['a'], exclude: ['b'] }, Trip: { include: ['c', 'b'] } }, ['a', 'a b', 'c', 'x', 'Trip', 'Rest b'])
    const left = joinLabels(of, [from], name(to))
    assert.deepEqual(viewTitles(of), [to])
    assert.deepEqual(
      left?.rule,
      { all: false, include: to === 'Rest' ? ['a', 'c', 'b'] : ['c', 'b'], exclude: [], words: [], order: [] },
      'one thing to match is as good as any of them; a filter that leaves out more goes'
    )
    assert.deepEqual(shown(of, to), ['a', 'a b', 'c', 'Trip', 'Rest b'], to)
    assert.equal(of.sparks.find((spark) => spark.title === 'x')?.labels.join(), 'x')
  }
})

test('a view of all sparks that needs its label keeps needing it after a join', () => {
  const of = shelf({ Rest: { all: true, include: ['bus'] } }, ['bus', 'car'])
  joinLabels(of, ['bus'], name('Rest'))
  assert.deepEqual(viewIn(of, 'Rest').rule.include, ['Rest'])
  assert.deepEqual(shown(of, 'Rest'), ['bus'], 'not all of them')
})

test('joined views: the one that stays keeps its order, the sparks that came go to its end', () => {
  const of = shelf({ A: {}, B: {} }, ['A', 'B', 'A x', 'B x'])
  for (const view of of.views) view.sort = 'manual'
  viewIn(of, 'B').order = [SparkId.parse(3), SparkId.parse(1)]
  joinLabels(of, ['A'], name('B'))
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
  // The spark shows in B only by its rule, and A leaves it out: it would need the label.
  const of = shelf({ A: { exclude: ['l1'] }, B: { include: ['l0'] } }, [fifty.join(' ')])
  assert.throws(() => joinLabels(of, ['B'], name('A')), new LimitError(`A spark has at most ${LIMITS.labelsPerSpark} labels`))
})

test('labels become one: a rule that includes one of them no longer excludes the other', () => {
  for (const all of [false, true]) {
    const rule = { all, include: ['a', 'x'], exclude: ['b', 'c'] }
    const of = shelf({ V: rule, Rest: { exclude: ['b', 'c'] } }, ['a x', 'b', 'c'])
    const before = shown(of, 'V')
    joinLabels(of, ['b'], name('a'))
    assert.deepEqual(viewIn(of, 'V').rule, { all, include: ['a', 'x'], exclude: ['c'], words: [], order: [] })
    assert.deepEqual(viewIn(of, 'Rest').rule.exclude, ['a', 'c'], 'one that includes neither still excludes both')
    for (const title of before) assert.ok(shown(of, 'V').includes(title))
  }
})

test('labels become one: the view left excludes neither its own label nor what came with the other views', () => {
  const of = shelf({ A: { include: ['x'], exclude: ['b', 'y', 'z'] }, B: { include: ['y'] } }, ['y', 'z', 'B'])
  const left = joinLabels(of, ['B'], name('A'))
  assert.deepEqual(left?.rule, { all: false, include: ['x', 'y'], exclude: ['z'], words: [], order: [] })
  const plain = shelf({ Rest: { all: true, exclude: ['bus', 'car'] } }, ['bus', 'car'])
  assert.deepEqual(joinLabels(plain, ['bus'], name('Rest'))?.rule, { all: true, include: [], exclude: ['car'], words: [], order: [] })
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
  assert.throws(() => renameLabel(of, 'trip', '  '), new LimitError('A label needs a name'))
  assert.throws(() => renameLabel(of, 'trip', 'a,b'), new LimitError('A label has no comma'))
  assert.deepEqual(viewTitles(of), ['Trip'])
})

test('a renamed view takes in another one of that name with all its sparks', () => {
  const of = shelf({ Bus: { include: ['tram'] }, Trip: { include: ['car'], exclude: ['old'] } }, ['tram old', 'car', 'Bus'])
  const trip = viewIn(of, 'Trip')
  assert.equal(renameView(of, viewIn(of, 'Bus'), 'trip'), trip)
  assert.equal(trip.title, 'Trip', 'spelled as it is')
  assert.deepEqual(trip.rule, { all: false, include: ['tram', 'car'], exclude: ['old'], words: [], order: [] })
  assert.deepEqual(shown(of, 'Trip'), ['tram old', 'car', 'Bus'])
})

test('deleted labels go from sparks, rules, views and the kept ones; the sparks stay', () => {
  const of = shelf({ Trip: {}, Work: { include: ['bus', 'x'], exclude: ['Trip', 'y'] } }, ['Trip bus', 'Work', 'BUS'], ['bus', 'kept'])
  deleteLabels(of, ['trip', 'Bus'])
  assert.deepEqual(viewTitles(of), ['Work'])
  assert.deepEqual(viewIn(of, 'Work').rule, { all: false, include: ['x'], exclude: ['y'], words: [], order: [] })
  assert.deepEqual(labels(of), ['', 'Work', ''])
  assert.deepEqual(of.labels, ['kept'])
  deleteLabels(of, ['all'])
  assert.deepEqual(
    of.views.map((view) => view.kind),
    ['all', 'normal'],
    'All has no label'
  )
})

test('a view that needed only deleted labels keeps its own sparks, not all of them', () => {
  const of = shelf({ Docs: { all: true, include: ['web', 'x'], exclude: ['old'] } }, ['web x', 'Docs', 'other'])
  deleteLabels(of, ['web'])
  assert.deepEqual(viewIn(of, 'Docs').rule, { all: true, include: ['x'], exclude: ['old'], words: [], order: [] }, 'it still needs another one')
  deleteLabels(of, ['X'])
  assert.deepEqual(viewIn(of, 'Docs').rule, { all: false, include: [], exclude: ['old'], words: [], order: [] })
  assert.deepEqual(shown(of, 'Docs'), ['Docs'])
  const rest = shelf({ Rest: { all: true, exclude: ['old', 'web'] } }, ['web', 'old'])
  deleteLabels(rest, ['old'])
  assert.deepEqual(viewIn(rest, 'Rest').rule, { all: true, include: [], exclude: ['web'], words: [], order: [] }, 'one that needed none stays as it was')
})

test('a view of all sparks that searches for words keeps doing so without the labels it needed', () => {
  const of = shelf({ Docs: { all: true, include: ['web'], words: ['rome'], order: [] } }, ['web', 'rome', 'other'])
  deleteLabels(of, ['web'])
  assert.deepEqual(viewIn(of, 'Docs').rule, { all: true, include: [], exclude: [], words: ['rome'], order: [] })
  assert.deepEqual(shown(of, 'Docs'), ['rome'])
})

test('joined views search for the words of all, each once; one that starts with All keeps its own', () => {
  const of = shelf({ A: { words: ['rome', 'bus'] }, B: { words: ['Bus', 'zoo'] } }, ['rome', 'zoo'])
  joinLabels(of, ['B'], name('A'))
  assert.deepEqual(viewIn(of, 'A').rule.words, ['rome', 'bus', 'zoo'])
  assert.deepEqual(labels(of), ['rome', 'zoo'], 'no spark needs the label')
  const one = shelf({ A: { all: true, words: ['rome'] }, B: { words: ['zoo'] } }, ['rome', 'zoo'])
  joinLabels(one, ['B'], name('A'))
  assert.deepEqual(viewIn(one, 'A').rule, { all: false, include: [], exclude: [], words: ['rome', 'zoo'], order: [] })
  assert.deepEqual(labels(one), ['rome', 'zoo'])
  const all = shelf({ A: { all: true, words: ['rome', 'bus'] }, B: { words: ['zoo'] } }, ['rome bus', 'zoo'])
  joinLabels(all, ['B'], name('A'))
  assert.deepEqual(viewIn(all, 'A').rule, { all: true, include: [], exclude: [], words: ['rome', 'bus'], order: [] })
  assert.deepEqual(labels(all), ['rome bus', 'zoo A'])
})

test('a filter with one condition joins like one that matches any', () => {
  const of = shelf({ A: { include: ['x'] }, B: { all: true, include: ['y'] } }, ['x', 'y'])
  joinLabels(of, ['B'], name('A'))
  assert.deepEqual(viewIn(of, 'A').rule, { all: false, include: ['x', 'y'], exclude: [], words: [], order: [] })
  assert.deepEqual(labels(of), ['x', 'y'], 'no spark needs the label')
  const alone = shelf({ A: { all: true, include: ['x'] } }, ['x'])
  joinLabels(alone, ['other'], name('A'))
  assert.equal(viewIn(alone, 'A').rule.all, true, 'a view on its own keeps its base')
})

test('a filter one rule cannot say goes as a whole, and its sparks get the label', () => {
  for (const other of [
    { all: true, include: ['y', 'z'] },
    { include: ['y'], words: ['zoo'], exclude: ['q'] },
    { include: ['y'], exclude: ['q'] }
  ]) {
    const of = shelf({ A: { include: ['x'] }, B: other }, ['x', 'y z', 'y q', 'y z zoo'])
    const before = new Set([...shown(of, 'A'), ...shown(of, 'B')])
    assert.equal(droppedFilters(of.views.slice(1)), 1)
    joinLabels(of, ['B'], name('A'))
    assert.deepEqual(viewIn(of, 'A').rule, { all: false, include: ['x'], exclude: [], words: [], order: [] })
    assert.deepEqual(new Set(shown(of, 'A')), before)
  }
})

test('a filter that leaves out what the first one leaves out too is taken in', () => {
  const of = shelf({ A: { include: ['x'], exclude: ['Q'] }, B: { include: ['y'], exclude: ['q'] } }, ['x', 'y', 'y q'])
  assert.equal(droppedFilters(of.views.slice(1)), 0)
  joinLabels(of, ['B'], name('A'))
  assert.deepEqual(viewIn(of, 'A').rule, { all: false, include: ['x', 'y'], exclude: ['Q'], words: [], order: [] })
  assert.deepEqual(shown(of, 'A'), ['x', 'y'])
})

// How many of these views' filters are lost when the others join the first.
const dropped = (...rules: Partial<Record<keyof Rule, string[] | boolean>>[]): number =>
  droppedFilters(shelf(Object.fromEntries(rules.map((rule, at) => [`V${at}`, rule])), []).views.slice(1))

test('the filters lost in a merge are counted, without the first one', () => {
  const strict = { all: true, include: ['a', 'b'] }
  assert.equal(droppedFilters([]), 0)
  assert.equal(dropped(strict), 0)
  assert.equal(dropped({ include: ['a'] }, { include: ['b', 'c'], words: ['w'] }), 0)
  assert.equal(dropped({ include: ['a'] }, strict), 1)
  assert.equal(dropped({ include: ['a'] }, strict, { include: ['c'] }, { all: true, words: ['v', 'w'] }), 2)
  assert.equal(dropped({ include: ['a'] }, { all: true, include: ['b'], words: ['w'], order: [] }), 1, 'two conditions')
  assert.equal(dropped({ include: ['a'] }, { all: true, include: ['b'] }), 0)
  assert.equal(dropped({ include: ['a'] }, { all: true, words: ['w'] }), 0)
  assert.equal(dropped({ include: ['a'] }, { all: true }), 1, 'one that shows everything')
  assert.equal(dropped({ all: true, words: ['w'] }, { include: ['b'] }), 0, 'a first one with one condition')
  assert.equal(dropped(strict, { include: ['c'] }), 1)
  assert.equal(dropped(strict, { words: ['w'] }), 1)
  assert.equal(dropped(strict, { exclude: ['c'] }), 0, 'it asks for nothing')
  assert.equal(dropped(strict, { include: ['v0', 'V1'] }), 0, 'it asks only for what is merged')
  assert.equal(dropped(strict, { include: ['V0', 'c'] }), 1)
  assert.equal(dropped({ include: ['a'] }, { include: ['b'], exclude: ['c'] }), 1)
  assert.equal(dropped({ include: ['a'], exclude: ['C'] }, { include: ['b'], exclude: ['c'] }), 0)
  assert.equal(dropped({ include: ['a'], exclude: ['c'] }, { include: ['b'] }), 0)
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

test('random merges keep exactly the sparks the views showed, and later ones too while nothing is dropped', () => {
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
  const ids = (of: Shelf<Item>, views: View[]): number[] =>
    [...new Set(views.flatMap((view) => membersOf(of, view).map((spark) => spark.id)))].sort((a, b) => a - b)
  let clean = 0
  for (let run = 0; run < 400; run++) {
    const views = ['V1', 'V2', 'V3'].slice(0, 2 + (run % 2)).map((title, at) => {
      const include = some(pool, 0.3)
      const exclude = some(pool, 0.12).filter((label) => !include.includes(label))
      const words = ['news', 'shop'].filter(() => next() < 0.2)
      return { ...makeView(ViewId.parse(at + 1), 'normal', name(title)), rule: { all: next() < 0.5, include, exclude, words, order: [] } }
    })
    const of: Doc = {
      ...emptyDoc(),
      views,
      sparks: every
        .filter(() => next() < 0.6)
        .map((spark) => ({ ...spark, title: toLabel(spark.title), url: SparkUrl.parse(spark.url), labels: [...spark.labels], thumb: null }))
    }
    const later = (): Shelf<Item> => ({ views: [], sparks: structuredClone(every) })
    const [today, tomorrow] = [ids(of, views), ids(later(), views)]
    const said = JSON.stringify(views.map((view) => view.rule))
    const isClean = !droppedFilters(views) && views.every((view) => !view.rule.exclude.length)
    const left =
      joinLabels(
        of,
        views.slice(1).map((view) => view.title),
        name('V1')
      ) ?? assert.fail('no view left')
    assert.deepEqual(ids(of, [left]), today, said)
    if (!isClean) continue
    clean += 1
    assert.deepEqual(ids(later(), [left]), tomorrow, said)
  }
  assert.ok(clean > 20, `${clean} merges without a loss`)
})

test('sparks of one page lose no URL when merged', () => {
  const on = (...urls: string[]): boolean => isOnePage(urls.map((url, id) => ({ id: SparkId.parse(id), title: 't', url, labels: [] })))
  assert.equal(on(), true)
  assert.equal(on('https://a.example/x'), true)
  assert.equal(on('https://a.example/x', 'http://www.a.example/x/', 'https://a.example/x?q=1#top'), true)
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

test('a view includes more labels, each once and never its own, and no longer excludes them', () => {
  const work = viewIn(shelf({ Work: { include: ['a'], exclude: ['B', 'c'] } }, []), 'Work')
  includeLabels(work, ['A', 'b', 'work', 'd', 'D'].map(name))
  assert.deepEqual(work.rule, { all: false, include: ['a', 'b', 'd'], exclude: ['c'], words: [], order: ['label a', 'label b', 'label c', 'label d'] })
  work.rule = { ...work.rule, words: ['x'] }
  includeLabels(work, [name('e')])
  assert.deepEqual(work.rule.words, ['x'])
})

test('a view of all sparks only stops excluding a label: another included one would take sparks out', () => {
  const of = shelf({ Rest: { all: true, include: ['a'], exclude: ['b', 'c'] } }, ['a', 'a b', 'a c'])
  includeLabels(viewIn(of, 'Rest'), ['b', 'd'].map(name))
  assert.deepEqual(viewIn(of, 'Rest').rule, { all: true, include: ['a'], exclude: ['c'], words: [], order: [] })
  assert.deepEqual(shown(of, 'Rest'), ['a', 'a b'])
})

test('a deleted view takes its kept label along, whatever the case', () => {
  for (const withSparks of [false, true]) {
    const of = shelf({ Work: {} }, ['a'], ['WORK', 'other'])
    deleteView(of, viewIn(of, 'Work'), withSparks)
    assert.deepEqual(of.labels, ['other'])
    assert.deepEqual(knownLabels(of), ['a', 'other'])
  }
})

test('a strict filter is all there is: a spark with the own label needs to pass it too', () => {
  const of = shelf({ Loose: { include: ['x'] }, Work: { include: ['x'], strict: true } }, ['loose', 'work', 'x', 'work x'])
  assert.deepEqual(shown(of, 'Loose'), ['loose', 'x', 'work x'])
  assert.deepEqual(shown(of, 'Work'), ['x', 'work x'])
  const [, , , both] = of.sparks
  assert.ok(both)
  const puts = (label: string): string[] => viewsOfLabel(of.views, both, name(label)).map((view) => view.title)
  assert.deepEqual(puts('work'), [], "its own label isn't what puts it there")
  assert.deepEqual(puts('x'), ['Loose', 'Work'])
})

test('a strict filter goes on through renames, a label deleted, and labels included', () => {
  const start = (): Shelf<Item> => shelf({ Work: { include: ['Work', 'x'], exclude: ['z'], strict: true } }, ['work', 'x', 'z work'])
  const ruleOf = (of: Shelf<Item>, title: string): Rule => viewIn(of, title).rule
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
  assert.deepEqual(ruleOf(more, 'Loose').include, ['x', 'y'], 'its own label counts anyway')
})

test('two views that become one show the sparks of both, whichever was strict', () => {
  const of = shelf({ A: { include: ['x'], strict: true }, B: { include: ['y'] } }, ['a', 'x', 'y', 'b', 'c'])
  joinLabels(of, ['B'], name('A'))
  assert.equal(viewIn(of, 'A').rule.strict, undefined)
  assert.deepEqual(shown(of, 'A'), ['a', 'x', 'y', 'b'])
})
