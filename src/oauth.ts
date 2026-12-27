// Sign-in for sync through the browser's own sign-in window: the token comes straight back from
// it (implicit flow). Interactive only from a click; when the token runs out, a silent renewal is
// tried first. Google and Microsoft differ only in their Provider.

import { authUrl, tokenIn } from './auth-url.ts'
import type { Provider } from './auth-url.ts'
import type { Auth } from './drive.ts'
import { OfflineError, SignInError } from './drive.ts'

const TOKEN = 'syncToken' // in storage.session: gone when the browser closes

export async function signIn(provider: Provider, interactive: boolean, hint = ''): Promise<string> {
  if (!navigator.onLine) throw new OfflineError('Offline')
  const state = crypto.randomUUID()
  const url = authUrl(provider, { redirect: browser.identity.getRedirectURL(), state, silent: !interactive, hint })
  let result: string
  try {
    result = await browser.identity.launchWebAuthFlow({ url, interactive })
  } catch {
    throw new SignInError(`${provider.name} sign-in needs the user`)
  }
  const { value: token } = tokenIn(provider, new URL(result).hash.slice(1), state)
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
