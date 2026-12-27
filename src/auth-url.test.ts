import assert from 'node:assert/strict'
import { test } from 'vitest'

import { authUrl, tokenIn } from './auth-url.ts'
import { SignInError } from './drive.ts'

const PROVIDER = { name: 'Somebody', authorize: 'https://sign.in/here', clientId: 'app', scope: 'files email' }
const asked = { redirect: 'https://back.example/', state: 's1', silent: false, hint: '' }
const query = (url: string): Record<string, string> => Object.fromEntries(new URL(url).searchParams)

test('the sign-in page is asked for a token, and which account', () => {
  const url = authUrl(PROVIDER, asked)
  assert.ok(url.startsWith('https://sign.in/here?'))
  const same = { client_id: 'app', response_type: 'token', redirect_uri: 'https://back.example/', scope: 'files email', state: 's1' }
  assert.deepEqual(query(url), { ...same, prompt: 'select_account' })
  assert.deepEqual(query(authUrl(PROVIDER, { ...asked, silent: true, hint: 'me@example.com' })), { ...same, prompt: 'none', login_hint: 'me@example.com' })
})

test('the token and how long it counts, an hour when that is not said', () => {
  assert.deepEqual(tokenIn(PROVIDER, 'state=s1&access_token=t&expires_in=100', 's1'), { value: 't', seconds: 100 })
  assert.deepEqual(tokenIn(PROVIDER, 'state=s1&access_token=t', 's1'), { value: 't', seconds: 3600 })
})

test('an answer to another request, or one without a token, is none', () => {
  const problem = (hash: string): string => {
    try {
      return tokenIn(PROVIDER, hash, 's1').value
    } catch (error) {
      assert.ok(error instanceof SignInError)
      return error.message
    }
  }
  assert.equal(problem('state=s2&access_token=t'), 'Somebody sign-in answered another request')
  assert.equal(problem('access_token=t'), 'Somebody sign-in answered another request')
  assert.equal(problem('state=s1&error=interaction_required'), 'Somebody sign-in gave no token')
})
