// What the tour is shown on: the examples, laid out anew whenever something changed them, and the
// color, where one the user picked wins over the tour's.

import { defaultPrefs } from '../model.ts'
import type { Prefs } from '../model.ts'
import { afterChange } from './changes.ts'
import { setDone } from './done.ts'
import { changePrefs } from './options.ts'
import { demoSparks } from './questions.ts'
import { store } from './state.ts'

// Open Web lists these first: Undo brings them back in the tour's last step, in sight.
export const KNOWN = ['Wikipedia', 'OpenStreetMap', 'LibreOffice']
export const COMMON = 'Open Web'

let laidOut = ''
const asStored = (): string => {
  const { views, sparks, labels, arranged } = store.doc
  return JSON.stringify([views, sparks, labels, arranged])
}

// As if they had always been there: Undo leads back to them, not to an empty page.
export async function putExamples(prefs: Prefs): Promise<void> {
  const examples = await demoSparks()
  const first = KNOWN.flatMap((title) => examples.sparks.filter((spark) => spark.title === title))
  const sparks = [...first, ...examples.sparks.filter((spark) => !first.includes(spark))]
  const views = examples.views.map((view) => (view.title === COMMON ? { ...view, sort: 'manual' as const, order: [] } : view))
  await store.replaceAll({ ...examples, views, sparks, prefs })
  laidOut = asStored()
}

// A step before, or the user, may have changed or deleted what a step needs.
export async function repair(): Promise<void> {
  if (asStored() === laidOut) return
  await putExamples(store.doc.prefs)
  setDone('')
  await afterChange()
}

type Color = Prefs['color']

let toured: Color | null = defaultPrefs().color // the color the tour picked last
let own: Color | null = null // one the user picked: it comes back after the tour's

// The settings as they are to stay after the tour.
export const withOwnColor = (prefs: Prefs): Prefs => (own !== null && prefs.color === toured ? { ...prefs, color: own } : prefs)

const setColor = (color: Color): Promise<void> =>
  changePrefs((prefs) => {
    prefs.color = color
  })

export async function giveColorBack(): Promise<void> {
  if (own === null || store.doc.prefs.color !== toured) return
  toured = null // whatever is picked from here on is the user's
  await setColor(own)
}

export async function tourColor(color: Color): Promise<void> {
  if (store.doc.prefs.color !== toured) own = store.doc.prefs.color
  toured = color
  await setColor(color)
}
