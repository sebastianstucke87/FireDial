import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  allocSpark,
  allocView,
  canonicalize,
  defaultPrefs,
  deleteLabels,
  emptyDoc,
  joinLabels,
  keepingLabels,
  LabelName,
  normalViews,
  renameLabel,
  SparkUrl,
  ThumbId,
  toLabel,
  ViewId
} from '../model.ts'
import type { Doc, Filter, Spark, View } from '../model.ts'
import { plain, read } from './read.ts'
import { latest, mergeInto } from './state.ts'
import type { Field, Stamp, State, Value } from './state.ts'
import { heal, write } from './write.ts'
import type { Change } from './write.ts'

const label = (name: string): LabelName => LabelName.parse(name)
const add = (doc: Doc, title: string, ...labels: string[]): Spark =>
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://${title}.example/`), thumb: null, labels: labels.map(label) })
const one = (doc: Doc, title = 'one'): Spark => doc.sparks.find((spark) => spark.title === title) ?? assert.fail(`${title} is gone`)
const own = (doc: Doc): View => normalViews(doc.views)[0] ?? assert.fail('no view')
const drop = (doc: Doc, title: string): void => {
  doc.sparks = doc.sparks.filter((spark) => spark.title !== title)
}
const filter = (doc: Doc, rule: Partial<Filter>): void => {
  own(doc).rule = { ...own(doc).rule, order: [], ...rule }
}
// Undone: the spark is where it was, in its view too.
const bringBack = (doc: Doc, spark: Spark): void => {
  doc.sparks.unshift(spark)
  own(doc).order = []
}
const titles = (doc: Doc): string => doc.sparks.map((spark) => spark.title).join(' ')

// Sparks one (0) and two (1) with Work, three (2) with Home; the view Work (3).
function first(): Doc {
  const doc = emptyDoc()
  add(doc, 'one', 'Work')
  add(doc, 'two', 'Work')
  add(doc, 'three', 'Home')
  allocView(doc, 'Work')
  doc.labels = [label('Work'), label('Home')]
  canonicalize(doc)
  return doc
}
// Written by a at 10.
function start(doc = first()): State {
  const state: State = new Map()
  canonicalize(doc)
  write(state, doc, { at: { time: 10, by: 'a' } })
  return state
}
const valuesOf = (state: State): Record<string, Record<string, Value>> =>
  Object.fromEntries([...state].map(([entity, fields]) => [entity, Object.fromEntries([...fields].map(([prop, { value }]) => [prop, value]))]))
const fieldOf = (state: State, entity: string, prop: string): Field => state.get(entity)?.get(prop) ?? assert.fail(`no ${entity} ${prop}`)
const entityOf = (fields: Record<string, Field>): Map<string, Field> => new Map(Object.entries(fields))

interface Who extends Partial<Stamp> {
  renames?: Change['renames']
  gone?: string[] // labels deleted
}
// A change as a client makes it, by a, at 20 or 10 after the last one: its patch. For every one: the patch makes the same of the old state as of the
// own one, the doc is what was wanted, and what isn't deleted has the change's stamp.
function changed(
  state: State,
  edit: (doc: Doc) => void,
  { time = Math.max(20, latest(state) + 10), by = 'a', renames, gone = renames?.map(([from]) => from) ?? [] }: Who = {}
): State {
  const [old, doc] = [structuredClone(state), read(state)]
  keepingLabels(doc, gone, () => {
    edit(doc)
  })
  canonicalize(doc)
  const patch = write(state, doc, renames ? { at: { time, by }, renames } : { at: { time, by } })
  mergeInto(old, patch)
  assert.deepEqual(old, state)
  assert.equal(plain(read(state)), plain(doc))
  for (const fields of patch.values()) for (const { at, gone } of fields.values()) if (!gone) assert.deepEqual(at, { time, by })
  return patch
}
const change = (...given: Parameters<typeof changed>): Record<string, Record<string, Value>> => valuesOf(changed(...given))
const look = (state: State): Record<string, Record<string, Value>> => change(state, () => undefined, { time: 90 })
function merged(...states: State[]): State {
  const into: State = new Map()
  for (const state of states) mergeInto(into, structuredClone(state))
  return into
}

// ---- only what changed ----

test('the first time everything is written, in order', () => {
  assert.deepEqual(valuesOf(start()), {
    lhome: { name: 'Home', pos: 'i0000001' },
    lwork: { name: 'Work', pos: 'i0000000' },
    s0: { title: 'one', url: 'https://one.example/', '#work': true, pos: 'i0000000' },
    s1: { title: 'two', url: 'https://two.example/', '#work': true, pos: 'i0000001' },
    s2: { title: 'three', url: 'https://three.example/', '#home': true, pos: 'i0000002' },
    p: { ...defaultPrefs() },
    v0: { title: 'All', kind: 'all', sort: 'name', pos: 'i0000000' },
    v3: { title: 'Work', kind: 'normal', sort: 'name', '!label work': ['in', 'i0000000', ''], strict: true, all: false, pos: 'i0000001' }
  })
})
test('an unchanged doc gives an empty patch, whoever looks', () => {
  const state = start()
  const before = structuredClone(state)
  assert.deepEqual(write(state, read(state), { at: { time: 20, by: 'b' } }), new Map())
  assert.deepEqual(state, before)
})
test('only what changed gets the new stamp', () => {
  const state = start()
  const patch = changed(state, (doc) => (one(doc).title = toLabel('uno')))
  const field = { value: 'uno', at: { time: 20, by: 'a' } }
  assert.deepEqual(patch, new Map([['s0', new Map([['title', field]])]]))
  assert.deepEqual(fieldOf(state, 's0', 'title'), field)
  assert.deepEqual(fieldOf(state, 's0', 'url'), { value: 'https://one.example/', at: { time: 10, by: 'a' } })
})
test('a new spark with a new label goes to the end', () => {
  assert.deepEqual(
    change(start(), (doc) => void add(doc, 'four', 'News')),
    {
      lnews: { name: 'News', pos: 'i00000027g' },
      s3: { title: 'four', url: 'https://four.example/', '#news': true, pos: 'i00000037g' }
    }
  )
})
test('a URL, and a preview that comes and goes', () => {
  const state = start()
  assert.deepEqual(
    change(state, (doc) => Object.assign(one(doc), { url: SparkUrl.parse('https://new.example/'), thumb: ThumbId.parse('t1') })),
    { s0: { url: 'https://new.example/', thumb: 't1' } }
  )
  assert.deepEqual(
    change(state, (doc) => (one(doc).thumb = null)),
    { s0: { thumb: null } }
  )
})
test('new places end in two characters made from time and browser', () => {
  for (const [time, by, salt] of [
    [20, 'a', '7g'],
    [20, 'b', '7h'],
    [30, 'a', 'y5'],
    [20, 'abcd', 'cp'],
    [32, 'g', '01']
  ] as const)
    assert.deepEqual(change(start(), (doc) => void add(doc, 'four'), { time, by })['s3']?.['pos'], `i0000003${salt}`)
})

// ---- sparks deleted and back ----

test('a deletion marks the content that was there, with the stamp each had', () => {
  const state = start()
  change(state, (doc) => Object.assign(one(doc), { title: toLabel('uno'), thumb: ThumbId.parse('t1') }), { time: 15, by: 'b' })
  const [old, seen] = [
    { time: 10, by: 'a' },
    { time: 15, by: 'b' }
  ]
  const patch = changed(state, (doc) => {
    drop(doc, 'uno')
  })
  const fields = {
    title: { value: 'uno', at: seen, gone: seen },
    url: { value: 'https://one.example/', at: old, gone: old },
    '#work': { value: true, at: old, gone: old }
  }
  assert.deepEqual(patch, new Map([['s0', entityOf(fields)]]))
  assert.equal(titles(read(state)), 'two three')
  assert.deepEqual(look(state), {})
})
test("somebody else's change that wasn't seen survives a deletion", () => {
  const [a, b] = [start(), start()]
  changed(b, (doc) => (one(doc).title = toLabel('uno')), { time: 12, by: 'b' })
  changed(a, (doc) => {
    drop(doc, 'one')
  })
  const both = merged(a, b)
  assert.equal(titles(read(both)), 'uno two three')
  assert.equal(one(read(both), 'uno').url, 'https://one.example/')
})
test('back as it was: only a sign of life, in its old place', () => {
  const state = start()
  const old = one(read(state))
  changed(state, (doc) => {
    drop(doc, 'one')
  })
  assert.deepEqual(
    change(state, (doc) => bringBack(doc, old), { time: 30, by: 'b' }),
    { s0: { 'is b': true } }
  )
  assert.equal(titles(read(state)), 'one two three')
})
test('back with another title: it still says what was deleted', () => {
  const state = start()
  const old = one(read(state))
  changed(state, (doc) => {
    drop(doc, 'one')
  })
  const patch = changed(state, (doc) => bringBack(doc, { ...old, title: toLabel('back') }), { time: 30, by: 'b' })
  const fields = { title: { value: 'back', at: { time: 30, by: 'b' }, gone: { time: 10, by: 'a' } }, 'is b': { value: true, at: { time: 30, by: 'b' } } }
  assert.deepEqual(patch, new Map([['s0', entityOf(fields)]]))
})
test('deleted and back again and again: each time it counts anew', () => {
  const state = start()
  const old = one(read(state))
  for (const time of [20, 30]) {
    changed(
      state,
      (doc) => {
        drop(doc, 'one')
      },
      { time, by: 'b' }
    )
    changed(state, (doc) => bringBack(doc, old), { time: time + 5, by: 'b' })
  }
  assert.deepEqual(fieldOf(state, 's0', 'is b'), { value: true, at: { time: 35, by: 'b' }, gone: { time: 25, by: 'b' } })
})
// one is deleted by a, and there because b gave it a new URL meanwhile.
function revived(): State {
  const [a, b] = [start(), start()]
  changed(b, (doc) => (one(doc).url = SparkUrl.parse('https://new.example/')), { time: 12, by: 'b' })
  changed(a, (doc) => {
    drop(doc, 'one')
  })
  return merged(a, b)
}
test("there only by another client's change: a change here says so too, looking doesn't", () => {
  const state = revived()
  assert.deepEqual(look(state), {})
  assert.deepEqual(
    change(state, (doc) => (one(doc).thumb = ThumbId.parse('t1'))),
    { s0: { thumb: 't1', 'is a': true } }
  )
})
test('a new title is a sign of life by itself', () => {
  assert.deepEqual(
    change(revived(), (doc) => (one(doc).title = toLabel('uno'))),
    { s0: { title: 'uno' } }
  )
})
test('the duplicate that stays when its twin goes says that it is there', () => {
  const doc = first()
  add(doc, 'twin').url = SparkUrl.parse('https://one.example/')
  const state = start(doc)
  const patch = change(state, (doc) => {
    drop(doc, 'twin')
  })
  assert.deepEqual(patch, { s0: { 'is a': true }, s3: { title: 'twin', url: 'https://one.example/' } })
})

// ---- labels on sparks ----

test('labels on and off', () => {
  const state = start()
  const wear =
    (...labels: string[]) =>
    (doc: Doc): void => {
      one(doc).labels = labels.map(label)
      own(doc).order = []
    }
  assert.deepEqual(change(state, wear('Work', 'Home')), { s0: { '#home': true } })
  assert.deepEqual(change(state, wear('Home')), { s0: { '#work': false } })
  assert.deepEqual(change(state, wear('Work')), { s0: { '#work': true, '#home': false } })
})
test('other labels leave the signs of life alone', () => {
  const state = revived()
  change(state, (doc) => (one(doc).thumb = ThumbId.parse('t1')))
  assert.deepEqual(
    change(state, (doc) => (one(doc).labels = [label('Home')]), { time: 30 }),
    { s0: { '#work': false, '#home': true, 'is a': true } }
  )
  change(state, (doc) => (one(doc).title = toLabel('uno')))
  assert.deepEqual(
    change(state, (doc) => (one(doc, 'uno').labels = [])),
    { s0: { '#home': false } }
  )
})

// ---- labels renamed, merged, respelled, deleted ----

test('a renamed label leads to the new one: sparks, filters and its place stay as they are', () => {
  const state = start()
  const patch = change(state, (doc) => void renameLabel(doc, 'Work', 'Job'), { renames: [['Work', 'Job']] })
  assert.deepEqual(patch, { lwork: { becomes: 'job' }, ljob: { name: 'Job' }, v3: { title: 'Job' } })
  assert.deepEqual(one(read(state)).labels, ['Job'])
  assert.deepEqual(look(state), {})
})
test('renamed and back: the old name is itself again', () => {
  const state = start()
  change(state, (doc) => void renameLabel(doc, 'Work', 'Job'), { renames: [['Work', 'Job']] })
  const patch = change(state, (doc) => void renameLabel(doc, 'Job', 'Work'), { time: 30, renames: [['Job', 'Work']] })
  assert.deepEqual(patch, { ljob: { becomes: 'work' }, lwork: { becomes: null }, v3: { title: 'Work' } })
})
test('merged labels: a spark with both keeps both marks until its labels change', () => {
  const doc = first()
  one(doc).labels.push(label('Home'))
  const state = start(doc)
  const merge = (doc: Doc): void => {
    joinLabels(doc, ['Work'], label('Home'))
  }
  assert.deepEqual(change(state, merge, { renames: [['Work', 'Home']] }), { lwork: { becomes: 'home' } })
  assert.deepEqual(one(read(state)).labels, ['Home'])
  assert.deepEqual(
    change(state, (doc) => one(doc).labels.push(label('News')), { time: 30 }),
    { lnews: { name: 'News', pos: 'i0000002y5' }, s0: { '#home': false, '#news': true } }
  )
})
test('two clients merge labels the other way round: the one in use leads nowhere from then on', () => {
  const [a, b] = [start(), start()]
  const join =
    (from: string, to: string) =>
    (doc: Doc): void => {
      joinLabels(doc, [from], label(to))
    }
  changed(a, join('Work', 'Home'), { time: 20, renames: [['Work', 'Home']] })
  changed(b, join('Home', 'Work'), { time: 25, by: 'b', renames: [['Home', 'Work']] })
  const state = merged(a, b)
  // The older step doesn't count: Work it is.
  assert.deepEqual(new Set(read(state).sparks.flatMap((spark) => spark.labels)), new Set(['Work']))
  assert.equal(look(state)['lwork']?.['becomes'], null)
  assert.deepEqual(look(state), {})
})
test('renamed to a label that led elsewhere, and not in use: it leads nowhere now', () => {
  const state = start()
  change(state, (doc) => void renameLabel(doc, 'Home', 'House'), { renames: [['Home', 'House']] })
  const patch = change(
    state,
    (doc) => {
      deleteLabels(doc, ['Work'])
    },
    { time: 30, renames: [['Work', 'Home']] }
  )
  assert.deepEqual(
    [patch['lwork'], patch['lhome']],
    [
      { becomes: 'home', pos: null },
      { becomes: null, pos: null }
    ]
  )
})
test('only spelled differently: a new name and nothing else', () => {
  const state = start()
  const patch = change(state, (doc) => void renameLabel(doc, 'Work', 'WORK'), { renames: [['Work', 'WORK']] })
  assert.deepEqual(patch, { lwork: { name: 'WORK' }, v3: { title: 'WORK' } })
})
test('a spelling stays as long as anything still has it', () => {
  const lower = (): Doc => {
    const doc = read(start())
    doc.labels = [label('work'), label('Home')]
    for (const spark of doc.sparks) spark.labels = spark.labels.map((name) => (name === 'Work' ? label('work') : name))
    own(doc).title = label('work')
    filter(doc, { include: [label('work')] })
    return doc
  }
  const nameAfter = (edit: (doc: Doc) => void): Value | undefined => {
    const [state, doc] = [start(), lower()]
    edit(doc)
    return write(state, doc, { at: { time: 20, by: 'a' } })
      .get('lwork')
      ?.get('name')?.value
  }
  const work = label('Work')
  assert.equal(
    nameAfter(() => undefined),
    'work'
  )
  for (const edit of [
    (doc: Doc) => (doc.labels = [work, label('Home')]),
    (doc: Doc) => (doc.arranged = [work]),
    (doc: Doc) => (one(doc).labels = [work]),
    (doc: Doc) => (own(doc).title = work),
    (doc: Doc) => {
      filter(doc, { include: [work] })
    },
    (doc: Doc) => {
      filter(doc, { include: [], exclude: [work] })
    }
  ])
    assert.equal(nameAfter(edit), undefined)
})
test('a deleted label leaves both lists', () => {
  const state = start()
  assert.deepEqual(
    change(state, (doc) => (doc.arranged = [label('Work'), label('Home')])),
    { lwork: { hand: 'i0000000' }, lhome: { hand: 'i0000001' } }
  )
  const patch = change(
    state,
    (doc) => {
      deleteLabels(doc, ['Work'])
    },
    { time: 30, gone: ['Work'] }
  )
  assert.deepEqual(patch, {
    lwork: { pos: null, hand: null },
    s0: { '#work': false },
    s1: { '#work': false },
    v3: { '!label work': null }
  })
})
test('a label only put in order by hand has a name too', () => {
  const [state, doc] = [start(), first()]
  doc.arranged = [label('Old')]
  assert.deepEqual(valuesOf(write(state, doc, { at: { time: 20, by: 'a' } })), { lold: { name: 'Old', hand: 'i0000000' } })
})
test('where a label leads as only a newer version knows it: left alone', () => {
  const state = start()
  state.get('lwork')?.set('becomes', { value: 7, at: { time: 15, by: 'new' } })
  assert.deepEqual(look(state), {})
})

// ---- views and their filters ----

test('a new view goes to the end, whatever its filter', () => {
  const patch = change(start(), (doc) => {
    Object.assign(allocView(doc, 'Home'), { sort: 'date', rule: { all: true, include: [label('Home'), label('Work')], exclude: [], words: [], order: [] } })
  })
  assert.deepEqual(patch, {
    v6: {
      title: 'Home',
      kind: 'normal',
      sort: 'date',
      '!label home': ['in', 'i0000000', ''],
      '!label work': ['in', 'i0000001', ''],
      all: true,
      pos: 'i00000027g'
    }
  })
})
test('a deleted view is marked as a spark is, and comes back whole', () => {
  const state = start()
  const old = own(read(state))
  const at = { time: 10, by: 'a' }
  const patch = changed(state, (doc) => (doc.views = doc.views.filter(({ kind }) => kind === 'all')))
  const fields: Record<string, Field> = {
    title: { value: 'Work', at, gone: at },
    '!label work': { value: ['in', 'i0000000', ''], at, gone: at },
    strict: { value: true, at, gone: at },
    all: { value: false, at, gone: at }
  }
  assert.deepEqual(patch, new Map([['v3', entityOf(fields)]]))
  assert.equal(normalViews(read(state).views).length, 0)
  assert.deepEqual(
    change(state, (doc) => void doc.views.push(old), { time: 30 }),
    { v3: { all: false, 'is a': true } }
  )
})
test('a view back with another title says that it is back too', () => {
  const state = start()
  const old = own(read(state))
  change(state, (doc) => (doc.views = doc.views.filter(({ kind }) => kind === 'all')))
  assert.deepEqual(
    change(state, (doc) => void doc.views.push({ ...old, title: label('Mine') })),
    { v3: { title: 'Mine', all: false, 'is a': true } }
  )
})
test('a change to a view somebody else kept alive says so', () => {
  const [a, b] = [start(), start()]
  changed(
    b,
    (doc) => {
      filter(doc, { words: ['rome'] })
    },
    { time: 12, by: 'b' }
  )
  changed(a, (doc) => (doc.views = doc.views.filter(({ kind }) => kind === 'all')))
  assert.deepEqual(
    change(merged(a, b), (doc) => (own(doc).sort = 'date')),
    { v3: { sort: 'date', 'is a': true } }
  )
})
test('a doc without All deletes no All, and one where it has another id has the same one', () => {
  const [state, doc] = [start(), first()]
  assert.deepEqual(write(state, { ...doc, views: normalViews(doc.views) }, { at: { time: 20, by: 'a' } }), new Map())
  const views = doc.views.map((view) => (view.kind === 'all' ? { ...view, id: ViewId.parse(9) } : view))
  assert.deepEqual(write(state, { ...doc, views }, { at: { time: 20, by: 'a' } }), new Map())
})
test('a deleted view with the id that a missing All would get is new when it comes back', () => {
  const at = { time: 10, by: 'a' }
  const state: State = new Map([['v3', entityOf({ title: { value: 'Work', at, gone: at } })]])
  const patch = valuesOf(write(state, first(), { at: { time: 20, by: 'a' } }))
  assert.deepEqual([patch['v3']?.['kind'], patch['v3']?.['sort'], patch['v3']?.['is a']], ['normal', 'name', true])
})
test('chips: in, out and texts, each with a place', () => {
  const state = start()
  const [work, home, news] = [label('Work'), label('Home'), label('News')]
  assert.deepEqual(
    change(state, (doc) => {
      filter(doc, { exclude: [home], words: ['Rome'] })
    }),
    { v3: { '!label home': ['out', 'i00000017g0', ''], '!text rome': ['text', 'i00000017g1', 'Rome'] } }
  )
  // from out to in, and a text spelled differently: the places stay
  assert.deepEqual(
    change(state, (doc) => {
      filter(doc, { include: [work, home], exclude: [], words: ['ROME'] })
    }),
    { v3: { '!label home': ['in', 'i00000017g0', ''], '!text rome': ['text', 'i00000017g1', 'ROME'] } }
  )
  assert.deepEqual(
    change(state, (doc) => {
      filter(doc, { include: [work] })
    }),
    { v3: { '!label home': null } }
  )
  assert.deepEqual(
    change(state, (doc) => {
      filter(doc, { include: [work, news], order: ['label work', 'label news', 'text rome'] })
    })['v3'],
    { '!label news': ['in', 'i0000000lfj', ''] }
  )
})
test('chips in another order: only the one that moved gets a new place', () => {
  const state = start()
  change(state, (doc) => {
    filter(doc, { include: [label('Work'), label('Home')], words: ['rome'] })
  })
  assert.deepEqual(
    change(
      state,
      (doc) => {
        filter(doc, { order: ['text rome', 'label work', 'label home'] })
      },
      { time: 30 }
    ),
    { v3: { '!text rome': ['text', 'hzzzzzzzy5', 'rome'] } }
  )
})
test("a chip under a label's old name moves to its new one with the next change", () => {
  const state = start()
  change(state, (doc) => void renameLabel(doc, 'Work', 'Job'), { renames: [['Work', 'Job']] })
  assert.deepEqual(
    change(state, (doc) => {
      filter(doc, { words: ['rome'] })
    }),
    { v3: { '!label work': null, '!label job': ['in', 'i0000000', ''], '!text rome': ['text', 'i0000001', 'rome'] } }
  )
})
test('what only a newer version knows of a view stays', () => {
  const [state, at] = [start(), { time: 15, by: 'new' }]
  const extra: Record<string, Field> = {
    kind: { value: 'board', at },
    sort: { value: 'visits', at },
    '!site rome.example': { value: ['site', 'i0000009', 'rome.example'], at },
    zones: { value: ['in', 'x'], at }
  }
  for (const [prop, field] of Object.entries(extra)) state.get('v3')?.set(prop, field)
  changed(state, (doc) => {
    own(doc).title = label('Mine')
    filter(doc, { words: ['rome'] })
  })
  for (const [prop, field] of Object.entries(extra)) assert.deepEqual(fieldOf(state, 'v3', prop), field)
  assert.deepEqual(
    change(state, (doc) => (own(doc).sort = 'date'), { time: 30 }),
    { v3: { sort: 'date' } }
  )
})
const matchAll = (): State => {
  const doc = first()
  filter(doc, { all: true, include: [label('Work'), label('Home')] })
  return start(doc)
}
const include =
  (...names: string[]) =>
  (doc: Doc): void => {
    filter(doc, { include: names.map(label) })
  }
test('Match all with its last chip taken out: said again, so it stays', () => {
  const state = matchAll()
  assert.deepEqual(change(state, include('Work')), { v3: { '!label home': null } })
  assert.deepEqual(change(state, include(), { time: 30 }), { v3: { '!label work': null, all: true } })
  assert.equal(own(read(state)).rule.all, true)
  assert.deepEqual(look(state), {})
})
test('Match any with its last chip taken out: nothing to say', () => {
  assert.deepEqual(change(start(), include()), { v3: { '!label work': null } })
})
// Each of two clients took one chip out: nobody wanted Match all without any.
const emptied = (): State => {
  const [a, b] = [matchAll(), matchAll()]
  change(a, include('Work'), { time: 20 })
  change(b, include('Home'), { time: 21, by: 'b' })
  return merged(a, b)
}
test('two clients take out the last chips of Match all: it asks for any, which is written with the next chip', () => {
  const state = emptied()
  assert.equal(own(read(state)).rule.all, false)
  assert.deepEqual(look(state), {})
  assert.deepEqual(change(state, include('News'), { time: 30 })['v3'], { '!label news': ['in', 'i0000000', ''], all: false })
})
test('one client empties Match all, another one takes a chip out later: it stays', () => {
  const [a, b] = [matchAll(), matchAll()]
  change(a, include(), { time: 20 })
  change(b, include('Work'), { time: 21, by: 'b' })
  const { all, include: left } = own(read(merged(a, b))).rule
  assert.deepEqual([all, left], [true, []])
})
test('Match all emptied and filled again is as new: what two clients take out of that counts as before', () => {
  const state = matchAll()
  change(state, include(), { time: 20 })
  assert.deepEqual(Object.keys(change(state, include('Work', 'Home'), { time: 30 })['v3'] ?? {}).toSorted(), ['!label home', '!label work', 'all'])
  const other = structuredClone(state)
  change(state, include('Work'), { time: 40 })
  change(other, include('Home'), { time: 41, by: 'b' })
  assert.equal(own(read(merged(state, other))).rule.all, false)
})
test('Match all chosen again after that counts', () => {
  assert.deepEqual(
    change(
      emptied(),
      (doc) => {
        filter(doc, { all: true })
      },
      { time: 30 }
    ),
    { v3: { all: true } }
  )
})
test('strict on and off', () => {
  const doc = first()
  own(doc).rule = { all: true, include: [label('Work'), label('Home')], exclude: [], words: [], order: [] }
  const state = start(doc)
  assert.equal(state.get('v3')?.has('strict'), false)
  assert.deepEqual(
    change(state, (doc) => {
      filter(doc, { strict: true })
    }),
    { v3: { strict: true } }
  )
  assert.deepEqual(
    change(state, (doc) => {
      const { strict: _, ...rule } = own(doc).rule
      own(doc).rule = rule
    }),
    { v3: { strict: false } }
  )
})
test('a filter from before strict: looking at it writes nothing', () => {
  const state = start()
  state.get('v3')?.delete('strict')
  assert.deepEqual(look(state), {})
})

// ---- settings ----

test('only the setting that changed is written', () => {
  assert.deepEqual(
    change(start(), (doc) => (doc.prefs.columns = 7)),
    { p: { columns: 7 } }
  )
})
test('a setting not there yet is written, one that is off too', () => {
  const state = start()
  state.get('p')?.delete('showIcons')
  assert.deepEqual(look(state), { p: { showIcons: false } })
})
test('a setting only a newer version knows stays until it is changed here', () => {
  const [state, at] = [start(), { time: 15, by: 'new' }]
  state.get('p')?.set('theme', { value: 'sepia', at }).set('brandNew', { value: 7, at })
  assert.deepEqual(look(state), {})
  assert.deepEqual(
    change(state, (doc) => (doc.prefs.theme = 'dark')),
    { p: { theme: 'dark' } }
  )
})

// ---- places ----

test('only what moved gets a new place', () => {
  const state = start()
  assert.deepEqual(
    change(state, (doc) => doc.sparks.unshift(...doc.sparks.splice(2, 1))),
    { s2: { pos: 'hzzzzzzz7g' } }
  )
  assert.equal(titles(read(state)), 'three one two')
  assert.deepEqual(
    change(state, (doc) => doc.views.reverse()),
    { v3: { pos: 'hzzzzzzzy5' } }
  )
  assert.deepEqual(
    change(state, (doc) => doc.labels.reverse()),
    { lhome: { pos: 'hzzzzzzzou' } }
  )
})
test('two at the same place are in order: nothing to write', () => {
  const state = start()
  state.get('s1')?.set('pos', { value: 'i0000000', at: { time: 10, by: 'a' } })
  assert.deepEqual(look(state), {})
})
test('one without a place gets one', () => {
  const state = start()
  state.get('s2')?.delete('pos')
  assert.deepEqual(look(state), { s2: { pos: 'i0000002eb' } })
})
test("a view's own order is written once it isn't All's", () => {
  const doc = first()
  add(doc, 'four', 'Work')
  const state = start(doc)
  const order =
    (...names: string[]) =>
    (doc: Doc) =>
      (own(doc).order = names.map((name) => one(doc, name).id))
  assert.deepEqual(change(state, order('four', 'one', 'two')), { v3: { '@3': 'i0000000', '@0': 'i0000001', '@1': 'i0000002' } })
  assert.deepEqual(change(state, order('one', 'two', 'four')), { v3: { '@3': 'i0000003y5' } })
})
test("a spark new in a view that has its own order: at its end, as everybody's read puts it", () => {
  const state = start()
  change(state, (doc) => own(doc).order.reverse())
  assert.deepEqual(
    change(state, (doc) => void add(doc, 'four', 'Work')),
    { s3: { title: 'four', url: 'https://four.example/', '#work': true, pos: 'i0000003y5' } }
  )
})

// ---- heal ----

test('nothing missing: the same doc', () => {
  const [state, doc] = [start(), first()]
  assert.equal(heal(state, doc, new Set()), doc)
})
test('missing sparks come back, behind the others and in the views', () => {
  const [state, doc] = [start(), first()]
  doc.sparks = doc.sparks.slice(1)
  canonicalize(doc)
  const before = structuredClone(doc)
  const healed = heal(state, doc, new Set(['v0', 's2']))
  assert.equal(titles(healed), 'two three one')
  assert.deepEqual(own(healed).order, [1, 0])
  assert.deepEqual(doc, before)
})
test('missing views come back', () => {
  const [state, doc] = [start(), first()]
  doc.views = doc.views.slice(0, 1)
  assert.deepEqual(
    heal(state, doc, new Set(['s3'])).views.map((view) => view.title),
    ['All', 'Work']
  )
})
test('what was deleted here stays away', () => {
  const [state, doc] = [start(), first()]
  drop(doc, 'one')
  doc.views = doc.views.slice(0, 1)
  assert.equal(heal(state, doc, new Set(['s0', 'v3'])), doc)
})
test('only what was deleted here stays away', () => {
  const healed = heal(start(), emptyDoc(), new Set(['s0', 'v3']))
  assert.equal(titles(healed), 'two three')
  assert.equal(normalViews(healed.views).length, 0)
})
