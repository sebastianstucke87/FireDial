import { describe, expect, it } from 'vitest'
import { decide, newestTag, releaseRun } from './edge-retry.ts'
import type { Facts, Job, Run } from './edge-retry.ts'

const run: Run = { id: 7, event: 'push', status: 'completed', run_attempt: 1, created_at: '2026-12-28T19:00:00Z' }
const edge: Job = { id: 1, name: 'Edge Add-ons', conclusion: 'failure' }
const good: Job = { id: 2, name: 'release', conclusion: 'success' }
const refused: Facts = {
  upload: 'true',
  tag: 'v2026.12.28.1905',
  run,
  jobs: [good, edge],
  log: "Publish: Failed, Can't publish extension as your extension submission is in progress.",
  now: Date.parse('2026-12-29T00:00:00Z')
}

describe('newestTag', () => {
  it('compares the numbers, not the text', () => {
    expect(newestTag(['v2026.12.28.1905', 'v2026.12.9.905', 'v2026.12.28.905', 'v1'])).toBe('v2026.12.28.1905')
  })

  it('finds none without version tags', () => {
    expect(newestTag(['v1'])).toBeUndefined()
  })
})

describe('releaseRun', () => {
  it('takes the latest push or dispatch run', () => {
    const later = { ...run, id: 8, event: 'workflow_dispatch', created_at: '2026-12-28T20:00:00Z' }
    const other = { ...run, id: 9, event: 'pull_request', created_at: '2026-12-28T21:00:00Z' }
    expect(releaseRun([run, other, later])).toBe(later)
  })
})

describe('decide', () => {
  it('re-runs when only Edge failed for a submission in progress', () => {
    expect(decide(refused).action).toBe('rerun')
  })

  it.each<[string, Partial<Facts>]>([
    ['uploads are off', { upload: '' }],
    ['there is no tag', { tag: undefined }],
    ['there is no run', { run: undefined }],
    ['the run is still going', { run: { ...run, status: 'in_progress' } }],
    ['nothing failed', { jobs: [good] }],
    ['another job failed too', { jobs: [edge, { ...good, conclusion: 'failure' }] }],
    ['another job was cancelled', { jobs: [edge, { ...good, conclusion: 'cancelled' }] }],
    ['only another job failed', { jobs: [{ ...good, conclusion: 'failure' }] }],
    ['Edge was cancelled', { jobs: [{ ...edge, conclusion: 'cancelled' }] }],
    ['Edge failed otherwise', { log: 'Upload failed' }]
  ])('does nothing when %s', (_, facts) => {
    expect(decide({ ...refused, ...facts }).action).toBe('nothing')
  })

  it.each<[string, Partial<Facts>]>([
    ['30 days are over', { now: Date.parse('2027-01-28T00:00:00Z') }],
    ['50 attempts are used up', { run: { ...run, run_attempt: 50 } }]
  ])('fails when %s', (_, facts) => {
    expect(decide({ ...refused, ...facts }).action).toBe('fail')
  })
})
