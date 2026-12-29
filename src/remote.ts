// What sync keeps in the cloud: the names of its files and what state.json holds.

import * as z from 'zod/mini'

import type { SparkId, ThumbId } from './model.ts'

export function stateFile(): string {
  return 'state.json'
}
export function thumbPrefix(): string {
  return 'thumb-'
}
export function iconsFile(): string {
  return 'icons.json'
}
export function checksFile(): string {
  return 'checks.json'
}
export function thumbName(id: ThumbId): string {
  return `${thumbPrefix()}${id}`
}
export function smallPrefix(): string {
  return 'small-'
}
// The previews once more, small ones for the phone, 25 sparks to a file: each file takes the cloud about a second.
export function smallName(id: SparkId): string {
  return `${smallPrefix()}${Math.floor(id / 25)}.json`
}

export const StoredDoc = z.record(z.string(), z.unknown())
export function remoteSchema() {
  return z.object({ version: z.number(), device: z.catch(z.string(), ''), savedAt: z.catch(z.number(), 0), doc: StoredDoc })
}
