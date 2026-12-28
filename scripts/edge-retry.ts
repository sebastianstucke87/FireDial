// Edge refuses a new submission while Microsoft still reviews an earlier one, and its API can't cancel
// that one. This re-runs the failed Edge job of the newest tag's Release run until Edge accepts it.
// node scripts/edge-retry.ts [--dry-run]     --dry-run only prints what would happen
// Needs gh with GH_TOKEN, GITHUB_REPOSITORY and EDGE_ADD_ONS_UPLOAD (the repository variable).

import { execFileSync } from 'node:child_process'
import * as z from 'zod/mini'

const JOB = 'Edge Add-ons'
const REFUSAL = 'submission is in progress'
// GitHub's limits for re-running one run.
const DAYS = 30
const ATTEMPTS = 50

const Run = z.object({
  id: z.number(),
  event: z.string(),
  status: z.string(),
  run_attempt: z.number(),
  created_at: z.string()
})
const Job = z.object({ id: z.number(), name: z.string(), conclusion: z.nullable(z.string()) })

export type Run = z.infer<typeof Run>
export type Job = z.infer<typeof Job>

export interface Facts {
  upload: string
  tag: string | undefined
  run: Run | undefined
  jobs: readonly Job[]
  log: string
  now: number
}

export interface Decision {
  action: 'rerun' | 'nothing' | 'fail'
  why: string
}

const VERSION = /^v(\d+)\.(\d+)\.(\d+)\.(\d+)$/

// The highest version, number by number: as text, .905 would come after .1905.
export function newestTag(tags: readonly string[]): string | undefined {
  const numbers = (tag: string): number[] => (VERSION.exec(tag) ?? []).slice(1).map(Number)
  const order = (a: number[], b: number[]): number => a.reduce((found, part, at) => found || part - (b[at] ?? 0), 0)
  return tags
    .filter((tag) => VERSION.test(tag))
    .sort((a, b) => order(numbers(a), numbers(b)))
    .at(-1)
}

export const failed = (jobs: readonly Job[]): Job[] => jobs.filter((job) => !['success', 'skipped', 'neutral'].includes(job.conclusion ?? ''))

// The latest run that releases a tag: pushed by hand, or dispatched for Dependabot's tags.
export const releaseRun = (runs: readonly Run[]): Run | undefined =>
  runs.filter((run) => run.event === 'push' || run.event === 'workflow_dispatch').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]

export function decide({ upload, tag, run, jobs, log, now }: Facts): Decision {
  const nothing = (why: string): Decision => ({ action: 'nothing', why })
  if (upload !== 'true') return nothing("EDGE_ADD_ONS_UPLOAD is not 'true'.")
  if (!tag) return nothing('There is no version tag.')
  if (!run) return nothing(`${tag} has no Release run.`)
  if (run.status !== 'completed') return nothing(`${tag}: run ${run.id} is ${run.status}.`)
  const broken = failed(jobs)
  if (!broken.length) return nothing(`${tag}: run ${run.id} has no failed job.`)
  if (broken.length > 1 || broken[0]?.name !== JOB || broken[0].conclusion !== 'failure')
    return nothing(`${tag}: run ${run.id} failed in ${broken.map((job) => job.name).join(', ')}, not only as Edge's refusal.`)
  if (!log.includes(REFUSAL)) return nothing(`${tag}: ${JOB} failed for another reason than a submission in progress.`)
  const byHand = `Edge still has not accepted ${tag} and GitHub can't re-run run ${run.id}`
  if (now - Date.parse(run.created_at) > DAYS * 24 * 60 * 60_000) return { action: 'fail', why: `${byHand}: it is older than ${DAYS} days. Submit by hand.` }
  if (run.run_attempt >= ATTEMPTS) return { action: 'fail', why: `${byHand}: its ${ATTEMPTS} attempts are used up. Submit by hand.` }
  return { action: 'rerun', why: `${tag}: re-running ${JOB} of run ${run.id} (attempt ${run.run_attempt + 1}).` }
}

const gh = (...args: string[]): string => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

// One JSON value per line, over all pages.
const list = (path: string, pick: string): unknown[] =>
  gh('api', '--paginate', path, '--jq', `${pick} | @json`)
    .split('\n')
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line))

function main(): void {
  const repo = process.env['GITHUB_REPOSITORY']
  if (!repo) throw new Error('GITHUB_REPOSITORY is missing')
  const upload = process.env['EDGE_ADD_ONS_UPLOAD'] ?? ''
  const tags = z.array(z.string()).parse(list(`repos/${repo}/git/matching-refs/tags/v`, '.[].ref'))
  const tag = newestTag(tags.map((ref) => ref.replace('refs/tags/', '')))
  const runs = tag ? z.array(Run).parse(list(`repos/${repo}/actions/workflows/release.yml/runs?branch=${tag}&per_page=100`, '.workflow_runs[]')) : []
  const run = releaseRun(runs)
  const jobs = run?.status === 'completed' ? z.array(Job).parse(list(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`, '.jobs[]')) : []
  const edge = failed(jobs).find((job) => job.name === JOB)
  const log = edge ? gh('run', 'view', '--repo', repo, '--job', String(edge.id), '--log-failed') : ''

  const { action, why } = decide({ upload, tag, run, jobs, log, now: Date.now() })
  if (action === 'fail') throw new Error(why)
  console.log(why)
  if (action === 'rerun' && run && !process.argv.includes('--dry-run')) gh('run', 'rerun', String(run.id), '--repo', repo, '--failed')
}

if (import.meta.main) main()
