import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { LabelName } from './model.ts'
import { inOrder, noSearch } from './search.ts'
import type { Search } from './search.ts'
import { escapeStep, keyAction, labelOf, parseQuery, suggestionsFor, taken } from './suggest.ts'
import type { Engine, Field, KeyAction, Pressed, Suggestion, SuggestionList } from './suggest.ts'
import type { Sentence } from './ui/usertext.ts'

const names = (...labels: string[]): LabelName[] => labels.map((label) => LabelName.parse(label))
const labels = names('news', 'web', 'a web page', 'help', 'Mine')
const google: Engine = { name: 'Google', isDefault: true, alias: undefined }
const wikipedia: Engine = { name: 'Wikipedia (en)', isDefault: false, alias: 'WP' }
const engines = [wikipedia, google]

const search = (text: string, some: { include?: string[]; exclude?: string[]; words?: string[] } = {}): Search => ({
  text,
  include: names(...(some.include ?? [])),
  exclude: names(...(some.exclude ?? [])),
  words: some.words ?? []
})

function listFor(asked: Search, known = engines): SuggestionList {
  const list = suggestionsFor(asked, labels, known)
  assert.ok(list)
  return list
}
// There's no page here: the user's words stay plain ones in brackets.
vi.mock('./ui/usertext.ts', () => ({ userText: (text: string) => `[${text}]` }))

const plain = (says: Sentence): string =>
  (typeof says === 'string' ? [says] : says).map((part) => (typeof part === 'string' ? part : part.textContent)).join('')
const said = ({ suggestions }: SuggestionList): string[] => suggestions.map(({ says }) => plain(says))
const chip = (label: string, excluded = false) => ({ label: LabelName.parse(label), excluded })

// The engine a text is for

for (const [text, engine, terms, explicit] of [
  ['foo', google, 'foo', false],
  ['foo bar', google, 'foo bar', false],
  ['@wikipedia foo', wikipedia, 'foo', true],
  ['@WikiPedia  foo  bar ', wikipedia, 'foo  bar', true],
  ['@wikipedia\nfoo\nbar', wikipedia, 'foo\nbar', true],
  ['wp foo', wikipedia, 'foo', true],
  ['@google foo', google, 'foo', true],
  ['wp', google, 'wp', false],
  ['wpx', google, 'wpx', false],
  ['wikipedia foo', google, 'wikipedia foo', false],
  ['foo wp bar', google, 'foo wp bar', false]
] as const) {
  test(`${JSON.stringify(text)} is searched for with ${engine.name}: ${JSON.stringify(terms)}`, () => {
    assert.deepEqual(parseQuery(text, engines), { engine, terms, explicit })
  })
}

test('without a default the first engine searches, without any the browser decides', () => {
  assert.equal(parseQuery('foo', [wikipedia, { ...google, isDefault: false }]).engine, wikipedia)
  assert.deepEqual(parseQuery('foo', []), { engine: undefined, terms: 'foo', explicit: false })
})

test("an empty alias calls no engine, and a name's first word ends at any space", () => {
  const odd: Engine = { name: 'My\town\nengine', isDefault: false, alias: '' }
  assert.equal(parseQuery(' foo', [google, odd]).explicit, false)
  assert.equal(parseQuery('@my foo', [google, odd]).engine, odd)
})

// What is offered (spec/search.md S40 to S50, S84; spec/open.md O42 to O44, O58)

for (const [asked, says, lit] of [
  [search('foo'), ['FireDial: [foo]', '[Google]: [foo]'], 0],
  [search('+we'), ['we', 'web', 'a web page', '[Google]: [+we]'], 0],
  [search('-we'), ['Exclude [we]', 'Exclude [web]', 'Exclude [a web page]', '[Google]: [-we]'], 0],
  [search('+'), ['news', 'web', 'a web page', '[Google]: [+]'], -1],
  [search('web', { words: ['web'] }), ['[Google]: [web]'], -1],
  [search('+web', { include: ['web'] }), ['a web page', '[Google]: [+web]'], -1],
  [search('node.js'), ['Go to [https://node.js]', 'FireDial: [node.js]', '[Google]: [node.js]'], 0],
  [search('node.js', { words: ['node.js'] }), ['Go to [https://node.js]', '[Google]: [node.js]'], 0],
  [search('file:///C:/a.txt'), ['Copy [file:///C:/a.txt]', 'FireDial: [file:///C:/a.txt]', '[Google]: [file:///C:/a.txt]'], 0],
  [search('@wikipedia foo'), ['[Wikipedia (en)]: [foo]', 'FireDial: [@wikipedia foo]'], 0],
  [search('wp foo', { words: ['wp foo'] }), ['[Wikipedia (en)]: [foo]'], 0]
] as const) {
  const chips = [...asked.include, ...asked.words].join(', ')
  test(`typed ${asked.text}${chips && ` with the chip ${chips}`}: ${says.join(', ')}`, () => {
    const list = listFor(asked)
    assert.deepEqual(said(list), says)
    assert.equal(list.lit, lit)
  })
}

test('the web is offered by the text alone when no engine is known', () => {
  assert.deepEqual(said(listFor(search('foo'), [])), ['FireDial: [foo]', 'foo'])
  assert.deepEqual(said(listFor(search('foo'), [{ ...google, name: '' }])), ['FireDial: [foo]', 'foo'])
})

test('with nothing typed the list is closed, whatever the chips', () => {
  assert.equal(suggestionsFor(noSearch(), labels, engines), null)
  assert.equal(suggestionsFor(search('', { include: ['web'] }), labels, engines), null)
})

test('each suggestion has its icon and what it stands for', () => {
  const url = listFor(search('node.js')).suggestions[0]
  assert.deepEqual(url, { kind: 'url', icon: 'open', says: ['Go to ', '[https://node.js]'], url: 'https://node.js' })
  assert.equal(listFor(search('about:config')).suggestions[0]?.icon, 'copy')
  const asked = search('foo', { include: ['web'] })
  assert.deepEqual(listFor(asked).suggestions, [
    { kind: 'text', icon: 'search', says: ['FireDial: ', '[foo]'], text: 'foo', finds: asked },
    { kind: 'web', icon: 'globe', says: ['[Google]', ': ', '[foo]'] }
  ])
})

test('a label stands for the search with it as a chip, in place of the text typed', () => {
  const [help] = listFor(search('-help', { include: ['web', 'help'], words: ['foo'] })).suggestions
  assert.deepEqual(help, {
    kind: 'label',
    icon: 'tag',
    says: ['Exclude ', '[help]'],
    chip: chip('help', true),
    finds: search('', { include: ['web'], exclude: ['help'], words: ['foo'] })
  })
})

// Taking one

const take = (asked: Search, index: number, known = labels) => {
  const suggestion = listFor(asked).suggestions[index]
  assert.ok(suggestion)
  return taken(suggestion, asked, known, engines)
}

test('taking a suggestion adds a label or a text, opens a URL or searches the web', () => {
  assert.deepEqual(take(search('+web'), 0), { do: 'addLabel', chip: chip('web') })
  assert.deepEqual(take(search('-web'), 0), { do: 'addLabel', chip: chip('web', true) })
  assert.deepEqual(take(search('foo', { words: ['bar'] }), 0), { do: 'addText', search: search('', { words: ['bar', 'foo'] }) })
  assert.deepEqual(take(search('node.js'), 0), { do: 'open', url: 'https://node.js' })
  assert.deepEqual(take(search('foo'), 1), { do: 'searchWeb', query: { engine: google, terms: 'foo', explicit: false } })
  assert.deepEqual(take(search('wp foo'), 0), { do: 'searchWeb', query: { engine: wikipedia, terms: 'foo', explicit: true } })
})

test('a label is taken as it is written now, one there is none of as typed', () => {
  assert.deepEqual(take(search('+web'), 0, names('news', 'WEB')), { do: 'addLabel', chip: chip('WEB') })
  assert.deepEqual(take(search('+bar'), 0), { do: 'addLabel', chip: chip('bar') })
})

test('only a label suggestion stands for a label', () => {
  assert.equal(labelOf(undefined, labels), null)
  for (const suggestion of listFor(search('node.js')).suggestions) assert.equal(labelOf(suggestion, labels), null)
})

// The keys in the field

const press = (key: string, held: Partial<Pressed> = {}): Pressed => ({ key, altKey: false, ctrlKey: false, metaKey: false, ...held })

// The field with this search, its list open when something is typed.
function fieldOf(asked: Search, some: Partial<Field> = {}): Field {
  const list = suggestionsFor(asked, labels, engines)
  return {
    value: asked.text,
    isOpen: list !== null,
    suggestions: list?.suggestions ?? [],
    lit: list?.lit ?? 0,
    isCompleting: false,
    search: asked,
    chips: inOrder(asked, []).items,
    labels,
    ...some
  }
}
const closed = { isOpen: false }
const empty = fieldOf(noSearch())
const withChips = fieldOf(search('', { include: ['web'], words: ['foo'] }))
const threeChips = fieldOf(search('', { include: ['web'], words: ['foo', 'bar'] }))
const typed = fieldOf(search('foo'))
const lit = (index: number): KeyAction => ({ do: 'light', index })

for (const [title, pressed, field, action] of [
  ['Esc in an empty field is for the page', press('Escape'), empty, { do: 'page' }],
  ['Esc with a chip there is for the search', press('Escape'), withChips, { do: 'escape' }],
  ['Esc with a text is for the search', press('Escape'), typed, { do: 'escape' }],
  ['Esc with only spaces typed is for the search', press('Escape'), { ...empty, value: ' ' }, { do: 'escape' }],
  ['Delete in an empty field is for the page', press('Delete'), empty, { do: 'page' }],
  ['Delete in an empty field is for the page, chips or not', press('Delete'), withChips, { do: 'page' }],
  ['Delete in a text is for the field', press('Delete'), typed, { do: 'type' }],
  ['Delete in a text is for the field, the list closed too', press('Delete'), { ...typed, ...closed }, { do: 'type' }],
  ['Delete with the list open is for the field', press('Delete'), { ...empty, isOpen: true }, { do: 'type' }],
  ['Ctrl+A in an empty field is for the page', press('a', { ctrlKey: true }), empty, { do: 'page' }],
  ['Cmd+A in an empty field is for the page', press('a', { metaKey: true }), empty, { do: 'page' }],
  ['Alt+A in an empty field is for the field', press('a', { altKey: true }), empty, { do: 'type' }],
  ['Ctrl+A in a text is for the field', press('a', { ctrlKey: true }), typed, { do: 'type' }],
  ['a character is for the field', press('a'), empty, { do: 'type' }],
  ['Backspace in a text is for the field', press('Backspace'), fieldOf(search('foo', { include: ['web'] })), { do: 'type' }],
  ['Backspace without a chip is for the field', press('Backspace'), empty, { do: 'type' }],
  ['Backspace removes the last chip', press('Backspace'), threeChips, { do: 'removeChip', search: search('', { include: ['web'], words: ['foo'] }) }],
  ['Down moves the light on', press('ArrowDown'), typed, lit(1)],
  ['Down lights the first when none is lit', press('ArrowDown'), fieldOf(search('+')), lit(0)],
  ['Down from the last goes to the sparks', press('ArrowDown'), { ...typed, lit: 1 }, { do: 'toSparks' }],
  ['Down with the list closed goes to the sparks', press('ArrowDown'), { ...typed, ...closed }, { do: 'toSparks' }],
  ['Up moves the light back', press('ArrowUp'), { ...typed, lit: 1 }, lit(0)],
  ['Up from the first goes to the last', press('ArrowUp'), typed, lit(1)],
  ['Up lights the last when none is lit', press('ArrowUp'), fieldOf(search('+')), lit(3)],
  ['Up with the list closed does nothing', press('ArrowUp'), { ...typed, ...closed }, { do: 'nothing' }],
  ['Enter with the list closed goes to the sparks', press('Enter'), { ...typed, ...closed }, { do: 'toSparks' }],
  ['Enter in an empty field goes to the sparks', press('Enter'), empty, { do: 'toSparks' }],
  ['Enter on a sign alone does nothing', press('Enter'), fieldOf(search('+')), { do: 'nothing' }],
  [
    'Enter only empties the field when the label is a chip already',
    press('Enter'),
    fieldOf(search('+web', { include: ['web'] })),
    { do: 'emptyField', search: search('', { include: ['web'] }) }
  ],
  ['Tab with nothing to complete is for the field', press('Tab'), { ...typed, isCompleting: true }, { do: 'type' }],
  ['Tab completes a label', press('Tab'), { ...fieldOf(search('+ne')), isCompleting: true }, { do: 'complete', text: '+news' }],
  ['Tab completes to the label lit', press('Tab'), { ...fieldOf(search('-we')), isCompleting: true, lit: 2 }, { do: 'complete', text: '-a web page' }],
  ['Tab completes nothing with the list closed', press('Tab'), { ...fieldOf(search('+ne')), isCompleting: true, ...closed }, { do: 'type' }],
  ['Right inside the text completes nothing', press('ArrowRight'), fieldOf(search('+ne')), { do: 'type' }]
] satisfies [string, Pressed, Field, KeyAction][]) {
  test(title, () => {
    assert.deepEqual(keyAction(pressed, field), action)
  })
}

test('Enter takes the one lit, in a new tab with Ctrl, Alt or Cmd', () => {
  const suggestion: Suggestion | undefined = typed.suggestions[1]
  assert.equal(suggestion?.kind, 'web')
  const onWeb = { ...typed, lit: 1 }
  assert.deepEqual(keyAction(press('Enter'), onWeb), { do: 'take', suggestion, newTab: false })
  for (const held of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    assert.deepEqual(keyAction(press('Enter', held), onWeb), { do: 'take', suggestion, newTab: true })
  }
})

test('each Esc does one step: the list, the marks, the search, then it leaves the field', () => {
  assert.equal(escapeStep(typed, true), 'closeList')
  assert.equal(escapeStep({ ...typed, ...closed }, true), 'unmark')
  assert.equal(escapeStep({ ...typed, ...closed }, false), 'clearSearch')
  assert.equal(escapeStep(withChips, false), 'clearSearch')
  assert.equal(escapeStep({ ...empty, value: ' ' }, false), 'clearSearch')
  assert.equal(escapeStep(empty, false), 'leave')
})
