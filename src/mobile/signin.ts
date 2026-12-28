// Signing in on the phone page: the page itself goes to Google or Microsoft and comes back with the
// token in its URL. A token that ran out is renewed in a hidden frame; where the browser prevents that,
// the page itself goes there and back as it is opened (a trip), or else with one tap.

import * as z from 'zod/mini'

import { authUrl, tokenIn } from '../auth-url.ts'
import type { Token } from '../auth-url.ts'
import { cloudSchema, OfflineError, SignInError } from '../drive.ts'
import type { Auth, CloudId } from '../drive.ts'
import { cloudOf } from './clouds.ts'

// The browser's localStorage: all in it is the phone page's, and Sign out empties it.
export type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface Account {
  cloud: CloudId
  email: string // for a silent renewal; '' while it isn't known
  copy: string // the name of its copy on the phone (shelf.ts)
}

function accountSchema() {
  return z.object({ cloud: cloudSchema(), email: z.string(), copy: z._default(z.string(), 'copy') }) // signed in before copies had names
}
function tokenSchema() {
  return z.object({ value: z.string(), until: z.number() })
}
function askedSchema() {
  return z.object({ cloud: cloudSchema(), state: z.string(), silent: z.boolean(), isTrip: z._default(z.boolean(), false) })
}

export function parse<T>(keep: Keep, key: string, schema: { safeParse: (data: unknown) => { success: boolean; data?: T } }): T | null {
  try {
    return schema.safeParse(JSON.parse(keep.getItem(key) ?? 'null')).data ?? null
  } catch {
    return null // not JSON: as if it weren't there
  }
}

function early(): number {
  return 60_000 // ms before a token runs out that it counts as gone
}

function keepToken(keep: Keep, { value, seconds }: Token, now: number): void {
  keep.setItem('token', JSON.stringify({ value, until: now + seconds * 1000 - early() }))
}

export function accountIn(keep: Keep): Account | null {
  return parse(keep, 'account', accountSchema())
}
export function keepAccount(keep: Keep, account: Account): void {
  keep.setItem('account', JSON.stringify(account))
}

// Where to go to sign in. silent: straight back if the account is still signed in there. isTrip: silent, and nobody tapped.
export function signInUrl(keep: Keep, redirect: string, cloud: CloudId, { silent = false, hint = '', isTrip = false } = {}): string {
  const state = crypto.randomUUID()
  keep.setItem('asked', JSON.stringify({ cloud, state, silent, isTrip }))
  return authUrl(cloudOf(cloud).provider, { redirect, state, silent, hint })
}

export type Answer =
  | { kind: 'none' } // the page was opened, not come back to
  | { kind: 'in'; cloud: CloudId }
  | { kind: 'ask'; cloud: CloudId } // not without the user
  | { kind: 'paused' } // the same, but nobody tapped: the page waits for that
  | { kind: 'canceled' }
  | { kind: 'failed' }

// What the page came back with. The token is kept; the rest of the page asks PageAuth for it.
export function answerIn(keep: Keep, hash: string, now = Date.now()): Answer {
  const answer = new URLSearchParams(hash)
  if (!answer.has('state')) return { kind: 'none' }
  const asked = parse(keep, 'asked', askedSchema())
  keep.removeItem('asked') // an answer counts once
  if (!asked) return { kind: 'failed' }
  const { cloud, state, silent, isTrip } = asked
  try {
    keepToken(keep, tokenIn(cloudOf(cloud).provider, hash, state), now)
    return { kind: 'in', cloud }
  } catch {
    if (answer.get('state') !== state) return { kind: 'failed' }
    if (isTrip) return { kind: 'paused' }
    if (silent) return { kind: 'ask', cloud }
    return { kind: answer.get('error') === 'access_denied' ? 'canceled' : 'failed' }
  }
}

function justOpened(): number {
  return 15_000 // ms
}

// When the page may leave for a trip: just opened, and the user hasn't done anything yet. Back from one, it
// doesn't leave again (no loop) until it is opened anew; once refused, not at all.
export class Opening {
  private at: number // -Infinity: it's over
  private readonly isRefused: boolean

  constructor(answer: Answer['kind'], now: number) {
    this.at = answer === 'none' ? now : -Infinity
    this.isRefused = answer === 'paused'
  }

  again(now: number): void {
    if (!this.isRefused) this.at = now
  }

  end(): void {
    this.at = -Infinity
  }

  isOn(now: number): boolean {
    return now - this.at < justOpened()
  }
}

// The token in hand, or one from a renewal without the user.
export class PageAuth implements Auth {
  private readonly keep: Keep
  private readonly account: Pick<Account, 'cloud' | 'email'>
  private readonly redirect: string
  private readonly visit: (url: string) => Promise<string> // opens the URL out of sight; the hash it comes back with
  private readonly now: () => number
  private renewing: Promise<string> | null = null

  constructor(keep: Keep, account: Pick<Account, 'cloud' | 'email'>, redirect: string, visit: (url: string) => Promise<string>, now: () => number = Date.now) {
    this.keep = keep
    this.account = account
    this.redirect = redirect
    this.visit = visit
    this.now = now
  }

  async token(): Promise<string> {
    const token = parse(this.keep, 'token', tokenSchema())
    return token && token.until > this.now() ? token.value : this.renew()
  }

  // Many previews may ask at once: one renewal for all.
  renew(): Promise<string> {
    this.renewing ??= this.silently().finally(() => {
      this.renewing = null
    })
    return this.renewing
  }

  private async silently(): Promise<string> {
    if (!navigator.onLine) throw new OfflineError('Offline')
    this.keep.removeItem('token')
    const { provider } = cloudOf(this.account.cloud)
    const state = crypto.randomUUID()
    const url = authUrl(provider, { redirect: this.redirect, state, silent: true, hint: this.account.email })
    let hash: string
    try {
      hash = await this.visit(url)
    } catch (error) {
      throw new SignInError(`${provider.name} sign-in needs the user`, { cause: error })
    }
    const token = tokenIn(provider, hash, state)
    keepToken(this.keep, token, this.now())
    return token.value
  }
}
