import assert from 'node:assert/strict'
import { test } from 'vitest'

import { batchOf, labelChanges, onHowMany, onSome, openedRule, savedRule } from './dialogs.ts'
import { LabelName, makeView, membersOf, SparkId, toLabel, ViewId } from './model.ts'
import type { Item, Rule, Shelf, View } from './model.ts'

const names = (text: string): LabelName[] =>
  text
    .split(' ')
    .filter(Boolean)
    .map((each) => LabelName.parse(each))
const rule = (parts: Partial<Rule> = {}): Rule => ({ all: false, include: [], exclude: [], words: [], order: [], ...parts })

// One view, Work, and sparks titled by their labels.
function work(sparks: string[], parts?: Partial<Rule>): { shelf: Shelf<Item>; view: View } {
  const view = { ...makeView(ViewId.parse(1), 'normal', LabelName.parse('Work')), rule: rule(parts) }
  const items = sparks.map((text, id) => ({ id: SparkId.parse(id), title: toLabel(text), url: `https://s${id}.example/`, labels: names(text) }))
  return { shelf: { views: [view], sparks: items, labels: [] }, view }
}
const shown = (shelf: Shelf<Item>, view: View, saved: Rule): string[] => membersOf(shelf, { ...view, rule: saved }).map((spark) => spark.title)

test("a view without a filter opens with its own label, as that's what puts sparks into it", () => {
  const { shelf, view } = work(['work', 'news'])
  assert.deepEqual(openedRule(shelf, view), rule({ include: names('Work'), order: ['label work'] }))
  assert.deepEqual(view.rule, rule(), 'the view itself stays')
  const none = work(['news'])
  assert.deepEqual(openedRule(none.shelf, none.view), rule(), 'no spark has it: nothing to show')
})

test("the view's own label comes first, before the chips in their order", () => {
  const { shelf, view } = work(['work'], { include: names('a b'), words: ['x'], order: ['text x', 'label b', 'label a'] })
  const opened = openedRule(shelf, view)
  assert.deepEqual(opened.include, names('Work a b'))
  assert.deepEqual(opened.order, ['label work', 'text x', 'label b', 'label a'])
})

test("the own label isn't added where the rule names it, asks for all, or is strict", () => {
  for (const parts of [
    { include: names('a WORK') },
    { exclude: names('work') },
    { all: true, include: names('a') },
    { include: names('a'), strict: true as const }
  ]) {
    const { shelf, view } = work(['work'], parts)
    assert.deepEqual(openedRule(shelf, view).include, parts.include ?? [], JSON.stringify(parts))
  }
})

test('saved unchanged, the rule stays the very one it was', () => {
  const { shelf, view } = work(['work'], { include: names('a'), exclude: names('c b') })
  const opened = openedRule(shelf, view)
  assert.equal(savedRule(shelf, view, opened, { ...opened, include: [...opened.include].reverse(), exclude: names('B C') }), view.rule)
})

test('each change counts: all or any, a chip more, one left out, the order', () => {
  const { shelf, view } = work(['news'], { include: names('a b') })
  const opened = openedRule(shelf, view)
  const changes: Partial<Rule>[] = [
    { all: true },
    { include: names('a b c'), order: ['label a', 'label b', 'label c'] },
    { include: names('a'), exclude: names('b') },
    { order: ['label b', 'label a'] }
  ]
  for (const change of changes) {
    const picked = { ...opened, ...change }
    assert.deepEqual(savedRule(shelf, view, opened, picked), picked)
  }
})

test('once changed, the filter is all there is: sparks with the own label go when its chip does', () => {
  const { shelf, view } = work(['work', 'work news', 'news', 'web'])
  const opened = openedRule(shelf, view)
  const save = (parts: Partial<Rule>): string[] => shown(shelf, view, savedRule(shelf, view, opened, { ...rule(), ...parts }))
  assert.deepEqual(save({ include: names('news'), order: ['label news'] }), ['work news', 'news'])
  assert.deepEqual(save({ include: names('Work news'), order: ['label work', 'label news'] }), ['work', 'work news', 'news'])
  assert.deepEqual(save({ all: true, include: names('Work news'), order: ['label work', 'label news'] }), ['work news'])
  assert.deepEqual(save({ include: names('Work'), exclude: names('news'), order: ['label work', 'label news'] }), ['work'])
  assert.deepEqual(save({ include: names('news'), exclude: names('Work'), order: ['label news', 'label work'] }), ['news'])
  assert.deepEqual(save({}), [], 'no chip, no spark')
})

test('a rule turns strict when the own label matters, and stays strict', () => {
  const isStrict = (sparks: string[], before: Partial<Rule>, after: Partial<Rule>): boolean => {
    const { shelf, view } = work(sparks, before)
    return savedRule(shelf, view, openedRule(shelf, view), { ...rule(), ...after }).strict === true
  }
  const news = { include: names('news'), order: ['label news'] }
  assert.equal(isStrict(['news'], {}, news), false, 'no spark has the own label: those added later show')
  assert.equal(isStrict(['work'], {}, news), true)
  assert.equal(isStrict(['news'], {}, { include: names('Work'), order: ['label work'] }), true)
  assert.equal(isStrict(['news'], {}, { exclude: names('Work'), order: ['label work'] }), true)
  assert.equal(isStrict(['news'], { strict: true }, news), true)
})

test('a batch counts each label once, whatever its case, and tells those only some have', () => {
  const batch = batchOf([{ labels: names('news web') }, { labels: names('News') }, { labels: names('news wiki') }])
  assert.equal(batch.size, 3)
  assert.deepEqual(
    [...batch.counts],
    [
      ['news', 3],
      ['web', 1],
      ['wiki', 1]
    ]
  )
  assert.deepEqual(onSome(batch), ['web', 'wiki'])
  assert.deepEqual(
    names('NEWS web other').map((label) => onHowMany(batch, label)),
    ['3 of 3', '1 of 3', '0 of 3']
  )
})

test('Edit labels adds and removes only what was changed', () => {
  const batch = batchOf([{ labels: names('news web') }, { labels: names('news wiki') }])
  const changes = (picked: string, some: string): string => {
    const { added, removed } = labelChanges(batch, names(picked), names(some))
    return `+${added.join()} -${removed.join()}`
  }
  assert.equal(changes('news web wiki', 'web wiki'), '+ -', 'as it opened')
  assert.equal(changes('news web wiki', 'wiki'), '+web -', 'to all')
  assert.equal(changes('news wiki new', 'WIKI'), '+new -web')
  assert.equal(changes('', ''), '+ -news,web,wiki')
  assert.equal(changes('NEWS web wiki', 'web wiki'), '+ -', 'whatever its case')
})
