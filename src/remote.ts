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
// The previews once more, small ones for the phone, those of some 20 sparks to a file: each file takes the cloud about a
// second. first: the oldest of these sparks.
export function previewsPrefix(): string {
  return 'previews-'
}
export function previewsName(first: SparkId): string {
  return `${previewsPrefix()}${first}.json`
}
// Where an older FireDial puts them: only read, never written nor removed, or two browsers would undo each other's files.
export function smallName(id: SparkId): string {
  return `small-${Math.floor(id / 25)}.json`
}

export const StoredDoc = z.record(z.string(), z.unknown())
export function remoteSchema() {
  return z.object({ version: z.number(), device: z.catch(z.string(), ''), savedAt: z.catch(z.number(), 0), doc: StoredDoc })
}
