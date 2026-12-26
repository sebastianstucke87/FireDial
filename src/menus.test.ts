import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { Lists } from './lists.ts'
import { marksOnSpark, marksOnView, pageMenu, previewEntries, sparkMenu, viewMenu } from './menus.ts'
import type { MenuAction, MenuEntry, MenuState } from './menus.ts'
import { nothingElse } from './marks.ts'
import type { Marks } from './marks.ts'
import { LabelName, makeView, SparkId, SparkUrl, ThumbId, toLabel, ViewId } from './model.ts'
import type { Spark, View } from './model.ts'

// There's no page here: the user's words stay plain ones in a block.
vi.mock('./ui/usertext.ts', () => ({ userText: (text: string) => ({ userText: text }) }))

const name = (text: string): LabelName => LabelName.parse(text)
const spark = (id: number, title: string, labels: string, thumb: string | null = null): Spark => ({
  id: SparkId.parse(id),
  title: toLabel(title),
  url: SparkUrl.parse(`https://${title.toLowerCase()}.test/`),
  thumb: thumb === null ? null : ThumbId.parse(thumb),
  labels: labels.split(' ').filter(Boolean).map(name)
})
const alpha = spark(1, 'Alpha', 'news')
const beta = spark(2, 'Beta', 'web')
const gamma = spark(3, 'Gamma', 'news web')
const delta = spark(4, 'Delta', '')
const sparks = [alpha, beta, gamma, delta]

const lists = new Lists()
const own = (id: number, title: string): View => makeView(ViewId.parse(id), 'normal', name(title))
const labelView = (title: string): View => makeView(lists.idOf(name(title)), 'normal', name(title))
const news = own(1, 'news')
const mine = own(2, 'Mine')
const all = makeView(ViewId.parse(0), 'all', name('All'))
const unlabeled = makeView(ViewId.parse(900_000_003), 'all', name('Unlabeled'))
const newsLabel = labelView('news')
const web = labelView('web')

const shown = new Map<View, Spark[]>([
  [news, [alpha, gamma]],
  [mine, []],
  [all, sparks],
  [unlabeled, [delta]],
  [newsLabel, [alpha, gamma]],
  [web, [beta, gamma]]
])

type Given = Partial<Omit<MenuState, 'marks'>> & { marks?: Partial<Marks> }
const state = ({ marks = {}, ...rest }: Given = {}): MenuState => ({
  editing: false,
  narrow: false,
  searching: false,
  side: 'views',
  pageLabel: null,
  view: all,
  sparks,
  rows: [news, mine, newsLabel, web],
  sparksIn: (view) => shown.get(view) ?? [],
  ...rest,
  marks: nothingElse(marks)
})

const ids = (...some: Spark[]): SparkId[] => some.map((each) => each.id)
const texts = (entries: readonly MenuEntry[] | null): string[] =>
  (entries ?? []).map(({ label, off }) => `${typeof label === 'string' ? label : 'Remove from …'}${off ? ' (off)' : ''}`)
const does = (entries: readonly MenuEntry[] | null, label: string): MenuAction | undefined => entries?.find((entry) => entry.label === label)?.does

// A right-click: first what it marks, then the menu.
function onSpark(given: Given, clicked: Spark): { marks: Marks; menu: MenuEntry[] } {
  const before = state(given)
  const marks = marksOnSpark(before, clicked.id) ?? before.marks
  return { marks, menu: sparkMenu({ ...before, marks }, clicked) }
}
function onView(given: Given, clicked: View): { marks: Marks; menu: MenuEntry[] } {
  const before = state(given)
  const marks = marksOnView(before, clicked) ?? before.marks
  return { marks, menu: viewMenu({ ...before, marks }, clicked) }
}

const ONE = ['Open in new tab', 'Edit spark', 'Edit labels', 'Add view', 'Refresh preview', 'Clear preview (off)', 'Copy URL', 'Delete']
const MARKED = ['Open all', 'Edit labels', 'Add view', 'Refresh previews', 'Clear previews (off)', 'Delete']
const MIXED = ['Open all', 'Delete']

const markedOfTwo = { sparks: ids(alpha, delta) }
const deltaAndNews = { sparks: ids(delta), views: [news.id] }
const deltaAndWeb = { sparks: ids(delta), labels: [name('web')] }

const SPARK_MENUS: [string, Given, Spark, string[]][] = [
  ['M1', {}, alpha, ONE],
  ['M2', { editing: true }, alpha, ONE],
  ['M3', { editing: true, marks: markedOfTwo }, delta, MARKED],
  ['M4', { editing: true, marks: markedOfTwo }, beta, ONE],
  ['M43', { editing: true, marks: deltaAndNews }, delta, MIXED],
  ['M45', { editing: true, marks: deltaAndWeb }, delta, MIXED],
  ['M54', { editing: true, marks: deltaAndNews }, beta, ONE]
]

test('a spark has the menu of the rules', () => {
  for (const [rule, given, clicked, expected] of SPARK_MENUS) assert.deepEqual(texts(onSpark(given, clicked).menu), expected, rule)
})

const VIEW_MENUS: [string, Given, View, string[]][] = [
  ['M5', {}, news, ['Open all', 'Edit view', 'Delete']],
  ['M6', {}, mine, ['Open all (off)', 'Edit view', 'Delete']],
  ['M7', { side: 'labels' }, web, ['Open all', 'Edit label', 'Add view', 'Delete']],
  ['M8', { editing: true, marks: { labels: [name('news'), name('web')] } }, web, ['Open all', 'Add view', 'Delete']],
  ['M44', { editing: true, marks: deltaAndNews }, news, MIXED],
  ['M46', { editing: true, marks: deltaAndWeb }, web, MIXED],
  ['M55', { editing: true, marks: deltaAndNews }, mine, ['Open all (off)', 'Edit view', 'Delete']],
  ['M57', { editing: true, marks: { views: [news.id, mine.id] } }, mine, MIXED],
  ['M61', {}, all, ['Open all']],
  ['M79', { editing: true, searching: true, marks: { views: [news.id], labels: [name('web')] } }, news, MIXED],
  ['M80', { editing: true, searching: true, marks: { views: [news.id], labels: [name('web')] } }, web, MIXED],
  ['M86', { editing: true }, news, ['Open all', 'Edit view', 'Delete']],
  ['M87', { editing: true, side: 'labels' }, web, ['Open all', 'Edit label', 'Add view', 'Delete']],
  ['a built-in entry only opens', {}, unlabeled, ['Open all']]
]

test('a view or a label has the menu of the rules', () => {
  for (const [rule, given, clicked, expected] of VIEW_MENUS) assert.deepEqual(texts(onView(given, clicked).menu), expected, rule)
})

const PAGE_MENUS: [string, Given, string[]][] = [
  ['M59', {}, ['Add spark', 'Add view', 'Edit']],
  ['M60', { editing: true, view: news }, ['Add spark', 'Add view', 'Edit view', 'Done']],
  ['M91', { side: 'labels', view: web }, ['Add spark', 'Add label', 'Edit']],
  ['M92', { side: 'labels', view: web, editing: true }, ['Add spark', 'Add label', 'Done']],
  ['a search adds a view, also beside the labels', { side: 'labels', searching: true, editing: true, view: news }, ['Add spark', 'Add view', 'Done']],
  ['no view is open', { editing: true, view: undefined }, ['Add spark', 'Add view', 'Done']],
  ['a built-in one has no filter', { editing: true }, ['Add spark', 'Add view', 'Done']]
]

test('the page has the menu of the rules', () => {
  for (const [rule, given, expected] of PAGE_MENUS) assert.deepEqual(texts(pageMenu(state(given))), expected, rule)
})

const MARKS: [string, Given, Spark | View, Partial<Marks> | null][] = [
  ['M71', { editing: true }, alpha, { sparks: ids(alpha) }],
  ['M73', { editing: true, marks: deltaAndNews }, beta, { sparks: ids(beta) }],
  ['M74', { editing: true, marks: deltaAndNews }, mine, { views: [mine.id] }],
  ['M75', { editing: true, marks: { sparks: ids(delta) } }, web, { labels: [name('web')] }],
  ['M76', { editing: true, marks: { sparks: ids(delta) } }, all, null],
  ['M77', {}, alpha, null],
  ['M78', {}, news, null],
  ['a marked spark keeps the marks', { editing: true, marks: markedOfTwo }, delta, null],
  ['a marked view keeps the marks', { editing: true, marks: deltaAndNews }, news, null],
  ['a label is marked whatever its case', { editing: true, marks: { labels: [name('WEB')] } }, web, null]
]

test('in Edit a right-click marks what was not marked, built-in views leave the marks alone', () => {
  for (const [rule, given, clicked, expected] of MARKS) {
    const marks = 'url' in clicked ? marksOnSpark(state(given), clicked.id) : marksOnView(state(given), clicked)
    assert.deepEqual(marks, expected && nothingElse(expected), rule)
  }
})

test('every entry of a spark says what it does, with its icon', () => {
  const thumbed = spark(5, 'Eps', 'news', 'thumb')
  const menu = onSpark({ sparks: [thumbed], view: news, pageLabel: name('news') }, thumbed).menu
  assert.deepEqual(menu, [
    { icon: 'open', label: 'Open in new tab', does: { do: 'open in new tab', url: thumbed.url } },
    { icon: 'edit', label: 'Edit spark', does: { do: 'edit spark', spark: thumbed } },
    { icon: 'tag', label: 'Edit labels', does: { do: 'edit labels', sparks: ids(thumbed) } },
    { icon: 'plus', label: 'Add view', does: { do: 'add view of sparks', sparks: ids(thumbed) } },
    { icon: 'sync', label: 'Refresh preview', does: { do: 'refresh previews', sparks: [thumbed] } },
    { icon: 'image-off', label: 'Clear preview', does: { do: 'clear previews', sparks: [thumbed] }, off: false },
    { icon: 'copy', label: 'Copy URL', does: { do: 'copy URL', url: thumbed.url } },
    { icon: 'x', label: ['Remove from ', { userText: 'news' }], does: { do: 'remove from page', sparks: ids(thumbed) }, off: false },
    { icon: 'trash', label: 'Delete', does: { do: 'delete', held: nothingElse({ sparks: ids(thumbed) }) } }
  ])
})

test('marked sparks are opened, labeled and deleted together, in their order', () => {
  const marks = { sparks: ids(delta, alpha) }
  const { menu } = onSpark({ marks }, delta)
  assert.deepEqual(menu[0], { icon: 'open', label: 'Open all', does: { do: 'open all', urls: [alpha.url, delta.url] }, off: false })
  assert.deepEqual(does(menu, 'Edit labels'), { do: 'edit labels', sparks: ids(delta, alpha) })
  assert.deepEqual(does(menu, 'Add view'), { do: 'add view of sparks', sparks: ids(delta, alpha) })
  assert.deepEqual(does(menu, 'Refresh previews'), { do: 'refresh previews', sparks: [alpha, delta] })
  assert.deepEqual(does(menu, 'Delete'), { do: 'delete', held: nothingElse({ sparks: ids(alpha, delta) }) })
})

test('a marked spark that is gone leaves the menu of the one left', () => {
  const { menu } = onSpark({ marks: { sparks: [SparkId.parse(99), alpha.id] } }, alpha)
  assert.deepEqual(texts(menu), ONE)
  assert.deepEqual(does(menu, 'Add view'), { do: 'add view of sparks', sparks: [99, 1] })
})

test('one spark marked is like none: another one has its own menu', () => {
  const { menu } = onSpark({ marks: { sparks: ids(alpha) } }, beta)
  assert.deepEqual(texts(menu), ONE)
  assert.deepEqual(does(menu, 'Add view'), { do: 'add view of sparks', sparks: ids(beta) })
})

const REMOVE: [string, Given, Spark, string | undefined][] = [
  ['the spark has the label', { pageLabel: name('news') }, alpha, 'Remove from …'],
  ['a filter shows it', { pageLabel: name('news') }, delta, 'Remove from … (off)'],
  ['a search', { pageLabel: name('news'), searching: true }, alpha, undefined],
  ['no label', {}, alpha, undefined]
]

test('in a view or a label, the menu takes sparks out of it', () => {
  for (const [rule, given, clicked, expected] of REMOVE)
    assert.equal(
      texts(onSpark(given, clicked).menu).find((text) => text.startsWith('Remove')),
      expected,
      rule
    )
  const marked = onSpark({ marks: markedOfTwo, pageLabel: name('news') }, alpha).menu
  assert.deepEqual(marked.at(-2), {
    icon: 'x',
    label: ['Remove from ', { userText: 'news' }],
    does: { do: 'remove from page', sparks: ids(alpha, delta) },
    off: false
  })
})

test('a mix opens every spark of it once and deletes all that is marked', () => {
  const marks = { sparks: ids(alpha, delta), views: [news.id], labels: [name('web')] }
  const { menu } = onView({ editing: true, marks }, news)
  assert.deepEqual(menu, [
    { icon: 'open', label: 'Open all', does: { do: 'open all', urls: [alpha, delta, gamma, beta].map((each) => each.url) }, off: false },
    { icon: 'trash', label: 'Delete', does: { do: 'delete', held: nothingElse(marks) } }
  ])
})

test('every entry of a view or a label says what it does, with its icon', () => {
  assert.deepEqual(onView({}, news).menu.slice(1), [
    { icon: 'funnel', label: 'Edit view', does: { do: 'edit view', view: news } },
    { icon: 'trash', label: 'Delete', does: { do: 'delete', held: nothingElse({ views: [news.id] }) } }
  ])
  assert.deepEqual(onView({}, web).menu.slice(1), [
    { icon: 'edit', label: 'Edit label', does: { do: 'edit label', id: web.id } },
    { icon: 'plus', label: 'Add view', does: { do: 'add view of labels', labels: [name('web')] } },
    { icon: 'trash', label: 'Delete', does: { do: 'delete', held: nothingElse({ labels: [name('web')] }) } }
  ])
})

test('marked views and labels open each spark once and go together', () => {
  const marks = { labels: [name('web'), name('news')] }
  const { menu } = onView({ marks }, web)
  assert.deepEqual(does(menu, 'Open all'), { do: 'open all', urls: [alpha, gamma, beta].map((each) => each.url) })
  assert.deepEqual(does(menu, 'Add view'), { do: 'add view of labels', labels: [name('news'), name('web')] })
  assert.deepEqual(does(menu, 'Delete'), { do: 'delete', held: nothingElse({ labels: [name('news'), name('web')] }) })
})

test('views and labels marked without sparks go as rows, in the order of the lists', () => {
  const { menu } = onView({ marks: { views: [mine.id, news.id], labels: [name('web')] } }, news)
  assert.deepEqual(does(menu, 'Delete'), { do: 'delete', held: nothingElse({ views: [news.id, mine.id], labels: [name('web')] }) })
})

test('an unmarked row outside Edit is alone, whatever else is marked', () => {
  const { menu } = onView({ marks: { views: [news.id, mine.id] } }, web)
  assert.deepEqual(does(menu, 'Open all'), { do: 'open all', urls: [beta.url, gamma.url] })
})

test('every entry of the page says what it does, with its icon', () => {
  assert.deepEqual(pageMenu(state({ editing: true, view: news, marks: markedOfTwo })), [
    { icon: 'plus', label: 'Add spark', does: { do: 'add spark' } },
    { icon: 'plus', label: 'Add view', does: { do: 'add name', sparks: ids(alpha, delta) } },
    { icon: 'funnel', label: 'Edit view', does: { do: 'edit view', view: news } },
    { icon: 'edit', label: 'Done', does: { do: 'set edit', on: false } }
  ])
  const searched = pageMenu(state({ searching: true }))
  assert.deepEqual(does(searched, 'Add view'), { do: 'add view of search' })
  assert.deepEqual(does(searched, 'Edit'), { do: 'set edit', on: true })
})

test('the narrow window only opens and copies', () => {
  assert.deepEqual(texts(onSpark({ narrow: true }, alpha).menu), ['Open in new tab', 'Copy URL'])
  assert.deepEqual(texts(onSpark({ narrow: true, marks: markedOfTwo }, alpha).menu), ['Open all'])
  assert.deepEqual(texts(onSpark({ narrow: true, marks: deltaAndNews }, delta).menu), ['Open all'])
  assert.deepEqual(texts(onView({ narrow: true }, news).menu), ['Open all'])
  assert.equal(pageMenu(state({ narrow: true })), null)
})

test('the Previews button offers what the menus do, clearing only where a preview is', () => {
  assert.deepEqual(texts(previewEntries([])), ['Refresh previews', 'Clear previews (off)'])
  assert.deepEqual(texts(previewEntries([alpha, spark(5, 'Eps', '', 'thumb')])), ['Refresh previews', 'Clear previews'])
})
