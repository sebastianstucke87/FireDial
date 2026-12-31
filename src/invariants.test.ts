// What must hold whatever is done in which order: random steps on views, filters and labels, each
// checked against the chips as one reads them, not against the code that shows the sparks.
// FIREDIAL_RUNS=5000 looks for longer, FIREDIAL_FROM=880 FIREDIAL_RUNS=881 repeats one that failed.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { exportParts, parseBackup } from './backup.ts'
import { openedFilter, savedFilter } from './dialogs.ts'
import { applySide, diff } from './history.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  canonicalize,
  deleteLabels,
  deleteView,
  emptyDoc,
  includeLabels,
  joinLabels,
  joinViews,
  keepingLabels,
  knownLabels,
  LabelName,
  LimitError,
  membersOf,
  moveInView,
  normalViews,
  onceEach,
  removeFrom,
  removeLabels,
  renameLabel,
  renameView,
  filterFor,
  sameLabel,
  SparkUrl,
  ThumbId,
  toLabel
} from './model.ts'
import type { Doc, Filter, Spark, View } from './model.ts'
import { docItems, parseDoc } from './store.ts'
import { rebase } from './rebase.ts'

const RUNS = Number(process.env['FIREDIAL_RUNS'] ?? 40)
const FROM = Number(process.env['FIREDIAL_FROM'] ?? 0)
const STEPS = 14

// Few names, so that they meet often; two of them the same but for their case.
const NAMES = ['Work', 'Home', 'Trip', 'Rome', 'news', 'WORK', 'Bus'].map((name) => LabelName.parse(name))
const WORDS = ['news', 'shop', 'rome']

// A seeded random number from 0 to 1 (mulberry32): the same runs every time.
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

interface Dice {
  one: <T>(from: readonly T[]) => T
  some: <T>(from: readonly T[], share: number) => T[]
  chance: (share: number) => boolean
}

function dice(seed: number): Dice {
  const next = random(seed)
  return {
    one: (from) => from[Math.floor(next() * from.length)] ?? assert.fail('nothing to pick from'),
    some: (from, share) => from.filter(() => next() < share),
    chance: (share) => next() < share
  }
}

const low = (names: readonly string[]): string[] => names.map((name) => name.toLowerCase())
const once = <T>(items: readonly T[]): T[] => [...new Set(items)]
const ids = (sparks: readonly { id: number }[]): number[] => sparks.map(({ id }) => id).sort((a, b) => a - b)

// The chips, read as they stand there.
function says(rule: Filter, spark: Spark): boolean {
  const [labels, text] = [low(spark.labels), [spark.title, spark.url, ...spark.labels].join('\n').toLowerCase()]
  const wanted = [...low(rule.include).map((name) => labels.includes(name)), ...low(rule.words).map((word) => text.includes(word))]
  return (rule.all ? !wanted.includes(false) : wanted.includes(true)) && !low(rule.exclude).some((name) => labels.includes(name))
}

function holds(doc: Doc): void {
  assert.equal(once(doc.views.map((view) => view.id)).length, doc.views.length, 'a view once')
  for (const view of normalViews(doc.views)) {
    const { rule, title } = view
    const isLoose = !rule.strict
    assert.ok(!isLoose || rule.all, `${title}: only one that needs all can be from before`)
    const expected = doc.sparks.filter((spark) => says(rule, spark) || (isLoose && low(spark.labels).includes(title.toLowerCase())))
    assert.deepEqual(ids(membersOf(doc, view)), ids(expected), `${title} shows what its chips say`)
    const [include, exclude, words] = [low(rule.include), low(rule.exclude), low(rule.words)]
    for (const list of [include, exclude, words]) assert.equal(once(list).length, list.length, `${title}: a chip once`)
    assert.ok(!include.some((name) => exclude.includes(name)), `${title}: nothing asked for and left out`)
    const chips = [...[...include, ...exclude].map((name) => `label ${name}`), ...words.map((word) => `text ${word}`)]
    if (rule.order.length) assert.deepEqual([...rule.order].sort(), [...chips].sort(), `${title}: the order names the chips`)
    assert.deepEqual(savedFilter(rule, openedFilter(rule)), rule, `${title}: Edit view saves what it opened`)
  }
  const again = structuredClone(doc)
  canonicalize(again)
  assert.deepEqual(again, doc, 'nothing left to put right')
  assert.deepEqual(parseDoc(structuredClone(docItems(doc))), doc, 'stored and read')
  const restored = parseBackup(JSON.parse(exportParts(doc, new Map()).join('')))
  assert.deepEqual(
    restored.views.map(({ title, rule }) => [title, rule]),
    doc.views.map(({ title, rule }) => [title, rule]),
    'in a backup and out of it'
  )
}

const ruleIn = ({ one, some, chance }: Dice, names: readonly LabelName[]): Filter => {
  const include = onceEach(some(names, 0.3))
  const exclude = onceEach(some(names, 0.12)).filter((name) => !low(include).includes(name.toLowerCase()))
  const words = some(WORDS, 0.2)
  const order = chance(0.5) ? [] : [...words.map((word) => `text ${word}`), ...include.map((name) => `label ${name.toLowerCase()}`)]
  return { all: one([true, false]), include, exclude, words, order }
}

type Step = (doc: Doc, dice: Dice) => string | undefined // what it did, undefined when there was nothing to do

const pick = (doc: Doc, { one }: Dice): View | undefined => (normalViews(doc.views).length ? one(normalViews(doc.views)) : undefined)
const titles = (doc: Doc): string[] => normalViews(doc.views).map((view) => view.title)
const labelsOf = (doc: Doc): string[][] => doc.sparks.map((spark) => low(spark.labels))
const isIn = (names: readonly string[], name: string): boolean => low(names).includes(name.toLowerCase())

// As the page does it. No label goes but those meant to.
function act<Result>(doc: Doc, gone: readonly string[], edit: () => Result): Result {
  const before = knownLabels(doc)
  const result = keepingLabels(doc, gone, edit)
  for (const name of before) assert.ok(isIn(gone, name) || isIn(knownLabels(doc), name), `the label ${name} is still there`)
  return result
}

// Labels become one: that's all that changes on sparks and chips, and no view goes.
function becomeOne(doc: Doc, from: readonly LabelName[], to: LabelName, edit: () => unknown): void {
  const one = (names: readonly string[]): string[] => once(low(names).map((name) => (isIn(from, name) ? to.toLowerCase() : name)))
  const labels = labelsOf(doc).map(one)
  const before = structuredClone(normalViews(doc.views))
  act(doc, from, edit)
  assert.deepEqual(labelsOf(doc), labels)
  const now = normalViews(doc.views)
  assert.deepEqual(
    now.map((view) => view.id),
    before.map((view) => view.id),
    'every view stays'
  )
  now.forEach(({ title, rule }, at) => {
    const old = before[at]?.rule ?? assert.fail()
    assert.deepEqual([rule.all, low(rule.include), rule.words], [old.all, one(old.include), old.words], title)
    assert.deepEqual(
      low(rule.exclude),
      one(old.exclude).filter((name) => !isIn(rule.include, name)),
      title
    )
  })
}

const STEP: Record<string, Step> = {
  'new view': (doc, { one }) => {
    const [name, before] = [one(NAMES), titles(doc)]
    const view = act(doc, [], () => allocView(doc, name))
    assert.ok(sameLabel(view.title, name))
    assert.deepEqual([view.rule.all, view.rule.include, view.rule.words], [false, [view.title], []], 'its label is its filter')
    assert.deepEqual(titles(doc), [...before, view.title])
    return view.title
  },
  'view with a filter': (doc, throws) => {
    const rule = ruleIn(throws, NAMES)
    const view = act(doc, [], () => {
      const made = allocView(doc, throws.one(NAMES))
      made.rule = filterFor(made.title, rule)
      return made
    })
    if (!rule.all) assert.equal(view.rule.include[0], view.title, 'its label is one of its chips')
    for (const name of rule.include) assert.ok(isIn(view.rule.include, name))
    return JSON.stringify(rule)
  },
  add: (doc, throws) => {
    const view = pick(doc, throws)
    const sparks = throws.some(doc.sparks, 0.3)
    if (!view || !sparks.length) return undefined
    const before = ids(membersOf(doc, view))
    act(doc, [], () => addTo(sparks, view))
    const now = ids(membersOf(doc, view))
    for (const spark of sparks) assert.ok(isIn(spark.labels, view.title))
    assert.ok(!view.rule.strict || !isIn(view.rule.exclude, view.title))
    const asksForAny = !view.rule.all || view.rule.include.length + view.rule.words.length === 0
    if (asksForAny)
      for (const { id, labels } of sparks) assert.ok(now.includes(id) || view.rule.exclude.some((name) => isIn(labels, name)), 'shown, unless left out')
    if (!view.rule.exclude.length) for (const id of before) assert.ok(now.includes(id))
    return `${sparks.length} to ${view.title}`
  },
  'take out': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const sparks = throws.some(membersOf(doc, view), 0.5)
    const { stillShown } = act(doc, [], () => removeFrom(view, sparks))
    assert.equal(stillShown, membersOf(doc, view).filter((spark) => sparks.includes(spark)).length)
    return `${sparks.length} from ${view.title}`
  },
  'edit labels': (doc, { some }) => {
    const [sparks, added, removed] = [some(doc.sparks, 0.4), some(NAMES, 0.2), some(NAMES, 0.2)]
    act(doc, [], () => {
      removeLabels(sparks, removed)
      addLabels(sparks, added)
    })
    for (const { labels } of sparks) for (const name of added) assert.ok(isIn(labels, name))
    return `+${added.join()} -${removed.join()}`
  },
  'edit view': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const { strict: _, ...opened } = openedFilter(view.rule)
    const rule = ruleIn(throws, NAMES)
    const picked = throws.chance(0.5)
      ? rule
      : { ...opened, all: throws.chance(0.2) ? !opened.all : opened.all, include: throws.some(opened.include, 0.7), words: rule.words }
    const { all, include, exclude, words } = filterFor(LabelName.parse('-'), { ...picked, all: true }) // each once
    act(doc, [], () => {
      view.rule = savedFilter(view.rule, { all: picked.all && all, include, exclude, words, order: picked.order })
    })
    return `${view.title} ${JSON.stringify(picked)}`
  },
  include: (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const names = throws.some(NAMES, 0.3)
    const before = ids(membersOf(doc, view))
    act(doc, [], () => {
      includeLabels(view, names)
    })
    const now = ids(membersOf(doc, view))
    for (const id of before) assert.ok(now.includes(id), 'only more sparks')
    if (!view.rule.all) for (const name of names) assert.ok(low(view.rule.include).includes(name.toLowerCase()))
    return `${names.join()} in ${view.title}`
  },
  'rename view': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const [from, to, before] = [view.title, throws.one(NAMES), structuredClone(view.rule)]
    const others = normalViews(doc.views).filter((each) => each !== view)
    const wanted = others.map((each) => each.title)
    const rename = (): void => {
      renameView(doc, view, to)
    }
    if (others.some((each) => sameLabel(each.title, from)) && !sameLabel(from, to)) {
      const [labels, shown] = [labelsOf(doc), ids(membersOf(doc, view))]
      act(doc, [], rename)
      assert.deepEqual(labelsOf(doc), labels, 'the label is the other one too')
      if (before.strict && !view.rule.exclude.length) for (const id of shown) assert.ok(ids(membersOf(doc, view)).includes(id))
    } else becomeOne(doc, [from], to, rename)
    assert.ok(sameLabel(view.title, to))
    assert.deepEqual(
      others.map((each) => each.title),
      wanted,
      'the others keep their names'
    )
    return `${from} to ${to}`
  },
  'rename label': (doc, { one }) => {
    const known = knownLabels(doc)
    if (!known.length) return undefined
    const [from, to] = [one(known), one(NAMES)]
    const wanted = low(titles(doc).map((title) => (sameLabel(title, from) ? to : title)))
    becomeOne(doc, [from], to, () => renameLabel(doc, from, to))
    assert.deepEqual(low(titles(doc)), wanted, 'the views called so follow')
    return `${from} to ${to}`
  },
  'merge labels': (doc, { one, some }) => {
    const known = knownLabels(doc)
    if (known.length < 2) return undefined
    const first = one(known)
    const others = some(
      known.filter((name) => name !== first),
      0.4
    )
    const before = titles(doc)
    becomeOne(doc, others, first, () => {
      joinLabels(doc, others, first)
    })
    assert.deepEqual(titles(doc), before)
    for (const name of others) assert.ok(!isIn(knownLabels(doc), name), `${name} is gone`)
    return `${others.join()} into ${first}`
  },
  'merge views': (doc, { one, some }) => {
    const all = normalViews(doc.views)
    if (all.length < 2) return undefined
    const first = one(all)
    const others = some(
      all.filter((view) => view !== first),
      0.6
    )
    const before = structuredClone(doc)
    const views = [first, ...others]
    const rules = structuredClone(views.map((view) => view.rule))
    const shown = ids(doc.sparks.filter((spark) => views.some((view) => membersOf(doc, view).includes(spark))))
    let dropped = 0
    try {
      dropped = act(doc, [], () => joinViews(doc, views))
    } catch (error) {
      if (!(error instanceof LimitError)) throw error
      assert.ok(rules.some((rule) => rule.all))
      assert.deepEqual(doc, before, 'refused, nothing has changed')
      return 'refused'
    }
    assert.deepEqual([doc.sparks, first.title], [before.sparks, before.views.find((view) => view.id === first.id)?.title], 'no spark changes')
    assert.deepEqual(
      doc.views.map((view) => view.id),
      before.views.map((view) => view.id).filter((id) => !others.some((view) => view.id === id))
    )
    const now = ids(membersOf(doc, first))
    for (const id of shown) assert.ok(now.includes(id), 'no spark drops out')
    if (!dropped) assert.deepEqual(now, shown, 'and none comes in')
    if (rules.every((rule) => !rule.all))
      for (const rule of rules) {
        for (const name of rule.include) assert.ok(isIn(first.rule.include, name), `${name} is still asked for`)
        for (const word of rule.words) assert.ok(isIn(first.rule.words, word), `${word} is still asked for`)
      }
    return views.map((view) => view.title).join(' and ')
  },
  'delete label': (doc, { one }) => {
    const known = knownLabels(doc)
    if (!known.length) return undefined
    const [name, count, before] = [one(known), doc.sparks.length, titles(doc)]
    act(doc, [name], () => {
      deleteLabels(doc, [name])
    })
    assert.equal(doc.sparks.length, count)
    assert.deepEqual(titles(doc), before, 'the views stay')
    assert.ok(!isIn(knownLabels(doc), name), 'the label is gone')
    return name
  },
  'delete view': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const withSparks = throws.chance(0.2) && membersOf(doc, view).length < doc.sparks.length // a backup needs one
    const left = doc.sparks.filter((spark) => !withSparks || !membersOf(doc, view).includes(spark))
    const others = doc.views.filter((each) => each !== view)
    act(doc, [], () => {
      deleteView(doc, view, withSparks)
    })
    assert.deepEqual(ids(doc.sparks), ids(left))
    assert.deepEqual(doc.views, others)
    return `${view.title}${withSparks ? ' and its sparks' : ''}`
  },
  sort: (doc, throws) => {
    const view = pick(doc, throws)
    const members = view ? membersOf(doc, view) : []
    if (!view || members.length < 2) return undefined
    const moved = throws.some(members, 0.4).map((spark) => spark.id)
    moveInView(doc, view, moved, throws.one(members).id, throws.chance(0.5))
    assert.deepEqual(ids(membersOf(doc, view)), ids(members), 'only the order')
    return view.title
  }
}

function start(throws: Dice): Doc {
  const doc = emptyDoc()
  for (let count = 0; count < 12; count++)
    allocSpark(doc, {
      title: toLabel(`Spark ${count} ${throws.one(['', '', ...WORDS])}`),
      url: SparkUrl.parse(`https://x${count}.example/`),
      thumb: null,
      labels: once(low(throws.some(NAMES, 0.25))).map((name) => LabelName.parse(name))
    })
  // Views from before: without their own label in the filter.
  for (const title of ['Work', 'Home'])
    if (throws.chance(0.6)) {
      const view = allocView(doc, title)
      const rule = ruleIn(throws, NAMES)
      const before = structuredClone({ ...view, rule })
      view.rule = rule
      const shown = ids(membersOf(doc, before))
      canonicalize(doc)
      const isLeftOut = low(rule.exclude).includes(title.toLowerCase())
      if (!isLeftOut && !rule.exclude.length) assert.deepEqual(ids(membersOf(doc, view)), shown, 'an update changes nothing')
    }
  canonicalize(doc)
  return doc
}

test('whatever is done in which order: every view shows what its chips say, and nothing is lost', () => {
  const done = new Set<string>()
  for (let run = FROM; run < RUNS; run++) {
    const throws = dice(run)
    const doc = start(throws)
    const said: string[] = [`run ${run}`]
    try {
      holds(doc)
      for (let step = 0; step < STEPS; step++) {
        const [name, act] = throws.one(Object.entries(STEP))
        said.push(name)
        const before = structuredClone(doc)
        const what = act(doc, throws)
        if (what === undefined) continue
        said.push(`  ${what}`)
        done.add(name)
        canonicalize(doc)
        holds(doc)
        const change = diff(before, doc, null, null)
        if (!change) continue
        const back = structuredClone(doc)
        applySide(back, change.before)
        assert.deepEqual([back.views, back.sparks, back.labels], [before.views, before.sparks, before.labels], 'undo')
        applySide(back, change.after)
        assert.deepEqual([back.views, back.sparks, back.labels], [doc.views, doc.sparks, doc.labels], 'redo')
      }
    } catch (error) {
      if (error instanceof Error) error.message = `${said.join('\n')}\n${error.message}`
      throw error
    }
  }
  assert.deepEqual([...done].sort(), Object.keys(STEP).sort(), 'every step was taken')
}, 20_000) // 2 to 5 s alone, longer beside other work

// Each side's own names: a label may get another spelling, but no other meaning.
const isGoneIn = (doc: Doc, base: Doc): string[] => low(knownLabels(base)).filter((name) => !isIn(knownLabels(doc), name))

// What came on either side is in, what went on either side is out.
function bothOf(base: readonly string[], here: readonly string[], there: readonly string[]): string[] {
  const [old, own, other] = [low(base), low(here), low(there)]
  return once([...own, ...other])
    .filter((name) => (old.includes(name) ? own.includes(name) && other.includes(name) : true))
    .sort()
}

// The value of the side that changed it, this browser's where both did.
const oneOf = <T>(base: T, here: T, there: T): T => (here === base ? there : here)

const EDIT_SPARK: Step = (doc, { one, chance }) => {
  if (!doc.sparks.length) return undefined
  const spark = one(doc.sparks)
  if (chance(0.5)) spark.title = toLabel(`Named ${one(NAMES)}`)
  if (chance(0.3)) spark.url = SparkUrl.parse(`https://${one(WORDS)}.example/`)
  if (chance(0.3)) spark.thumb = ThumbId.parse(one(WORDS))
  return spark.title
}

test('whatever two browsers change before they sync: each has the changes of both', () => {
  let [plain, renamed] = [0, 0]
  for (let run = FROM; run < 5 * RUNS; run++) {
    const throws = dice(run)
    const base = start(throws)
    const said: string[] = [`run ${run}`]
    const change = (who: string): Doc => {
      const doc = structuredClone(base)
      for (let step = 0; step < 4; step++) {
        const [name, act] = throws.one([...Object.entries(STEP), ['edit spark', EDIT_SPARK] as const])
        said.push(`${who}: ${name} ${act(doc, throws) ?? '-'}`)
        canonicalize(doc)
      }
      return doc
    }
    const [there, here] = [change('there'), change('here')]
    try {
      const doc = rebase(base, here, there)
      holds(doc)
      assert.deepEqual(rebase(there, there, doc), doc, 'the other browser has the same then')
      const gone = [here, there].flatMap((each) => isGoneIn(each, base))
      for (const name of isGoneIn(here, base)) assert.ok(!isIn(knownLabels(doc), name), `${name} is gone`)
      if (gone.length) renamed += 1
      else plain += 1
      for (const old of base.sparks) {
        const [own, other, spark] = [here, there, doc].map((each) => each.sparks.find(({ id }) => id === old.id))
        if (!own || !other) continue
        assert.ok(spark)
        for (const key of ['title', 'url', 'thumb'] as const) assert.equal(spark[key], oneOf(old[key], own[key], other[key]), `${old.title}: ${key}`)
        if (!gone.length) assert.deepEqual(low(spark.labels).sort(), bothOf(old.labels, own.labels, other.labels), `${old.title}: labels`)
      }
      for (const old of normalViews(base.views)) {
        const [own, other, view] = [here, there, doc].map((each) => each.views.find(({ id }) => id === old.id))
        if (!own || !other) continue
        assert.ok(view)
        assert.equal(view.title, oneOf(old.title, own.title, other.title))
        assert.equal(view.sort, oneOf(old.sort, own.sort, other.sort), `${old.title}: sort`)
        const rules = [old, own, other].map(({ rule }) => rule)
        if (gone.length || rules.some((rule) => !rule.strict)) continue
        const lists = (key: 'include' | 'exclude' | 'words'): string[] => bothOf(old.rule[key], own.rule[key], other.rule[key])
        const both = lists('include').filter((name) => lists('exclude').includes(name))
        assert.deepEqual(
          low(view.rule.include).sort(),
          lists('include').filter((name) => !both.includes(name) || isIn(own.rule.include, name))
        )
        assert.deepEqual(
          low(view.rule.exclude).sort(),
          lists('exclude').filter((name) => !both.includes(name) || isIn(own.rule.exclude, name))
        )
        assert.deepEqual(low(view.rule.words).sort(), lists('words'))
        if (view.rule.include.length + view.rule.words.length) assert.equal(view.rule.all, oneOf(old.rule.all, own.rule.all, other.rule.all))
      }
    } catch (error) {
      if (error instanceof Error) error.message = `${said.join('\n')}\n${error.message}`
      throw error
    }
  }
  assert.ok(plain && renamed, 'with and without labels renamed or deleted')
}, 20_000)
