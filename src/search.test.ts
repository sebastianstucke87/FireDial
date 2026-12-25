import assert from 'node:assert/strict'
import { test } from 'vitest'

import { LabelName, LIMITS } from './model.ts'
import {
  chipsOf,
  finds,
  isSearching,
  keptChips,
  meant,
  nameOf,
  noSearch,
  offersFor,
  toRule,
  toggleChip,
  withChip,
  withoutChip,
  withoutLastChip,
  withoutWord,
  withWord
} from './search.ts'
import type { Chip, Search } from './search.ts'

const names = (...labels: string[]): LabelName[] => labels.map((label) => LabelName.parse(label))
const [web, news, work] = names('web', 'news', 'work')
assert.ok(web && news && work)

const search = (text = '', include: string[] = [], exclude: string[] = [], words: string[] = []): Search => ({
  text,
  include: names(...include),
  exclude: names(...exclude),
  words
})
const spark = { title: 'The Times', url: 'https://paper.example/today', labels: names('News', 'Daily read') }

test('a search is on with text or any chip', () => {
  assert.deepEqual(noSearch(), search())
  assert.equal(isSearching(noSearch()), false)
  assert.equal(isSearching(search('a')), true)
  assert.equal(isSearching(search('', ['a'])), true)
  assert.equal(isSearching(search('', [], ['a'])), true)
  assert.equal(isSearching(search('', [], [], ['a'])), true)
})

test('the text is found in the title, the URL or a label, whatever the case', () => {
  for (const text of ['', 'the TIMES', 'PAPER.example/to', 'daily', 'news']) assert.equal(finds(search(text), spark), true, text)
  assert.equal(finds(search('nothing'), spark), false)
  assert.equal(finds(search('Times'), { ...spark, title: 'TIMES' }), true)
  assert.equal(finds(search('paper'), { ...spark, url: 'HTTPS://PAPER.EXAMPLE' }), true)
})

test('a search makes the rule of a view that finds the same', () => {
  assert.deepEqual(toRule(search('', ['news', 'web'], ['work'])), { all: true, include: names('news', 'web'), exclude: names('work'), words: [] })
  assert.deepEqual(toRule(search('Rome,  by bus')), { all: true, include: [], exclude: [], words: ['Rome, by bus'] })
})

test('a + or - in the text is text', () => {
  assert.equal(finds(search('-news'), spark), false)
  assert.equal(finds(search('+news'), spark), false)
  assert.equal(finds(search('-news'), { ...spark, title: 'e-news and -news' }), true)
})

test('every included label is needed, no excluded one, and the text too', () => {
  assert.equal(finds(search('', ['news']), spark), true)
  assert.equal(finds(search('', ['news', 'daily  READ']), spark), true)
  assert.equal(finds(search('', ['news', 'web']), spark), false)
  assert.equal(finds(search('', ['new']), spark), false)
  assert.equal(finds(search('', [], ['web']), spark), true)
  assert.equal(finds(search('', [], ['web', 'NEWS']), spark), false)
  assert.equal(finds(search('', ['news'], ['daily read']), spark), false)
  assert.equal(finds(search('times', ['news'], ['web']), spark), true)
  assert.equal(finds(search('other', ['news'], ['web']), spark), false)
})

test('the chips are A to Z, whether included or excluded', () => {
  assert.deepEqual(chipsOf(search('', ['web', 'apple'], ['mail', 'zoo'])), [
    { label: 'apple', excluded: false },
    { label: 'mail', excluded: true },
    { label: 'web', excluded: false },
    { label: 'zoo', excluded: true }
  ])
  assert.deepEqual(chipsOf(search('text')), [])
})

test('a label is one chip only, and the text stays', () => {
  assert.deepEqual(withChip(search('t', ['news']), web, false), search('t', ['news', 'web']))
  assert.deepEqual(withChip(search('t', [], ['news']), web, true), search('t', [], ['news', 'web']))
  assert.deepEqual(withChip(search('', ['WEB', 'news']), web, true), search('', ['news'], ['web']))
  assert.deepEqual(withChip(search('', [], ['Web']), web, false), search('', ['web']))
  assert.deepEqual(withChip(search('', ['web']), web, false), search('', ['web']))
  assert.deepEqual(withoutChip(search('t', ['web', 'news'], ['work']), 'WEB'), search('t', ['news'], ['work']))
  assert.deepEqual(withoutChip(search('t', ['news'], ['work']), 'Work'), search('t', ['news']))
})

test('a click on a chip goes from included to excluded and back', () => {
  const [other] = names('WEB')
  assert.ok(other)
  const once = toggleChip(search('t', ['web', 'news']), web)
  assert.deepEqual(once, search('t', ['news'], ['web']))
  assert.deepEqual(toggleChip(once, other), search('t', ['news', 'WEB']))
  assert.deepEqual(toggleChip(search('t', ['web'], ['news']), web), search('t', [], ['news', 'web']))
})

test('the last chip goes, the text stays', () => {
  assert.deepEqual(withoutLastChip(search('t', ['web'], ['news'])), search('t', [], ['news']))
  assert.deepEqual(withoutLastChip(search('t', ['news'], ['web'])), search('t', ['news']))
  assert.deepEqual(withoutLastChip(search('t', ['c', 'a', 'b'])), search('t', ['a', 'b']))
  assert.deepEqual(withoutLastChip(search('t')), search('t'))
})

test('chips of labels that are gone go, the others are written as the label is', () => {
  assert.deepEqual(keptChips(search('t', ['WEB', 'gone'], ['News', 'lost']), [web, news]), search('t', ['web'], ['news']))
})

const offers = (typed: Search, labels: string[], max = 9): string[] =>
  offersFor(typed, names(...labels), max).map(({ label, excluded }: Chip) => `${excluded ? 'not ' : ''}${label}`)

test('labels with the text in their name are offered to include', () => {
  assert.deepEqual(offers(search('E'), ['news', 'web', 'work']), ['news', 'web'])
  assert.deepEqual(offers(search(''), ['news']), [])
  assert.deepEqual(offers(search('e'), ['news', 'web'], 1), ['news'])
})

test('after + or - the rest is matched too, to include or exclude', () => {
  assert.deepEqual(offers(search('+we'), ['news', 'web']), ['web'])
  assert.deepEqual(offers(search('+ we'), ['web']), ['web'])
  assert.deepEqual(offers(search('-we'), ['news', 'web']), ['not web'])
  assert.deepEqual(offers(search('-e'), ['self-employed', 'web']), ['not self-employed', 'not web', 'self-employed'])
  assert.deepEqual(offers(search('+e'), ['a+e', 'web']), ['a+e', 'web'])
  // only a leading sign counts
  assert.deepEqual(offers(search('x-we'), ['web']), [])
  assert.deepEqual(offers(search('xwe'), ['web']), [])
})

test('labels called + or -, or starting with them, are found, included and excluded', () => {
  const labels = ['a-b', 'c+d', '-', '+', '-old', '+new']
  assert.deepEqual(offers(search('-'), labels), ['-', 'a-b', '-old'])
  assert.deepEqual(offers(search('+'), labels), ['+', 'c+d', '+new'])
  assert.deepEqual(offers(search('--'), labels), ['not -', 'not a-b', 'not -old'])
  assert.deepEqual(offers(search('-+'), labels), ['not +', 'not c+d', 'not +new'])
  assert.deepEqual(offers(search('++'), labels), ['+', 'c+d', '+new'])
  assert.deepEqual(offers(search('+-'), labels), ['-', 'a-b', '-old'])
  assert.deepEqual(offers(search('-old'), ['old', '-old']), ['not old', 'not -old', '-old'])
  assert.deepEqual(offers(search('+new'), ['new', '+new', 'newer']), ['new', '+new', 'newer'])
})

test('a label called as typed comes first, before the list is cut', () => {
  assert.deepEqual(offers(search('web'), ['a web', 'b web', 'WEB'], 2), ['WEB', 'a web'])
  assert.deepEqual(offers(search('+web'), ['a web', '+web', 'web'], 3), ['web', '+web', 'a web'])
  assert.deepEqual(offers(search('-web'), ['a web', 'web'], 1), ['not web'])
})

test('a label that is a chip already is not offered for the same again', () => {
  assert.deepEqual(offers(search('we', ['Web']), ['web']), [])
  assert.deepEqual(offers(search('-we', ['web']), ['web']), ['not web'])
  assert.deepEqual(offers(search('-we', [], ['web']), ['web']), [])
  assert.deepEqual(offers(search('we', [], ['web']), ['web']), ['web'])
  assert.deepEqual(offers(search('-e', [], ['web']), ['web', 'news', 'x-e']), ['not news', 'not x-e', 'x-e'])
})

test('the text typed becomes a chip of its own, once, and can go again', () => {
  assert.deepEqual(withWord(search('by bus', ['web'], [], ['rome']), 'by bus'), search('', ['web'], [], ['rome', 'by bus']))
  assert.deepEqual(withWord(search('rome', [], [], ['rome']), 'rome'), search('', [], [], ['rome']))
  assert.deepEqual(withoutWord(search('t', ['web'], ['news'], ['a', 'b']), 'a'), search('t', ['web'], ['news'], ['b']))
  assert.deepEqual(withoutWord(search('t', [], [], ['a']), 'x'), search('t', [], [], ['a']))
})

test('every word is needed, and the text too', () => {
  assert.equal(finds(search('', [], [], ['times', 'paper']), spark), true)
  assert.equal(finds(search('daily', [], [], ['times']), spark), true)
  assert.equal(finds(search('', [], [], ['times', 'nothing']), spark), false)
  assert.equal(finds(search('nothing', [], [], ['times']), spark), false)
  assert.equal(finds(search('times', [], [], ['nothing']), spark), false)
})

test('the rule of a view has the words before the text', () => {
  assert.deepEqual(toRule(search('bus', [], [], ['rome', 'by'])), { all: true, include: [], exclude: [], words: ['rome', 'by', 'bus'] })
  assert.deepEqual(toRule(search('', [], [], ['rome'])).words, ['rome'])
})

test('a word goes before a label chip does', () => {
  assert.deepEqual(withoutLastChip(search('t', ['web'], ['zoo'], ['a', 'b'])), search('t', ['web'], ['zoo'], ['a']))
  assert.deepEqual(withoutLastChip(search('t', ['web'], [], ['a'])), search('t', ['web']))
})

test('after + or - the search means what Enter would do', () => {
  const labels = names('news', 'travel', 'trains')
  assert.deepEqual(meant(search('-tra', ['news'], [], ['w']), labels), search('', ['news'], ['travel'], ['w']))
  assert.deepEqual(meant(search('+tra'), labels), search('', ['travel']))
  assert.deepEqual(meant(search('-', ['news']), labels), search('', ['news']))
  assert.deepEqual(meant(search('+'), labels), search(''))
  assert.deepEqual(meant(search('-zzz'), labels), search('-zzz'))
  assert.deepEqual(meant(search('tra'), labels), search('tra'))
  assert.deepEqual(meant(search('x-tra'), labels), search('x-tra'))
})

test('a view made from a search is called what it asks for, then what it leaves out', () => {
  assert.equal(nameOf(search('box', [], [], ['Cooking'])), 'Cooking box')
  assert.equal(nameOf(search('', ['Food'], [], ['Cooking'])), 'Food Cooking')
  assert.equal(nameOf(search('box', [], ['Travel'])), 'box without Travel')
  assert.equal(nameOf(search('', [], ['Travel', 'Work'])), 'Without Travel Work')
  assert.equal(nameOf(search('Rome,by  bus,')), 'Rome by bus')
  assert.equal(nameOf(noSearch()), '')
  assert.equal(nameOf(search(' , ')), '')
})

test('a long name is cut so that a number still fits', () => {
  const room = LIMITS.label - 10
  assert.equal(nameOf(search('x'.repeat(LIMITS.label))), 'x'.repeat(room))
  assert.equal(nameOf(search(`${'x'.repeat(room - 1)} yz`)), 'x'.repeat(room - 1))
})
