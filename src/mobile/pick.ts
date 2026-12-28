// What the phone page shows: the views and labels to pick from, the one picked, and its sparks. It
// lists and sorts as FireDial does in a narrow window.

import * as z from 'zod/mini'

import { entryOf, iconOfView, Lists } from '../lists.ts'
import { ViewId } from '../model.ts'
import type { Doc, Spark, View } from '../model.ts'
import { finds, noSearch } from '../search.ts'
import { parse } from './signin.ts'
import type { Keep } from './signin.ts'

interface Choice {
  id: ViewId
  name: string
  icon: string // its name in the sprite
  isPicked: boolean
}

export interface Group {
  name: 'Views' | 'Labels'
  choices: Choice[]
}

function pickSchema() {
  return z.object({ copy: z.string(), id: ViewId })
}

// Duplicates and Empty are there to tidy up, which the phone can't, and what's offline each browser
// finds out for itself: it isn't synced.
function isForPhone(view: View): boolean {
  const entry = entryOf(view.id)
  return entry === undefined || entry === 'unlabeled'
}

export class Picker {
  private readonly keep: Keep
  private readonly copy: string
  private readonly lists = new Lists()
  private picked: ViewId | null

  // copy: the name of the account's copy. Another account's views may have the same ids.
  constructor(keep: Keep, copy: string) {
    this.keep = keep
    this.copy = copy
    const kept = parse(keep, 'pick', pickSchema())
    this.picked = kept?.copy === copy ? kept.id : null
  }

  choices(doc: Doc): Group[] {
    const { views, labels } = this.listed(doc)
    const open = this.open(doc)
    const choicesOf = (all: readonly View[]): Choice[] =>
      all.map((view) => ({ id: view.id, name: view.title, icon: iconOfView(view), isPicked: view.id === open?.id }))
    return [{ name: 'Views', choices: choicesOf(views) }, ...(labels.length ? [{ name: 'Labels' as const, choices: choicesOf(labels) }] : [])]
  }

  // '' without any view.
  nameOfOpen(doc: Doc): string {
    return this.open(doc)?.title ?? ''
  }

  pick(id: ViewId): void {
    this.picked = id
    this.keep.setItem('pick', JSON.stringify({ copy: this.copy, id }))
  }

  // A search finds the sparks of all views, by name, whichever is open.
  found(doc: Doc, text: string): Spark[] {
    if (text) return this.lists.of(doc).sparks.filter((spark) => finds({ ...noSearch(), text }, spark))
    const open = this.open(doc)
    return open ? this.lists.arranged(doc, open, new Set()) : doc.sparks
  }

  // What the page says when nothing is found.
  emptyWords(doc: Doc, text: string): string {
    if (!doc.sparks.length) return 'No sparks'
    if (text) return 'No matches'
    const open = this.open(doc)
    return open && entryOf(open.id) ? 'No unlabeled sparks' : 'No sparks'
  }

  // One that's gone leads to the first, as in FireDial: All, unless it's hidden. The pick stays kept,
  // for an undo on the computer.
  private open(doc: Doc): View | undefined {
    const { views, labels } = this.listed(doc)
    return [...views, ...labels].find((view) => view.id === this.picked) ?? views[0]
  }

  private listed(doc: Doc): { views: View[]; labels: View[] } {
    const { builtIn, own, labels } = this.lists.listing(doc)
    return { views: [...builtIn, ...own].filter(isForPhone), labels }
  }
}
