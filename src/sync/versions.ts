// state.json's versions, as both clouds keep them: which ones an older FireDial wrote, and from which one it started. A newer
// FireDial puts its mark in, an older one writes the number after the one it had.

import * as z from 'zod/mini'

import type { Drive, DriveFile, FileVersion } from '../drive.ts'
import { StoredDoc } from '../remote.ts'
import { parseDoc } from '../store.ts'
import type { KeyValue } from '../store.ts'

export type Stored = Record<string, unknown> // a doc as it was written: what isn't in it, its writer didn't know
export interface Version {
  id: string // the cloud's name for it
  order: number // which came first
  at: number // the cloud's time
  number: number
  mark: number | null // the newest time a newer FireDial knew of; null: an older one wrote it
}
// What an older FireDial wrote, with what it started from; no base: the cloud keeps it no more.
export interface OldWrite {
  version: Version
  doc: Stored
  base: { version: Version; doc: Stored } | null
}

const READS = 20 // at once

export function bodyOf(number: number, device: string, savedAt: number, mark: number, doc: Stored): string {
  return JSON.stringify({ version: number, device, savedAt, mark, doc }) // the mark before the doc: it's read from the start of the file
}
function headOf(text: string): { number: number; mark: number | null } {
  const mark = /"mark":(\d+)/.exec(text)?.[1]
  return { number: Number(/^\{"version":(\d+)/.exec(text)?.[1] ?? 0), mark: mark === undefined ? null : Number(mark) }
}

// The same two docs one after the other look alike line by line.
function linesOf(stored: Stored): string[] {
  const doc = parseDoc(stored)
  return [...doc.sparks, ...doc.views, ...Object.entries(doc.prefs)].map((item) => JSON.stringify(item))
}
function difference(a: readonly string[], b: readonly string[]): number {
  const [inA, inB] = [new Set(a), new Set(b)]
  return a.filter((line) => !inB.has(line)).length + b.filter((line) => !inA.has(line)).length
}

export class Versions {
  private readonly drive: Drive
  private readonly file: DriveFile
  private readonly list: readonly FileVersion[]
  private readonly known: readonly Version[]
  readonly newest: Version | null
  private readonly docs = new Map<number, Promise<Stored>>()

  private constructor(drive: Drive, file: DriveFile, list: readonly FileVersion[], known: Map<number, Version>) {
    this.drive = drive
    this.file = file
    this.list = list
    this.known = [...known.values()]
    const last = list.at(-1)
    this.newest = (last && known.get(last.order)) ?? null
  }

  // Who wrote each one is read once, and only the start of it; what's known is kept here.
  static async of(drive: Drive, kv: KeyValue, file: DriveFile): Promise<Versions> {
    const list = await drive.versions(file.id)
    const schema = z.object({ file: z.string(), versions: z.array(z.tuple([z.number(), z.number(), z.nullable(z.number())])) })
    const kept = schema.safeParse((await kv.get('syncVersions'))['syncVersions']).data
    const heads = new Map(kept?.file === file.id ? kept.versions.map(([order, number, mark]) => [order, { number, mark }]) : [])
    const queue = list.filter(({ order }) => !heads.has(order))
    const newest = list.at(-1)
    const worker = async (): Promise<void> => {
      for (let next = queue.pop(); next; next = queue.pop()) heads.set(next.order, headOf(await drive.readVersion(file.id, next.id, next === newest, true)))
    }
    await Promise.all(Array.from({ length: READS }, worker))
    const known = new Map<number, Version>()
    for (const { id, order, changed } of list) {
      known.set(order, { id, order, at: changed, number: 0, mark: null, ...heads.get(order) })
    }
    await kv.set({ syncVersions: { file: file.id, versions: [...known.values()].map(({ order, number, mark }) => [order, number, mark]) } })
    return new Versions(drive, file, list, known)
  }

  get oldestOrder(): number {
    return this.list[0]?.order ?? 0
  }
  writtenByOld(after: number): Version[] {
    return this.known.filter(({ order, mark }) => order > after && mark === null)
  }

  doc(version: Version): Promise<Stored> {
    const read = this.docs.get(version.order) ?? this.read(version)
    this.docs.set(version.order, read)
    return read
  }
  private async read(version: Version): Promise<Stored> {
    const text = await this.drive.readVersion(this.file.id, version.id, version === this.newest)
    return z.object({ doc: StoredDoc }).parse(JSON.parse(text)).doc
  }

  withNumber(number: number): Version[] {
    return this.known.filter((each) => each.number === number)
  }
  // Two older ones at the same moment write the same number: then it started from the one it's most like.
  private async baseOf(version: Version, doc: Stored): Promise<OldWrite['base']> {
    const lines = linesOf(doc)
    const earlier = this.known.slice(0, this.known.indexOf(version)).filter(({ number }) => number === version.number - 1)
    let best: { version: Version; doc: Stored; far: number } | null = null
    for (const each of earlier.toReversed()) {
      const stored = await this.doc(each)
      const far = difference(lines, linesOf(stored))
      if (!best || far < best.far) best = { version: each, doc: stored, far }
    }
    return best && { version: best.version, doc: best.doc }
  }
  async oldWrites(after: number): Promise<OldWrite[]> {
    return Promise.all(
      this.writtenByOld(after).map(async (version) => {
        const doc = await this.doc(version)
        return { version, doc, base: await this.baseOf(version, doc) }
      })
    )
  }
}
