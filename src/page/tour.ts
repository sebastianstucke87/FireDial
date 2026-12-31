// The tour: FireDial shows itself, step by step, on examples that are gone with it.

import { demoSparks } from './questions.ts'
import { store } from './state.ts'
import { endTour, keepPrefs, keyValue, ownPrefs } from './touring.ts'

// Open Web lists these first: Undo brings them back in the tour's last step, in sight.
const KNOWN = ['Wikipedia', 'OpenStreetMap', 'LibreOffice']

// The examples, as if they had always been there: Undo leads back to them, not to an empty page.
export async function loadTour(): Promise<void> {
  const prefs = { ...(await ownPrefs()), labelColor: 'colorful' as const }
  const examples = await demoSparks()
  const first = KNOWN.flatMap((title) => examples.sparks.filter((spark) => spark.title === title))
  const sparks = [...first, ...examples.sparks.filter((spark) => !first.includes(spark))]
  const views = examples.views.map((view) => (view.title === 'Open Web' ? { ...view, sort: 'manual' as const, order: [] } : view))
  await store.load()
  await store.replaceAll({ ...examples, views, sparks, prefs })
  await keyValue.set({ history: { first: 0, cursor: 0, end: 0 } })
  await store.load()
  keepPrefs(() => store.doc.prefs)
}

export function runTour(): void {
  document.body.classList.add('Touring')
  Object.assign(globalThis, { endTour })
}
