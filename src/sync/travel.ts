// Undo and Redo that take back only what the step itself changed. Today's applySide puts whole sparks and views back, and with them
// what another browser changed in between. The same three-way merge sync uses today does it field by field.
import type { Step } from '../history.ts'
import { keptOrder, mergeSpark, mergeView } from '../merge.ts'
import { canonicalize } from '../model.ts'
import type { Doc } from '../model.ts'

interface Change<Item extends { id: number }> {
  id: Item['id']
  value: Item | null
}

function itemsBack<Item extends { id: number }>(
  now: readonly Item[],
  from: readonly Change<Item>[],
  to: readonly Change<Item>[],
  merge: (base: Item, here: Item, there: Item) => Item
): Item[] {
  const byId = new Map<number, Item>(now.map((item) => [item.id, item]))
  const old = new Map<number, Item | null>(from.map(({ id, value }) => [id, value]))
  for (const { id, value } of to) {
    const [was, is] = [old.get(id), byId.get(id)]
    if (!value) byId.delete(id)
    else if (was && is) byId.set(id, merge(was, value, is))
    else if (!was) byId.set(id, value) // deleted by this step: back as it was
    // Changed by this step and deleted by another browser since: that stays.
  }
  return [...byId.values()]
}

// Those the order names as it says, each other one behind the one it's behind now.
function inOrder<Item extends { id: number }>(list: Item[], now: readonly number[], from: readonly number[] | null, to: readonly number[] | null): Item[] {
  // The step's order only counts when it changed it and nobody has moved those since.
  const own = from && to && keptOrder(from, now) ? to : null
  // Each other one gets a rank just behind the last placed one before it in the guide, or in front of all.
  const rank = new Map((own ?? now).map((id, at) => [id, at]))
  let last = -1
  for (const id of own ? now : (to ?? now)) {
    const at = rank.get(id)
    if (at === undefined)
      rank.set(id, (last += 1 / 2 ** 20)) // small enough for more sparks than a list holds
    else last = at
  }
  return list.toSorted((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size)) // one the guide doesn't know: last
}

// The names the step added go, those it removed come back, what others added stays.
function namesBack<Name extends string>(now: Name[], was: readonly Name[], wanted: Name[]): Name[] {
  const [had, will] = [new Set(was), new Set(wanted)]
  const names = now.filter((name) => !had.has(name) || will.has(name))
  // Each one that comes back goes behind the one it was behind.
  let last = -1
  for (const name of wanted) {
    const at = names.indexOf(name)
    if (at >= 0) last = at
    else if (!had.has(name)) names.splice(++last, 0, name)
  }
  // Not a step that put them in order, or somebody has done so since.
  if (keptOrder(was, wanted) || !keptOrder(was, now)) return names
  // The step's names in its order; the others stay where they are.
  const all = new Set(names)
  const next = wanted.filter((name) => all.has(name)).values()
  return names.map((name) => (will.has(name) ? (next.next().value ?? name) : name))
}

export function travel(doc: Doc, step: Step, direction: 'undo' | 'redo'): void {
  const [from, to] = direction === 'undo' ? [step.after, step.before] : [step.before, step.after]
  const [sparks, views] = [doc.sparks.map(({ id }) => id), doc.views.map(({ id }) => id)]
  doc.sparks = inOrder(itemsBack(doc.sparks, from.sparks, to.sparks, mergeSpark), sparks, from.sparkOrder, to.sparkOrder)
  doc.views = inOrder(itemsBack(doc.views, from.views, to.views, mergeView), views, from.viewOrder, to.viewOrder)
  if (to.prefs && from.prefs) {
    const old = new Map<string, unknown>(Object.entries(from.prefs))
    doc.prefs = Object.assign({ ...doc.prefs }, Object.fromEntries(Object.entries(to.prefs).filter(([key, value]) => old.get(key) !== value)))
  }
  for (const list of ['labels', 'arranged'] as const) {
    const [was, wanted] = [from[list], to[list]]
    if (was && wanted) doc[list] = namesBack(doc[list], was, wanted)
  }
  canonicalize(doc)
}
