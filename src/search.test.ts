import assert from 'node:assert/strict'
import { test } from 'vitest'

import { LabelName, LIMITS, mentions } from './model.ts'
import {
  chipsOf,
  finds,
  hasLabel,
  inOrder,
  isFiltering,
  isSearching,
  keptChips,
  meant,
  namedLike,
  nameOf,
  noSearch,
  offersFor,
  toRule,
  toggleChip,
  toggleWord,
  withChip,
  withoutChip,
  withoutItem,
  withoutWord,
  withWord,
  wordOf
} from './search.ts'
import type { Chip, Search } from './search.ts'

const names = (...labels: string[]): LabelName[] => labels.map((label) => LabelName.parse(label))
const [web, news, work] = names('web', 'news', 'work')
assert.ok(web && news && work)

const search = (text = '', include: string[] = [], exclude: string[] = [], words: string[] = [], excludeWords: string[] = []): Search => ({
  text,
  include: names(...include),
  exclude: names(...exclude),
  words,
  excludeWords
})
const spark = { title: 'The Times', url: 'https://paper.example/today', labels: names('News', 'Daily read') }

test('a search is on with text or any chip', () => {
  assert.deepEqual(noSearch(), search())
  assert.equal(isSearching(noSearch()), false)
  assert.equal(isSearching(search('a')), true)
  assert.equal(isSearching(search('', ['a'])), true)
  assert.equal(isSearching(search('', [], ['a'])), true)
  assert.equal(isSearching(search('', [], [], ['a'])), true)
  assert.equal(isSearching(search('', [], [], [], ['a'])), true)
})

test('what is typed is for a chip after a + or -, and beside any chip', () => {
  for (const text of ['', 'foo', 'a+b', 'a -b']) assert.equal(isFiltering(search(text)), false, text)
  for (const text of ['+', '-', '+foo', '-foo']) assert.equal(isFiltering(search(text)), true, text)
  assert.equal(isFiltering(search('foo', ['a'])), true)
  assert.equal(isFiltering(search('foo', [], ['a'])), true)
  assert.equal(isFiltering(search('foo', [], [], ['a'])), true)
  assert.equal(isFiltering(search('foo', [], [], [], ['a'])), true)
  assert.equal(isFiltering({ ...search('foo'), among: { name: 'Merged', ids: new Set([1]) } }), true)
})

test('the text is found in the title, the URL or a label, whatever the case', () => {
  for (const text of ['', 'the TIMES', 'PAPER.example/to', 'daily', 'news']) assert.equal(finds(search(text), spark), true, text)
  assert.equal(finds(search('nothing'), spark), false)
  assert.equal(finds(search('Times'), { ...spark, title: 'TIMES' }), true)
  assert.equal(finds(search('paper'), { ...spark, url: 'HTTPS://PAPER.EXAMPLE' }), true)
})

test('a search makes the rule of a view that finds the same', () => {
  assert.deepEqual(toRule(search('', ['news', 'web'], ['work'])), {
    all: true,
    include: names('news', 'web'),
    exclude: names('work'),
    words: [],
    excludeWords: []
  })
  assert.deepEqual(toRule(search('Rome,  by bus')), { all: true, include: [], exclude: [], words: ['Rome, by bus'], excludeWords: [] })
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
  assert.deepEqual(offers(search('--'), labels), ['not -', 'not -old', 'not a-b'])
  assert.deepEqual(offers(search('-+'), labels), ['not +', 'not +new', 'not c+d'])
  assert.deepEqual(offers(search('++'), labels), ['+', '+new', 'c+d'])
  assert.deepEqual(offers(search('+-'), labels), ['-', '-old', 'a-b'])
  assert.deepEqual(offers(search('-old'), ['old', '-old']), ['not old', 'not -old', '-old'])
  assert.deepEqual(offers(search('+new'), ['new', '+new', 'newer']), ['new', '+new', 'newer'])
})

test('a bare + or - offers every label, those that are called or start so first', () => {
  const labels = ['a-b', 'c+d', '-', '+', '-old', '+new']
  assert.deepEqual(offers(search('-'), labels), ['not a-b', 'not c+d', 'not -', 'not +', 'not -old', 'not +new', '-', '-old', 'a-b'])
  assert.deepEqual(offers(search('+'), labels), ['+', '+new', 'a-b', 'c+d', '-', '-old'])
  assert.deepEqual(offers(search('-', [], ['web']), ['web', 'news']), ['not news'])
})

test('a label called as typed comes first, then those that start so, then the rest', () => {
  assert.deepEqual(offers(search('web'), ['a web', 'webs', 'web']), ['web', 'webs', 'a web'])
  assert.deepEqual(offers(search('+web'), ['a web', 'webs', '+webby', '+web', 'web']), ['web', '+web', 'webs', '+webby', 'a web'])
  assert.deepEqual(offers(search('-web'), ['a web', 'webs']), ['not webs', 'not a web'])
})

test('views and labels are found by all the texts in their name, but not beside a label', () => {
  const all = ['Homework', 'Works at home', 'All', 'WORK'].map((title) => ({ title }))
  const like = (wanted: Search): string[] => namedLike(wanted, all).map(({ title }) => title)
  assert.deepEqual(like(search('work')), ['Homework', 'Works at home', 'WORK'])
  assert.deepEqual(like(search('Home', [], [], ['work'])), ['Homework', 'Works at home'])
  assert.deepEqual(like(search('', [], [], ['s at', 'HOME'])), ['Works at home'])
  assert.deepEqual(like(search('nothing', [], [], ['work'])), [])
  assert.deepEqual(like(search('work', [], [], [], ['HOME'])), ['WORK'])
  assert.deepEqual(like(search('work', [], [], [], ['at home', 'zoo'])), ['Homework', 'WORK'])
  assert.deepEqual(like(search('', [], [], [], ['home'])), [], 'nothing asked for')
  assert.deepEqual(like(search('')), [])
  assert.deepEqual(like(search('work', ['web'])), [])
  assert.deepEqual(like(search('work', [], ['web'])), [])
  assert.deepEqual(like({ ...search('work'), among: { name: 'Merged', ids: new Set([1]) } }), [])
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

test('a text left out is in neither the title, the URL nor a label', () => {
  for (const word of ['TIMES', 'paper.ex', 'daily  read']) assert.equal(finds(search('', [], [], [], [word]), spark), false, word)
  assert.equal(finds(search('', [], [], [], ['nothing']), spark), true)
  assert.equal(finds(search('', [], [], [], ['nothing', 'news']), spark), false)
  assert.equal(finds(search('times', ['news'], [], ['paper'], ['nothing']), spark), true)
})

test('a text is one chip only: added the other way, or clicked, it changes over', () => {
  assert.deepEqual(withWord(search('bus', [], [], ['rome']), 'bus', true), search('', [], [], ['rome'], ['bus']))
  assert.deepEqual(withWord(search('-ROME', [], [], ['rome', 'a']), 'ROME', true), search('', [], [], ['a'], ['ROME']))
  assert.deepEqual(withWord(search('rome', [], [], [], ['Rome', 'b']), 'rome'), search('', [], [], ['rome'], ['b']))
  assert.deepEqual(withoutWord(search('t', [], [], ['a'], ['b', 'c']), 'B'), search('t', [], [], ['a'], ['c']))
  const once = toggleWord(search('typed', ['web'], [], ['rome']), 'rome')
  assert.deepEqual(once, search('typed', ['web'], [], [], ['rome']))
  assert.deepEqual(toggleWord(once, 'rome'), search('typed', ['web'], [], ['rome']))
})

test('the rule of a view has the words before the text', () => {
  assert.deepEqual(toRule(search('', [], [], ['rome'], ['bus'])), { all: true, include: [], exclude: [], words: ['rome'], excludeWords: ['bus'] })
  assert.deepEqual(toRule(search('bus', [], [], ['rome', 'by'])), { all: true, include: [], exclude: [], words: ['rome', 'by', 'bus'], excludeWords: [] })
  assert.deepEqual(toRule(search('', [], [], ['rome'])).words, ['rome'])
})

test('after + or - the search means what Enter would do', () => {
  const labels = names('news', 'travel', 'trains')
  assert.deepEqual(meant(search('-tra', ['news'], [], ['w']), labels), search('', ['news'], ['travel'], ['w']))
  assert.deepEqual(meant(search('+tra'), labels), search('', ['travel']))
  assert.deepEqual(meant(search('-', ['news']), labels), search('', ['news']))
  assert.deepEqual(meant(search('+'), labels), search(''))
  assert.deepEqual(meant(search('-zzz'), labels), search('', [], [], [], ['zzz']))
  assert.deepEqual(meant(search('+zzz', ['news']), labels), search('', ['news'], [], ['zzz']))
  assert.deepEqual(meant(search('+ zzz'), labels), search('', [], [], ['zzz']))
  assert.deepEqual(meant(search('tra'), labels), search('tra'))
  assert.deepEqual(meant(search('x-tra'), labels), search('x-tra'))
})

test('beside a chip a plain text means the same as after a +', () => {
  const labels = names('news', 'travel', 'trains')
  for (const chips of [search('', ['news']), search('', [], ['news']), search('', [], [], ['w']), search('', [], [], [], ['w'])])
    for (const text of ['tra', 'zzz', 'z-z']) assert.deepEqual(meant({ ...chips, text }, labels), meant({ ...chips, text: `+${text}` }, labels), text)
  assert.deepEqual(meant(search('tra', ['news']), labels), search('', ['news', 'travel']))
  assert.deepEqual(meant(search('z', ['news']), labels), search('', ['news'], [], ['z']), 'a single character too')
  assert.deepEqual(meant(search('', ['news']), labels), search('', ['news']))
})

test('the preview after + takes the label offered first, one that starts so', () => {
  const labels = names('extra', 'travel', 'trains')
  const [first] = offersFor(search('+tra'), labels, 9)
  assert.deepEqual(first, { label: 'travel', excluded: false })
  assert.deepEqual(meant(search('+tra'), labels), search('', ['travel']))
})

test('a + or - in front is no part of the text to look for', () => {
  assert.equal(wordOf('+rome'), 'rome')
  assert.equal(wordOf('+ rome '), 'rome')
  assert.equal(wordOf(' rome '), 'rome')
  assert.equal(wordOf('++a'), '+a')
  assert.equal(wordOf('- rome'), 'rome')
  assert.equal(wordOf('+-rome'), '-rome')
  assert.equal(wordOf('c++'), 'c++')
  assert.equal(wordOf('+'), '')
})

test('any white space counts as one space, in the text and in what it is looked for in', () => {
  const spaced = { title: 'The \u00a0Daily  News', url: 'https://paper.example/', labels: names('Read') }
  for (const text of ['daily news', 'the daily', 'daily   news', 'daily\u00a0news', ' news ']) assert.equal(mentions(spaced, text), true, text)
  assert.equal(mentions(spaced, 'dailynews'), false)
  assert.equal(mentions({ ...spaced, title: 'x', labels: names('to\u00a0 read') }, 'to read'), true)
  assert.equal(mentions({ ...spaced, title: 'a\tb' }, 'a b'), true)
  assert.equal(finds(search('daily news'), spaced), true)
  assert.equal(finds(search('', [], [], ['the  daily']), spaced), true)
})

const among = (...ids: number[]): Search['among'] => ({ name: 'Merged', ids: new Set(ids) })

test('a search among some sparks finds only those, and only what else it asks for', () => {
  const merged = { ...search(), among: among(0, 2) }
  assert.equal(isSearching(merged), true)
  assert.equal(finds(merged, { ...spark, id: 0 }), true)
  assert.equal(finds(merged, { ...spark, id: 2 }), true)
  assert.equal(finds(merged, { ...spark, id: 1 }), false)
  assert.equal(finds(merged, spark), false, 'a spark without an id is none of them')
  assert.equal(finds({ ...merged, text: 'nothing' }, { ...spark, id: 0 }), false)
})

test('a view made from a search among sparks is called after them first', () => {
  assert.equal(nameOf({ ...search(), among: among(1) }), 'Merged')
  assert.equal(nameOf({ ...search('box', ['Food'], ['Work']), among: among(1) }), 'Merged Food box without Work')
})

test('a view made from a search is called what it asks for, then what it leaves out', () => {
  assert.equal(nameOf(search('box', [], [], ['Cooking'])), 'Cooking box')
  assert.equal(nameOf(search('', ['Food'], [], ['Cooking'])), 'Food Cooking')
  assert.equal(nameOf(search('box', [], ['Travel'])), 'box without Travel')
  assert.equal(nameOf(search('', [], ['Travel', 'Work'])), 'Without Travel Work')
  assert.equal(nameOf(search('', [], ['Travel'], ['box'], ['bus'])), 'box without Travel bus')
  assert.equal(nameOf(search('', [], [], [], ['bus'])), 'Without bus')
  assert.equal(nameOf(search('Rome,by  bus,')), 'Rome by bus')
  assert.equal(nameOf(noSearch()), '')
  assert.equal(nameOf(search(' , ')), '')
})

test('a long name is cut so that a number still fits', () => {
  const room = LIMITS.label - 10
  assert.equal(nameOf(search('x'.repeat(LIMITS.label))), 'x'.repeat(room))
  assert.equal(nameOf(search(`${'x'.repeat(room - 1)} yz`)), 'x'.repeat(room - 1))
})

test('chips show in the order added, labels and texts mixed, new ones last', () => {
  const from = search('typed', ['web'], ['news'], ['rome', 'web'], ['bus'])
  const shown = (before: string[], of = from): string[] =>
    inOrder(of, before).items.map((item) =>
      'chip' in item
        ? `${item.chip.excluded ? '-' : '+'}${item.chip.label}`
        : 'word' in item
          ? `${item.excluded ? '-' : ''}?${item.word}`
          : `among ${item.among}`
    )
  assert.deepEqual(shown([]), ['-news', '+web', '?rome', '?web', '-?bus'])
  const before = ['text bus', 'text web', 'label gone', 'label web']
  assert.deepEqual(shown(before), ['-?bus', '?web', '+web', '-news', '?rome'])
  assert.deepEqual(inOrder(from, before).order, ['text bus', 'text web', 'label web', 'label news', 'text rome'])
  const some = { ...from, among: { name: 'Merged', ids: new Set([1]) } }
  assert.deepEqual(shown([], some), ['among Merged', '-news', '+web', '?rome', '?web', '-?bus'])
  assert.deepEqual(inOrder(some, []).order[0], 'among')
  assert.deepEqual(inOrder(noSearch(), before), { items: [], order: [] })
})

test('each kind of chip goes by itself, a text not with the label of the same name', () => {
  const from = { ...search('typed', ['web'], ['news'], ['web'], ['bus']), among: { name: 'Merged', ids: new Set([1]) } }
  const without = (key: string): Search =>
    withoutItem(
      from,
      inOrder(from, []).items.find((item) => item.key === key)
    )
  assert.deepEqual(without('among'), { ...from, among: undefined })
  assert.deepEqual(without('text web'), { ...from, words: [] })
  assert.deepEqual(without('text bus'), { ...from, excludeWords: [] })
  assert.deepEqual(without('label web'), { ...from, include: [] })
  assert.deepEqual(without('label news'), { ...from, exclude: [] })
  assert.equal(withoutItem(from, undefined), from)
})

test('a label is among others whatever its case', () => {
  assert.equal(hasLabel(names('web', 'news'), 'NEWS'), true)
  assert.equal(hasLabel(names('web', 'news'), 'new'), false)
  assert.equal(hasLabel([], 'web'), false)
})
