// What a user can do, and where: each action in each state that matters has a rule in spec/, or a line
// in spec/not-here.md with a reason. Nothing is run here; the tests run the rules. Part of npm run lint.

import { cellPhrases, NOT_HERE, rowsOf, specFiles } from '../e2e/spec.ts'

// An empty cell: it makes no difference there. Marks are there in Edit only, those of views while the
// views are listed, those of labels while the labels are.
// Left out on purpose:
// - The search and its chips: search.md has tables of its own. Dialogs and settings: they work the same in every state.
// - The entries of the menus other than Delete: which ones there are depends on the state (M1 to M8), what they do doesn't.
// - Which change is undone: undo and redo count by where they are used.
// - One marked or several, and Shift or Ctrl along with a drag.
// - Enter, Space and F2 on a view or label, the box drawn to mark, the wheel over Views and Labels: no step of the tests does it.
// - A narrow window: Edit isn't there.
const ACTIONS = `
Action                            | Edit    | Listed        | Marked                           | Open
click a spark                     | off, on |               |                                  |
Ctrl-click a spark                | off, on |               |                                  |
Shift-click a spark               | off, on |               |                                  |
middle-click a spark              | off, on |               |                                  |
right-click a spark               | off, on |               | nothing, spark, mix              |
Enter on a spark                  | off, on |               |                                  |
click a view or label             | off, on | views, labels |                                  |
click a view or label             | on      |               | spark, view, label, mix          |
Ctrl-click a view or label        | off, on | views, labels |                                  |
Shift-click a view or label       | off, on | views, labels |                                  |
middle-click a view or label      | off, on | views, labels |                                  |
right-click a view or label       | off, on | views, labels | nothing, view, label, mix        |
right-click the page              | off, on | views, labels |                                  |
arrow keys on the sparks          | off, on |               |                                  |
Esc                               | off, on |               | nothing, spark, view, label, mix |
Ctrl+A                            | off, on |               |                                  |
Del                               | off     | views, labels |                                  |
Del                               | on      | views, labels | spark, view, label, mix          |
Del                               | on      | views, labels | nothing                          | own, All
Del                               | on      |               | nothing                          | Duplicates, Empty, Offline, Unlabeled
drag a spark onto a view or label | off, on | views, labels |                                  |
drag a spark onto the +           | on      | views, labels |                                  |
drag a view or label onto another | off, on | views, labels |                                  |
drag a spark onto Delete          | on      |               |                                  |
drag a view or label onto Delete  | on      | views, labels |                                  |
Delete                            | off     |               |                                  |
Delete                            | on      | views, labels | spark, view, label, mix          |
Delete                            | on      | views, labels | nothing                          | own, All
Delete                            | on      |               | nothing                          | Duplicates, Empty, Offline, Unlabeled
Delete in a spark's menu          | off, on |               | nothing, spark, mix              |
Delete in the menu of a view or label | off, on | views, labels | nothing, view, label, mix    |
Merge                             | off     |               |                                  |
Merge                             | on      | views, labels | nothing, spark, view, label, mix | All
Merge                             | on      |               | nothing, spark                   | Duplicates
Edit labels                       | off     |               |                                  |
Edit labels                       | on      |               | nothing, spark, view, label, mix |
Previews                          | off     |               |                                  |
Previews                          | on      |               | nothing, spark, view, label, mix |
Remove from                       | off     |               |                                  |
Remove from                       | on      |               | nothing, spark, view, label, mix |
the button beside the search      | off, on |               |                                  | Duplicates, Empty, Offline, Unlabeled
the button beside the search      | on      | views         |                                  | own
Add view for a search             | off, on | views, labels |                                  |
Add view beside the search        | on      | labels        | spark, label, mix                |
Add view beside the search        | on      | labels        | nothing                          | own
the + of the sidebar              | off, on | views, labels |                                  |
the + of the sidebar              | on      | views, labels | spark                            |
undo                              | off, on | views, labels |                                  |
redo                              | off, on | views, labels |                                  |
reload                            | off, on | views, labels |                                  |
reload                            | on      |               | spark                            |
switch between Views and Labels   | off, on | views, labels |                                  | own, All
switch between Views and Labels   | on      |               | spark, view, label               |
turn Edit on                      | off     | views, labels |                                  |
turn Edit off                     | on      |               | nothing, spark, view, label, mix |
`
type Dimension = 'edit' | 'listed' | 'marked' | 'open'
const DIMENSIONS: readonly Dimension[] = ['edit', 'marked', 'open', 'listed']
type State = Readonly<Record<Dimension, string>>
type Asked = Partial<State>

// How a state is said, in the messages and in not-here.md.
const SAID: Readonly<Record<Dimension, Readonly<Record<string, string>>>> = {
  edit: { off: 'outside Edit', on: 'in Edit' },
  marked: { nothing: 'nothing marked', spark: 'a spark marked', view: 'a view marked', label: 'a label marked', mix: 'sparks marked with views or labels' },
  open: {
    own: 'a view or label open',
    ...Object.fromEntries(['All', 'Duplicates', 'Empty', 'Offline', 'Unlabeled'].map((name) => [name, `${name} open`]))
  },
  listed: { views: 'views listed', labels: 'labels listed' }
}
const BUILT_IN = Object.keys(SAID.open).filter((name) => name !== 'own')

// The steps of the rules, by the action they are. ROW: a view or label of the user's own.
const ROW = `(?:view|label) (?!${BUILT_IN.map((name) => `\`${name}\``).join('|')})`
const STEPS: readonly (readonly [action: string, step: string])[] = [
  ['click a spark', 'click the spark .+'],
  ['Ctrl-click a spark', 'Ctrl[-+]click the spark .+'],
  ['Shift-click a spark', 'Shift-click the spark .+'],
  ['middle-click a spark', 'middle click the spark .+'],
  ['right-click a spark', 'right-click the spark .+'],
  ['Enter on a spark', 'press Enter on the spark .+'],
  ['click a view or label', `(?:open|click the ${ROW}).+`],
  ['Ctrl-click a view or label', `Ctrl-click the ${ROW}.+`],
  ['Shift-click a view or label', `Shift-click the ${ROW}.+`],
  ['middle-click a view or label', `middle click the ${ROW}.+`],
  ['right-click a view or label', `right-click the ${ROW}.+`],
  ['right-click the page', 'right-click the page'],
  ['arrow keys on the sparks', 'press (?:Up|Down|Left|Right)'],
  ['Esc', 'press Esc'],
  ['Ctrl+A', 'press Ctrl\\+A'],
  ['Del', 'press Del'],
  ['drag a spark onto a view or label', `drag the spark \`[^\`]+\` onto (?!Delete|the \\+)(?:the ${ROW})?.+`],
  ['drag a spark onto the +', 'drag the spark .+ onto the \\+'],
  ['drag a view or label onto another', 'drag the (?:view|label) `[^`]+` onto (?:the (?:view|label) )?`.+'],
  ['drag a spark onto Delete', 'drag the spark .+ onto Delete'],
  ['drag a view or label onto Delete', 'drag the (?:view|label) .+ onto Delete'],
  ['Delete', 'click `Delete`'],
  ["Delete in a spark's menu", 'in the menu of the spark .+ pick `Delete`'],
  ['Delete in the menu of a view or label', 'in the menu of the (?:first |second )?(?:view|label) .+ pick `Delete`'],
  ['Merge', 'click `Merge`'],
  ['Edit labels', 'click `Edit labels`'],
  ['Previews', 'click `Previews`'],
  ['Remove from', 'click `Remove from .+`'],
  ['the button beside the search', 'click `(?:Merge duplicates|Delete empty|Label all|Edit view)`|check the sparks'],
  ['Add view for a search', 'add a view from the search'],
  ['Add view beside the search', 'click `Add view`'],
  ['the + of the sidebar', 'click the \\+ of the sidebar|add the (?:view|label) .+|add a view with .+'],
  ['undo', 'undo|press Ctrl\\+Z'],
  ['redo', 'redo|press Ctrl\\+Y'],
  ['reload', 'reload'],
  ['switch between Views and Labels', 'list the (?:views|labels)'],
  ['turn Edit on', 'turn Edit on'],
  ['turn Edit off', 'turn Edit off']
]
// Right after one of these, a button, Esc or Enter answers a question or closes a menu or list.
const ASKS = /^(?:click `|right-click |pick |in the menu |search |type )/
const ANSWERS = /^(?:click `|press (?:Esc|Enter)$)/

const problems: string[] = []
const split = (cell: string | undefined, by: RegExp | string): string[] =>
  (cell ?? '')
    .split(by)
    .map((each) => each.trim())
    .filter(Boolean)
const say = (state: Asked): string => DIMENSIONS.flatMap((each) => SAID[each][state[each] ?? ''] ?? []).join(', ')
const fits = (state: Asked, asked: Asked): boolean => DIMENSIONS.every((each) => asked[each] === undefined || asked[each] === state[each])

// Not to be had: marks outside Edit, a view marked while the labels are listed.
const isThere = ({ edit, listed, marked }: Asked): boolean =>
  !(edit === 'off' && marked !== undefined && marked !== 'nothing') &&
  !(marked === 'view' && listed === 'labels') &&
  !(marked === 'label' && listed === 'views')

interface Pair {
  action: string
  state: Asked
}
const pairs: Pair[] = split(ACTIONS, '\n')
  .slice(1)
  .flatMap((line) => {
    const [action = '', edit, listed, marked, open] = line.split('|').map((cell) => cell.trim())
    const cells: Readonly<Record<Dimension, string | undefined>> = { edit, listed, marked, open }
    const states = DIMENSIONS.reduce<Asked[]>(
      (all, each) => {
        const values = split(cells[each], ',')
        return values.length ? all.flatMap((state) => values.map((value) => ({ ...state, [each]: value }))) : all
      },
      [{}]
    )
    // outside Edit nothing is marked: not worth a word
    return states.filter(isThere).map((state) => {
      const { marked: _, ...rest } = state
      return { action, state: state.edit === 'off' ? rest : state }
    })
  })

// Follows a rule step by step, as far as the states above go.
class Walk {
  private edit = false
  private listed = 'views'
  private open = 'All'
  private isSearching = false
  private readonly marks = new Set<string>()

  get state(): State {
    const kinds = new Set([...this.marks].map((mark) => mark.split(' ')[0] ?? ''))
    return {
      edit: this.edit ? 'on' : 'off',
      listed: this.listed,
      marked: kinds.size > 1 ? 'mix' : ([...kinds][0] ?? 'nothing'),
      open: this.isSearching ? 'a search' : this.open
    }
  }

  private toggle(kind: string, name: string): void {
    const mark = `${kind} ${name}`
    if (!this.marks.delete(mark)) this.marks.add(mark)
  }

  private show(name: string): void {
    const isMarked = this.marks.delete(`view ${name}`) || this.marks.delete(`label ${name}`)
    if (isMarked) return
    this.marks.clear()
    this.isSearching = false
    this.open = BUILT_IN.includes(name) ? name : 'own'
  }

  private list(which: string): void {
    this.listed = which
    for (const mark of this.marks) if (mark.startsWith(which === 'views' ? 'label ' : 'view ')) this.marks.delete(mark)
  }

  private escape(): void {
    if (this.marks.size) this.marks.clear()
    else if (this.isSearching) this.isSearching = false
    else this.edit = false
  }

  step(step: string, before: string): void {
    const names = [...step.matchAll(/`([^`]*)`/g)].map(([, name = '']) => name)
    const [name = ''] = names
    const kind = /\b(spark|view|label)/.exec(step)?.[1] ?? ''
    const is = (pattern: RegExp): boolean => pattern.test(step)
    if (is(/^(?:Edit is on|turn Edit on)$/)) this.edit = true
    else if (is(/^(?:turn Edit off|reload)$/)) {
      this.edit = false
      this.marks.clear()
    } else if (is(/^(?:list the|the) labels(?: are listed)?$/)) this.list('labels')
    else if (is(/^(?:list the|the) views(?: are listed)?$/)) this.list('views')
    else if (is(/^(?:open|click the (?:view|label)) |^`[^`]+` is open$/)) this.show(name)
    else if (is(/^rename (?:the (?:first|second) view )?`/)) this.show(name)
    else if (is(/^(?:add the (?:view|label) |add a view |(?:click|pick|in the menu .+ pick) `Add view`$)/)) {
      this.show('')
      if (!is(/ the label /) || is(/ pick /)) this.list('views') // the list goes along with a view that's added
    } else if (is(/^search /)) this.isSearching = true
    else if (is(/^press Esc$/)) {
      if (!ASKS.test(before)) this.escape()
    } else if (!this.edit) return
    else if (is(/^press Ctrl\+A$/)) this.marks.add('spark')
    else if (is(/^(?:mark |(?:Ctrl|Shift)-click the |click the spark |press Space on )/)) {
      // the open one counts as marked first
      if (kind !== 'spark' && !this.marks.size && this.open === 'own' && !this.isSearching) this.marks.add(`${kind} (open)`)
      for (const each of names) if (!BUILT_IN.includes(each)) this.toggle(kind, each)
    } else if (is(/^(?:right-click|in the menu of) the (?:spark|view|label) /) && !BUILT_IN.includes(name)) {
      if (!this.marks.has(`${kind} ${name}`)) {
        this.marks.clear()
        this.marks.add(`${kind} ${name}`)
      }
      if (is(/ pick `Delete`$/)) this.marks.clear()
    } else if (is(/^(?:press Del|click `(?:Delete|Merge|Add view|Remove from .+)`|pick `Delete`)$/)) this.marks.clear()
  }
}

// What the rules have, and whether two of them say different things of the same.
interface Said {
  id: string
  then: string
}
const had: Pair[] = []
const same = new Map<string, Said[]>()
for (const file of specFiles())
  for (const { Rule, Given, Do, Then } of rowsOf(file)) {
    if (Rule === undefined || Given === undefined || Do === undefined || Then === undefined) continue
    const walk = new Walk()
    for (const given of cellPhrases(Given)) walk.step(given, '')
    let [before, stateBefore] = ['', walk.state]
    for (const step of cellPhrases(Do)) {
      // a right-click and a pick are one action, done where the right-click was
      const isPick = step.startsWith('pick `') && before.startsWith('right-click ')
      const whole = isPick ? before.replace('right-click ', 'in the menu of ') + ' ' + step : step
      const action = STEPS.find(([, pattern]) => new RegExp(`^(?:${pattern})$`).test(whole))?.[0]
      const { state } = walk
      // listing what is listed already is nothing done
      const isIdle = step === `list the ${state.listed}`
      if (action !== undefined && !isIdle && !(ASKS.test(before) && ANSWERS.test(step))) had.push({ action, state: isPick ? stateBefore : state })
      walk.step(step, before)
      before = step
      stateBefore = state
    }
    // a button that's off can't be clicked: that it's off is what there is to say of it
    for (const phrase of cellPhrases(Then)) {
      const button = /^(`[^`]+`) is off$/.exec(phrase)?.[1]
      const action = STEPS.find(([, pattern]) => new RegExp(`^(?:${pattern})$`).test(`click ${button ?? ''}`))?.[0]
      if (action !== undefined) had.push({ action, state: walk.state })
    }
    const key = [file, cellPhrases(Given).toSorted().join(';'), cellPhrases(Do).join(';')].join('|')
    same.set(key, [...(same.get(key) ?? []), { id: Rule, then: Then }])
  }

// Of what a phrase speaks, and what it says of it. Most say it after the verb; what is open, before it.
function claim(phrase: string): [subject: string, value: string] | null {
  if (/^`[^`]+` is open$/.test(phrase)) return ['what is open', phrase]
  if (/^(?:no dialog$|the dialog is )/.test(phrase)) return ['the dialog', phrase]
  if (/^(?:no notification$|the notification says )/.test(phrase)) return ['the notification', phrase]
  const [, subject, value = ''] = /^((?:`[^`]*`|[^`])*?\b(?:is|are|says|shows|reads|counts|has the labels|stands at)) (.+)$/.exec(phrase) ?? []
  if (subject === undefined || subject === 'listed are') return null
  // only a list has an order
  return [subject, subject === 'the list is' ? value : value.split(', ').toSorted().join(', ')]
}
const doubles: string[] = []
for (const rules of same.values()) {
  if (rules.length < 2) continue
  doubles.push(rules.map(({ id }) => id).join(' and '))
  const claims = new Map<string, Said>()
  for (const { id, then } of rules)
    for (const [subject, value] of cellPhrases(then).flatMap((phrase) => [claim(phrase)].filter((each) => each !== null))) {
      const other = claims.get(subject)
      if (other && other.id !== id && other.then !== value)
        problems.push(
          `${other.id} and ${id} start and do the same, but say different things: "${subject}" is ${other.then} in one and ${value} in the other. One is wrong.`
        )
      else claims.set(subject, { id, then: value })
    }
}

// The lines of not-here.md. A state says as much as it needs to; all it covers are gaps.
const AT = `spec/${NOT_HERE}`
const covered = new Set<Pair>()
const hasRule = ({ action, state }: Pair): boolean => had.some((each) => each.action === action && fits(each.state, state))
for (const { Action = '', State: states, Reason } of rowsOf(NOT_HERE)) {
  const ofAction = pairs.filter(({ action }) => action === Action)
  if (!ofAction.length) problems.push(`${AT}: "${Action}" is no action of scripts/check-gaps.ts`)
  if (!Reason) problems.push(`${AT}: "${Action}", ${states ?? ''}: say why, in a few words`)
  if (!states) problems.push(`${AT}: "${Action}": say in which state`)
  for (const text of split(states, ';')) {
    const words = split(text, ',')
    const unknown = words.filter((word) => !DIMENSIONS.some((each) => Object.values(SAID[each]).includes(word)))
    const found = unknown.length ? [] : ofAction.filter(({ state }) => words.every((word) => say(state).split(', ').includes(word)))
    if (unknown.length) problems.push(`${AT}: "${Action}": unknown state: ${unknown.join(', ')}`)
    else if (ofAction.length && !found.length) problems.push(`${AT}: "${Action}", ${text}: not a state that is checked. Take the line out.`)
    for (const pair of found) {
      if (hasRule(pair)) problems.push(`${AT}: "${Action}", ${say(pair.state)}: has a rule now. Take the line out.`)
      covered.add(pair)
    }
  }
}

for (const pair of pairs)
  if (!covered.has(pair) && !hasRule(pair)) problems.push(`"${pair.action}", ${say(pair.state)}: no rule. Add one to spec/, or a line to ${AT}.`)

if (doubles.length) console.log(`${doubles.length} pairs of rules start and do the same, and agree: ${doubles.join(', ')}`)
if (problems.length) {
  console.error([...new Set(problems)].join('\n'))
  process.exitCode = 1
} else console.log(`${pairs.length} pairs of action and state, each with a rule or a reason`)
