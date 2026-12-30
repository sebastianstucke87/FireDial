// Undo and Redo that take back only what the step itself changed. Today's applySide puts whole sparks and views back, and with them
// what another client changed in between. The same three-way merge sync uses today does it field by field.
import type { Step } from '../history.ts'
import { mergeSpark, mergeView } from '../merge.ts'
import { canonicalize } from '../model.ts'
import type { Doc } from '../model.ts'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function items<Item extends { id: number }>(
  now: readonly Item[],
  from: readonly { id: Item['id']; value: Item | null }[],
  to: readonly { id: Item['id']; value: Item | null }[],
  merge: (base: Item, here: Item, there: Item) => Item
): Item[] {
  const byId = new Map<number, Item>(now.map((item) => [item.id, item]))
  const old = new Map<number, Item | null>(from.map(({ id, value }) => [id, value]))
  for (const { id, value } of to) {
    const [was, is] = [old.get(id), byId.get(id)]
    if (!value) byId.delete(id)
    else if (was && is) byId.set(id, merge(was, value, is))
    else if (!was || is) byId.set(id, value) // it was deleted by this step, or made: back as it was
    // Changed by this step and deleted by another client since: that stays.
  }
  return [...byId.values()]
}
// Those the order names as it says, each other one behind the one it's behind now.
function ordered<Item extends { id: number }>(list: Item[], now: readonly number[], from: readonly number[] | null, to: readonly number[] | null): Item[] {
  const isMine =
    to !== null &&
    from !== null &&
    same(
      now.filter((id) => from.includes(id)),
      from.filter((id) => now.includes(id))
    )
  const order: number[] = isMine ? to.filter((id) => list.some((item) => item.id === id)) : now.filter((id) => list.some((item) => item.id === id))
  const guide = isMine ? now : (to ?? now)
  for (const { id } of list) {
    if (order.includes(id)) continue
    const before = guide.slice(0, Math.max(0, guide.indexOf(id))).findLast((other) => order.includes(other))
    order.splice(guide.includes(id) ? (before === undefined ? 0 : order.indexOf(before) + 1) : order.length, 0, id)
  }
  const rank = new Map(order.map((id, at) => [id, at]))
  return list.toSorted((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
}

export function travel(doc: Doc, step: Step, direction: 'undo' | 'redo'): void {
  const [from, to] = direction === 'undo' ? [step.after, step.before] : [step.before, step.after]
  const [sparks, views] = [doc.sparks.map(({ id }) => id), doc.views.map(({ id }) => id)]
  doc.sparks = ordered(items(doc.sparks, from.sparks, to.sparks, mergeSpark), sparks, from.sparkOrder, to.sparkOrder)
  doc.views = ordered(items(doc.views, from.views, to.views, mergeView), views, from.viewOrder, to.viewOrder)
  if (to.prefs && from.prefs) {
    const old = new Map<string, unknown>(Object.entries(from.prefs))
    doc.prefs = Object.assign({ ...doc.prefs }, Object.fromEntries(Object.entries(to.prefs).filter(([key, value]) => old.get(key) !== value)))
  }
  for (const list of ['labels', 'arranged'] as const) {
    const [was, wanted] = [from[list], to[list]]
    if (!was || !wanted) continue
    if (same(doc[list], was)) doc[list] = wanted
    else
      doc[list] = [
        ...doc[list].filter((name) => !was.includes(name) || wanted.includes(name)),
        ...wanted.filter((name) => !was.includes(name) && !doc[list].includes(name))
      ]
  }
  canonicalize(doc)
}
