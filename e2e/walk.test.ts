// A random walk through the page as it's used: views made, filtered, merged, renamed and deleted,
// labels merged and deleted, sparks and labels dragged, undone and done again. After each step the grid, the sidebar and Edit
// view have to say the same as what's stored. WALK=7 takes another way, WALK_STEPS=200 a longer one.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { By, Key } from 'selenium-webdriver'
import { click, driver, drag, edit, home, js, list, press, row, rows, seed, stored, switchTo, tile, toasts, type, until, visible } from './seeded.ts'

const WALK = Number(process.env['WALK'] ?? 1)
const STEPS = Number(process.env['WALK_STEPS'] ?? 30)

interface Rule {
  all: boolean
  include: string[]
  exclude: string[]
  words: string[]
  excludeWords: string[]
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
  title: string
  url: string
  labels: string[]
}
interface State {
  views: View[]
  sparks: Spark[]
  labels: string[]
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
function says({ title, rule: { all, include, exclude, words, excludeWords } }: View, spark: Spark): boolean {
  const [labels, text] = [low(spark.labels), [spark.title, spark.url, ...spark.labels].join('\n').toLowerCase()]
  // the view's own label may say what it leaves out
  const beside = [spark.title, spark.url, ...low(spark.labels).filter((name) => name !== title.toLowerCase())].join('\n').toLowerCase()
  if (low(excludeWords).some((word) => beside.includes(word))) return false
  const wanted = [...low(include).map((name) => labels.includes(name)), ...low(words).map((word) => text.includes(word))]
  return (all ? !wanted.includes(false) : wanted.includes(true)) && !low(exclude).some((name) => labels.includes(name))
}

const now = async (): Promise<State> => {
  const [views, sparks, labels] = [await stored<View[]>('views'), await stored<Spark[]>('sparks'), await stored<string[]>('labels')]
  return { views: views.filter((view) => view.kind === 'normal'), sparks, labels }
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
    const sign = chip.querySelector('use').getAttribute('href') === '#i-minus' ? '-' : '+'
    return sign + (word !== undefined ? '?' + word : label)
  })`)
const chipsOf = ({ include, exclude, words, excludeWords }: Rule): string[] => [
  ...include.map((name) => `+${name}`),
  ...exclude.map((name) => `-${name}`),
  ...words.map((word) => `+?${word}`),
  ...excludeWords.map((word) => `-?${word}`)
]

interface Shown {
  open: string
  tiles: string[]
  counts: [string, number][]
}
const shown = (): Promise<Shown> =>
  js(`return {
    open: document.querySelector('.Rail .Group--active .Name')?.textContent ?? '',
    tiles: [...document.querySelectorAll('#sparks .Spark[data-id] .Title')].map((title) => title.textContent).sort(),
    counts: [...document.querySelectorAll('#groups .Group:not(.Group--fixed)')].map((row) => [row.querySelector('.Name').textContent, Number(row.querySelector('small').textContent)])
  }`)

// What the page should show of what's stored.
function wanted({ views, sparks }: State, open: string): Shown {
  const members = (view: View): string[] =>
    sparks
      .filter((spark) => says(view, spark))
      .map((spark) => spark.title)
      .sort()
  const view = views.find((each) => each.title === open)
  return {
    open,
    tiles: view ? members(view) : sparks.map((spark) => spark.title).sort(),
    counts: views.map((each) => [each.title, members(each).length])
  }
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
  ['Zeta', 'zeta']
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

// The labels a step takes away. All others are still there after it.
let gone: string[] = []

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
        const word = one(['alp', 'news', 'docs', 'trip', '-alp', '-example/b', '-trip'])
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
    const members = [first, second].map((view) => of.sparks.filter((spark) => says(view, spark)))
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
        await home() // without the marks and the notification
        await edit()
        return `${first.title} and ${second.title}, refused`
      }
    }
    await until('one view', async () => (await now()).views.length === of.views.length - 1)
    const after = await now()
    const left = after.views.find((view) => view.id === first.id) ?? assert.fail('the first marked stays')
    const titlesIn = after.sparks.filter((spark) => says(left, spark)).map((spark) => spark.title + spark.url)
    for (const spark of members.flat()) assert.ok(titlesIn.includes(spark.title + spark.url), `${spark.title} is still there`)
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
    if (!of.views.length) return false
    const [spark, view] = [one(of.sparks.filter((each) => each.title !== 'Docs')), one(of.views)]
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
    if (!on.rule.all && !on.rule.exclude.some((name) => isIn(dropped.labels, name))) assert.ok(says(on, dropped), 'it shows there')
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
    await until('the question', () => visible('#deleteViewModal'))
    await click('#deleteViewModal [value=view]')
    await until('gone', async () => (await now()).views.length === of.views.length - 1)
    return view.title
  },
  'new tab': async () => {
    await home()
    await edit()
    return 'home'
  }
}

const plain = ({ views, sparks, labels }: State): unknown => [views.map(({ title, rule }) => [title, rule]), sparks, labels]

test('whatever is done in which order: grid, sidebar and Edit view say the same, and Undo takes each step back', async () => {
  await seed({ views: ['Work', 'news'], sparks: SPARKS })
  await edit()
  const said: string[] = [`walk ${WALK}`]
  try {
    await check()
    for (let step = 0; step < STEPS; step++) {
      const [name, act] = one(Object.entries(STEP))
      const before = await now()
      said.push(name)
      gone = []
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
      if (isDeepStrictEqual(before, after) || next() < 0.6 || name === 'view from labels') continue
      said.push('undo')
      await click('#undo')
      await until('undone', async () => isDeepStrictEqual(plain(await now()), plain(before))).catch(async () => {
        assert.deepEqual(plain(await now()), plain(before), 'undone')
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
