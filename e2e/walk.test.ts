// A random walk through the page as it's used: views made, filtered, merged, renamed and deleted,
// labels merged and deleted, sparks deleted, merged and labeled, menus, settings and the built-in views,
// undone and done again. After each step the grid, the sidebar and Edit view have to say the same as
// what's stored. The actions come shuffled like a deck of cards, so each has its turn before any comes
// again. WALK=7 takes another way, WALK_STEPS=200 a longer one.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { By, Key } from 'selenium-webdriver'
import { base, click, driver, drag, edit, home, js, list, press, row, rows, seed, stored, switchTo, tile, toasts, type, until, visible } from './seeded.ts'

const WALK = Number(process.env['WALK'] ?? 1)
const STEPS = Number(process.env['WALK_STEPS'] ?? 90)

interface Rule {
  all: boolean
  include: string[]
  exclude: string[]
  words: string[]
  order: string[]
  strict?: boolean
}
interface View {
  id: number
  kind: string
  title: string
  rule: Rule
}
interface Spark {
  id: number
  title: string
  url: string
  labels: string[]
}
interface State {
  views: View[]
  sparks: Spark[]
  labels: string[]
  prefs: Record<string, unknown>
  offline: number[] // the sparks a check found gone
}

// A seeded random number from 0 to 1 (mulberry32): the same way every time.
let state = WALK
function next(): number {
  state = (state + 0x6d2b79f5) | 0
  let mixed = Math.imul(state ^ (state >>> 15), state | 1)
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
}
const one = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] ?? assert.fail('nothing to pick from')
const two = <T>(from: readonly T[]): [T, T] => {
  const first = one(from)
  return [first, one(from.filter((each) => each !== first))]
}

const low = (names: readonly string[]): string[] => names.map((name) => name.toLowerCase())

// The chips, read as they stand there.
function says({ all, include, exclude, words }: Rule, spark: Spark): boolean {
  const [labels, text] = [low(spark.labels), [spark.title, spark.url, ...spark.labels].join('\n').toLowerCase()]
  const wanted = [...low(include).map((name) => labels.includes(name)), ...low(words).map((word) => text.includes(word))]
  return (all ? !wanted.includes(false) : wanted.includes(true)) && !low(exclude).some((name) => labels.includes(name))
}

const now = async (): Promise<State> => {
  const [views, sparks, labels] = [await stored<View[]>('views'), await stored<Spark[]>('sparks'), await stored<string[]>('labels')]
  const prefs = await stored<State['prefs']>('prefs')
  const offline: number[] = []
  for (const spark of sparks) if ((await stored<{ offline: boolean } | undefined>(`check:${spark.url}`))?.offline) offline.push(spark.id)
  return { views: views.filter((view) => view.kind === 'normal'), sparks, labels, prefs, offline }
}
const known = ({ views, sparks, labels }: State): string[] => [
  ...new Map(
    [...views.flatMap(({ rule }) => [...rule.include, ...rule.exclude]), ...sparks.flatMap((spark) => spark.labels), ...labels].map((name) => [
      name.toLowerCase(),
      name
    ])
  ).values()
]

const chips = (): Promise<string[]> =>
  js(`return [...document.querySelectorAll('#ruleBox .SearchChip, #ruleBox .RuleChip [data-word]')].map((chip) => {
    const { label, word } = chip.dataset
    return word !== undefined ? '?' + word : (chip.querySelector('use').getAttribute('href') === '#i-minus' ? '-' : '+') + label
  })`)
const chipsOf = ({ include, exclude, words }: Rule): string[] => [
  ...include.map((name) => `+${name}`),
  ...exclude.map((name) => `-${name}`),
  ...words.map((word) => `?${word}`)
]

interface Shown {
  open: string
  tiles: string[]
  counts: [string, number][]
}
const shown = (): Promise<Shown> =>
  js(`return {
    open: document.querySelector('.Rail .Group--active .Name')?.textContent ?? '',
    tiles: [...document.querySelectorAll('#sparks .Spark[data-id] .Title, #sparks .ViewTile .Title')].map((title) => title.textContent).sort(),
    counts: [...document.querySelectorAll('#groups .Group:not(.Group--fixed)')].map((row) => [row.querySelector('.Name').textContent, Number(row.querySelector('small').textContent)])
  }`)

// Duplicates, as spec/built-in.md says: the same name on the same domain, or the same page where one URL
// has all the parameters of the other. All sparks of the walk are on one domain.
function samePage(first: Spark, second: Spark): boolean {
  const [a, b] = [new URL(first.url), new URL(second.url)]
  if (a.pathname.replace(/\/$/, '') !== b.pathname.replace(/\/$/, '')) return false
  const has = (all: URL, of: URL): boolean => [...of.searchParams].every(([name, value]) => all.searchParams.getAll(name).includes(value))
  return has(a, b) || has(b, a)
}
function groups(sparks: readonly Spark[]): Spark[][] {
  let found: Spark[][] = []
  for (const spark of sparks) {
    const joins = found.filter((group) => group.some((each) => each.title === spark.title || samePage(each, spark)))
    found = [...found.filter((group) => !joins.includes(group)), [...joins.flat(), spark]]
  }
  return found.filter((group) => group.length > 1)
}

const names = (sparks: readonly Spark[]): string[] => sparks.map((spark) => spark.title).sort()
const members = (of: State, view: View): Spark[] => of.sparks.filter((spark) => says(view.rule, spark))
const emptyViews = (of: State): View[] => of.views.filter((view) => !members(of, view).length)
const emptyLabels = (of: State): string[] => known(of).filter((label) => !of.sparks.some((spark) => isIn(spark.labels, label)))
const unlabeled = ({ sparks }: State): Spark[] => sparks.filter((spark) => !spark.labels.length)

// What the built-in views list, and what they count.
const BUILT_IN: Record<string, (of: State) => [tiles: string[], count: number]> = {
  Duplicates: (of) => [names(groups(of.sparks).flat()), groups(of.sparks).length],
  Empty: (of) => {
    const tiles = [...emptyViews(of).map((view) => view.title), ...emptyLabels(of)].sort()
    return [tiles, tiles.length]
  },
  Offline: (of) => [names(of.sparks.filter((spark) => of.offline.includes(spark.id))), of.offline.length],
  Unlabeled: (of) => [names(unlabeled(of)), unlabeled(of).length]
}

// What the page should show of what's stored.
function wanted(of: State, open: string): Shown {
  const view = of.views.find((each) => each.title === open)
  const [tiles] = BUILT_IN[open]?.(of) ?? [names(view ? members(of, view) : of.sparks)]
  return { open, tiles, counts: of.views.map((each) => [each.title, members(of, each).length]) }
}

async function check(): Promise<void> {
  let seen = await shown()
  let right = seen
  await until('the page to say what is stored', async () => {
    if ((await list()) === 'Labels') await click('.Side [data-side=views]') // Undo leads to where the change was made
    seen = await shown()
    right = wanted(await now(), seen.open)
    return isDeepStrictEqual(seen, right)
  }).catch(() => {
    assert.deepEqual(seen, right, 'grid and sidebar')
  })
  const before = await now()
  const [, number = 0] = BUILT_IN[seen.open]?.(before) ?? []
  if (number) assert.equal(await js(`return ${row(seen.open)}.querySelector('small')?.textContent`), String(number), `the count of ${seen.open}`)
  const view = before.views.find((each) => each.title === seen.open)
  if (!view) return
  await openFilter()
  const label = ({ rule }: View): string[] => [...low(chipsOf(rule))].sort()
  assert.deepEqual(low(await chips()).sort(), label(view), 'the chips of Edit view')
  const on = await js<string[]>("return [...document.querySelectorAll('#ruleModal .RuleRow--on')].map((row) => row.dataset.label.toLowerCase()).sort()")
  assert.deepEqual(on, low([...view.rule.include, ...view.rule.exclude]).sort(), 'its rows')
  assert.equal(await js("return document.querySelector('#ruleMatch [aria-pressed=true]').dataset.value"), view.rule.all ? 'on' : 'off')
  const { length } = seen.tiles
  assert.equal(await js("return document.querySelector('#ruleCount').textContent"), `${length} ${length === 1 ? 'spark' : 'sparks'}`)
  await click(next() < 0.5 ? '#ruleModal [data-close]' : '#ruleModal [type=submit]')
  await until('closed', async () => !(await visible('#ruleModal')))
  assert.deepEqual(await now(), before, 'looked at only')
}

async function openFilter(): Promise<void> {
  await click('#viewFilter')
  await until('Edit view', () => visible('#ruleModal'))
}

// Not by the mouse: the list may still be scrolling to what just landed in it.
const tap = (name: string, ctrlKey = false): Promise<void> => js(`${row(name)}.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: ${ctrlKey} }))`)
// None for a view whose label has no spark while the labels are listed.
const openView = (): Promise<string | undefined> => js("return document.querySelector('.Rail .Group--active .Name')?.textContent")
async function show(name: string): Promise<void> {
  if ((await openView()) === name) return // a click into the open one's name would edit it
  await tap(name)
  await until(name, async () => (await openView()) === name)
}

const SPARKS: [title: string, path: string, ...labels: string[]][] = [
  ['Alpha', 'alpha', 'news', 'Work'],
  ['Beta', 'beta', 'web'],
  ['Gamma', 'gamma', 'news', 'web'],
  ['Delta', 'delta', 'Work'],
  ['Docs', 'docs', 'wiki'],
  ['Eta', 'eta', 'help', 'news'],
  ['Zeta', 'zeta'],
  // duplicates: the same name (the URLs differ), and the same page with more parameters
  ['Eta', 'eta-old', 'web'],
  ['Docs', 'docs?from=mail', 'help'],
  ['Mail', 'beta?from=mail'],
  ['Gone', 'gone']
]
const NAMES = ['Trip', 'Rome', 'Bus', 'Food', 'Sun', 'Ski', 'Tea', 'Zoo']
const titles = (of: State): string[] => of.views.map((view) => view.title)
const free = (of: State): string[] => NAMES.filter((name) => !low([...known(of), ...titles(of)]).includes(name.toLowerCase()))
const isIn = (names: readonly string[], name: string): boolean => low(names).includes(name.toLowerCase())

// Marks labels in their list, with All open.
async function markLabels(...names: string[]): Promise<void> {
  await switchTo('Labels')
  await show('All')
  for (const name of names) await tap(name, true)
}

// The labels, sparks and views a step takes away. All others are still there after it.
let gone: string[] = []
let goneSparks: number[] = []
let goneViews: number[] = []
// What Undo leads back to, where it isn't the state before the step. null: the spec has no Undo for it.
let back: State | null | undefined
function forget(): void {
  ;[gone, goneSparks, goneViews, back] = [[], [], [], undefined]
}

// Marks are a step's own: none are left for the next one.
const marks = (): Promise<number> => js("return document.querySelectorAll('.Spark--selected, .Group--marked').length")
async function unmark(): Promise<void> {
  if (!(await marks())) return
  await js('document.activeElement?.blur()')
  await press(Key.ESCAPE)
  await until('no marks', async () => (await marks()) === 0)
}

const sparkTile = (id: number): string => `document.querySelector('#sparks .Spark[data-id="${id}"]')`
async function markSparks(...sparks: Spark[]): Promise<void> {
  for (const { id } of sparks) {
    await until('the tile', () => js(`return ${sparkTile(id)} !== null`))
    await js(`${sparkTile(id)}.click()`)
  }
  await until('marked', async () => (await marks()) === sparks.length)
}
const some = <T>(from: readonly T[], most: number): T[] => {
  let left = [...from]
  const picked: T[] = []
  for (let count = 1 + Math.floor(next() * most); count > 0 && left.length; count--) {
    const each = one(left)
    left = left.filter((other) => other !== each)
    picked.push(each)
  }
  return picked
}

const pressKey = async (key: string): Promise<void> => {
  await js('document.activeElement?.blur()')
  await press(key)
}
// With the bar's button or with Del.
async function remove(): Promise<string> {
  const byKey = next() < 0.5
  if (byKey) await pressKey(Key.DELETE)
  else await click('#trash')
  return byKey ? 'Del' : 'Delete'
}

const isOpen = (): Promise<boolean> => js("return document.querySelector('dialog[open]') !== null")
const confirm = (): Promise<void> => click('dialog[open] .Modal__actions button:not([data-close])')
const closed = (): Promise<void> => until('closed', async () => !(await isOpen()))

const menuOpen = (): Promise<boolean> => visible('.ContextMenu')
async function rightClick(element: string): Promise<void> {
  await until('it', () => js(`return ${element} != null`))
  await js(`${element}.scrollIntoView({ block: 'center' })`)
  await driver
    .actions()
    .contextClick(await js<never>(`return ${element}`))
    .perform()
  await until('the menu', menuOpen)
}
const pick = (entry: string): Promise<void> =>
  js("[...document.querySelectorAll('.ContextMenu__item')].find((item) => item.textContent.trim() === arguments[0]).click()", entry)
async function escapeMenu(): Promise<void> {
  await press(Key.ESCAPE)
  await until('no menu', async () => !(await menuOpen()))
}

// Deletes the marked or right-clicked view, once asked.
async function deleteView(of: State, view: View): Promise<void> {
  await until('the question', () => visible('#deleteViewModal'))
  await click('#deleteViewModal [value=view]')
  goneViews = [view.id]
  await until('gone', async () => (await now()).views.length === of.views.length - 1)
  assert.deepEqual((await now()).sparks, of.sparks, 'the sparks stay')
}

async function addLabel(label: string): Promise<void> {
  await until('Edit labels', () => visible('#labelModal[open]'))
  await click('#labelPickText')
  await js("document.querySelector('#labelPickText').focus()")
  await press(label, Key.ENTER)
  await click('#labelSave')
}

// A built-in view, unless the settings hide it.
async function showEntry(name: string): Promise<boolean> {
  if (!(await js(`return ${row(name)}?.checkVisibility() === true`))) return false
  await show(name)
  return true
}
// Without the search chip that lists what was just changed, and the notification.
async function leave(): Promise<void> {
  await home()
  await edit()
}
const idsGone = (before: State, after: State): number[] => {
  const left = new Set(after.sparks.map((spark) => spark.id))
  return before.sparks.filter((spark) => !left.has(spark.id)).map((spark) => spark.id)
}

// spec/built-in.md: the newest stays with its name, with all the parameters when it is one page.
function assertMerged(after: State, group: readonly Spark[]): void {
  const newest = group.toSorted((a, b) => b.id - a.id)[0] ?? assert.fail('a group')
  const isOnePage = group.every((each) => group.every((other) => samePage(each, other)))
  const url = isOnePage ? (group.toSorted((a, b) => b.url.length - a.url.length)[0] ?? newest).url : newest.url
  const left = after.sparks.filter((spark) => group.some((each) => each.id === spark.id))
  assert.deepEqual(
    left.map((spark) => [spark.title, spark.url, low(spark.labels).sort()]),
    [[newest.title, url, [...new Set(low(group.flatMap((spark) => spark.labels)))].sort()]],
    `${names(group).join()} merged`
  )
}

// The settings the walk changes, and whether spec/settings.md has Undo for them.
const SETTINGS: Record<string, [values: string[], isUndone: boolean]> = {
  theme: [['light', 'dark', 'system'], true],
  color: [['firedial', 'rose', 'ocean', 'forest'], true],
  counts: [['on', 'off'], true],
  labels: [['hide', 'monochrome', 'solid', 'colorful'], true],
  titles: [['on', 'off'], true],
  shape: [['Bar', 'Line', 'Panel', 'Rectangle', 'Square'], true],
  previews: [['shot', 'icon'], false],
  'show-duplicates': [['on', 'off'], false],
  'show-empty': [['on', 'off'], false],
  'show-offline': [['on', 'off'], false],
  'show-unlabeled': [['on', 'off'], false]
}
// The keys of prefs the walk has changed: what Undo has to bring back.
const changed = new Set<string>()

// What each does. False when it can't be done now.
const STEP: Record<string, (of: State) => Promise<string | false>> = {
  'new view': async (of) => {
    if (!free(of).length) return false
    const name = one(free(of))
    await click('#newGroup')
    await press(name, Key.ENTER)
    await until('the view', async () => (await openView()) === name)
    await until('stored', async () => titles(await now()).includes(name))
    await openFilter()
    assert.deepEqual(await chips(), [`+${name}`], 'a new view asks for its own label')
    assert.equal(await js("return document.querySelector('#ruleModal .RuleRow--on')?.dataset.label"), name)
    await click('#ruleModal [data-close]')
    await until('closed', async () => !(await visible('#ruleModal')))
    return name
  },
  'edit view': async (of) => {
    if (!of.views.length) return false
    const view = one(of.views)
    await show(view.title)
    await openFilter()
    const did = []
    for (let count = 1 + Math.floor(next() * 3); count > 0; count--) {
      const roll = next()
      if (roll < 0.65) {
        const [label, sign] = [one(known(of)), one(['plus', 'minus'])]
        did.push(`${sign} ${label}`)
        await js(
          "[...document.querySelectorAll('#ruleModal .RuleRow')].find((row) => row.dataset.label === arguments[0]).querySelector(`[data-sign=${arguments[1]}]`).click()",
          label,
          sign
        )
      } else if (roll < 0.8) {
        const word = one(['alp', 'news', 'docs', 'trip'])
        did.push(word)
        await driver.findElement(By.css('#ruleText')).click()
        await press(word, Key.ENTER)
      } else {
        const value = one(['on', 'off'])
        did.push(`match ${value}`)
        await click(`#ruleMatch [data-value=${value}]`)
      }
    }
    const picked = low(await chips()).sort()
    const [{ tiles }, all] = [await shown(), await js("return document.querySelector('#ruleMatch [aria-pressed=true]').dataset.value === 'on'")]
    const isSaved = next() < 0.8
    await click(isSaved ? '#ruleModal [type=submit]' : '#ruleModal [data-close]')
    await until('closed', async () => !(await visible('#ruleModal')))
    if (!isSaved) return `${view.title}: ${did.join()}, cancelled`
    await until('saved', async () => {
      const saved = (await now()).views.find((each) => each.id === view.id)
      return saved !== undefined && saved.rule.all === all && isDeepStrictEqual(low(chipsOf(saved.rule)).sort(), picked)
    })
    assert.deepEqual((await shown()).tiles, tiles, 'saved, the grid stays as it was while editing')
    return `${view.title}: ${did.join()}`
  },
  merge: async (of) => {
    if (of.views.length < 2) return false
    const [first, second] = two(of.views)
    const held = [first, second].map((view) => members(of, view))
    await show(first.title)
    await tap(second.title, true)
    await click('#merge')
    if ([first, second].some(({ rule }) => rule.all && rule.include.length + rule.words.length > 1)) {
      const isRefused = await until('one view, or why not', async () => {
        const { views } = await now()
        return views.length === of.views.length - 1 || (await toasts()).includes("Views with Match all can't be merged")
      }).then(async () => (await now()).views.length === of.views.length)
      if (isRefused) {
        assert.deepEqual(await now(), of, 'nothing changed')
        goneViews = []
        await leave() // without the marks and the notification
        return `${first.title} and ${second.title}, refused`
      }
    }
    await until('one view', async () => (await now()).views.length === of.views.length - 1)
    const after = await now()
    const left = after.views.find((view) => view.id === first.id) ?? assert.fail('the first marked stays')
    const titlesIn = after.sparks.filter((spark) => says(left.rule, spark)).map((spark) => spark.title + spark.url)
    goneViews = [second.id]
    for (const spark of held.flat()) assert.ok(titlesIn.includes(spark.title + spark.url), `${spark.title} is still there`)
    if (!first.rule.all && !second.rule.all) {
      for (const { rule } of [first, second]) {
        for (const name of rule.include) assert.ok(isIn(left.rule.include, name), `${name} is still asked for`)
        for (const word of rule.words) assert.ok(isIn(left.rule.words, word), `${word} is still asked for`)
      }
    }
    return `${first.title} and ${second.title}`
  },
  rename: async (of) => {
    if (!of.views.length || !free(of).length) return false
    const [view, to] = [one(of.views), one(free(of))]
    gone = [view.title]
    await show(view.title)
    await js("document.querySelector('#groups .Group--active .NameInput').focus()")
    await until('the field', () => js("return document.activeElement?.matches('#groups .NameInput') === true"))
    await type(to)
    await until('renamed', async () => titles(await now()).includes(to))
    return `${view.title} to ${to}`
  },
  'a spark on a view': async (of) => {
    const single = of.sparks.filter((spark) => of.sparks.filter((each) => each.title === spark.title).length === 1)
    if (!of.views.length || !single.length) return false
    const [spark, view] = [one(single), one(of.views)]
    await show('All')
    await until('its tile', () => js(`return ${tile(spark.title)} !== undefined`))
    await drag(tile(spark.title), row(view.title))
    await until('labeled', async () => {
      const there = (await now()).sparks.find((each) => each.title === spark.title)
      return isIn(there?.labels ?? [], view.title)
    })
    const after = await now()
    const [dropped, on] = [after.sparks.find((each) => each.title === spark.title), after.views.find((each) => each.id === view.id)]
    assert.ok(dropped && on)
    if (!on.rule.all && !on.rule.exclude.some((name) => isIn(dropped.labels, name))) assert.ok(says(on.rule, dropped), 'it shows there')
    return `${spark.title} on ${view.title}`
  },
  'a label on a view': async (of) => {
    if (!of.views.length) return false
    const view = one(of.views)
    const label = one(known(of))
    if (label.toLowerCase() === view.title.toLowerCase()) return false
    await switchTo('Labels')
    if (!(await rows()).includes(label)) {
      await switchTo('Views')
      return false
    }
    await drag(row(label), row(view.title), "document.querySelector('.Side [data-side=views]')")
    await until('dropped', async () => {
      const rule = (await now()).views.find((each) => each.id === view.id)?.rule
      return rule !== undefined && !low(rule.exclude).includes(label.toLowerCase()) && (rule.all || low(rule.include).includes(label.toLowerCase()))
    })
    await until('the labels again', async () => (await list()) === 'Labels')
    await switchTo('Views')
    return `${label} on ${view.title}`
  },
  'view from labels': async (of) => {
    await switchTo('Labels')
    const all = await rows()
    if (all.length < 2) {
      await switchTo('Views')
      return false
    }
    const [first, second] = two(all)
    await show(first)
    await tap(second, true)
    await click('#viewFilter')
    await until('its name to type over', () => js("return document.activeElement.matches('.Group--naming .NameInput')"))
    await press(Key.ENTER)
    await until('the view', async () => (await now()).views.length === of.views.length + 1)
    await until('the views', async () => (await list()) === 'Views')
    const made = (await now()).views.find((view) => !of.views.some((each) => each.id === view.id)) ?? assert.fail('a new view')
    assert.deepEqual(low(made.rule.include).sort(), low([made.title, first, second]).sort(), 'its own label and both')
    return `${first} and ${second}`
  },
  'merge labels': async (of) => {
    if (known(of).length < 2) return false
    const [first, second] = two(known(of))
    await markLabels(first, second)
    assert.deepEqual(low(await rows()).sort(), low(known(of)).sort(), 'every label is listed')
    await click('#merge')
    gone = [second]
    await until('one label', async () => !isIn(known(await now()), second))
    const after = await now()
    assert.deepEqual(titles(after), titles(of), 'the views stay')
    const had = ({ sparks }: State, ...names: string[]): string[] =>
      sparks.filter((spark) => names.some((name) => isIn(spark.labels, name))).map(({ title }) => title)
    assert.deepEqual(had(after, first), had(of, first, second), 'on the sparks of both')
    await switchTo('Views')
    return `${first} and ${second}`
  },
  'delete a label': async (of) => {
    if (known(of).length < 5) return false
    const label = one(known(of))
    await markLabels(label)
    await click('#trash')
    gone = [label]
    await until('gone', async () => !isIn(known(await now()), label))
    const after = await now()
    assert.deepEqual(titles(after), titles(of), 'the views stay')
    assert.equal(after.sparks.length, of.sparks.length, 'and the sparks')
    await switchTo('Views')
    return label
  },
  delete: async (of) => {
    if (of.views.length < 3) return false
    const view = one(of.views)
    await show('All')
    await tap(view.title, true)
    await click('#trash')
    await deleteView(of, view)
    return view.title
  },
  'delete sparks': async (of) => {
    if (of.sparks.length < 5) return false
    const picked = some(of.sparks, 3)
    await show('All')
    await markSparks(...picked)
    goneSparks = picked.map((spark) => spark.id)
    const how = await remove()
    await until('gone', async () => (await now()).sparks.length === of.sparks.length - picked.length)
    const after = await now()
    assert.deepEqual(
      idsGone(of, after).toSorted((a, b) => a - b),
      goneSparks.toSorted((a, b) => a - b),
      'the marked ones'
    )
    assert.deepEqual(after.views.length, of.views.length, 'the views stay')
    return `${names(picked).join()} with ${how}`
  },
  'merge two sparks': async (of) => {
    const found = groups(of.sparks)
    if (!found.length || !(await showEntry('Duplicates'))) return false
    const [first, second] = two(one(found))
    await markSparks(first, second)
    await click('#merge')
    const asks = !samePage(first, second)
    if (asks) {
      await until('the question', isOpen)
      await confirm()
    }
    await until('one spark', async () => (await now()).sparks.length === of.sparks.length - 1)
    await closed()
    const after = await now()
    goneSparks = idsGone(of, after)
    assertMerged(after, [first, second])
    await leave()
    return `${first.title} and ${second.title}`
  },
  'merge duplicates': async (of) => {
    const found = groups(of.sparks)
    if (!found.length || !(await showEntry('Duplicates'))) return false
    await click('#viewFilter')
    if (found.some((group) => group.some((each) => group.some((other) => !samePage(each, other))))) {
      await until('the question', isOpen)
      await confirm()
    }
    const length = of.sparks.length - found.flat().length + found.length
    await until('merged', async () => (await now()).sparks.length === length)
    await closed()
    const after = await now()
    goneSparks = idsGone(of, after)
    for (const group of found) assertMerged(after, group)
    await leave()
    return `${found.length} groups`
  },
  'Esc with marks': async (of) => {
    const what = one(['sparks', 'views', 'labels'])
    if (what === 'sparks') {
      if (!of.sparks.length) return false
      await show('All')
      await markSparks(...some(of.sparks, 3))
    } else if (what === 'views') {
      if (!of.views.length) return false
      await show('All')
      for (const view of some(of.views, 2)) await tap(view.title, true)
    } else await markLabels(...some(known(of), 2))
    await until('marks', async () => (await marks()) > 0)
    await pressKey(Key.ESCAPE)
    await until('no marks', async () => (await marks()) === 0)
    assert.equal(await js("return document.body.classList.contains('editing')"), true, 'Edit stays on')
    assert.deepEqual(await now(), of, 'nothing changed')
    if (what === 'labels') await switchTo('Views')
    return what
  },
  'Esc with something open': async (of) => {
    const what = one(['Edit view', 'the question', 'a menu'])
    if (what === 'a menu') {
      if (!of.sparks.length) return false
      await show('All')
      await rightClick(sparkTile(one(of.sparks).id))
      await escapeMenu()
    } else {
      if (!of.views.length) return false
      const view = one(of.views)
      if (what === 'Edit view') {
        await show(view.title)
        await openFilter()
      } else {
        await show('All')
        await tap(view.title, true)
        await click('#trash')
        await until('the question', isOpen)
      }
      await press(Key.ESCAPE)
      await closed()
    }
    assert.deepEqual(await now(), of, 'nothing changed')
    return what
  },
  'Del on a view': async (of) => {
    if (of.views.length < 3) return false
    const view = one(of.views)
    await show('All')
    await tap(view.title, true)
    await pressKey(Key.DELETE)
    await deleteView(of, view)
    return view.title
  },
  'Del on a label': async (of) => {
    if (known(of).length < 5) return false
    const label = one(known(of))
    await markLabels(label)
    gone = [label]
    await pressKey(Key.DELETE)
    await until('gone', async () => !isIn(known(await now()), label))
    const after = await now()
    assert.deepEqual(titles(after), titles(of), 'the views stay')
    assert.equal(after.sparks.length, of.sparks.length, 'and the sparks')
    await switchTo('Views')
    return label
  },
  "a spark's menu": async (of) => {
    if (of.sparks.length < 5) return false
    const spark = one(of.sparks)
    const entry = one(['Delete', 'Edit labels', 'Add view', 'Edit spark', 'none'])
    if (entry === 'Add view' && !free(of).length) return false
    await show('All')
    await rightClick(sparkTile(spark.id))
    const there = async (): Promise<Spark | undefined> => (await now()).sparks.find((each) => each.id === spark.id)
    if (entry === 'none') await escapeMenu()
    else await pick(entry)
    if (entry === 'Delete') {
      goneSparks = [spark.id]
      await until('gone', async () => (await there()) === undefined)
      assert.equal((await now()).sparks.length, of.sparks.length - 1, 'only this one')
    } else if (entry === 'Edit spark') {
      await until('the dialog', isOpen)
      await click('dialog[open] [data-close]')
      await closed()
      assert.deepEqual(await now(), of, 'nothing changed')
    } else if (entry === 'Edit labels') {
      const label = one([...known(of), ...free(of)].filter((each) => !isIn(spark.labels, each)))
      await addLabel(label)
      await closed()
      await until('labeled', async () => isIn((await there())?.labels ?? [], label))
      assert.deepEqual(low((await there())?.labels ?? []).sort(), low([...spark.labels, label]).sort(), 'one label more')
    } else if (entry === 'Add view') {
      const name = one(free(of))
      await until('the name field', () => js("return document.activeElement?.matches('.NameInput') === true"))
      await type(name)
      await until('the view', async () => titles(await now()).includes(name))
      await until('labeled', async () => isIn((await there())?.labels ?? [], name))
    } else assert.deepEqual(await now(), of, 'nothing changed')
    return `${spark.title}: ${entry}`
  },
  "a view's menu": async (of) => {
    if (of.views.length < 3) return false
    const view = one(of.views)
    const entry = one(['Delete', 'Edit view', 'none'])
    await show('All')
    await rightClick(row(view.title))
    if (entry === 'none') await escapeMenu()
    else await pick(entry)
    if (entry === 'Delete') await deleteView(of, view)
    else if (entry === 'Edit view') {
      await until('Edit view', () => visible('#ruleModal'))
      await click('#ruleModal [data-close]')
      await closed()
    }
    if (entry !== 'Delete') assert.deepEqual(await now(), of, 'nothing changed')
    return `${view.title}: ${entry}`
  },
  "a label's menu": async (of) => {
    if (known(of).length < 5) return false
    const label = one(known(of))
    const entry = one(isIn(titles(of), label) ? ['Delete', 'none'] : ['Delete', 'Add view', 'none'])
    await switchTo('Labels')
    await show('All')
    await rightClick(row(label))
    if (entry === 'none') await escapeMenu()
    else await pick(entry)
    if (entry === 'Delete') {
      gone = [label]
      await until('gone', async () => !isIn(known(await now()), label))
      assert.deepEqual(titles(await now()), titles(of), 'the views stay')
      assert.equal((await now()).sparks.length, of.sparks.length, 'and the sparks')
    } else if (entry === 'Add view') {
      await until('the view', async () => (await now()).views.length === of.views.length + 1)
      if (await js("return document.activeElement?.matches('.NameInput') === true")) await press(Key.ENTER)
    } else assert.deepEqual(await now(), of, 'nothing changed')
    await switchTo('Views')
    return `${label}: ${entry}`
  },
  setting: async (of) => {
    const [name, [values, isUndone]] = one(Object.entries(SETTINGS))
    await show('All')
    const value = one(values)
    const button = `document.querySelector('[data-setting=${name}] [data-value=${value}]')`
    if (name === 'shape') {
      if ((await js("return document.querySelector('#layoutPick button').textContent")) === value) return false
      await click('#layoutPick .Dropdown__button')
      await js("[...document.querySelectorAll('#layoutPick .Dropdown__option')].find((each) => each.textContent === arguments[0]).click()", value)
    } else {
      if (await js(`return ${button}.disabled || ${button}.getAttribute('aria-pressed') === 'true'`)) return false
      await js(`${button}.click()`)
    }
    await until('stored', async () => !isDeepStrictEqual((await now()).prefs, of.prefs))
    const after = await now()
    for (const key of Object.keys({ ...of.prefs, ...after.prefs })) if (!isDeepStrictEqual(of.prefs[key], after.prefs[key])) changed.add(key)
    const picked = name === 'shape' ? "return document.querySelector('#layoutPick button').textContent" : `return ${button}.getAttribute('aria-pressed')`
    assert.equal(await js(picked), name === 'shape' ? value : 'true', `${name} shows ${value}`)
    assert.deepEqual([after.views, after.sparks, after.labels], [of.views, of.sparks, of.labels], 'sparks, views and labels stay')
    if (!isUndone) back = null
    return `${name}: ${value}`
  },
  'a built-in view': async (of) => {
    const name = one(Object.keys(BUILT_IN))
    if (!(await showEntry(name))) return false
    assert.deepEqual(await now(), of, 'looked at only')
    return name
  },
  'check all': async (of) => {
    if (!of.sparks.length || !(await showEntry('Offline'))) return false
    const from = Date.now()
    await driver.findElement(By.css('#viewFilter')).click()
    await until('checked', async () => {
      for (const spark of of.sparks) if (((await stored<{ at: number } | undefined>(`check:${spark.url}`))?.at ?? 0) < from) return false
      return js("return document.querySelector('#checkCard').hidden")
    })
    const after = await now()
    const dead = of.sparks.filter((spark) => spark.url === `${base}/gone`)
    assert.deepEqual(
      after.offline,
      dead.map((spark) => spark.id),
      'the gone page, and no other'
    )
    assert.deepEqual(after.sparks, of.sparks, 'the sparks stay')
    return `${dead.length} gone`
  },
  'delete empty': async (of) => {
    const [views, labels] = [emptyViews(of), emptyLabels(of)]
    if ((!views.length && !labels.length) || !(await showEntry('Empty'))) return false
    await click('#viewFilter')
    goneViews = views.map((view) => view.id)
    gone = [...labels, ...views.map((view) => view.title)]
    // labels alone go without a question, as with Delete (E68)
    if (views.length) {
      await until('the question', isOpen)
      await click('#deleteViewModal [value=view]')
    }
    await closed()
    await until('gone', async () => {
      const after = await now()
      return after.views.length === of.views.length - views.length && !labels.some((label) => isIn(known(after), label))
    })
    const after = await now()
    assert.deepEqual(
      after.views.map((view) => view.id),
      of.views.filter((view) => !goneViews.includes(view.id)).map((view) => view.id),
      'the others stay'
    )
    assert.deepEqual(after.sparks, of.sparks, 'the sparks stay')
    return `${views.length} views, ${labels.length} labels`
  },
  'label all': async (of) => {
    const length = unlabeled(of).length
    if (!length || !(await showEntry('Unlabeled'))) return false
    await click('#viewFilter')
    await until('Label all', () => visible('#labelModal[open]'))
    let given = 0
    for (let at = 0; at < length; at++) {
      const last = at === length - 1
      await until('its button', () => js("return document.querySelector('#labelSave').textContent === arguments[0]", last ? 'Done' : 'Next'))
      if (next() < 0.7) {
        back = await now() // each spark is a step of its own (L39)
        await addLabel(one([...known(of), ...free(of)]))
        given++
        await until('labeled', async () => unlabeled(await now()).length === length - given)
      } else await click('#labelSave')
    }
    await closed()
    assert.equal(unlabeled(await now()).length, length - given, 'the skipped ones stay without')
    await leave()
    return `${given} of ${length}`
  },
  'new tab': async () => {
    await home()
    await edit()
    return 'home'
  }
}

const plain = ({ views, sparks, labels, prefs }: State): unknown => [
  views.map(({ title, rule }) => [title, rule]),
  sparks,
  labels,
  [...changed].sort().map((key) => [key, prefs[key]])
]

test('whatever is done in which order: grid, sidebar and Edit view say the same, and Undo takes each step back', async () => {
  await seed({ views: ['Work', 'news'], sparks: SPARKS })
  await edit()
  const said: string[] = [`walk ${WALK}`]
  try {
    await check()
    let deck: [string, (of: State) => Promise<string | false>][] = []
    for (let step = 0; step < STEPS; step++) {
      if (!deck.length) deck = Object.entries(STEP)
      const drawn = one(deck)
      deck = deck.filter((each) => each !== drawn)
      const [name, act] = drawn
      await unmark()
      const before = await now()
      said.push(name)
      forget()
      const what = await act(before)
      if (what === false) {
        said.pop()
        continue
      }
      said.push(`  ${what}`)
      await check()
      const after = await now()
      const left = known(after)
      const lost = known(before).filter((label) => !isIn(left, label) && !isIn(gone, label))
      assert.deepEqual(lost, [], 'no label is lost')
      assert.deepEqual(
        idsGone(before, after).filter((id) => !goneSparks.includes(id)),
        [],
        'no spark is lost'
      )
      const views = new Set(after.views.map((view) => view.id))
      assert.deepEqual(
        before.views.filter((view) => !views.has(view.id) && !goneViews.includes(view.id)),
        [],
        'no view is lost'
      )
      const undone = back === undefined ? before : back
      // every second step is undone, a setting or a spark's step as much as a view's
      if (undone === null || isDeepStrictEqual(plain(before), plain(after)) || next() < 0.5 || name === 'view from labels') continue
      said.push('undo')
      await click('#undo')
      await until('undone', async () => isDeepStrictEqual(plain(await now()), plain(undone))).catch(async () => {
        assert.deepEqual(plain(await now()), plain(undone), 'undone')
      })
      await check()
      if (next() < 0.5) continue
      said.push('redo')
      await click('#redo')
      await until('redone', async () => isDeepStrictEqual(plain(await now()), plain(after)))
      await check()
    }
  } catch (error) {
    if (error instanceof Error) error.message = `${said.join('\n')}\n${error.message}`
    throw error
  }
})
