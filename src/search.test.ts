import assert from 'node:assert/strict'
import { test } from 'vitest'

import { LabelName, LIMITS, mentions } from './model.ts'
import {
  chipsOf,
  completed,
  finds,
  hasLabel,
  inOrder,
  isForLabel,
  isSearching,
  keptChips,
  labelsFor,
  meant,
  namedLike,
  nameOf,
  newLabel,
  noSearch,
  offersFor,
  toFilter,
  toggleChip,
  withChip,
  withoutChip,
  withoutItem,
  withoutText,
  withText
} from './search.ts'
import type { Chip, Offer, Offers, Search } from './search.ts'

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
  assert.deepEqual(toFilter(search('', ['news', 'web'], ['work'])), { all: true, include: names('news', 'web'), exclude: names('work'), words: [] })
  assert.deepEqual(toFilter(search('Rome,  by bus')), { all: true, include: [], exclude: [], words: ['Rome, by bus'] })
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
  assert.deepEqual(keptChips(search('t', ['WEB', 'gone'], ['News', 'lost']), [web, news], names('web', 'Gone', 'LOST')), search('t', ['web'], ['news']))
  assert.deepEqual(keptChips(search('', ['typed'], ['new']), [web], [web]), search('', ['typed'], ['new']), 'one typed that never was there stays')
})

const offers = (typed: Search, labels: string[], max = 9): string[] => offersFor(typed, names(...labels), max).offers.map(shown)
function shown(offer: Offer): string {
  if ('word' in offer) return `text ${offer.word}`
  return 'made' in offer ? `new ${offer.made}` : `${offer.excluded ? 'not ' : ''}${offer.label}`
}
// What Enter takes of them.
const taken = ({ offers: all, first }: Offers): string => {
  const offer = all[first]
  return offer ? shown(offer) : 'nothing'
}
const enter = (typed: Search, labels: string[]): string => taken(offersFor(typed, names(...labels), 9))

test('a plain text is offered as it is, whatever the labels are called', () => {
  for (const text of ['web', 'E', 'x-we', 'xwe']) assert.deepEqual(offers(search(text), ['news', 'web', 'x-we']), [`text ${text}`])
  assert.deepEqual(offers(search('web', ['web'], ['news'], ['w']), ['web', 'news']), ['text web'])
  assert.equal(enter(search('web'), ['web']), 'text web')
})

test('after + or - the rest is taken as it is, then matched, to include or exclude', () => {
  assert.deepEqual(offers(search('+we'), ['news', 'web']), ['we', 'web'])
  assert.deepEqual(offers(search('+ we'), ['web']), ['we', 'web'])
  assert.deepEqual(offers(search('-we'), ['news', 'web']), ['not we', 'not web'])
  assert.deepEqual(offers(search('-e'), ['self-employed', 'web']), ['not e', 'not self-employed', 'not web'], 'a - never includes')
  assert.deepEqual(offers(search('+e'), ['a+e', 'web']), ['e', 'a+e', 'web'])
  assert.deepEqual(offers(search('+e'), ['news', 'web'], 1), ['e', 'news'], 'the label as typed is beyond the most')
  for (const typed of ['+we', '-we', '+w', '+e']) assert.equal(offersFor(search(typed), names('web'), 9).first, 0, typed)
  assert.equal(enter(search('+ne'), ['news']), 'ne', 'never a longer one')
  assert.equal(enter(search('-NEWS'), ['newspaper', 'news']), 'not news')
})

const LONG = `+${'x'.repeat(LIMITS.label + 1)}`

test('a + or - is for a label, there already or not; any other text never is', () => {
  for (const text of ['+', '-', '+foo', '-foo']) assert.equal(isForLabel(text), true, text)
  for (const text of ['', 'foo', 'a+b', ' +']) assert.equal(isForLabel(text), false, text)
  assert.equal(newLabel('+foo', [web]), 'foo')
  assert.equal(newLabel('- by  bus ', []), 'by bus')
  assert.equal(newLabel('+a, b', [web]), 'a, b')
  for (const text of ['foo', '+WEB', '-web', '+', '-', LONG]) assert.equal(newLabel(text, [web]), null, text)
  assert.deepEqual(offers(search('+zzz'), ['web']), ['zzz'])
  assert.deepEqual(offers(search('-zzz'), ['web']), ['not zzz'])
  assert.deepEqual(offers(search('+zzz', ['ZZZ']), ['web']), [], 'not again')
  assert.deepEqual(offers(search('-zzz', ['zzz']), ['web']), ['not zzz'])
  assert.deepEqual(offers(search('-zzz', [], ['zzz']), ['web']), [])
})

test('labels called + or -, or starting with them, are found, included and excluded', () => {
  const labels = ['a-b', 'c+d', '-', '+', '-old', '+new']
  assert.deepEqual(offers(search('+new'), ['+new', '+newer']), ['+new', 'new', '+newer'], 'the one called so before the one typed')
  assert.deepEqual(offers(search('--'), labels), ['not -', 'not -old', 'not a-b'])
  assert.deepEqual(offers(search('-+'), labels), ['not +', 'not +new', 'not c+d'])
  assert.deepEqual(offers(search('++'), labels), ['+', '+new', 'c+d'])
  assert.deepEqual(offers(search('+-'), labels), ['-', '-old', 'a-b'])
  assert.deepEqual(offers(search('-old'), ['old', '-old']), ['not old', 'not -old'])
  assert.deepEqual(offers(search('+new'), ['new', '+new', 'newer']), ['new', '+new', 'newer'])
})

test('a bare + or - offers every label, those that are called or start so first', () => {
  const labels = ['a-b', 'c+d', '-', '+', '-old', '+new']
  assert.deepEqual(offers(search('-'), labels), ['not -', 'not -old', 'not a-b', 'not c+d', 'not +', 'not +new'])
  assert.deepEqual(offers(search('+'), labels), ['+', '+new', 'a-b', 'c+d', '-', '-old'])
  assert.deepEqual(offers(search('-', [], ['web']), ['web', 'news']), ['not news'])
  assert.equal(enter(search('+'), labels), '+', 'the one called so')
  assert.equal(enter(search('-'), labels), 'not -')
  assert.equal(offersFor(search('+', ['+']), names(...labels), 9).isPicked, true)
})

test('with only a sign typed, Enter takes nothing and leaves it', () => {
  for (const typed of [search('+'), search('-'), search('+', ['web'])]) {
    const { first, isPicked } = offersFor(typed, [web, news], 9)
    assert.deepEqual([first, isPicked], [-1, false])
  }
})

const full = (typed: Search, labels: string[], lit?: string): string | null => {
  const all = offersFor(typed, names(...labels), 9)
  return completed(typed.text, all, lit === undefined ? all.offers[all.first] : all.offers.find((offer) => 'label' in offer && offer.label === lit))
}

test('Tab completes a label to the one lit, or else the best with more to its name, with the sign', () => {
  const labels = ['a web page', 'News', 'web']
  assert.equal(full(search('+we'), labels), '+web')
  assert.equal(full(search('-we'), labels), '-web')
  assert.equal(full(search('+ ne'), labels), '+News')
  assert.equal(full(search('+we'), labels, 'a web page'), '+a web page')
  assert.equal(full(search('+web'), labels), '+a web page', 'the one lit is there in full')
  assert.equal(full(search('+WEB', ['web']), labels), '+a web page', 'also when it is a chip already')
  assert.equal(full(search('+we', ['web']), labels), '+a web page')
  assert.equal(full(search('+'), labels), '+a web page')
  assert.equal(full(search('+foo'), labels), null)
  assert.equal(full(search('+news'), labels), null)
  assert.equal(full(search('we'), labels), null, 'a text is no label')
})

test('there Tab completes without a sign, and to none picked already', () => {
  const complete = (text: string, labels: string[], picked: string[] = []): string | null => {
    const all = labelsFor(text, names(...labels), names(...picked))
    return completed(text, all, all.offers[all.first])
  }
  assert.equal(complete('we', ['a web page', 'web']), 'web')
  assert.equal(complete('we', ['a web page', 'web'], ['web']), 'a web page')
  assert.equal(complete('+we', ['web', '+web']), '+web')
  assert.equal(complete('-we', ['web']), null)
  assert.equal(complete('web', ['web']), null)
  assert.equal(completed('we', labelsFor('we', names('web', 'west'), []), { label: LabelName.parse('west'), excluded: false }), 'west', 'the one lit')
})

test('a label called as typed comes first, then those that start so, then the rest', () => {
  assert.deepEqual(offers(search('-web'), ['a web', 'webs', 'web']), ['not web', 'not webs', 'not a web'])
  assert.deepEqual(offers(search('+web'), ['a web', 'webs', '+webby', '+web', 'web']), ['web', '+web', 'webs', '+webby', 'a web'])
  assert.deepEqual(offers(search('-web'), ['a web', 'webs']), ['not web', 'not webs', 'not a web'])
})

test('views and labels are found by all the texts in their name, but not beside a label', () => {
  const all = ['Homework', 'Works at home', 'All', 'WORK'].map((title) => ({ title }))
  const like = (wanted: Search): string[] => namedLike(wanted, all).map(({ title }) => title)
  assert.deepEqual(like(search('work')), ['Homework', 'Works at home', 'WORK'])
  assert.deepEqual(like(search('Home', [], [], ['work'])), ['Homework', 'Works at home'])
  assert.deepEqual(like(search('', [], [], ['s at', 'HOME'])), ['Works at home'])
  assert.deepEqual(like(search('nothing', [], [], ['work'])), [])
  assert.deepEqual(like(search('')), [])
  assert.deepEqual(like(search('work', ['web'])), [])
  assert.deepEqual(like(search('work', [], ['web'])), [])
  assert.deepEqual(like({ ...search('work'), among: { name: 'Merged', ids: new Set([1]) } }), [])
})

test('a label called as typed comes first, before the list is cut', () => {
  assert.deepEqual(offers(search('+web'), ['a web', 'b web', 'WEB'], 2), ['WEB', 'a web'])
  assert.deepEqual(offers(search('+web'), ['a web', '+web', 'web'], 3), ['web', '+web', 'a web'])
  assert.deepEqual(offers(search('-web'), ['a web', 'web'], 1), ['not web'])
})

test('a label that is a chip already is not offered for the same again', () => {
  assert.deepEqual(offers(search('+we', ['Web']), ['web']), ['we'])
  assert.deepEqual(offers(search('-we', ['web']), ['web']), ['not we', 'not web'])
  assert.deepEqual(offers(search('-we', [], ['web']), ['web']), ['not we'])
  assert.deepEqual(offers(search('+we', [], ['web']), ['web']), ['we', 'web'])
  assert.deepEqual(offers(search('-e', [], ['web']), ['web', 'news', 'x-e']), ['not e', 'not news', 'not x-e'])
  assert.deepEqual(offers(search('Web', [], [], ['web']), []), [])
})

test('with what is typed a chip already, Enter takes nothing, not the next one', () => {
  const labels = ['a web page', 'web', '-old']
  assert.equal(enter(search('web', [], [], ['WEB']), labels), 'nothing')
  assert.equal(enter(search('+web', ['WEB']), labels), 'nothing')
  assert.equal(enter(search('-web', [], ['web']), labels), 'nothing')
  assert.equal(enter(search('+bar', ['bar']), labels), 'nothing', 'also one there is none of')
  assert.equal(enter(search('-old', [], ['-old']), labels), 'nothing')
  // the other way it changes over
  assert.equal(enter(search('-web', ['web']), labels), 'not web')
  assert.equal(enter(search('+web', [], ['web']), labels), 'web')
  assert.equal(enter(search('+we', ['web']), labels), 'we', 'a part of it is another label')
  for (const typed of [search('web', [], [], ['WEB']), search('+web', ['WEB']), search('+bar', ['bar'])])
    assert.equal(offersFor(typed, names(...labels), 9).isPicked, true, typed.text)
  assert.equal(offersFor(search('+we', ['web']), names(...labels), 9).isPicked, false)
  assert.equal(enter(search('web', ['web']), labels), 'text web')
  const { first, isPicked } = offersFor(search(LONG), [], 9)
  assert.deepEqual([first, isPicked], [-1, false], 'nothing can be made of it, but it is not there either')
})

const picks = (text: string, labels: string[], picked: string[] = []): string[] => {
  const all = labelsFor(text, names(...labels), names(...picked))
  return [taken(all), ...all.offers.map(shown)]
}

test('a dialog that only adds labels offers the one as typed first, then those with the text in their name', () => {
  assert.deepEqual(picks('we', ['a web page', 'web', 'news']), ['new we', 'new we', 'web', 'a web page'])
  assert.deepEqual(picks('eb', ['web', 'news']), ['new eb', 'new eb', 'web'])
  assert.deepEqual(picks('WEB', ['a web page', 'web']), ['web', 'web', 'a web page'])
  assert.deepEqual(picks('foo, web', ['web']), ['new foo, web', 'new foo, web'], 'one label, comma and all')
  assert.deepEqual(picks('we', ['web', 'west'], ['web']), ['new we', 'new we', 'web', 'west'])
  assert.deepEqual(picks('zzz', ['web']), ['new zzz', 'new zzz'])
  assert.deepEqual(picks(LONG, ['web']), ['nothing'])
  assert.equal(labelsFor(LONG, [], []).first, 0, 'not picked: nothing can be made of it')
})

test('there Enter takes the label called so before one that only starts so', () => {
  assert.deepEqual(picks('web', ['web page', 'web']), ['web', 'web', 'web page'])
})

test('there nothing typed takes the first label, whatever is picked', () => {
  assert.deepEqual(picks('', ['web', 'news'], ['news']), ['web', 'web', 'news'])
})

test('there a sign in front is a character like any other', () => {
  assert.deepEqual(picks('+web', ['web', 'webs']), ['new +web', 'new +web'])
  assert.deepEqual(picks('-web', ['web']), ['new -web', 'new -web'])
  assert.deepEqual(picks('+web', ['+web', 'web']), ['+web', '+web'])
  assert.deepEqual(picks('+', ['web', 'c++']), ['new +', 'new +', 'c++'])
  assert.deepEqual(picks('a-b', ['ab', 'a-b c']), ['new a-b', 'new a-b', 'a-b c'])
})

test('there too, with what is typed picked already, Enter takes nothing', () => {
  const labels = ['a web page', 'news', 'web']
  assert.deepEqual(picks('web', labels, ['web']), ['nothing', 'web', 'a web page'])
  assert.deepEqual(picks('Web', ['web', 'web page'], ['web']), ['nothing', 'web', 'web page'])
  assert.equal(labelsFor('new', names(...labels), names('New')).first, -1, 'one made just now')
  assert.equal(labelsFor('new', names(...labels), names('New')).isPicked, true)
  assert.equal(labelsFor('new', names(...labels), names('news')).isPicked, false)
  assert.equal(picks('news, web', labels, ['web', 'news'])[0], 'new news, web')
})

test('the text typed becomes a chip of its own, once, and can go again', () => {
  assert.deepEqual(withText(search('by bus', ['web'], [], ['rome']), 'by bus'), search('', ['web'], [], ['rome', 'by bus']))
  assert.deepEqual(withText(search('rome', [], [], ['rome']), 'rome'), search('', [], [], ['rome']))
  assert.deepEqual(withoutText(search('t', ['web'], ['news'], ['a', 'b']), 'a'), search('t', ['web'], ['news'], ['b']))
  assert.deepEqual(withoutText(search('t', [], [], ['a']), 'x'), search('t', [], [], ['a']))
})

test('every word is needed, and the text too', () => {
  assert.equal(finds(search('', [], [], ['times', 'paper']), spark), true)
  assert.equal(finds(search('daily', [], [], ['times']), spark), true)
  assert.equal(finds(search('', [], [], ['times', 'nothing']), spark), false)
  assert.equal(finds(search('nothing', [], [], ['times']), spark), false)
  assert.equal(finds(search('times', [], [], ['nothing']), spark), false)
})

test('the rule of a view has the words before the text', () => {
  assert.deepEqual(toFilter(search('bus', [], [], ['rome', 'by'])), { all: true, include: [], exclude: [], words: ['rome', 'by', 'bus'] })
  assert.deepEqual(toFilter(search('', [], [], ['rome'])).words, ['rome'])
})

test('after + or - the search means what Enter would do with a label that is there', () => {
  const labels = names('news', 'travel', 'trains')
  assert.deepEqual(meant(search('-TRAVEL', ['news'], [], ['w']), labels), search('', ['news'], ['travel'], ['w']))
  assert.deepEqual(meant(search('+travel'), labels), search('', ['travel']))
  assert.deepEqual(meant(search('+tra', ['news']), labels), search('', ['news']), 'a part of a name changes nothing')
  assert.deepEqual(meant(search('+'), names('+')), search('', ['+']), 'one called so')
  assert.deepEqual(meant(search('-', ['news']), labels), search('', ['news']))
  assert.deepEqual(meant(search('+'), labels), search(''))
  assert.deepEqual(meant(search('-zzz'), labels), search(''))
  assert.deepEqual(meant(search('+zzz', ['news']), labels), search('', ['news']))
  assert.deepEqual(meant(search(LONG, ['news']), labels), search('', ['news']), 'no label can be called so')
  assert.deepEqual(meant(search('tra'), labels), search('tra'))
  assert.deepEqual(meant(search('x-tra'), labels), search('x-tra'))
  assert.deepEqual(meant(search('+travel', ['travel']), names('travel', 'travel far')), search('', ['travel']), 'a chip already: nothing more')
})

test('after + or - the search means the label lit by the arrow keys, if it is there', () => {
  const labels = names('news', 'travel', 'trains')
  const lit = (label: string, excluded = false): Chip => ({ label: LabelName.parse(label), excluded })
  assert.deepEqual(meant(search('+tra', ['news']), labels, lit('trains')), search('', ['news', 'trains']))
  assert.deepEqual(meant(search('-tra'), labels, lit('trains', true)), search('', [], ['trains']))
  assert.deepEqual(meant(search('+tra', ['news']), labels, lit('tra')), search('', ['news']))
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
  assert.equal(nameOf(search('Rome, by  bus')), 'Rome, by bus')
  assert.equal(nameOf(noSearch()), '')
  assert.equal(nameOf(search('  ')), '')
  assert.equal(nameOf(search('  ', [], ['Travel'])), 'Without Travel', 'spaces typed ask for nothing')
  assert.equal(nameOf(search('', [], ['x'.repeat(LIMITS.label)])).length, LIMITS.label - 10, 'the room is used in full')
})

test('a long name is cut so that a number still fits', () => {
  const room = LIMITS.label - 10
  assert.equal(nameOf(search('x'.repeat(LIMITS.label))), 'x'.repeat(room))
  assert.equal(nameOf(search(`${'x'.repeat(room - 1)} yz`)), 'x'.repeat(room - 1))
})

test('chips show in the order added, labels and texts mixed, new ones last', () => {
  const from = search('typed', ['web'], ['news'], ['rome', 'web'])
  const shown = (before: string[], of = from): string[] =>
    inOrder(of, before).items.map((item) =>
      'chip' in item ? `${item.chip.excluded ? '-' : '+'}${item.chip.label}` : 'word' in item ? `?${item.word}` : `among ${item.among}`
    )
  assert.deepEqual(shown([]), ['-news', '+web', '?rome', '?web'])
  const before = ['text web', 'label gone', 'label web']
  assert.deepEqual(shown(before), ['?web', '+web', '-news', '?rome'])
  assert.deepEqual(inOrder(from, before).order, ['text web', 'label web', 'label news', 'text rome'])
  const some = { ...from, among: { name: 'Merged', ids: new Set([1]) } }
  assert.deepEqual(shown([], some), ['among Merged', '-news', '+web', '?rome', '?web'])
  assert.deepEqual(inOrder(some, []).order[0], 'among')
  assert.deepEqual(inOrder(noSearch(), before), { items: [], order: [] })
})

test('each kind of chip goes by itself, a text not with the label of the same name', () => {
  const from = { ...search('typed', ['web'], ['news'], ['web']), among: { name: 'Merged', ids: new Set([1]) } }
  const without = (key: string): Search =>
    withoutItem(
      from,
      inOrder(from, []).items.find((item) => item.key === key)
    )
  assert.deepEqual(without('among'), { ...from, among: undefined })
  assert.deepEqual(without('text web'), { ...from, words: [] })
  assert.deepEqual(without('label web'), { ...from, include: [] })
  assert.deepEqual(without('label news'), { ...from, exclude: [] })
  assert.equal(withoutItem(from, undefined), from)
})

test('a label is among others whatever its case', () => {
  assert.equal(hasLabel(names('web', 'news'), 'NEWS'), true)
  assert.equal(hasLabel(names('web', 'news'), 'new'), false)
  assert.equal(hasLabel([], 'web'), false)
})

test('a long name is never cut in the middle of a character', () => {
  const start = 'x'.repeat(LIMITS.label - 11)
  assert.equal(nameOf(search(`${start}\u{1F525}`)), start)
})
