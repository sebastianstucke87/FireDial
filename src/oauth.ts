// Sign-in for sync through the browser's own sign-in window: the token comes straight back from
// it (implicit flow). Interactive only from a click; when the token runs out, a silent renewal is
// tried first. Google and Microsoft differ only in their Provider.

import type { Auth } from './drive.ts'
import { OfflineError, SignInError } from './drive.ts'

export interface Provider {
  readonly name: string // whose sign-in, for errors
  readonly authorize: string // the sign-in page
  readonly clientId: string // public by design: an extension can't keep a secret, and the implicit flow needs none
  readonly scope: string
}

const TOKEN = 'syncToken' // in storage.session: gone when the browser closes

function authUrl(provider: Provider, interactive: boolean, hint: string, state: string): string {
  const url = new URL(provider.authorize)
  url.search = new URLSearchParams({
    client_id: provider.clientId,
    response_type: 'token',
    redirect_uri: browser.identity.getRedirectURL(),
    scope: provider.scope,
    state,
    prompt: interactive ? 'select_account' : 'none',
    ...(hint ? { login_hint: hint } : {})
  }).toString()
  return url.href
}

export async function signIn(provider: Provider, interactive: boolean, hint = ''): Promise<string> {
  if (!navigator.onLine) throw new OfflineError('Offline')
  // Comes back with the answer: one that doesn't carry it wasn't asked for by this sign-in.
  const state = crypto.randomUUID()
  let result: string
  try {
    result = await browser.identity.launchWebAuthFlow({ url: authUrl(provider, interactive, hint, state), interactive })
  } catch {
    throw new SignInError(`${provider.name} sign-in needs the user`)
  }
  const answer = new URLSearchParams(new URL(result).hash.slice(1))
  if (answer.get('state') !== state) throw new SignInError(`${provider.name} sign-in answered another request`)
  const token = answer.get('access_token')
  if (!token) throw new SignInError(`${provider.name} sign-in gave no token`)
  await browser.storage.session.set({ [TOKEN]: token })
  return token
}

export async function storedToken(): Promise<string> {
  const stored: Record<string, unknown> = await browser.storage.session.get(TOKEN)
  const token = stored[TOKEN]
  return typeof token === 'string' ? token : ''
}

export const forgetToken = (): Promise<void> => browser.storage.session.remove(TOKEN)

export function tokenAuth(provider: Provider, hint: () => Promise<string>): Auth {
  return {
    async token() {
      return (await storedToken()) || signIn(provider, false, await hint())
    },
    async renew() {
      return signIn(provider, false, await hint())
    }
  }
}
