// What must hold whatever is done in which order: random steps on views, filters and labels, each
// checked against the chips as one reads them, not against the code that shows the sparks.
// FIREDIAL_RUNS=5000 looks for longer, FIREDIAL_FROM=880 FIREDIAL_RUNS=881 repeats one that failed.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { exportParts, parseBackup } from './backup.ts'
import { openedRule, savedRule } from './dialogs.ts'
import { applySide, diff } from './history.ts'
import {
  addLabels,
  addTo,
  allocSpark,
  allocView,
  canonicalize,
  deleteLabels,
  deleteView,
  droppedFilters,
  emptyDoc,
  includeLabels,
  joinLabels,
  keepLabels,
  knownLabels,
  LabelName,
  membersOf,
  moveInView,
  normalViews,
  onceEach,
  removeFrom,
  removeLabels,
  renameLabel,
  renameView,
  ruleFor,
  SparkUrl,
  toLabel,
  viewTitled
} from './model.ts'
import type { Doc, Rule, Spark, View } from './model.ts'
import { docItems, parseDoc } from './store.ts'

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
const idsIn = (doc: Doc, title: string): number[] => ids(membersOf(doc, viewTitled(doc.views, title) ?? assert.fail(`no view ${title}`)))

// The chips, read as they stand there.
function says(rule: Rule, spark: Spark): boolean {
  const [labels, text] = [low(spark.labels), [spark.title, spark.url, ...spark.labels].join('\n').toLowerCase()]
  const wanted = [...low(rule.include).map((name) => labels.includes(name)), ...low(rule.words).map((word) => text.includes(word))]
  return (rule.all ? !wanted.includes(false) : wanted.includes(true)) && !low(rule.exclude).some((name) => labels.includes(name))
}

function holds(doc: Doc): void {
  const titles = low(normalViews(doc.views).map((view) => view.title))
  assert.equal(once(titles).length, titles.length, 'a title once')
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
    assert.deepEqual(savedRule(rule, openedRule(rule)), rule, `${title}: Edit view saves what it opened`)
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

const ruleIn = ({ one, some, chance }: Dice, names: readonly LabelName[]): Rule => {
  const include = onceEach(some(names, 0.3))
  const exclude = onceEach(some(names, 0.12)).filter((name) => !low(include).includes(name.toLowerCase()))
  const words = some(WORDS, 0.2)
  const order = chance(0.5) ? [] : [...words.map((word) => `text ${word}`), ...include.map((name) => `label ${name.toLowerCase()}`)]
  return { all: one([true, false]), include, exclude, words, order }
}

// Every spark there could be: what a view will show later.
function everySpark(names: readonly string[]): Spark[] {
  const keys = once(low(names))
  return Array.from({ length: 2 ** keys.length }, (_, mix) => mix).flatMap((mix) =>
    ['', ...WORDS].map((word) => ({
      ...allocSpark(emptyDoc(), { title: toLabel(`t ${word}`), url: SparkUrl.parse('https://x.example/'), thumb: null }),
      labels: keys.filter((_name, bit) => mix & (1 << bit)).map((name) => LabelName.parse(name))
    }))
  )
}

type Step = (doc: Doc, dice: Dice) => string | undefined // what it did, undefined when there was nothing to do

const pick = (doc: Doc, { one }: Dice): View | undefined => (normalViews(doc.views).length ? one(normalViews(doc.views)) : undefined)
const free = (doc: Doc): LabelName[] => NAMES.filter((name) => !viewTitled(doc.views, name))

// Labels, and with them their views, become one.
function becomeOne(doc: Doc, from: readonly LabelName[], to: LabelName, act: () => unknown): void {
  const isOne = (name: string): boolean => low([...from, to]).includes(name.toLowerCase())
  const renamed = (names: readonly string[]): string[] => once(low(names).map((name) => (isOne(name) ? to.toLowerCase() : name)))
  const joined = normalViews(doc.views)
    .filter((view) => isOne(view.title))
    .map((view) => structuredClone(view))
  const others = normalViews(doc.views).filter((view) => !isOne(view.title))
  const wereIn = new Map(others.map((view) => [view.title, idsIn(doc, view.title)]))
  const shown = ids(doc.sparks.filter((spark) => joined.some((view) => membersOf(doc, view).includes(spark))))
  const [count, dropped] = [doc.sparks.length, droppedFilters(doc, from, to)]
  act()
  assert.equal(doc.sparks.length, count, 'no spark is lost')
  // Another view can only show more or less where its filter names one of the labels, or a text finds it.
  for (const view of others)
    if (!view.rule.words.length && !low([...view.rule.include, ...view.rule.exclude]).some(isOne))
      assert.deepEqual(idsIn(doc, view.title), wereIn.get(view.title), view.title)
  if (!joined.length) return
  const left = viewTitled(doc.views, to) ?? assert.fail('the view stays')
  const now = ids(membersOf(doc, left))
  // A text that found the label by its old name finds it no more.
  const isFound = joined.some(({ rule }) => rule.words.some((word) => low([...from, to]).some((name) => name.includes(word))))
  if (joined.length === 1 && isFound) return
  assert.deepEqual(
    shown.filter((id) => !now.includes(id)),
    [],
    'no spark drops out'
  )
  if (joined.every(({ rule }) => !rule.all)) {
    const isKept = (name: string): boolean => low([...left.rule.include, ...left.rule.words]).includes(name)
    for (const { rule } of joined) for (const name of [...renamed(rule.include), ...low(rule.words)]) assert.ok(isKept(name), `${name} is still asked for`)
  }
  if (dropped) return
  assert.deepEqual(
    once(joined.flatMap(({ rule }) => renamed(rule.include))).filter((name) => !low([...left.rule.include, ...(left.rule.all ? [to] : [])]).includes(name)),
    [],
    'every label asked for is still there'
  )
  assert.deepEqual(
    once(joined.flatMap(({ rule }) => low(rule.words))).filter((word) => !low(left.rule.words).includes(word)),
    [],
    'every text is still there'
  )
  // The whole filter of one stays where the others had none but their label.
  if (left.rule.all || isFound || joined.some(({ rule }) => rule.exclude.length || !rule.strict)) return
  const old = joined.map(({ rule }) => ({ ...rule, include: renamed(rule.include).map((name) => LabelName.parse(name)) }))
  // One that had only one of the labels has the joint one now.
  const asked = doc.sparks.filter((spark) => old.some((rule) => says(rule, spark)))
  assert.deepEqual(now, ids(doc.sparks.filter((spark) => shown.includes(spark.id) || asked.includes(spark))), 'and no other spark comes in')
  for (const spark of everySpark([...left.rule.include, ...old.flatMap((rule) => rule.include)]))
    assert.equal(
      says(left.rule, spark),
      old.some((rule) => says(rule, spark)),
      `later too: ${spark.labels.join('+')}`
    )
}

const STEP: Record<string, Step> = {
  'new view': (doc, { one }) => {
    if (!free(doc).length) return undefined
    const view = allocView(doc, one(free(doc)))
    assert.deepEqual([view.rule.all, view.rule.include, view.rule.words], [false, [view.title], []], 'its label is its filter')
    return view.title
  },
  'view with a filter': (doc, throws) => {
    if (!free(doc).length) return undefined
    const view = allocView(doc, throws.one(free(doc)))
    const rule = ruleIn(throws, NAMES)
    view.rule = ruleFor(view.title, rule)
    if (!rule.all) assert.equal(view.rule.include[0], view.title, 'its label is one of its chips')
    for (const name of rule.include) assert.ok(low(view.rule.include).includes(name.toLowerCase()))
    return JSON.stringify(rule)
  },
  add: (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const sparks = throws.some(doc.sparks, 0.3)
    const before = ids(membersOf(doc, view))
    addTo(sparks, view)
    const now = ids(membersOf(doc, view))
    const isAsked = low(view.rule.include).includes(view.title.toLowerCase())
    if (!view.rule.all && isAsked && !view.rule.exclude.length)
      assert.deepEqual(now, ids(doc.sparks.filter(({ id }) => before.includes(id) || ids(sparks).includes(id))))
    return `${sparks.length} to ${view.title}`
  },
  'take out': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const sparks = throws.some(membersOf(doc, view), 0.5)
    const { stillShown } = removeFrom(view, sparks)
    assert.equal(stillShown, membersOf(doc, view).filter((spark) => sparks.includes(spark)).length)
    return `${sparks.length} from ${view.title}`
  },
  'edit labels': (doc, { some }) => {
    const [sparks, added, removed] = [some(doc.sparks, 0.4), some(NAMES, 0.2), some(NAMES, 0.2)]
    const before = knownLabels(doc)
    removeLabels(sparks, removed)
    addLabels(sparks, added)
    keepLabels(doc, before)
    for (const { labels } of sparks) for (const name of added) assert.ok(low(labels).includes(name.toLowerCase()))
    for (const name of before) assert.ok(low(knownLabels(doc)).includes(name.toLowerCase()), 'no label is lost')
    return `+${added.join()} -${removed.join()}`
  },
  'edit view': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const { strict: _, ...opened } = openedRule(view.rule)
    const rule = ruleIn(throws, NAMES)
    const picked = throws.chance(0.5)
      ? rule
      : { ...opened, all: throws.chance(0.2) ? !opened.all : opened.all, include: throws.some(opened.include, 0.7), words: rule.words }
    const { all, include, exclude, words } = ruleFor(LabelName.parse('-'), { ...picked, all: true }) // each once
    view.rule = savedRule(view.rule, { all: picked.all && all, include, exclude, words, order: picked.order })
    return `${view.title} ${JSON.stringify(picked)}`
  },
  include: (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const names = throws.some(NAMES, 0.3)
    const before = ids(membersOf(doc, view))
    includeLabels(view, names)
    const now = ids(membersOf(doc, view))
    for (const id of before) assert.ok(now.includes(id), 'only more sparks')
    if (!view.rule.all) for (const name of names) assert.ok(low(view.rule.include).includes(name.toLowerCase()))
    return `${names.join()} in ${view.title}`
  },
  'rename view': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const [from, to] = [view.title, throws.one(NAMES)]
    becomeOne(doc, [from], to, () => renameView(doc, view, to))
    return `${from} to ${to}`
  },
  'rename label': (doc, { one }) => {
    const known = knownLabels(doc)
    if (!known.length) return undefined
    const [from, to] = [one(known), one(NAMES)]
    becomeOne(doc, [from], to, () => renameLabel(doc, from, to))
    return `${from} to ${to}`
  },
  merge: (doc, { one, some }) => {
    const known = knownLabels(doc)
    if (known.length < 2) return undefined
    const first = one(known)
    const others = some(
      known.filter((name) => name !== first),
      0.4
    )
    becomeOne(doc, others, first, () => joinLabels(doc, others, first))
    return `${others.join()} into ${first}`
  },
  'delete label': (doc, { one }) => {
    const known = knownLabels(doc)
    if (!known.length) return undefined
    const [name, count] = [one(known), doc.sparks.length]
    const isEmpty = ({ all, include, words }: Rule): boolean => !all && !include.length && !words.length
    const empty = normalViews(doc.views).filter((view) => isEmpty(view.rule))
    deleteLabels(doc, [name])
    assert.equal(doc.sparks.length, count)
    assert.ok(!low(knownLabels(doc)).includes(name.toLowerCase()), 'the label is gone')
    for (const view of normalViews(doc.views)) assert.ok(!isEmpty(view.rule) || empty.includes(view), `${view.title} asks for something`)
    return name
  },
  'delete view': (doc, throws) => {
    const view = pick(doc, throws)
    if (!view) return undefined
    const count = doc.sparks.length
    deleteView(doc, view, false)
    assert.equal(doc.sparks.length, count)
    return view.title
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
      if (!isLeftOut && !rule.exclude.length) assert.deepEqual(idsIn(doc, title), shown, 'an update changes nothing')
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
})
