// Sign-in for sync through the browser's own sign-in window: the token comes straight back from
// it (implicit flow). Interactive only from a click; when the token runs out, a silent renewal is
// tried first. Google and Microsoft differ only in their Provider.

import { authUrl, tokenIn } from './auth-url.ts'
import type { Provider } from './auth-url.ts'
import type { Auth, Drive } from './drive.ts'
import { OfflineError, SignInError } from './drive.ts'

const TOKEN = 'syncToken' // in storage.session: gone when the browser closes

export interface Account {
  provider: Provider
  drive: (auth: Auth) => Pick<Drive, 'email'>
}

// Whose token it is. Nobody can renew it: it's not in use yet.
function emailOf({ provider, drive }: Account, token: string): Promise<string> {
  return drive({
    token: () => Promise.resolve(token),
    renew: () => Promise.reject(new SignInError(`${provider.name} doesn't take its own token`))
  }).email()
}

// hint: the account sync uses. The user can pick another one in the window: its token isn't kept, or this
// browser's sparks would go to that account, or that account's come here.
export async function signIn(account: Account, interactive: boolean, hint = ''): Promise<string> {
  const { provider } = account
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
  if (hint && (await emailOf(account, token)).toLowerCase() !== hint.toLowerCase()) throw new SignInError(`Signed in to another ${provider.name} account`)
  await browser.storage.session.set({ [TOKEN]: token })
  return token
}

export async function storedToken(): Promise<string> {
  const stored: Record<string, unknown> = await browser.storage.session.get(TOKEN)
  const token = stored[TOKEN]
  return typeof token === 'string' ? token : ''
}

export const forgetToken = (): Promise<void> => browser.storage.session.remove(TOKEN)

export function tokenAuth(account: Account, hint: () => Promise<string>): Auth {
  return {
    async token() {
      return (await storedToken()) || signIn(account, false, await hint())
    },
    async renew() {
      return signIn(account, false, await hint())
    }
  }
}
