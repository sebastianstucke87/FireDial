// The extension's browser tests in e2e/, split over parallel CI jobs (see release.yml).
// node scripts/e2e-shards.ts plan          lists the shards and their files
// node scripts/e2e-shards.ts run <shard>   runs the shard's files, one after another

import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

const PHONE_PAGE = 'mobile.test.ts' // in a job of its own
// Chrome and Edge share the last shard, the other files (Firefox) are spread over the ones before.
const CHROMIUM = ['chrome.test.ts', 'edge.test.ts']
const FIREFOX_SHARDS = 6
const SHARDS = FIREFOX_SHARDS + 1

// Seconds per file (measured 2026-12-26 with four files at a time, Chrome and Edge in CI). A file not named here counts
// PER_TEST seconds for each test( in it.
const MEASURED: Readonly<Record<string, number>> = {
  'android.test.ts': 12,
  'app.test.ts': 55,
  'chrome.test.ts': 30,
  'components.test.ts': 9,
  'defaults.test.ts': 5,
  'edge.test.ts': 30,
  'entries.test.ts': 26,
  'filter.test.ts': 36,
  'heights.test.ts': 25,
  'import.test.ts': 6,
  'keyboard.test.ts': 20,
  'labels.test.ts': 31,
  'look.test.ts': 74,
  'many.test.ts': 20,
  'offline.test.ts': 21,
  'previews.test.ts': 51,
  'results.test.ts': 21,
  'shortcuts.test.ts': 15,
  'sidebar.test.ts': 22,
  'spec-built-in.test.ts': 86,
  'spec-edit.test.ts': 192,
  'spec-labels.test.ts': 97,
  'spec-menus.test.ts': 122,
  'spec-open.test.ts': 92,
  'spec-settings.test.ts': 86,
  'spec-tour.test.ts': 210,
  'spec-views.test.ts': 67,
  'spec.test.ts': 67,
  'tour.test.ts': 42,
  'sync.test.ts': 34,
  'usertext.test.ts': 9,
  'views.test.ts': 29,
  'walk.test.ts': 51,
  'widths.test.ts': 36
}
const PER_TEST = 2

interface Shard {
  files: string[]
  seconds: number
}

function testFiles(): string[] {
  return readdirSync('e2e')
    .filter((name) => name.endsWith('.test.ts') && !name.includes('.local') && name !== PHONE_PAGE)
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
