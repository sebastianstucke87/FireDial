import assert from 'node:assert/strict'
import { test } from 'vitest'

import { barButtons, deleteHeld, going, labelsHeld, mainButton, mergeGroups, removedLabel, toMerge, viewsToDelete } from './held.ts'
import type { BarAction, MainButton, Page } from './held.ts'
import { Lists } from './lists.ts'
import type { EntryKind } from './lists.ts'
import { nothingElse } from './marks.ts'
import type { Marks } from './marks.ts'
import { allocSpark, allocView, emptyDoc, LabelName, SparkUrl, toLabel } from './model.ts'
import type { SparkId, View } from './model.ts'

const label = (text: string): LabelName => LabelName.parse(text)
const [newsLabel, webLabel] = [label('news'), label('web')]

// As in spec/edit.md: Docs and Wiki are there twice each.
function sample() {
  const doc = emptyDoc()
  const add = (title: string, path: string, ...labels: LabelName[]): SparkId =>
    allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://a.example/${path}`), thumb: null, labels }).id
  const [alpha, beta, delta] = [add('Alpha', 'alpha', newsLabel), add('Beta', 'beta', webLabel), add('Delta', 'delta')]
  const [docs, wiki] = [
    [add('Docs', 'docs'), add('Docs', 'docs?from=mail')],
    [add('Wiki', 'wiki'), add('Wiki', 'wiki?from=mail')]
  ]
  const [news, web] = [allocView(doc, 'news'), allocView(doc, 'web')]
  const all = doc.views.find((view) => view.kind === 'all') ?? assert.fail()
  const lists = new Lists()
  const open = lists.label(doc, 'news') ?? assert.fail()
  const { similar, entries } = lists.of(doc)
  // All in Edit, the views listed, nothing marked
  const page = (some: Partial<Page> = {}): Page => ({
    doc,
    similar,
    marks: nothingElse({}),
    dragged: null,
    editing: true,
    searching: false,
    side: 'views',
    open: all,
    entry: undefined,
    spent: false,
    ...some
  })
  const on = (entry: EntryKind, some: Partial<Page> = {}): Page =>
    page({ entry, open: entries.find((view) => view.title.toLowerCase() === entry) ?? assert.fail(entry), ...some })
  return { doc, alpha, beta, delta, docs, wiki, news, web, all, newsAsLabel: open, page, on }
}

const armed = (page: Page): string[] =>
  Object.entries(barButtons(page))
    .filter(([, button]) => button.isArmed)
    .map(([action]) => action)
const there = (page: Page): string[] =>
  Object.entries(barButtons(page))
    .filter(([, button]) => !button.isHidden)
    .map(([action]) => action)
const taking = (page: Page): string[] =>
  Object.entries(barButtons(page))
    .filter(([, button]) => button.takes)
    .map(([action]) => action)
const hint = (page: Page, action: BarAction): string => barButtons(page)[action].hint()

test('Delete takes what is marked, else the open view or label', () => {
  const { alpha, news, web, all, newsAsLabel, page, on } = sample()
  assert.deepEqual(deleteHeld(page({ open: news })), nothingElse({ views: [news.id] }))
  assert.deepEqual(deleteHeld(page({ open: newsAsLabel })), nothingElse({ labels: [newsLabel] }))
  for (const marks of [nothingElse({ sparks: [alpha] }), nothingElse({ views: [web.id] }), nothingElse({ labels: [webLabel] })]) {
    assert.deepEqual(deleteHeld(page({ open: news, marks })), marks)
  }
  const none = [page({ open: all }), page({ open: undefined }), page({ open: news, searching: true }), on('duplicates')]
  for (const each of none) assert.deepEqual(deleteHeld(each), nothingElse({}))
})

test('the views to delete are the own ones among those held, as they are stored', () => {
  const { news, web, all, page } = sample()
  assert.deepEqual(viewsToDelete(page(), nothingElse({ views: [web.id, all.id, news.id] })), [news, web])
  assert.deepEqual(viewsToDelete(page(), nothingElse({ labels: [newsLabel] })), [])
})

test('Merge takes several of one kind, sparks only in Duplicates', () => {
  const { alpha, docs, wiki, news, web, all, page, on } = sample()
  const [views, labels] = [
    [web.id, news.id],
    [webLabel, newsLabel]
  ]
  assert.deepEqual(toMerge(page(), nothingElse({ views })), { kind: 'views', views: [web, news] }, 'in the order marked')
  assert.deepEqual(toMerge(page(), nothingElse({ labels })), { kind: 'labels', labels })
  assert.deepEqual(toMerge(on('duplicates'), nothingElse({ sparks: docs })), { kind: 'sparks', groups: [docs] })
  const none: [Page, Partial<Marks>][] = [
    [page(), {}],
    [page(), { views: [news.id] }],
    [page(), { views: [news.id, all.id] }],
    [page(), { labels: [newsLabel] }],
    [page(), { sparks: docs }],
    [page(), { views, sparks: [alpha] }],
    [page(), { views, labels }],
    [on('duplicates'), { sparks: docs, labels: [newsLabel] }],
    [on('duplicates'), { sparks: [alpha, ...docs.slice(1), ...wiki.slice(1)] }]
  ]
  for (const [on, held] of none) assert.equal(toMerge(on, nothingElse(held)), null, JSON.stringify(held))
})

test('sparks become one only within their group, in the order they are held', () => {
  const { alpha, docs, wiki, page, on } = sample()
  const turned = docs.toReversed()
  assert.deepEqual(mergeGroups(on('duplicates'), [...turned, alpha, ...wiki]), [turned, wiki])
  assert.deepEqual(mergeGroups(on('duplicates'), [...docs, ...wiki.slice(1)]), [docs])
  assert.deepEqual(mergeGroups(page(), docs), [])
  assert.deepEqual(mergeGroups(on('offline'), docs), [])
})

test('what Delete and Merge would take away: Merge leaves the first', () => {
  const { alpha, docs, news, web, all, page, on } = sample()
  const nothing = nothingElse({})
  const views = [web.id, news.id]
  const labels = [webLabel, newsLabel]
  const cases: [Page, Marks, Marks][] = [
    [page(), nothing, nothing],
    [page({ open: news }), nothingElse({ views: [news.id] }), nothing],
    [page({ marks: nothingElse({ views }) }), nothingElse({ views: [news.id, web.id] }), nothingElse({ views: [news.id] })],
    [page({ marks: nothingElse({ labels }) }), nothingElse({ labels }), nothingElse({ labels: [newsLabel] })],
    [page({ marks: nothingElse({ labels, sparks: [alpha] }) }), nothingElse({ labels, sparks: [alpha] }), nothing],
    [on('duplicates', { marks: nothingElse({ sparks: docs }) }), nothingElse({ sparks: docs }), nothing],
    [page({ marks: nothingElse({ views }), dragged: nothingElse({ sparks: [alpha] }) }), nothingElse({ sparks: [alpha] }), nothing],
    [page({ dragged: nothingElse({ views: [all.id] }) }), nothing, nothing],
    [page({ open: news, editing: false, dragged: nothingElse({ views }) }), nothing, nothing]
  ]
  for (const [on, deleted, merged] of cases) assert.deepEqual(going(on), { deleted, merged })
})

test('which buttons are at the bottom depends on the page alone', () => {
  const { alpha, news, newsAsLabel, page, on } = sample()
  const everywhere = ['trash', 'merge', 'label-bulk', 'preview-bulk']
  const cases: [Page, string[]][] = [
    [page(), everywhere],
    [page({ marks: nothingElse({ sparks: [alpha], views: [news.id] }), editing: false }), everywhere],
    [page({ open: news }), [...everywhere, 'remove-from-view']],
    [page({ open: newsAsLabel }), [...everywhere, 'remove-from-view']],
    [page({ open: news, searching: true }), everywhere],
    [on('duplicates'), ['trash', 'merge']],
    [on('empty'), ['trash']],
    [on('offline'), ['trash']],
    [on('unlabeled'), ['trash', 'label-bulk']]
  ]
  for (const [on, buttons] of cases) assert.deepEqual(there(on), buttons)
  assert.equal(removedLabel(page({ open: newsAsLabel })), 'news')
  assert.equal(removedLabel(page()), null)
})

test('a button is armed when a click would do something', () => {
  const { alpha, beta, docs, news, web, newsAsLabel, page, on } = sample()
  const [sparks, views] = [[alpha], [news.id, web.id]]
  const cases: [Page, string[]][] = [
    [page(), []],
    [page({ marks: nothingElse({ sparks }) }), ['trash', 'label-bulk', 'preview-bulk']],
    [page({ marks: nothingElse({ views }) }), ['trash', 'merge']],
    [page({ marks: nothingElse({ views, sparks }) }), ['trash']],
    [page({ marks: nothingElse({ labels: [newsLabel], sparks }) }), ['trash']],
    [page({ marks: nothingElse({ labels: [newsLabel, webLabel] }) }), ['trash', 'merge']],
    [page({ open: news }), ['trash']],
    [page({ open: newsAsLabel }), ['trash']],
    [page({ open: news, spent: true }), []],
    [page({ open: newsAsLabel, spent: true }), []],
    [page({ open: news, spent: true, marks: nothingElse({ sparks }) }), ['trash', 'label-bulk', 'preview-bulk', 'remove-from-view']],
    [page({ open: news, searching: true }), []],
    [page({ open: news, marks: nothingElse({ sparks }) }), ['trash', 'label-bulk', 'preview-bulk', 'remove-from-view']],
    [page({ open: news, marks: nothingElse({ sparks: [beta] }) }), ['trash', 'label-bulk', 'preview-bulk']],
    [page({ open: news, marks: nothingElse({ sparks, views: [web.id] }) }), ['trash']],
    [on('duplicates'), []],
    [on('duplicates', { marks: nothingElse({ sparks: docs }) }), ['trash', 'merge']],
    [on('unlabeled', { marks: nothingElse({ sparks }) }), ['trash', 'label-bulk']],
    [on('empty', { marks: nothingElse({ views }) }), ['trash']],
    [page({ open: news, marks: nothingElse({ sparks }), editing: false }), []]
  ]
  for (const [on, buttons] of cases) assert.deepEqual(armed(on), buttons)
})

test('Delete takes all that is dragged but built-in views, Merge what it can make one', () => {
  const { alpha, docs, news, web, all, page, on } = sample()
  const cases: [Page, Partial<Marks> | null, string[]][] = [
    [page({ marks: nothingElse({ views: [news.id, web.id] }) }), null, []],
    [page(), { sparks: [alpha] }, ['trash']],
    [page(), { labels: [newsLabel] }, ['trash']],
    [page(), { views: [news.id] }, ['trash']],
    [page(), { views: [all.id] }, []],
    [page(), { views: [news.id, web.id] }, ['trash', 'merge']],
    [on('duplicates'), { sparks: docs }, ['trash', 'merge']]
  ]
  for (const [on, held, buttons] of cases) assert.deepEqual(taking({ ...on, dragged: held && nothingElse(held) }), buttons)
})

test('a click that can do nothing says what to do first', () => {
  const { alpha, news, web, page, on } = sample()
  const [labels, sparks] = [{ side: 'labels' } as const, nothingElse({ sparks: [alpha] })]
  const cases: [Page, BarAction, string][] = [
    [page(), 'trash', 'Select sparks or views to delete them'],
    [page(labels), 'trash', 'Select sparks or labels to delete them'],
    [on('unlabeled'), 'trash', 'Select sparks or views to delete them'],
    [on('empty', labels), 'trash', 'Select views or labels to delete them'],
    [page(), 'merge', 'Select multiple views to merge them'],
    [page(labels), 'merge', 'Select multiple labels to merge them'],
    [page({ marks: sparks }), 'merge', 'Merge sparks in Duplicates'],
    [page({ marks: sparks, ...labels }), 'merge', 'Merge sparks in Duplicates'],
    [page({ marks: { ...sparks, views: [news.id, web.id] } }), 'merge', 'Select multiple views to merge them'],
    [page({ marks: { ...sparks, labels: [newsLabel] }, ...labels }), 'merge', 'Select multiple labels to merge them'],
    [on('duplicates', { marks: sparks }), 'merge', 'Select multiple sparks in a group to merge them'],
    [page(), 'label-bulk', 'Select sparks to edit their labels'],
    [page(), 'preview-bulk', 'Select sparks to refresh or clear their previews'],
    [page({ open: news }), 'remove-from-view', 'Select sparks to remove them'],
    [page({ open: news, marks: sparks }), 'remove-from-view', 'The filter shows the selected sparks'],
    [page({ open: news, marks: { ...sparks, views: [web.id] } }), 'remove-from-view', 'Select sparks to remove them']
  ]
  for (const [on, action, text] of cases) assert.equal(hint(on, action), text)
})

const idle = { shown: 0, checking: false }
const add = { does: 'add view', text: 'Add view', symbol: '#i-plus', isOff: false, isHidden: false, takes: false } satisfies MainButton
const edit = { ...add, does: 'edit view', text: 'Edit view', symbol: '#i-funnel' } satisfies MainButton

test('a new view is made of the marked labels, else the open one unless sparks are marked', () => {
  const { alpha, news, newsAsLabel, page } = sample()
  const cases: [View | undefined, Partial<Marks>, LabelName[]][] = [
    [newsAsLabel, {}, [newsLabel]],
    [newsAsLabel, { labels: [webLabel] }, [webLabel]],
    [newsAsLabel, { sparks: [alpha] }, []],
    [news, {}, []],
    [undefined, {}, []]
  ]
  for (const [open, marks, labels] of cases) assert.deepEqual(labelsHeld(page({ open, marks: nothingElse(marks) })), labels)
})

test('the button beside the search edits an own view, or adds one of labels, sparks or a search', () => {
  const { alpha, news, newsAsLabel, page } = sample()
  const labels = { side: 'labels' } as const
  const [off, sparks] = [{ isOff: true }, [alpha]]
  const cases: [Page, MainButton][] = [
    [page({ open: news }), edit],
    [page(), { ...edit, ...off }],
    [page({ open: newsAsLabel }), { ...edit, ...off }],
    [page({ open: undefined }), { ...edit, ...off }],
    [page({ open: news, editing: false }), { ...edit, isHidden: true }],
    [page({ searching: true }), add],
    [page({ searching: true, editing: false }), add],
    [page(labels), { ...add, ...off }],
    [page({ ...labels, open: newsAsLabel }), add],
    [page({ ...labels, marks: nothingElse({ sparks }) }), add],
    [page({ ...labels, marks: nothingElse({ labels: [webLabel] }) }), add],
    [page({ ...labels, marks: nothingElse({ sparks, labels: [webLabel] }) }), { ...add, ...off }]
  ]
  for (const [on, button] of cases) assert.deepEqual(mainButton(on, idle), button)
})

test('Add view takes either sparks or labels dragged, also on a built-in entry', () => {
  const { alpha, news, page, on } = sample()
  const labels = { side: 'labels' } as const
  const [sparks, mixed] = [nothingElse({ sparks: [alpha] }), nothingElse({ sparks: [alpha], labels: [newsLabel] })]
  const cases: [Page, boolean][] = [
    [page({ ...labels, dragged: sparks }), true],
    [page({ ...labels, dragged: nothingElse({ labels: [newsLabel] }) }), true],
    [page({ searching: true, dragged: sparks }), true],
    [on('offline', { ...labels, dragged: sparks }), true],
    [page({ ...labels, dragged: mixed }), false],
    [page({ ...labels, dragged: nothingElse({ views: [news.id] }) }), false],
    [page({ dragged: sparks }), false]
  ]
  for (const [on, takes] of cases) {
    const button = mainButton(on, idle)
    assert.equal(button.takes, takes)
    if (takes) assert.deepEqual(button, { ...add, takes })
  }
})

test('a built-in entry has what it is there for, in Edit or not, off with nothing to do', () => {
  const { doc, on } = sample()
  const some = { shown: 1, checking: false }
  const none = { similar: [], doc: { ...doc, sparks: [] } }
  const cases: [EntryKind, Omit<MainButton, 'isOff' | 'isHidden' | 'takes'>][] = [
    ['duplicates', { does: 'merge duplicates', text: 'Merge duplicates', symbol: '#i-merge' }],
    ['empty', { does: 'delete empty', text: 'Delete empty', symbol: '#i-trash' }],
    ['unlabeled', { does: 'label all', text: 'Label all', symbol: '#i-tag' }],
    ['offline', { does: 'check offline', text: 'Check all', symbol: '#i-globe-off' }]
  ]
  for (const [entry, look] of cases) {
    for (const editing of [true, false]) assert.deepEqual(mainButton(on(entry, { editing }), some), { ...look, isOff: false, isHidden: false, takes: false })
    assert.deepEqual(mainButton(on(entry, none), idle), { ...look, isOff: true, isHidden: false, takes: false })
  }
  const cancel = { does: 'check offline', text: 'Cancel', symbol: '#i-x', isOff: false, isHidden: false, takes: false }
  assert.deepEqual(mainButton(on('offline', none), { shown: 0, checking: true }), cancel)
})
