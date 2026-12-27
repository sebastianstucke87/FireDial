// The specification, checked without running it: the rules in spec/*.md can be read by the tests, each is
// run by one, and no code but src/search.ts reads a + or - typed. Part of npm run lint.

import { readdirSync, readFileSync } from 'node:fs'
import { parseStep, rowsOf, specFiles, stepsIn } from '../e2e/spec.ts'

const TABLES = [
  ['Term', 'Means'],
  ['Spark', 'Labels'],
  ['Rule', 'Typed', 'Chip', 'Finds'],
  ['Rule', 'Steps', 'Chips', 'Finds'],
  ['Rule', 'Steps', 'Typed', 'Offers', 'Enter takes'],
  ['Rule', 'Steps', 'Field', 'Focus'],
  ['Rule', 'Steps', 'Sparks', 'Views and labels'],
  ['Rule', 'Steps', 'Click', 'Chips', 'Finds'],
  ['Rule', 'Also a label', 'Steps', 'Typed', 'Offers', 'Enter takes'],
  ['Rule', 'Open', 'Steps', 'Sparks', 'Views and labels'],
  ['Spark', 'Labels', 'URL'],
  ['View'],
  ['Label'],
  ['Rule', 'Given', 'Do', 'Then']
].map((columns) => columns.join(' | '))
const OLD_WORDS: Readonly<Record<string, string>> = { word: 'text', group: 'view', address: 'URL', thumbnail: 'preview' }
// Quoted as the app says it: "group" is what Duplicates lists together.
const QUOTED = /`URL copied: paste it in the address bar`|`Select multiple sparks in a group to merge them`|In \d+ groups? the URLs differ/g
const SIGN_READ = /\[(?:\\?-\+|\+\\?-)\]|(?:startsWith|indexOf)\('[-+]'\)|\[0\] === '[-+]'|charAt\(0\) === '[-+]'/

const problems: string[] = []
const linesOf = (path: string): string[] => readFileSync(path, 'utf8').split(/\r?\n/)
const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)

const tests = filesIn('e2e')
  .filter((path) => path.endsWith('.test.ts'))
  .map((path) => readFileSync(path, 'utf8'))
const seen = new Map<string, string>()

for (const file of specFiles()) {
  const path = `spec/${file}`
  if (!tests.some((test) => [`rowsOf('${file}')`, `runRules('${file}'`].some((run) => test.includes(run)))) problems.push(`${path}: no test runs its rules`)
  for (const row of rowsOf(file)) {
    const { Rule, Steps, Typed, Then } = row
    const columns = Object.keys(row).join(' | ')
    if (!TABLES.includes(columns)) problems.push(`${path}: unknown table: ${columns}`)
    if (Rule === undefined) continue
    if (!/^[A-Z]+\d+$/.test(Rule)) problems.push(`${path}: not a rule number: "${Rule}"`)
    if (seen.has(Rule)) problems.push(`${path}: ${Rule} is there twice, also in ${seen.get(Rule) ?? ''}`)
    seen.set(Rule, path)
    if (Typed !== undefined && !/^`[^`]+`$/.test(Typed)) problems.push(`${path}: ${Rule}: what's typed goes in backticks: ${Typed}`)
    if (Then === '') problems.push(`${path}: ${Rule}: nothing to see for it`)
    for (const step of stepsIn(Steps)) if (!parseStep(step)) problems.push(`${path}: ${Rule}: unknown step: ${step}`)
  }
  linesOf(path).forEach((line, at) => {
    for (const [old, now] of Object.entries(OLD_WORDS))
      if (new RegExp(String.raw`\b${old}(?:s|es)?\b`, 'i').test(line.replaceAll(QUOTED, ''))) problems.push(`${path}:${at + 1}: "${old}" is called "${now}"`)
  })
}

for (const path of filesIn('src').filter((each) => !each.endsWith('.test.ts') && each !== 'src/search.ts'))
  linesOf(path).forEach((line, at) => {
    if (SIGN_READ.test(line)) problems.push(`${path}:${at + 1}: a + or - typed is read in src/search.ts alone`)
  })

if (problems.length) {
  console.error([...new Set(problems)].join('\n'))
  process.exitCode = 1
} else console.log(`${seen.size} rules, each run by a test`)
