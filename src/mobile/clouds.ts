// The clouds the phone page reads from. Only reading: of a drive it gets what reads, nothing else.

import type { Provider } from '../auth-url.ts'
import { GoogleDrive } from '../drive.ts'
import type { Auth, CloudId, Drive } from '../drive.ts'
import { GOOGLE } from '../google.ts'
import { MICROSOFT } from '../microsoft.ts'
import { OneDrive } from '../onedrive.ts'

export type ReadOnlyDrive = Pick<Drive, 'list' | 'read' | 'email'>

export interface Cloud {
  readonly provider: Provider
  drive(auth: Auth): ReadOnlyDrive
}

export function cloudOf(id: CloudId): Cloud {
  if (id === 'onedrive') return { provider: MICROSOFT, drive: (auth) => new OneDrive(auth, undefined, true) }
  // Sync's hidden app folder only: the page has no backups to write.
  return { provider: { ...GOOGLE, scope: 'https://www.googleapis.com/auth/drive.appdata' }, drive: (auth) => new GoogleDrive(auth) }
}
