// The rules in spec/*.md, as data: the tests take what they expect from there and nowhere else.

import { readdirSync, readFileSync } from 'node:fs'

export type Row = Record<string, string>

const cells = (line: string): string[] =>
  line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim())

// Every row of the file's tables, by the names of their columns.
export function rowsOf(file: string): Row[] {
  const lines = readFileSync(`spec/${file}`, 'utf8').split(/\r?\n/)
  let head: string[] = []
  return lines.flatMap((line, at) => {
    if (!line.startsWith('|')) return []
    if (!lines[at - 1]?.startsWith('|')) head = cells(line)
    else if (!/^[|\s-]+$/.test(line)) return [Object.fromEntries(cells(line).map((cell, index) => [head[index] ?? '', cell]))]
    return []
  })
}

// What has no rule, and why: no rules in it.
export const NOT_HERE = 'not-here.md'
export const specFiles = (): string[] => readdirSync('spec').filter((file) => file.endsWith('.md') && file !== NOT_HERE)
export const listed = (cell: string | undefined): string[] => (cell === 'nothing' || !cell ? [] : cell.split(', '))

// A step of a rule: what to do with which text, label or key, e.g. add `+web`.
export type Verb = 'add' | 'type' | 'click' | 'remove' | 'press'
const isVerb = (verb: string | undefined): verb is Verb => ['add', 'type', 'click', 'remove', 'press'].includes(verb ?? '')
export const KEYS: Readonly<Record<string, string>> = {
  Backspace: '\uE003',
  Delete: '\uE017',
  Tab: '\uE004',
  Enter: '\uE007',
  Left: '\uE012',
  Up: '\uE013',
  Right: '\uE014',
  Down: '\uE015'
}
export const stepsIn = (cell: string | undefined): string[] => (cell ?? '').split(/, (?=add |type |click |remove |press )/).filter(Boolean)
export function parseStep(step: string): { verb: Verb; name: string } | null {
  const [, verb, name = '', key = ''] = /^(\w+) (?:`([^`]+)`|(\w+))$/.exec(step) ?? []
  if (!isVerb(verb) || (verb === 'press') !== key in KEYS) return null
  return { verb, name: name || key }
}

// The phrases of a cell, with ; between them. A ; in backticks is part of a name.
export const cellPhrases = (cell: string | undefined): string[] =>
  (cell ?? '')
    .split(/;(?=(?:[^`]*`[^`]*`)*[^`]*$)/)
    .map((phrase) => phrase.trim())
    .filter(Boolean)
