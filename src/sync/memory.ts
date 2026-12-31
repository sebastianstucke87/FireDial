// What this browser remembers of the new sync, in its own storage: the state, its changes since it last wrote everything, and
// how far it and the cloud are.

import * as z from 'zod/mini'

import type { KeyValue } from '../store.ts'
import { pack, unpack } from './file.ts'
import type { State } from './state.ts'

function fileSchema() {
  return z.optional(z.object({ id: z.string(), version: z.string() }))
}
function linkSchema() {
  return z.object({
    client: z.string(), // the name it writes under: a UUID
    all: fileSchema(), // its own two files, as it last wrote them
    new: fileSchema(),
    trying: z.nullable(z.object({ part: z.enum(['all', 'new']), version: z.string() })), // sent, no answer yet
    known: z.record(z.string(), z.string()), // the others' files by id: the version last read
    isUnsent: z.boolean(),
    isWholeDue: z.boolean(), // the next file has to hold everything: maybe nobody else has it any more
    isKept: z.boolean(), // the backup from before its first sync this way is there
    tidiedAt: z.number() // when it last looked for files of browsers that are gone
  })
}
export type Link = z.infer<ReturnType<typeof linkSchema>>
export interface Memory {
  link: Link
  state: State
  recent: State
}

export function memoryKeys(): string[] {
  return ['syncLink', 'syncAll', 'syncNew']
}
export function newLink(): Link {
  return { client: crypto.randomUUID(), trying: null, known: {}, isUnsent: false, isWholeDue: true, isKept: false, tidiedAt: 0 }
}

export function memoryItems({ link, state, recent }: Memory): Record<string, unknown> {
  return { syncLink: link, syncAll: pack(state, link.client), syncNew: pack(recent, link.client) }
}
export function linkItems(link: Link): Record<string, unknown> {
  return { syncLink: link }
}

function stateIn(text: unknown): State | null {
  if (typeof text !== 'string') return null
  try {
    return unpack(text)?.state ?? null
  } catch {
    return null
  }
}
// null: none, or it can't be read any more.
export async function readMemory(kv: KeyValue): Promise<Memory | null> {
  const stored = await kv.get(memoryKeys())
  const link = linkSchema().safeParse(stored['syncLink']).data
  const state = stateIn(stored['syncAll'])
  if (!link || !state) return null
  const recent = stateIn(stored['syncNew'])
  return { link: recent ? link : { ...link, isWholeDue: true }, state, recent: recent ?? new Map() }
}
export async function readLink(kv: KeyValue): Promise<Link | null> {
  return linkSchema().safeParse((await kv.get('syncLink'))['syncLink']).data ?? null
}
