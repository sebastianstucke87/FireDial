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
import type { Doc, Item, Rule, Shelf, View } from './model.ts'

const name = (text: string): LabelName => LabelName.parse(text)

// A shelf from its views' rules and its sparks' labels, each spark titled by its labels. A view asks for
// its own label too, unless it asks for all or strict is given: true for the rule as it is, false for one
// from before strict.
function shelf(views: Record<string, Partial<Record<keyof Rule, string[] | boolean>>>, sparks: string[], labels: string[] = []): Shelf<Item> {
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
// A rule in one line: any +Work +news -old ?rome
const chipsOf = ({ all, include, exclude, words, strict }: Rule): string =>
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

test('a label is known on a spark, as a title, in a rule or kept: each once, as a view spells it, alphabetically', () => {
  const of = shelf({ Work: { include: ['bus'] }, Fun: { all: true, exclude: ['Zoo'] } }, ['work car', 'Car'], ['BUS', 'kept'])
  assert.deepEqual(knownLabels(of), ['bus', 'car', 'Fun', 'kept', 'Work', 'Zoo'])
  assert.deepEqual(knownLabels({ views: of.views, sparks: [] }), ['bus', 'Fun', 'Work', 'Zoo'], 'a shelf that brings no kept ones')
})

test('labels become one, whatever their case: on sparks, in rules and among the kept ones', () => {
  const of = shelf({ Trip: { include: ['bus', 'Train', 'walk'], exclude: ['TRAM', 'car'] } }, ['Bus tram', 'train', 'walk'], ['bus', 'Boat'])
  assert.equal(joinLabels(of, ['BUS', 'train', 'tram'], name('Transit')), undefined, 'none of them has a view')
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
  assert.equal(chips(of, 'Transit'), 'any +Transit +tram +BIKE +Line', 'its own chips first; nothing left out that Bus showed')
  assert.deepEqual(labels(of), ['Transit', 'bike', 'Line old', 'tram', 'Transit', 'x'])
  assert.deepEqual(shown(of, 'Transit'), ['Bus', 'bike', 'Line old', 'tram', 'Transit'])
})

test('view and view with a new name: the first one stays, and its own label is one chip', () => {
  const of = shelf({ A: { include: ['b'] }, B: { include: ['a', 'c'] }, Other: { include: ['A'] } }, ['A', 'b', 'c'])
  const first = viewIn(of, 'A')
  assert.equal(joinLabels(of, ['a', 'b'], name('Both')), first)
  assert.deepEqual(viewTitles(of), ['Both', 'Other'])
  assert.equal(chipsOf(first.rule), 'any +Both +c')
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
    assert.equal(chipsOf(trip.rule), `any +${to} +car -old`)
    assert.deepEqual(labels(of), [`${to} old`, to, 'car', 'car old'])
  }
})

test('a view that asks for all of one thing joins like one that asks for any', () => {
  for (const [from, to, wanted] of [
    ['Rest', 'Trip', 'any +Trip +c +b +a'],
    ['Trip', 'Rest', 'any +a +Rest +c +b']
  ] as const) {
    const of = shelf({ Rest: { all: true, include: ['a'], exclude: ['b'] }, Trip: { include: ['c', 'b'] } }, ['a', 'a b', 'c', 'x', 'Trip', 'Rest'])
    joinLabels(of, [from], name(to))
    assert.deepEqual(viewTitles(of), [to])
    assert.equal(chips(of, to), wanted)
    assert.deepEqual(shown(of, to), ['a', 'a b', 'c', 'Trip', 'Rest'], to)
    assert.equal(of.sparks.find((spark) => spark.title === 'x')?.labels.join(), 'x')
  }
})

test('merged with an empty view, or one whose sparks it shows anyway, a view keeps its whole filter', () => {
  for (const [from, to] of [
    ['New', 'Work'],
    ['Work', 'New']
  ] as const) {
    const of = shelf({ New: {}, Work: { all: true, include: ['a', 'b'], words: ['zoo'] } }, ['a b zoo', 'a', 'b'])
    assert.equal(droppedFilters(of, [from], name(to)), 0)
    joinLabels(of, [from], name(to))
    assert.equal(chips(of, to), 'all +a +b ?zoo')
    assert.deepEqual(shown(of, to), ['a b zoo'])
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
  // The spark shows in B only by its rule, which A can't take in: it would need the label.
  const of = shelf({ A: {}, B: { all: true, include: ['l0', 'l1'] } }, [fifty.join(' '), 'A'])
  assert.throws(() => joinLabels(of, ['B'], name('A')), new LimitError(`A spark has at most ${LIMITS.labelsPerSpark} labels`))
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

test('labels become one: the view left excludes neither its own label nor what came with the other views, nor what one of those shows', () => {
  const of = shelf({ A: { include: ['x'], exclude: ['b', 'y', 'z'] }, B: { include: ['y'] } }, ['y', 'z', 'B'])
  const left = joinLabels(of, ['B'], name('A'))
  assert.equal(left && chipsOf(left.rule), 'any +A +x +y -z')
  const plain = shelf({ Rest: { all: true, exclude: ['bus', 'car'] } }, ['bus', 'car'])
  joinLabels(plain, ['bus'], name('Rest'))
  assert.equal(chips(plain, 'Rest'), 'all -Rest -car', 'it still leaves out what it did')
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
  assert.equal(chipsOf(trip.rule), 'any +Trip +car +tram')
  assert.deepEqual(shown(of, 'Trip'), ['tram old', 'car', 'Bus'])
})

test('deleted labels go from sparks, rules, views and the kept ones; the sparks stay', () => {
  const of = shelf({ Trip: {}, Work: { include: ['bus', 'x'], exclude: ['Trip', 'y'] } }, ['Trip bus', 'Work', 'BUS'], ['bus', 'kept'])
  deleteLabels(of, ['trip', 'Bus'])
  assert.deepEqual(viewTitles(of), ['Work'])
  assert.equal(chips(of, 'Work'), 'any +Work +x -y')
  assert.deepEqual(labels(of), ['', 'Work', ''])
  assert.deepEqual(of.labels, ['kept'])
  deleteLabels(of, ['all'])
  assert.deepEqual(
    of.views.map((view) => view.kind),
    ['all', 'normal'],
    'All has no label'
  )
})

test('a view that asked only for deleted labels asks for its own now, not for everything nor nothing', () => {
  const of = shelf({ Docs: { all: true, include: ['web', 'x'], exclude: ['old'] } }, ['web x', 'Docs', 'other'])
  deleteLabels(of, ['web'])
  assert.equal(chips(of, 'Docs'), 'all +x -old', 'it still needs another one')
  deleteLabels(of, ['X'])
  assert.equal(chips(of, 'Docs'), 'any +Docs')
  assert.deepEqual(shown(of, 'Docs'), ['Docs'])
  const any = shelf({ Docs: { include: ['web'], strict: true } }, ['web', 'Docs'])
  deleteLabels(any, ['web'])
  assert.equal(chips(any, 'Docs'), 'any +Docs')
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

test('joined views search for the words of all, each once; one that needs several of its own cannot', () => {
  const of = shelf({ A: { words: ['rome', 'bus'] }, B: { words: ['Bus', 'zoo'] } }, ['rome', 'zoo'])
  joinLabels(of, ['B'], name('A'))
  assert.deepEqual(viewIn(of, 'A').rule.words, ['rome', 'bus', 'zoo'])
  assert.deepEqual(labels(of), ['rome', 'zoo'], 'no spark needs the label')
  const one = shelf({ A: { all: true, words: ['rome'] }, B: { words: ['zoo'] } }, ['rome', 'zoo'])
  joinLabels(one, ['B'], name('A'))
  assert.equal(chips(one, 'A'), 'any +A ?rome ?zoo')
  assert.deepEqual(labels(one), ['rome', 'zoo'])
  const all = shelf({ A: { all: true, words: ['rome', 'bus'] }, B: { words: ['zoo'] } }, ['rome bus', 'zoo'])
  joinLabels(all, ['B'], name('A'))
  assert.equal(chips(all, 'A'), 'any +A ?zoo')
  assert.deepEqual(labels(all), ['rome bus A', 'zoo'])
})

test('a filter with one condition joins like one that matches any', () => {
  const of = shelf({ A: { include: ['x'] }, B: { all: true, include: ['y'] } }, ['x', 'y'])
  joinLabels(of, ['B'], name('A'))
  assert.equal(chips(of, 'A'), 'any +A +x +y')
  assert.deepEqual(labels(of), ['x', 'y'], 'no spark needs the label')
  const alone = shelf({ A: { all: true, include: ['x'] } }, ['x'])
  joinLabels(alone, ['other'], name('A'))
  assert.equal(viewIn(alone, 'A').rule.all, true, 'a view on its own keeps its base')
})

test('a filter one rule cannot say is lost, and its sparks get the label', () => {
  const of = shelf({ A: { include: ['x'] }, B: { all: true, include: ['y', 'z'] } }, ['x', 'y z', 'y q'])
  assert.equal(droppedFilters(of, ['B'], name('A')), 1)
  assert.deepEqual(viewTitles(of), ['A', 'B'], 'only counted')
  joinLabels(of, ['B'], name('A'))
  assert.equal(chips(of, 'A'), 'any +A +x')
  assert.deepEqual(labels(of), ['x', 'y z A', 'y q'])
})

test('what a view leaves out goes on being left out, unless another one shows it', () => {
  const join = (sparks: string[]): string => {
    const of = shelf({ A: { include: ['x'], exclude: ['Q'] }, B: { include: ['y'] } }, sparks)
    const lost = droppedFilters(of, ['B'], name('A'))
    joinLabels(of, ['B'], name('A'))
    return `${chips(of, 'A')}, ${lost} lost`
  }
  assert.equal(join(['x', 'x q', 'y']), 'any +A +x +y -Q, 0 lost')
  assert.equal(join(['x', 'x q', 'y q']), 'any +A +x +y, 1 lost')
})

// How many of these views' filters are lost when they become one.
const dropped = (...rules: Partial<Record<keyof Rule, string[] | boolean>>[]): number =>
  droppedFilters(
    shelf(Object.fromEntries(rules.map((rule, at) => [`V${at}`, rule])), ['a b', 'a', 'b', 'c', 'V0', 'V1']),
    rules.slice(1).map((_, at) => `V${at + 1}`),
    name('V0')
  )

test('merged, views ask for the labels and texts of both, whatever one of them leaves out', () => {
  const both = (first: Partial<Record<keyof Rule, string[] | boolean>>, second: Partial<Record<keyof Rule, string[] | boolean>>, labels: string[]): string => {
    const of = shelf({ One: { strict: true, ...first }, Two: { strict: true, ...second } }, labels)
    const lost = droppedFilters(of, ['Two'], name('One'))
    return `${chipsOf((joinLabels(of, ['Two'], name('One')) ?? assert.fail('no view left')).rule)}, ${lost} lost`
  }
  assert.equal(both({ include: ['One', 'a'], words: ['v'] }, { include: ['Two', 'b'], words: ['w'] }, []), 'any +One +a +b ?v ?w, 0 lost')
  assert.equal(
    both({ include: ['One', 'a'], exclude: ['x'] }, { include: ['Two', 'b'] }, ['a', 'b x']),
    'any +One +a +b, 1 lost',
    'what is left out shows in the other'
  )
  assert.equal(both({ include: ['One', 'b'], exclude: ['x'] }, { include: ['Two', 'b'] }, ['b']), 'any +One +b -x, 0 lost')
  assert.equal(both({ include: ['a'] }, { include: ['b'] }, ['a', 'b', 'One']), 'any +a +b, 0 lost', 'no label of its own where neither asked for it')
  const needs = { all: true, include: ['a', 'b'] }
  assert.equal(both(needs, { include: ['Two', 'c'] }, ['a b', 'a b c']), 'all +a +b, 1 lost', 'the first keeps its filter')
  assert.equal(both({ include: ['One', 'c'] }, needs, ['a b', 'a b c']), 'any +One +c, 1 lost', 'here too')
  assert.equal(both({ include: ['One'] }, needs, ['a b']), 'all +a +b, 0 lost', 'a new view has none to lose')
})

test('a label a view leaves out becomes its own: what it showed still shows', () => {
  const left = (labels: string[]): string => {
    const of = shelf({ Work: { include: ['a'], exclude: ['x'], strict: true } }, labels)
    joinLabels(of, ['x'], name('Work'))
    return chips(of, 'Work')
  }
  assert.equal(left(['a Work', 'a', 'x']), 'any +a')
  assert.equal(left(['a', 'x', 'a x']), 'any +a -Work')
})

test('the filters lost in a merge are counted', () => {
  const both = { all: true, include: ['a', 'b'] }
  assert.equal(dropped(both), 0, 'nothing to join')
  assert.equal(dropped({ include: ['a'] }, { include: ['b', 'c'], words: ['w'] }), 0)
  assert.equal(dropped({ include: ['a'] }, both), 1)
  assert.equal(dropped(both, { include: ['a'] }), 1, 'whichever comes first')
  assert.equal(dropped({ include: ['a'] }, both, { include: ['c'] }, { all: true, words: ['v', 'w'] }), 2)
  assert.equal(dropped({ include: ['a'] }, { all: true, include: ['b'] }), 0)
  assert.equal(dropped({ include: ['a'] }, { all: true, words: ['w'] }), 0)
  assert.equal(dropped({ include: ['a'] }, { all: true }), 1, 'one that shows everything stays, the other goes')
  assert.equal(dropped(both, {}), 1)
  assert.equal(dropped({}, {}), 0, 'they ask for nothing but their label')
  assert.equal(dropped({ include: ['a'] }, { include: ['b'], exclude: ['c'] }), 0)
  assert.equal(dropped({ include: ['a'] }, { include: ['c'], exclude: ['b'] }), 1, 'a b shows')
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

test('random merges lose no spark, bring none in unless one was left out, and show the same later while nothing is dropped', () => {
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
      return {
        ...makeView(ViewId.parse(at + 1), 'normal', name(title)),
        rule: { all: next() < 0.5, include, exclude, words, order: [], strict: true as const }
      }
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
    const rest = views.slice(1).map((view) => view.title)
    const isPlain = views.every((view) => !view.rule.exclude.length)
    const isClean = isPlain && !droppedFilters(of, rest, name('V1'))
    const left = joinLabels(of, rest, name('V1')) ?? assert.fail('no view left')
    const after = ids(of, [left])
    for (const id of today) assert.ok(after.includes(id), said)
    if (isPlain) assert.deepEqual(after, today, said)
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

test('a deleted view takes its kept label along, whatever the case', () => {
  for (const withSparks of [false, true]) {
    const of = shelf({ Work: {} }, ['a'], ['WORK', 'other'])
    deleteView(of, viewIn(of, 'Work'), withSparks)
    assert.deepEqual(of.labels, ['other'])
    assert.deepEqual(knownLabels(of), ['a', 'other'])
  }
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
  const before = (rule: Partial<Record<keyof Rule, string[] | boolean>>): Rule =>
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
  assert.deepEqual(ruleOf(more, 'Loose').include, ['Loose', 'x', 'y'], 'it has its own already')
})

test('two views from before that become one show the sparks of both', () => {
  const of = shelf({ A: { include: ['x'], strict: false }, B: { include: ['y'], strict: false } }, ['a', 'x', 'y', 'b', 'c'])
  joinLabels(of, ['B'], name('A'))
  assert.equal(chips(of, 'A'), 'any +A +x +y')
  assert.deepEqual(shown(of, 'A'), ['a', 'x', 'y', 'b'])
})
