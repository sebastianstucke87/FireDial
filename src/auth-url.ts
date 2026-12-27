// What sync's sign-in asks Google and Microsoft, and what their answer says: the token comes back in
// the redirect URL (implicit flow). The extension (oauth.ts) and the phone page (mobile/) both use it.

import { SignInError } from './drive.ts'

export interface Provider {
  readonly name: string // whose sign-in, for errors
  readonly authorize: string // the sign-in page
  readonly clientId: string // public by design: an extension can't keep a secret, and the implicit flow needs none
  readonly scope: string
}

export interface Asked {
  redirect: string // where the answer goes
  state: string // comes back with the answer: one that doesn't carry it wasn't asked for by this sign-in
  silent: boolean // without asking the user
  hint: string // the account's email
}

export function authUrl(provider: Provider, { redirect, state, silent, hint }: Asked): string {
  const url = new URL(provider.authorize)
  url.search = new URLSearchParams({
    client_id: provider.clientId,
    response_type: 'token',
    redirect_uri: redirect,
    scope: provider.scope,
    state,
    prompt: silent ? 'none' : 'select_account',
    ...(hint ? { login_hint: hint } : {})
  }).toString()
  return url.href
}

export interface Token {
  value: string
  seconds: number // it counts for
}

function anHour(): number {
  return 3600
}

// hash: the redirect URL's, without its #.
export function tokenIn(provider: Provider, hash: string, state: string): Token {
  const answer = new URLSearchParams(hash)
  if (answer.get('state') !== state) throw new SignInError(`${provider.name} sign-in answered another request`)
  const value = answer.get('access_token')
  if (!value) throw new SignInError(`${provider.name} sign-in gave no token`)
  return { value, seconds: Number(answer.get('expires_in')) || anHour() }
}
