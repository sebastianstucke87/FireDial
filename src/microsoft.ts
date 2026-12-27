// Microsoft sign-in for sync, personal accounts only: a token for FireDial's app folder in
// OneDrive and the account's email. Microsoft has no way for an app to take its own access back:
// the user does it at https://account.live.com/consent/Manage.

import type { Provider } from './auth-url.ts'
import { MICROSOFT_CLIENT_ID } from './sync-config.ts'

export const MICROSOFT: Provider = {
  name: 'Microsoft',
  authorize: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
  clientId: MICROSOFT_CLIENT_ID,
  scope: 'Files.ReadWrite.AppFolder User.Read'
}
