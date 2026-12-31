// The cloud sync keeps FireDial in: Google Drive or OneDrive. The rest of FireDial asks cloudFor
// what differs; this is the one place that tells them apart.

import { currentBrowser } from './browser/index.ts'
import type { CloudId, Drive } from './drive.ts'
import { GoogleDrive } from './drive.ts'
import { GOOGLE, revokeGoogle } from './google.ts'
import { MICROSOFT } from './microsoft.ts'
import { forgetToken, signIn, tokenAuth } from './oauth.ts'
import type { Account } from './oauth.ts'
import { OneDrive } from './onedrive.ts'

export interface Cloud {
  readonly id: CloudId
  readonly name: string // as the user knows it
  drive(hint: () => Promise<string>): Drive // hint: the account sync uses, for a silent renewal
  signIn(interactive: boolean, hint?: string): Promise<string>
  // Sync deleted: FireDial's access goes too, where the cloud lets it.
  revokeAccess(): Promise<void>
}

export function cloudFor(id: CloudId): Cloud {
  if (id === 'onedrive') {
    const account: Account = { provider: MICROSOFT, drive: (auth) => new OneDrive(auth) }
    return {
      id,
      name: 'OneDrive',
      drive: (hint) => new OneDrive(tokenAuth(account, hint)),
      signIn: (interactive, hint) => signIn(account, interactive, hint),
      revokeAccess: forgetToken // the user takes it back at Microsoft: see microsoft.ts
    }
  }
  const account: Account = { provider: GOOGLE, drive: (auth) => new GoogleDrive(auth) }
  return {
    id,
    name: 'Google Drive',
    drive: (hint) => new GoogleDrive(tokenAuth(account, hint)),
    signIn: (interactive, hint) => signIn(account, interactive, hint),
    revokeAccess: revokeGoogle
  }
}

// The drive of whichever cloud sync uses at the moment of each call.
export function currentDrive(cloud: () => Promise<CloudId>, hint: () => Promise<string>): Drive {
  const drive = async (): Promise<Drive> => cloudFor(await cloud()).drive(hint)
  return {
    list: async () => (await drive()).list(),
    read: async (id) => (await drive()).read(id),
    find: async (id) => (await drive()).find(id),
    versions: async (id) => (await drive()).versions(id),
    readVersion: async (id, version, isNewest, isHead) => (await drive()).readVersion(id, version, isNewest, isHead),
    create: async (name, content, props) => (await drive()).create(name, content, props),
    update: async (id, content, props) => (await drive()).update(id, content, props),
    remove: async (ids) => (await drive()).remove(ids),
    email: async () => (await drive()).email(),
    backup: async (name, content) => (await drive()).backup(name, content)
  }
}

// "Firefox on Windows": which browser made the last change, as the Sync section shows it.
export async function deviceName(): Promise<string> {
  const systems: Readonly<Record<string, string>> = { win: 'Windows', mac: 'macOS', linux: 'Linux', cros: 'ChromeOS', android: 'Android', openbsd: 'OpenBSD' }
  const { os } = await browser.runtime.getPlatformInfo()
  return `${currentBrowser().product} on ${systems[os] ?? os}`
}
