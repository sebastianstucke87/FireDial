// Stryker disable all: only the tests use this file
// The made-up browsers of random.test.ts and their cloud. This is how a browser has to use sync: write its changes,
// send a file, read the others' files; and what the test notes of each change to check at the end that none got lost.

import { gunzipSync, gzipSync } from 'node:zlib'

import { diff } from '../history.ts'
import type { Step } from '../history.ts'
import { allocSpark, allocView, canonicalize, emptyDoc, labelKey, LabelName, mergeDuplicates, SparkUrl, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { pack, unpack } from './file.ts'
import { plain, read } from './read.ts'
import { latest, mergeInto } from './state.ts'
import type { Stamp, State } from './state.ts'
import { heal, write } from './write.ts'

// The same numbers for the same seed, so that a run that failed can be repeated.
export function generator(seed: number): () => number {
  let state = seed * 7919 + 13
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

// One field changed by one browser, as the test counts it.
export interface Write {
  at: Stamp
  seen: ReadonlySet<Write> // what the browser had seen when it made it
  register: string // what was changed: 's5 title', 's5 #work'
  value: unknown
}
export const isNewer = (a: Write, b: Write | undefined): boolean => !b || a.at.time > b.at.time || (a.at.time === b.at.time && a.at.by > b.at.by)

// What was changed, of which spark.
const registerOf = (id: number, what: string): string => `${id} ${what}`

export interface Deletion {
  spark: number
  seen: ReadonlySet<Write>
}

// One version of a file in the cloud.
export interface Version {
  token: number // each sending's own
  data: Buffer | null // null: the file is deleted
  seen: Set<Write> // the changes in it
}

// A plain object: an old disk backup or a copied profile is a clone of it.
export interface Browser {
  by: string
  clock: number // how wrong it is
  doc: Doc
  state: State
  steps: Step[]
  undone: Step[] // for Redo
  renames: [string, string][] // not written yet
  unwritten: Doc | null // the doc as it was before what isn't written yet: it closed right after the change
  seen: Set<Write>
  shows: Map<string, number> // for each file, the version it has read
  wrote: Map<string, number> // the version of its own files it wrote last: '<id>' has everything, '<id>+' its changes since
  recent: State // these changes
  made: Set<Write> // the same as the test counts them
  isAway: boolean // offline
  gone: Set<string> // taken out here, not written yet: what's missing otherwise comes back
  isWholeDue: boolean // a file it had read is gone: maybe nobody else has what was in it
  trying: { name: string; token: number } | null // sent, no answer yet
  isUnsent: boolean
}

export function copy(browser: Browser): Browser {
  // Without what it has seen while cloning: the changes stay the same objects.
  const clone = structuredClone({ ...browser, seen: new Set<Write>(), made: new Set<Write>() })
  return { ...clone, seen: new Set(browser.seen), made: new Set(browser.made) }
}

// What the changes of one commit are noted against.
interface Noted {
  at: Stamp
  seen: ReadonlySet<Write>
  known: Map<string, unknown> // each field as it was in the first doc
  last: Map<string, Write> // each field's newest change the browser had seen
  made: Write[]
}

export class World {
  readonly random: () => number
  readonly later: () => number // numbers of their own for the rarer accidents
  readonly isMerging: boolean // Merge duplicates is on
  readonly isRenaming: boolean // labels get renamed and deleted
  readonly isFine: boolean // Undo goes field by field, else it puts whole sparks and views back
  readonly first: Doc
  readonly browsers: Browser[]
  readonly files = new Map<string, Version[]>() // the cloud
  readonly writes: Write[] = []
  readonly deletions: Deletion[] = []
  readonly destroyed = new Set<Write>() // the cloud's files deleted while no browser had it any more: its author was put back, the others hadn't looked
  readonly problems: string[] = []
  readonly events = { lost: 0, late: 0, 'put back': 0, deleted: 0, broken: 0, copied: 0, 'cleaned up': 0 }
  time = 1_700_000_000_000
  private tokens = 0
  private renewed = 0

  constructor(seed: number) {
    this.random = generator(seed)
    this.later = generator(seed + 900_000)
    this.isMerging = this.random() < 0.5
    this.isRenaming = this.random() < 0.5
    this.isFine = this.random() < 0.5
    this.first = this.firstDoc()
    // The fourth one's clock is sometimes a year ahead.
    this.browsers = ['a', 'b', 'c', 'd'].map((by, at) =>
      this.newBrowser(this.first, by, at === 3 && this.random() < 0.3 ? 31_536_000_000 : (this.random() - 0.5) * 600_000)
    )
  }

  pick<T>(list: readonly T[]): T | undefined {
    return list[Math.floor(this.random() * list.length)]
  }

  private firstDoc(): Doc {
    const doc = emptyDoc()
    doc.prefs.mergeDuplicates = this.isMerging
    for (let at = 0; at < 6; at++) {
      const labels = [LabelName.parse(this.pick(['Work', 'Home', 'News']) ?? 'Work')]
      allocSpark(doc, { title: toLabel(`s${at}`), url: SparkUrl.parse(`https://s${at}.example/`), thumb: null, labels })
    }
    allocView(doc, LabelName.parse('Work'))
    allocView(doc, LabelName.parse('Home'))
    canonicalize(doc)
    return doc
  }

  newBrowser(doc: Doc, by: string, clock: number): Browser {
    const state: State = new Map()
    write(state, doc, { at: { time: 10, by: 'start' } })
    return {
      by,
      clock,
      doc: read(state),
      state,
      steps: [],
      undone: [],
      renames: [],
      unwritten: null,
      seen: new Set(),
      shows: new Map(),
      wrote: new Map(),
      recent: new Map(),
      made: new Set(),
      isAway: false,
      gone: new Set(),
      isWholeDue: false,
      trying: null,
      isUnsent: false
    }
  }

  // ---- changes ----
  // A change to the doc; the sync state gets it with save.
  commit(browser: Browser, change: (doc: Doc) => void, isUndo = false): void {
    const before = browser.doc
    const doc = structuredClone(before)
    const newest = Math.floor((this.time + browser.clock) * 1024 + this.random() * 1024) // new ids come from the clock
    doc.nextSparkId = Math.max(doc.nextSparkId, newest)
    doc.nextViewId = Math.max(doc.nextViewId, newest)
    change(doc)
    if (doc.prefs.mergeDuplicates) mergeDuplicates(doc, new Map())
    canonicalize(doc)
    const step = diff(before, doc, null, null)
    if (!step) return
    for (const [kind, was, is] of [
      ['s', before.sparks, doc.sparks],
      ['v', before.views, doc.views]
    ] as const) {
      const ids = new Set<number>(is.map(({ id }) => id))
      for (const { id } of was) if (!ids.has(id)) browser.gone.add(`${kind}${id}`)
      for (const id of ids) browser.gone.delete(`${kind}${id}`)
    }
    if (!isUndo) {
      browser.steps.push(step)
      browser.undone = []
    }
    browser.unwritten ??= before
    browser.doc = doc
  }

  save(browser: Browser): void {
    if (!browser.unwritten) return
    browser.doc = heal(browser.state, browser.doc, browser.gone)
    const gone = browser.gone
    browser.gone = new Set()
    // Later than all it has seen, however wrong its clock is.
    const at = { time: Math.max(Math.floor(this.time + browser.clock), latest(browser.state) + 1), by: browser.by }
    const patch = write(browser.state, browser.doc, { at, renames: browser.renames })
    this.note(browser, browser.unwritten, at, gone, patch)
    browser.unwritten = null
    browser.renames = []
    mergeInto(browser.recent, patch)
    if (patch.size) browser.isUnsent = true
    const [is, wanted] = [plain(read(browser.state)), plain(browser.doc)]
    if (is !== wanted) this.problems.push(`written and read again differs:\n  ${is}\n  ${wanted}`)
    const again = write(structuredClone(browser.state), browser.doc, { at: { ...at, time: at.time + 1 } })
    if (again.size) this.problems.push('writing the same doc again changes something')
  }

  // What a commit did, told from the two docs alone and kept with what the browser had seen by then.
  private note(browser: Browser, before: Doc, at: Stamp, gone: ReadonlySet<string>, patch: State): void {
    const noted: Noted = { at, seen: new Set(browser.seen), known: this.firstValues(), last: new Map(), made: [] }
    for (const each of noted.seen) if (isNewer(each, noted.last.get(each.register))) noted.last.set(each.register, each)
    const old = new Map(before.sparks.map((spark) => [spark.id, spark]))
    for (const spark of browser.doc.sparks) {
      const was = old.get(spark.id)
      old.delete(spark.id)
      if (was && JSON.stringify(was) === JSON.stringify(spark)) continue
      this.noteSpark(noted, spark, !was)
    }
    this.noteSigns(noted, browser, patch)
    for (const id of old.keys()) {
      if (!gone.has(`s${id}`)) continue // missing, but not deleted by anybody: a loss, if it goes
      this.deletions.push({ spark: id, seen: noted.seen })
      // What it deleted goes along.
      for (const [register, each] of noted.last) {
        if (register.startsWith(`${id} `) && !register.endsWith(' thumb') && each.value !== false) browser.made.add(each)
      }
    }
    for (const each of noted.made) {
      this.writes.push(each)
      browser.seen.add(each)
      browser.made.add(each)
    }
  }

  private firstValues(): Map<string, unknown> {
    return new Map(
      this.first.sparks.flatMap(({ id, title, url, labels }) => [
        [registerOf(id, 'title'), title],
        [registerOf(id, 'url'), url],
        ...labels.map((label): [string, unknown] => [registerOf(id, `#${labelKey(label)}`), true])
      ])
    )
  }

  private noteSpark(noted: Noted, spark: Doc['sparks'][number], isNew: boolean): void {
    const { at, seen, known, last, made } = noted
    // Changed is what isn't as the browser last saw it: a spark that comes back as it was brings no new title.
    const wrote = (register: string, value: unknown, none?: unknown): void => {
      const had = last.get(register)
      if ((had ? had.value : (known.get(register) ?? none)) !== value) made.push({ at, seen, register, value })
    }
    const name = registerOf(spark.id, 'title')
    const isBack = isNew && (last.has(name) || known.has(name))
    if (isBack) made.push({ at, seen, register: `${spark.id} is ${at.by}`, value: true })
    wrote(name, spark.title)
    wrote(registerOf(spark.id, 'url'), spark.url)
    wrote(registerOf(spark.id, 'thumb'), spark.thumb, null)
    const has = new Set(spark.labels.map((label) => `${spark.id} #${labelKey(label)}`))
    for (const register of has) wrote(register, true, false)
    for (const register of [...last.keys(), ...known.keys()]) {
      if (register.startsWith(`${spark.id} #`) && !has.has(register)) wrote(register, false, false)
    }
  }

  // A new sign of life of a spark that was there: whoever sees it knows the spark is there.
  private noteSigns({ at, seen, made }: Noted, browser: Browser, patch: State): void {
    for (const { id } of browser.doc.sparks) {
      const register = `${id} is ${at.by}`
      const isSigned = patch.get(`s${id}`)?.get(`is ${at.by}`)?.value === true
      if (isSigned && !made.some((each) => each.register === register)) made.push({ at, seen, register, value: true })
    }
  }

  // ---- the cloud ----
  // A sending whose answer got lost may have arrived all the same: its token says so.
  private settle(browser: Browser): void {
    const { trying } = browser
    browser.trying = null
    const versions = this.files.get(trying?.name ?? '') ?? []
    if (!trying || versions.at(-1)?.token !== trying.token) return
    this.events.late += 1
    browser.wrote.set(trying.name, versions.length - 1)
    browser.shows.set(trying.name, versions.length - 1)
  }

  // Another browser writes under this one's id (a copied profile), or it was cleaned up. A file of its own that it never
  // wrote says so too: the other one may have made it after the copying.
  private isTaken(browser: Browser): boolean {
    return [browser.by, `${browser.by}+`].some((name) => this.files.has(name) && (this.files.get(name)?.length ?? 0) - 1 !== browser.wrote.get(name))
  }

  // From now on it has a new id.
  private renew(browser: Browser): void {
    browser.by = `${browser.by.charAt(0)}${++this.renewed}`
    browser.wrote.clear()
    browser.isUnsent = true
  }

  // One file each time: its latest changes, or everything once they are many. The other file stays as it is.
  push(browser: Browser, isWhole = false): void {
    this.save(browser)
    if (!browser.isUnsent) return
    this.settle(browser)
    if (this.isTaken(browser)) this.renew(browser) // looked right before sending
    const fields = [...browser.recent.values()].reduce((sum, each) => sum + each.size, 0)
    const isAll = isWhole || browser.isWholeDue || !browser.wrote.has(browser.by) || fields > 25
    const name = isAll ? browser.by : `${browser.by}+`
    const versions = this.files.get(name) ?? []
    this.files.set(name, versions)
    const token = ++this.tokens
    const data = gzipSync(pack(isAll ? browser.state : browser.recent, browser.by), { level: 1 })
    const at = versions.push({ token, data, seen: new Set(isAll ? browser.seen : browser.made) }) - 1
    // The file is there, but the answer gets lost.
    if (!isWhole && this.later() < 0.04) {
      if (this.later() < 0.8) browser.trying = { name, token } // else it closed before it noted that
      this.events.lost += 1
      return
    }
    browser.wrote.set(name, at)
    browser.shows.set(name, at)
    if (isAll) {
      browser.recent = new Map()
      browser.isWholeDue = false
      browser.made = new Set()
    }
    browser.isUnsent = false
  }

  // Reads the others' files: all of them, or (isAll false) some late, some half.
  look(browser: Browser, isAll: boolean): void {
    this.save(browser)
    this.settle(browser)
    const stateBefore = new Map([...browser.state].map(([key, fields]) => [key, new Map(fields)]))
    const [showsBefore, seenBefore] = [new Map(browser.shows), new Set(browser.seen)]
    let isChanged = false
    for (const [name, versions] of [...this.files].toSorted(() => this.random() - 0.5)) {
      isChanged = this.readFile(browser, name, versions, isAll) || isChanged
    }
    if (!isChanged) return
    const target = { ...read(browser.state), nextSparkId: browser.doc.nextSparkId, nextViewId: browser.doc.nextViewId }
    const [before, step] = [browser.doc, diff(browser.doc, target, null, null)]
    browser.doc = target
    if (step) browser.steps.push(step)
    // Closed between storing the doc and the state: what came counts as changed here, as the doc has it.
    if (step && !isAll && this.random() < 0.03) {
      ;[browser.state, browser.shows, browser.seen, browser.unwritten] = [stateBefore, showsBefore, seenBefore, before]
      for (const [name, at] of browser.wrote) browser.shows.set(name, at)
      return
    }
    if (target.prefs.mergeDuplicates) {
      this.commit(browser, () => undefined)
      this.save(browser)
    }
  }

  // Whether anything came from this file.
  private readFile(browser: Browser, name: string, versions: readonly Version[], isAll: boolean): boolean {
    const newest = versions.length - 1
    const had = browser.shows.get(name) ?? -1
    if (this.isTaken(browser)) this.renew(browser)
    const at = isAll ? newest : had + Math.floor(this.random() * (newest - had + 1))
    const file = versions[at]
    if (at === had || !file) return false
    let { data } = file
    if (data && !isAll && this.random() < 0.05) data = data.subarray(0, Math.floor(data.length * this.random()))
    let isChanged = false
    if (data) {
      let content
      try {
        content = unpack(gunzipSync(data).toString())
      } catch {
        return false // half a file: again next time
      }
      if (!content) return false
      isChanged = mergeInto(browser.state, content.state)
      for (const each of file.seen) browser.seen.add(each)
    } else if (had >= 0) {
      browser.isWholeDue = true
      browser.isUnsent = true
    }
    browser.shows.set(name, at)
    return isChanged
  }

  deletedFile(name: string): void {
    this.files.get(name)?.push({ token: 0, data: null, seen: new Set() })
  }

  // One browser tidies the cloud: it takes all of a file into its own and deletes it.
  cleanUp(browser: Browser, name: string): void {
    const newest = this.files.get(name)?.at(-1)
    if (!newest?.data || browser.wrote.has(name)) return
    if (name === browser.by || name === `${browser.by}+`) return // its own, even if it doesn't know: the answer to its write got lost
    this.look(browser, true)
    browser.isUnsent = true
    this.push(browser, true)
    this.deletedFile(name)
    this.events['cleaned up'] += 1
    // Half of them never come back: what they sent has to be there all the same.
    const gone = this.browsers.findIndex((each) => each.wrote.has(name))
    if (gone >= 0 && this.browsers.length > 3 && this.random() < 0.5) {
      const [last] = this.browsers.splice(gone, 1)
      for (const other of last?.wrote.keys() ?? []) if (other !== name) this.deletedFile(other)
    }
  }
}
