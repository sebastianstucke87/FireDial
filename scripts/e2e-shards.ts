// The browser tests of e2e/, split over parallel CI jobs (see release.yml).
// node scripts/e2e-shards.ts plan          lists the shards and their files
// node scripts/e2e-shards.ts run <shard>   runs the shard's files, one after another

import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

// Chrome and Edge share the last shard, the other files (Firefox) are spread over the ones before.
const CHROMIUM = ['chrome.test.ts', 'edge.test.ts']
const FIREFOX_SHARDS = 4
const SHARDS = FIREFOX_SHARDS + 1

// Seconds per file, the sum of its tests (measured 2026-12-26, Chrome and Edge in CI). A file not named here counts
// PER_TEST seconds for each test( in it.
const MEASURED: Readonly<Record<string, number>> = {
  'app.test.ts': 72,
  'chrome.test.ts': 30,
  'components.test.ts': 8,
  'defaults.test.ts': 8,
  'edge.test.ts': 30,
  'entries.test.ts': 30,
  'filter.test.ts': 50,
  'import.test.ts': 8,
  'keyboard.test.ts': 23,
  'labels.test.ts': 40,
  'look.test.ts': 14,
  'offline.test.ts': 27,
  'previews.test.ts': 50,
  'results.test.ts': 25,
  'shortcuts.test.ts': 13,
  'sidebar.test.ts': 22,
  'spec-built-in.test.ts': 43,
  'spec-edit.test.ts': 47,
  'spec-labels.test.ts': 48,
  'spec-menus.test.ts': 42,
  'spec-open.test.ts': 45,
  'spec-settings.test.ts': 42,
  'spec-views.test.ts': 46,
  'spec.test.ts': 40,
  'sync.test.ts': 35,
  'views.test.ts': 28,
  'walk.test.ts': 20
}
const PER_TEST = 2

interface Shard {
  files: string[]
  seconds: number
}

function testFiles(): string[] {
  return readdirSync('e2e')
    .filter((name) => name.endsWith('.test.ts') && !name.includes('.local'))
    .sort()
}

function weight(file: string): number {
  const tests = readFileSync(`e2e/${file}`, 'utf8').match(/^\s*test\(/gm)?.length ?? 0
  return MEASURED[file] ?? PER_TEST * Math.max(tests, 1)
}

// The longest file first, each into the shard that has the least so far.
function plan(files: string[]): Shard[] {
  const firefox: Shard[] = Array.from({ length: FIREFOX_SHARDS }, () => ({ files: [], seconds: 0 }))
  const chromium: Shard = { files: [], seconds: 0 }
  const add = (shard: Shard, file: string): void => {
    shard.files.push(file)
    shard.seconds += weight(file)
  }
  for (const file of [...files].sort((a, b) => weight(b) - weight(a))) {
    const shard = CHROMIUM.includes(file) ? chromium : firefox.reduce((least, next) => (next.seconds < least.seconds ? next : least))
    add(shard, file)
  }
  return [...firefox, chromium]
}

// Every test file is in exactly one shard, and no shard is empty: node --test without a file
// would look for tests everywhere.
function check(files: string[], shards: Shard[]): void {
  for (const file of files) {
    const times = shards.flatMap((shard) => shard.files).filter((name) => name === file).length
    if (times !== 1) throw new Error(`e2e/${file} is in ${times} shards`)
  }
  if (shards.some((shard) => shard.files.length === 0)) throw new Error('a shard has no test file')
}

function run(shards: Shard[], number: number): void {
  const shard = shards[number - 1]
  if (!shard) throw new Error(`shard must be 1 to ${SHARDS}`)
  // The matrix of release.yml must start every shard.
  const jobs = process.env['JOBS']
  if (jobs !== undefined && Number(jobs) !== SHARDS) throw new Error(`release.yml starts ${jobs} shards, not ${SHARDS}`)
  const paths = shard.files.map((file) => `e2e/${file}`)
  console.log(paths.join('\n'))
  const { status } = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...paths], { stdio: 'inherit' })
  process.exitCode = status ?? 1
}

const files = testFiles()
const shards = plan(files)
check(files, shards)
const [command, ...args] = process.argv.slice(2)
if (command === 'run') run(shards, Number(args[0]))
else if (command === 'plan') {
  for (const [index, shard] of shards.entries()) console.log(`${index + 1}  ${shard.seconds} s  ${shard.files.join(' ')}`)
} else throw new Error('usage: e2e-shards.ts plan | run <shard>')
