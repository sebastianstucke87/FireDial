import assert from 'node:assert/strict'
import { test } from 'vitest'

import { ago } from '../ago.ts'
import { parseSyncState } from '../sync.ts'
import { deleteFromCloud, statusText, stopSync } from './sync.ts'

const NOW = 10 * 86_400_000

test('how long ago, in the largest whole unit', () => {
  assert.equal(ago(NOW - 30_000, NOW), 'just now')
  assert.equal(ago(NOW - 60_000, NOW), '1 min ago')
  assert.equal(ago(NOW - 5 * 60_000, NOW), '5 min ago')
  assert.equal(ago(NOW - 3_600_000, NOW), '1 h ago')
  assert.equal(ago(NOW - 2 * 3_600_000, NOW), '2 h ago')
  assert.equal(ago(NOW - 86_400_000, NOW), '1 d ago')
  assert.equal(ago(NOW - 3 * 86_400_000, NOW), '3 d ago')
  assert.equal(ago(NOW + 60_000, NOW), 'just now') // another computer's clock ahead
})

test('the status line', () => {
  const state = parseSyncState({ on: true, status: 'ok', lastPull: NOW - 5 * 60_000, last: { device: 'Chrome on Windows', at: NOW - 60 * 60_000 } })
  assert.equal(statusText(state, NOW), 'Synced 5 min ago')
  assert.equal(statusText({ ...state, status: 'offline' }, NOW), 'Offline · retrying')
  assert.equal(statusText({ ...state, status: 'signin' }, NOW), 'Paused · sign in again')
  assert.equal(statusText({ ...state, status: 'syncing' }, NOW), 'Syncing…')
})

test('the questions name the cloud sync uses', () => {
  assert.equal(stopSync('OneDrive').text, 'Stop syncing with OneDrive. This browser and OneDrive keep their sparks. To remove them: Delete from OneDrive.')
  assert.equal(stopSync('OneDrive').link, 'Delete from OneDrive')
  const remove = deleteFromCloud('Google Drive')
  assert.equal(remove.title, 'Delete from Google Drive')
  assert.equal(remove.button, 'Delete from Google Drive')
  assert.match(
    remove.text,
    /from your Google Drive and stop sync\. .* backups in the FireDial folder in Google Drive\. Other browsers with sync on put them back: stop sync there first\.$/
  )
})
