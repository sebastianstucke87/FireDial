import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { allocSpark, allocView, emptyDoc, LabelName, SparkUrl, toLabel } from './model.ts'
import type { Doc, SparkId, View } from './model.ts'
import { deletedText, deleteQuestion, mergedText, mergeQuestion, percent, viewsMergedText } from './said.ts'
import type { Sentence } from './ui/usertext.ts'

// A block of the page's, here in brackets.
vi.mock('./ui/usertext.ts', () => ({ userText: (text: string): string => `[${text}]` }))

const plain = (sentence: Sentence): string =>
  (typeof sentence === 'string' ? [sentence] : sentence).map((part) => (typeof part === 'string' ? part : part.textContent)).join('')

const spark = (doc: Doc, title: string, path: string, ...labels: string[]): SparkId =>
  allocSpark(doc, { title: toLabel(title), url: SparkUrl.parse(`https://a.example/${path}`), thumb: null, labels: labels.map((name) => LabelName.parse(name)) })
    .id

// As in spec/menus.md: news shows Alpha and Gamma, web Beta and Gamma, Mine nothing.
function sample(): { doc: Doc; sparks: Record<'alpha' | 'beta' | 'gamma' | 'delta', SparkId>; views: Record<'news' | 'web' | 'mine', View> } {
  const doc = emptyDoc()
  const [alpha, beta] = [spark(doc, 'Alpha', 'alpha', 'news'), spark(doc, 'Beta', 'beta', 'web')]
  const [gamma, delta] = [spark(doc, 'Gamma', 'gamma', 'news', 'web'), spark(doc, 'Delta', 'delta')]
  const [news, web, mine] = [allocView(doc, 'news'), allocView(doc, 'web'), allocView(doc, 'Mine')]
  return { doc, sparks: { alpha, beta, gamma, delta }, views: { news, web, mine } }
}

test('deleting views says what goes, and offers to take their other sparks along', () => {
  const { doc, sparks, views } = sample()
  const { alpha, beta, gamma, delta } = sparks
  const { news, web, mine } = views
  const cases: [View[], number, SparkId[], string, string, string | null][] = [
    [[news], 0, [], 'Delete [news] only, or with its 2 sparks?', 'Delete view', 'Delete view and sparks'],
    [[mine], 0, [], 'Delete [Mine]?', 'Delete view', null],
    [[news, web], 0, [], 'Delete 2 views only, or with their 3 sparks?', 'Delete views', 'Delete views and sparks'],
    [[news], 0, [delta], 'Delete 1 view and 1 spark only, or with its 2 sparks?', 'Delete', 'Delete and sparks'],
    [[news], 0, [alpha, delta], 'Delete 1 view and 2 sparks only, or with its spark?', 'Delete', 'Delete and sparks'],
    [[news, web], 0, [alpha, beta], 'Delete 2 views and 2 sparks only, or with their spark?', 'Delete', 'Delete and sparks'],
    [[news], 0, [alpha, gamma], 'Delete 1 view and 2 sparks?', 'Delete', null],
    [[news], 1, [delta], 'Delete 1 view, 1 label and 1 spark only, or with its 2 sparks?', 'Delete', 'Delete and sparks'],
    [[mine, mine], 2, [], 'Delete 2 views and 2 labels?', 'Delete', null],
    [[mine], 1, [], 'Delete 1 view and 1 label?', 'Delete', null]
  ]
  for (const [held, labels, marked, text, title, along] of cases) {
    const question = deleteQuestion(held, labels, marked, doc.sparks)
    assert.deepEqual({ ...question, text: plain(question.text) }, { title, text, alone: title, along })
  }
})

test('merging asks only when URLs would be lost', () => {
  const doc = emptyDoc()
  const docs = [spark(doc, 'Docs', 'docs'), spark(doc, 'Docs', 'docs?from=mail')]
  const news = [spark(doc, 'News', 'news'), spark(doc, 'News', 'news-old')]
  const wiki = [spark(doc, 'Wiki', 'wiki'), spark(doc, 'Wiki', 'wiki-old')]
  const cases: [SparkId[][], string | null][] = [
    [[], null],
    [[docs], null],
    [[news], 'Merge 2 sparks into 1? The URLs differ: only the newest one is kept.'],
    [[docs, news], 'Merge 4 sparks into 2? In 1 group the URLs differ: only the newest one is kept.'],
    [[news, docs, wiki], 'Merge 6 sparks into 3? In 2 groups the URLs differ: only the newest one is kept.']
  ]
  for (const [groups, text] of cases) assert.equal(mergeQuestion(groups, doc.sparks), text)
  // a spark that's gone meanwhile has no URL to lose
  const gone = doc.sparks.filter((each) => each.id !== docs[0])
  assert.equal(mergeQuestion([docs], gone), null)
})

test('what was deleted is one number, or each its own when sparks went along with views', () => {
  const cases: [number, number, number, string | null][] = [
    [0, 0, 0, null],
    [0, 0, 1, '1 deleted'],
    [2, 0, 0, '2 deleted'],
    [2, 2, 0, '4 deleted'],
    [0, 1, 2, '3 deleted'],
    [2, 0, 3, '2 views, 3 sparks deleted'],
    [1, 2, 1, '1 view, 2 labels, 1 spark deleted']
  ]
  for (const [views, labels, sparks, text] of cases) assert.equal(deletedText({ views, labels, sparks }), text)
})

test('what was merged is said with what is left of it', () => {
  assert.equal(mergedText(2), '2 merged')
  assert.equal(mergedText(3, 1), '3 merged')
  assert.equal(mergedText(4, 2), '4 merged into 2')
  assert.equal(viewsMergedText(2, 0), '2 merged')
  assert.equal(viewsMergedText(2, 1), '2 merged, 1 excluded label dropped')
  assert.equal(viewsMergedText(3, 2), '3 merged, 2 excluded labels dropped')
})

test('a progress text is in whole percent, rounded down, and without a total just what is going on', () => {
  assert.equal(percent('Syncing', 1, 3), 'Syncing 33%')
  assert.equal(percent('Deleting', 199, 200), 'Deleting 99%')
  assert.equal(percent('Importing', 5, 5), 'Importing 100%')
  assert.equal(percent('Deleting', 0, 0), 'Deleting')
})
