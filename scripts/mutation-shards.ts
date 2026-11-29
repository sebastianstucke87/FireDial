// A tag's full mutation run, split over parallel CI jobs (see release.yml) and joined again.
// node scripts/mutation-shards.ts config <shard>    writes reports/stryker-shard.json, the shard's Stryker config
// node scripts/mutation-shards.ts merge <report>…   joins the shards' JSON reports into reports/mutation.{json,html}
//                                                   and fails below the bar of stryker.config.json

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as z from 'zod/mini'

// Split by how long each file's mutants take (seconds, 4 workers, measured 2026-11-29): upscale 161
// (its pixel loops are slow once mutated), model 85, bookmarks with icons and favicons 78, store 17,
// the rest together 121. The last shard takes every file not named here, new files too.
const NAMED = [['src/model.ts', 'src/store.ts'], ['src/bookmarks.ts', 'src/icons.ts', 'src/favicons.ts'], ['src/upscale.ts']]
const SHARDS = NAMED.length + 1

const Config = z.looseObject({
  mutate: z.array(z.string()),
  thresholds: z.looseObject({ break: z.number() })
})

const Test = z.looseObject({ id: z.string(), name: z.string() })
const Mutant = z.looseObject({
  id: z.string(),
  status: z.string(),
  coveredBy: z.optional(z.array(z.string())),
  killedBy: z.optional(z.array(z.string()))
})
const Report = z.looseObject({
  files: z.record(z.string(), z.looseObject({ mutants: z.array(Mutant) })),
  testFiles: z.optional(z.record(z.string(), z.looseObject({ tests: z.array(Test) })))
})

type Mutant = z.infer<typeof Mutant>
type Test = z.infer<typeof Test>

function readConfig(): z.infer<typeof Config> {
  return Config.parse(JSON.parse(readFileSync('stryker.config.json', 'utf8')))
}

function config(shard: number): void {
  if (!Number.isInteger(shard) || shard < 1 || shard > SHARDS) throw new Error(`shard must be 1 to ${SHARDS}`)
  const base = readConfig()
  const mutate = NAMED[shard - 1] ?? [...base.mutate, ...NAMED.flat().map((file) => `!${file}`)]
  const shardConfig = {
    ...base,
    $schema: undefined,
    mutate,
    // The whole run is checked against the bar once the shards are joined.
    thresholds: { ...base.thresholds, break: null },
    incremental: false,
    reporters: ['clear-text', 'json', 'progress'],
    jsonReporter: { fileName: `reports/mutation-shard-${shard}.json` }
  }
  mkdirSync('reports', { recursive: true })
  writeFileSync('reports/stryker-shard.json', JSON.stringify(shardConfig, null, 2))
}

// Each shard numbers its tests and mutants on its own: the joined report numbers them anew, a test
// by its file, name and how often that name came before in the file.
function merge(paths: string[]): void {
  const reports = paths.map((path) => Report.parse(JSON.parse(readFileSync(path, 'utf8'))))
  const first = reports[0]
  if (!first || reports.length !== SHARDS) throw new Error(`expected ${SHARDS} reports, got ${reports.length}`)
  const files: Record<string, { mutants: Mutant[] }> = {}
  const testFiles: Record<string, { tests: Test[] }> = {}
  const testIds = new Map<string, string>()
  let nextMutant = 0
  for (const report of reports) {
    const ids = new Map<string, string>()
    for (const [file, { tests, ...rest }] of Object.entries(report.testFiles ?? {})) {
      const joined = (testFiles[file] ??= { ...rest, tests: [] })
      const seen = new Map<string, number>()
      for (const test of tests) {
        const nth = seen.get(test.name) ?? 0
        seen.set(test.name, nth + 1)
        const key = `${file}\n${test.name}\n${nth}`
        let id = testIds.get(key)
        if (id === undefined) {
          id = String(testIds.size)
          testIds.set(key, id)
          joined.tests.push({ ...test, id })
        }
        ids.set(test.id, id)
      }
    }
    const renumber = (tests: string[] | undefined): string[] | undefined => tests?.map((id) => ids.get(id) ?? id)
    for (const [file, result] of Object.entries(report.files)) {
      if (files[file]) throw new Error(`${file} is in two shards`)
      const mutants = result.mutants.map((mutant) => ({
        ...mutant,
        id: String(nextMutant++),
        coveredBy: renumber(mutant.coveredBy),
        killedBy: renumber(mutant.killedBy)
      }))
      files[file] = { ...result, mutants }
    }
  }
  const joined = { ...first, config: undefined, files, testFiles }
  writeFileSync('reports/mutation.json', JSON.stringify(joined))
  writeFileSync('reports/mutation.html', html(JSON.stringify(joined)))
  check(files)
}

// Stryker's own HTML report, without its floating logo.
function html(report: string): string {
  const elements = createRequire(import.meta.url).resolve('mutation-testing-elements/dist/mutation-test-elements.js')
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <script>${readFileSync(elements, 'utf8')}</script>
</head>
<body>
  <mutation-test-report-app titlePostfix="Stryker"></mutation-test-report-app>
  <script>
    const app = document.querySelector('mutation-test-report-app');
    app.report = ${report.replaceAll('<', '<"+"')};
    function updateTheme() {
      document.body.style.backgroundColor = app.themeBackgroundColor;
    }
    app.addEventListener('theme-changed', updateTheme);
    updateTheme();
  </script>
</body>
</html>
`
}

// The score as Stryker counts it: killed and timed out of all mutants but ignored and broken ones.
function score(mutants: Mutant[]): { line: string; value: number } {
  const count = (...statuses: string[]): number => mutants.filter((mutant) => statuses.includes(mutant.status)).length
  const detected = count('Killed', 'Timeout')
  const undetected = count('Survived', 'NoCoverage')
  const value = (100 * detected) / (detected + undetected || 1)
  return { line: `${value.toFixed(2).padStart(6)}  ${detected} detected, ${undetected} undetected`, value }
}

function check(files: Record<string, { mutants: Mutant[] }>): void {
  for (const [file, { mutants }] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${score(mutants).line}  ${file}`)
  }
  const all = score(Object.values(files).flatMap(({ mutants }) => mutants))
  console.log(`${all.line}  all files`)
  const bar = readConfig().thresholds.break
  if (all.value < bar) {
    console.error(`Mutation score ${all.value.toFixed(2)} is below ${bar}`)
    process.exitCode = 1
  }
}

const [command, ...args] = process.argv.slice(2)
if (command === 'config') config(Number(args[0]))
else if (command === 'merge') merge(args)
else throw new Error('usage: mutation-shards.ts config <shard> | merge <report>…')
