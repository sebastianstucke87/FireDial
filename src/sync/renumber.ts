// When sync starts, another browser may have given the same ids to other sparks: all here get new ones, in the undo steps too, so
// that Undo goes on working.

import type { Step } from '../history.ts'
import { normalViews, SparkId, ViewId } from '../model.ts'
import type { Doc, View } from '../model.ts'
import { leapIds } from './edits.ts'

// The new id of each, the oldest first: Date added stays as it was.
function newIds(old: Iterable<number>, next: number): Map<number, number> {
  return new Map([...new Set(old)].toSorted((a, b) => a - b).map((id, at) => [id, next + at]))
}

export function renumber(doc: Doc, steps: readonly Step[], now: number): { doc: Doc; steps: Step[] } {
  const sides = steps.flatMap(({ before, after }) => [before, after])
  const next = { nextSparkId: doc.nextSparkId, nextViewId: doc.nextViewId }
  leapIds(next, now)
  const sparks = newIds(
    [...doc.sparks, ...sides.flatMap((side) => side.sparks)].map(({ id }) => id),
    next.nextSparkId
  )
  const others = sides.flatMap((side) => side.views.flatMap(({ value }) => value ?? []))
  const views = newIds(
    normalViews([...doc.views, ...others]).map(({ id }) => id),
    next.nextViewId
  )
  const sparkId = (id: SparkId): SparkId => SparkId.parse(sparks.get(id) ?? id)
  const viewId = (id: ViewId): ViewId => ViewId.parse(views.get(id) ?? id)
  const viewOf = (view: View): View => ({ ...view, id: viewId(view.id), order: view.order.map(sparkId) })
  const sideOf = (side: Step['before']): Step['before'] => ({
    ...side,
    sparks: side.sparks.map(({ id, value }) => ({ id: sparkId(id), value: value && { ...value, id: sparkId(id) } })),
    views: side.views.map(({ id, value }) => ({ id: viewId(id), value: value && viewOf(value) })),
    sparkOrder: side.sparkOrder && side.sparkOrder.map(sparkId),
    viewOrder: side.viewOrder && side.viewOrder.map(viewId),
    active: side.active === null ? null : viewId(side.active)
  })
  return {
    doc: {
      ...doc,
      sparks: doc.sparks.map((spark) => ({ ...spark, id: sparkId(spark.id) })),
      views: doc.views.map(viewOf),
      nextSparkId: next.nextSparkId + sparks.size,
      nextViewId: next.nextViewId + views.size
    },
    steps: steps.map(({ before, after }) => ({ before: sideOf(before), after: sideOf(after) }))
  }
}
