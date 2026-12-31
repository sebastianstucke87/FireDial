// Sync's files in the cloud: each browser writes only its own two, one with all it knows and one with its changes since it
// last wrote that. The names say whose they are, their props which version it is and which browser wrote it when.

import { pack, unpack } from './file.ts'
import type { State } from './state.ts'

export type Part = 'all' | 'new'
export function syncFileName(client: string, part: Part): string {
  return `sync-${client}-${part}`
}
// null: none of sync's.
export function syncFileOf(name: string): { client: string; part: Part } | null {
  const found = /^sync-(?<client>[\da-f-]{36})-(?<part>all|new)$/.exec(name)?.groups
  return found?.['client'] === undefined ? null : { client: found['client'], part: found['part'] === 'all' ? 'all' : 'new' }
}

// Zipped, as text: both clouds take text, and it's a quarter as much.
async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())
}
export async function encode(state: State, client: string): Promise<string> {
  const bytes = await through(new TextEncoder().encode(pack(state, client)), new CompressionStream('gzip'))
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
}
// null: from a newer FireDial, to be left alone. Throws when it's no file of ours, or only half of one.
export async function decode(content: string): Promise<State | null> {
  const bytes = Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0))
  return unpack(new TextDecoder().decode(await through(bytes, new DecompressionStream('gzip'))))?.state ?? null
}
