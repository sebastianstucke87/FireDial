// Stryker disable all: only the tests use this file
// A small stand-in for a FireDial from before the new sync: it knows only state.json, writes the number after the one it had
// and no mark, and makes its own changes again on what it finds there. What it lacks, it neither reads nor writes.

import * as z from 'zod/mini'

import type { Drive, DriveFile } from '../drive.ts'
import { diff } from '../history.ts'
import { LabelName, normalViews } from '../model.ts'
import type { Doc } from '../model.ts'
import { becomes, rebase } from '../rebase.ts'
import { stateFile, StoredDoc } from '../remote.ts'
import { docItems, parseDoc, Store } from '../store.ts'
import type { KeyValue } from '../store.ts'
import { memory } from './fakecloud.ts'

export interface OlderOptions {
  // 'labels', 'arranged', 'words', 'order', 'strict', 'commas', or the name of a setting
  lacks?: readonly string[]
  kv?: KeyValue // of a browser that was a newer one before
  now?: () => number
}

const bodySchema = () => z.object({ version: z.number(), doc: StoredDoc })
const syncSchema = () => z.catch(z.object({ version: z.catch(z.number(), 0) }), { version: 0 })

// What an older one without some of it writes.
export function lacking(doc: Doc, lacks: readonly string[]): Record<string, unknown> {
  const isKnown = ([name]: [string, unknown]): boolean => !lacks.includes(name)
  const of = (item: object): Record<string, unknown> => Object.fromEntries(Object.entries(item).filter(isKnown))
  const { labels, arranged, ...items } = docItems(doc)
  const views = doc.views.map((view) => ({ ...view, rule: of(view.rule) }))
  return { ...items, ...of({ labels, arranged }), views, prefs: of(doc.prefs) }
}
// One from before any text was a name drops labels with a comma, and calls a view called so View; two of a name are one.
function withoutCommas(doc: Doc): void {
  const known = (labels: readonly LabelName[]): LabelName[] => labels.filter((label) => !label.includes(','))
  for (const spark of doc.sparks) spark.labels = known(spark.labels)
  for (const view of normalViews(doc.views)) {
    if (view.title.includes(',')) view.title = LabelName.parse('View')
    Object.assign(view.rule, { include: known(view.rule.include), exclude: known(view.rule.exclude) })
  }
  doc.views = doc.views.filter((view, at) => doc.views.findIndex(({ title }) => title === view.title) === at)
}

export class OlderFireDial {
  readonly kv: KeyValue
  private readonly drive: Drive
  private readonly lacks: readonly string[]
  private readonly now: () => number

  constructor(drive: Drive, { lacks = [], kv = memory(), now = () => 0 }: OlderOptions = {}) {
    this.drive = drive
    this.lacks = lacks
    this.kv = kv
    this.now = now
  }

  private async store(): Promise<Store> {
    const store = new Store(
      this.kv,
      (task) => task(),
      () => Promise.resolve(1)
    )
    await store.load()
    return store
  }
  // It knows nothing of the notes sync keeps with each change: they stay as they were.
  async change(change: (doc: Doc) => void): Promise<void> {
    const { syncEdits } = await this.kv.get('syncEdits')
    await this.kv.remove('syncEdits')
    await (
      await this.store()
    ).commit(
      (doc) => {
        change(doc)
        return undefined
      },
      { unchecked: true }
    )
    if (syncEdits) await this.kv.set({ syncEdits })
  }
  async doc(): Promise<Doc> {
    return (await this.store()).doc
  }
  async titles(): Promise<string[]> {
    return (await this.doc()).sparks.map(({ title }) => String(title)).toSorted()
  }

  private async file(): Promise<DriveFile | null> {
    return (await this.drive.list()).find(({ name }) => name === stateFile()) ?? null
  }
  private async number(): Promise<number> {
    return syncSchema().parse((await this.kv.get('sync'))['sync']).version
  }
  private async synced(doc: Doc, version: number): Promise<void> {
    await this.kv.set({ syncBase: lacking(doc, this.lacks), sync: { version, last: { device: 'older', at: this.now() } } })
  }
  private async base(): Promise<Doc | null> {
    const { data } = StoredDoc.safeParse((await this.kv.get('syncBase'))['syncBase'])
    return data ? parseDoc(data) : null
  }

  // Takes in what's there, with its own unsent changes made again on it.
  async look(): Promise<void> {
    const file = await this.file()
    if (!file || Number(file.props['version']) === (await this.number())) return
    const { version, doc: stored } = bodySchema().parse(JSON.parse(await this.drive.read(file.id)))
    const doc = parseDoc(lacking(parseDoc(stored), this.lacks))
    if (this.lacks.includes('commas')) withoutCommas(doc)
    const [base, own] = [await this.base(), await this.doc()]
    const target = base ? rebase(base, own, doc) : doc
    await this.change(becomes(target))
    await this.synced(doc, version)
  }
  // Writes what's new here, whatever is there by now.
  async send(): Promise<void> {
    const [base, doc] = [await this.base(), await this.doc()]
    if (base && !diff(base, parseDoc(lacking(doc, this.lacks)), null, null)) return
    const version = (await this.number()) + 1
    const body = JSON.stringify({ version, device: 'older', savedAt: 0, doc: lacking(doc, this.lacks) })
    const props = { version: String(version), device: 'older', savedAt: '0', sparks: String(doc.sparks.length) }
    const file = await this.file()
    if (file) await this.drive.update(file.id, body, props)
    else await this.drive.create(stateFile(), body, props)
    await this.synced(doc, version)
  }
  async run(): Promise<void> {
    await this.look()
    await this.send()
  }
}
