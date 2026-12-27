// Google sign-in for sync: a token for Drive's app folder and the files FireDial makes there.

import type { Provider } from './auth-url.ts'
import { forgetToken, storedToken } from './oauth.ts'
import { GOOGLE_CLIENT_ID } from './sync-config.ts'

export const GOOGLE: Provider = {
  name: 'Google',
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  clientId: GOOGLE_CLIENT_ID,
  // Sync's hidden app folder, and the files FireDial makes in the user's Drive: the backups.
  scope: 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.file'
}

// Takes back FireDial's access to Drive, so it leaves the user's list of connected apps.
export async function revokeGoogle(): Promise<void> {
  const token = await storedToken()
  await forgetToken()
  if (!token) return
  const response = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }) }).catch(() => null)
  if (!response?.ok) console.warn('FireDial sync: access not removed', response?.status ?? 'offline')
}
