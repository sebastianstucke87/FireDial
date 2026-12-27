// What sync keeps in the cloud: the names of its files and what state.json holds.

import * as z from 'zod/mini'

import type { ThumbId } from './model.ts'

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

export const StoredDoc = z.record(z.string(), z.unknown())
export function remoteSchema() {
  return z.object({ version: z.number(), device: z.catch(z.string(), ''), savedAt: z.catch(z.number(), 0), doc: StoredDoc })
}
