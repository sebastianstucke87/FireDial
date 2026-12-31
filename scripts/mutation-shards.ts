// The mutation run, split over parallel CI jobs (see release.yml) and joined again.
// node scripts/mutation-shards.ts plan              lists the shards and their files
// node scripts/mutation-shards.ts config <shard>    writes reports/stryker-shard.json, the shard's Stryker config
// node scripts/mutation-shards.ts merge <report>…   joins the shards' JSON reports into reports/mutation.{json,html}
//                                                   and fails below the bar of stryker.config.json
// node scripts/mutation-shards.ts phone             writes reports/stryker-phone.json: the phone page's files alone

import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as z from 'zod/mini'

const SHARDS = 8

// Seconds per file (measured 2026-12-31 with three test runners, as in CI). A file not named here counts PER_LINE
// seconds for each of its lines.
const MEASURED: Readonly<Record<string, number>> = {
  'src/history.ts': 180,
  'src/sync.ts': 160,
  'src/sync/bridge.ts': 380,
  'src/sync/file.ts': 150,
  'src/sync/read.ts': 250,
  'src/sync/renumber.ts': 215,
  'src/sync/write.ts': 235,
  'src/upscale.ts': 270
}
const PER_LINE = 0.25

const Config = z.looseObject({
  mutate: z.array(z.string()),
  thresholds: z.looseObject({ break: z.number() })
})

const Test = z.looseObject({ id: z.string(), name: z.string() })
const Mutant = z.looseObject({
  id: z.string(),
  status: z.string(),
  statusReason: z.optional(z.string()),
  location: z.looseObject({ start: z.looseObject({ line: z.number() }) }),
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

// What stryker.config.json mutates.
function mutated(): string[] {
  const { mutate } = readConfig()
  const matching = (patterns: string[]): string[] => patterns.flatMap((pattern) => globSync(pattern)).map((path) => path.replaceAll('\\', '/'))
  const left = new Set(matching(mutate.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1))))
  return matching(mutate.filter((pattern) => !pattern.startsWith('!'))).filter((path) => !left.has(path))
}

function weight(file: string): number {
  return MEASURED[file] ?? PER_LINE * readFileSync(file, 'utf8').split('\n').length
}

interface Shard {
  files: string[]
  seconds: number
}

// The longest file first, each into the shard that has the least so far.
function plan(): Shard[] {
  const shards = Array.from({ length: SHARDS }, (): Shard => ({ files: [], seconds: 0 }))
  for (const file of mutated().sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const least = shards.reduce((found, next) => (next.seconds < found.seconds ? next : found))
    least.files.push(file)
    least.seconds += weight(file)
  }
  return shards
}

function config(number: number): void {
  const shard = plan()[number - 1]
  if (!shard) throw new Error(`shard must be 1 to ${SHARDS}`)
  // The matrix of release.yml must start every shard.
  const jobs = process.env['JOBS']
  if (jobs !== undefined && Number(jobs) !== SHARDS) throw new Error(`release.yml starts ${jobs} shards, not ${SHARDS}`)
  const base = readConfig()
  const shardConfig = {
    ...base,
    $schema: undefined,
    mutate: shard.files,
    // The whole run is checked against the bar once the shards are joined.
    thresholds: { ...base.thresholds, break: null },
    reporters: ['clear-text', 'json', 'progress'],
    jsonReporter: { fileName: `reports/mutation-shard-${number}.json` }
  }
  mkdirSync('reports', { recursive: true })
  writeFileSync('reports/stryker-shard.json', JSON.stringify(shardConfig, null, 2))
  console.log(shard.files.join('\n'))
}

// Its bar is that of the whole run.
function phone(): void {
  const phoneConfig = {
    ...readConfig(),
    $schema: undefined,
    mutate: mutated().filter((file) => file.startsWith('src/mobile/')),
    reporters: ['clear-text', 'progress'],
    incremental: false
  }
  mkdirSync('reports', { recursive: true })
  writeFileSync('reports/stryker-phone.json', JSON.stringify(phoneConfig, null, 2))
  console.log(phoneConfig.mutate.join('\n'))
}

// Each shard numbers its tests and mutants on its own: the joined report numbers them anew, a test
// by its file, name and how often that name came before in the file.
function merge(paths: string[]): void {
  const reports = plan().map(({ files: own }, index) => {
    const path = paths.find((each) => each.endsWith(`mutation-shard-${index + 1}.json`))
    if (path === undefined) throw new Error(`no report of shard ${index + 1}`)
    const report = Report.parse(JSON.parse(readFileSync(path, 'utf8')))
    // One that reuses its last results still has the files that have moved to another shard since.
    return { ...report, files: Object.fromEntries(Object.entries(report.files).filter(([file]) => own.includes(file))) }
  })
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
      const mutants = result.mutants.map((mutant) => ({
        ...mutant,
        id: String(nextMutant++),
        coveredBy: renumber(mutant.coveredBy),
        killedBy: renumber(mutant.killedBy)
      }))
      files[file] = { ...result, mutants }
    }
  }
  const joined = { ...reports[0], config: undefined, files, testFiles }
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
  // Code that runs when its file is loaded is in effect for every test at once: Stryker can't tell who checks it,
  // and leaves it out (ignoreStatic). So there may be none: put it into a function.
  const ignored = Object.entries(files).flatMap(([file, { mutants }]) =>
    mutants.filter((mutant) => mutant.statusReason?.startsWith('Static mutant')).map((mutant) => `${file}:${mutant.location.start.line}`)
  )
  if (ignored.length) {
    console.error(`Runs when the file is loaded, so no test is known to check it: ${[...new Set(ignored)].join(' ')}`)
    process.exitCode = 1
  }
  const bar = readConfig().thresholds.break
  if (all.value < bar) {
    console.error(`Mutation score ${all.value.toFixed(2)} is below ${bar}`)
    process.exitCode = 1
  }
}

const [command, ...args] = process.argv.slice(2)
if (command === 'config') config(Number(args[0]))
else if (command === 'merge') merge(args)
else if (command === 'phone') phone()
else if (command === 'plan') {
  for (const [index, { files, seconds }] of plan().entries()) console.log(`${index + 1}  ${Math.round(seconds)} s  ${files.join(' ')}`)
} else throw new Error('usage: mutation-shards.ts plan | config <shard> | merge <report>… | phone')
