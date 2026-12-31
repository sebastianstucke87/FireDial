import * as z from 'zod/mini'

// Where sync keeps FireDial: the Drive interface, so tests use a fake. GoogleDrive is the user's
// Google Drive, only FireDial's own hidden app folder in it (scope drive.appdata): nobody else's
// files, and nothing the user sees among their own. OneDrive is in onedrive.ts.

// The clouds sync can use.
export function cloudSchema() {
  return z.enum(['google-drive', 'onedrive'])
}
export type CloudId = z.infer<ReturnType<typeof cloudSchema>>

export interface DriveFile {
  id: string
  name: string
  props: Record<string, string> // appProperties: small values read without downloading the file
  changed: number // the cloud's own time of the last change, ms; 0 if it gave none
}

// One earlier or the current content of a file, as the cloud keeps it.
export interface FileVersion {
  id: string
  order: number // grows from each version to the next, also where the times don't
  changed: number // ms, 0 if the cloud gave none
}

export interface Drive {
  list(): Promise<DriveFile[]>
  read(id: string): Promise<string>
  // null only when the cloud says there is no file with this id: a list may leave one out.
  find(id: string): Promise<DriveFile | null>
  versions(id: string): Promise<FileVersion[]> // the oldest first
  // isHead: only how it begins, which says who wrote it.
  readVersion(id: string, version: string, isNewest: boolean, isHead?: boolean): Promise<string>
  create(name: string, content: string, props?: Record<string, string>): Promise<DriveFile>
  update(id: string, content: string, props?: Record<string, string>): Promise<void>
  // Files gone already count as removed.
  remove(ids: readonly string[]): Promise<void>
  email(): Promise<string>
  // A backup the user sees, apart from sync's files: Delete from Drive leaves it.
  backup(name: string, content: Blob): Promise<void>
}

// No connection: try again later.
export class OfflineError extends Error {}
// The sign-in ran out and couldn't be renewed without the user.
export class SignInError extends Error {}
// The cloud has nothing under that id or path (404).
export class MissingError extends Error {}

export function timeOf(date: string): number {
  return Date.parse(date) || 0
}

// An answer without what was asked for (a hotel Wi-Fi's page, say) is no empty list: try again later.
export async function answerOf<T>(response: Response, schema: z.ZodMiniType<T>, cloud: string): Promise<T> {
  const answer = schema.safeParse(await response.json().catch(String))
  if (!answer.success) throw new OfflineError(`${cloud}: unreadable answer`)
  return answer.data
}

export interface Auth {
  token(): Promise<string> // the one in hand
  renew(): Promise<string> // a fresh one, without asking the user; SignInError if that needs them
}

export function rangeOf(isHead: boolean): Record<string, string> {
  return isHead ? { Range: 'bytes=0-299' } : {}
}

const BATCH_SIZE = 100 // requests in one batch, Google's most

function api(): string {
  return 'https://www.googleapis.com/drive/v3'
}
function upload(): string {
  return 'https://www.googleapis.com/upload/drive/v3'
}
function folderType(): string {
  return 'application/vnd.google-apps.folder'
}
function fields(): string {
  return 'id,name,appProperties,modifiedTime'
}

function rawFileSchema() {
  return z.object({
    id: z.string(),
    name: z.catch(z.string(), ''),
    appProperties: z.catch(z.record(z.string(), z.string()), {}),
    modifiedTime: z.catch(z.string(), '')
  })
}
type RawFile = z.infer<ReturnType<typeof rawFileSchema>>
function listPageSchema() {
  return z.object({ files: z.array(rawFileSchema()), nextPageToken: z.catch(z.string(), '') })
}
function revisionPageSchema() {
  return z.object({
    revisions: z.array(z.object({ id: z.string(), modifiedTime: z.catch(z.string(), '') })),
    nextPageToken: z.catch(z.string(), '')
  })
}

function toFile(raw: RawFile): DriveFile {
  return { id: raw.id, name: raw.name, props: raw.appProperties, changed: timeOf(raw.modifiedTime) }
}

// Metadata and content in one request.
function multipart(metadata: object, content: string): { body: string; type: string } {
  const boundary = `firedial-${crypto.randomUUID()}`
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    content,
    `--${boundary}--`,
    ''
  ].join('\r\n')
  return { body, type: `multipart/related; boundary=${boundary}` }
}

export class GoogleDrive implements Drive {
  private readonly auth: Auth
  private readonly fetch: typeof fetch // called as a method, so not the browser's own fetch: that needs its window

  constructor(auth: Auth, fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.auth = auth
    this.fetch = fetcher
  }

  private async send(url: string, init: RequestInit = {}, headers: Record<string, string> = {}): Promise<Response> {
    const attempt = async (token: string): Promise<Response> => {
      try {
        return await this.fetch(url, { ...init, cache: 'no-store', headers: { ...headers, Authorization: `Bearer ${token}` } })
      } catch (error) {
        throw new OfflineError('No connection to Google Drive', { cause: error })
      }
    }
    let response = await attempt(await this.auth.token())
    if (response.status === 401) response = await attempt(await this.auth.renew())
    if (response.status === 401) throw new SignInError('Google sign-in ran out')
    if (!response.ok) {
      // Busy or down: like being offline, it passes. Drive says "too many" as a 403 too.
      const text = await response.text()
      if (response.status === 429 || response.status >= 500 || /rateLimitExceeded/i.test(text)) throw new OfflineError(`Google Drive: ${response.status}`)
      const error = `Google Drive: ${response.status} ${text}`
      throw response.status === 404 ? new MissingError(error) : new Error(error)
    }
    return response
  }

  async list(): Promise<DriveFile[]> {
    const files: DriveFile[] = []
    let page = ''
    do {
      const query = new URLSearchParams({ spaces: 'appDataFolder', pageSize: '1000', fields: `nextPageToken,files(${fields()})` })
      if (page) query.set('pageToken', page)
      const data = await answerOf(await this.send(`${api()}/files?${query}`), listPageSchema(), 'Google Drive')
      files.push(...data.files.map(toFile))
      page = data.nextPageToken
    } while (page)
    return files
  }

  async read(id: string): Promise<string> {
    return (await this.send(`${api()}/files/${encodeURIComponent(id)}?alt=media`)).text()
  }

  async find(id: string): Promise<DriveFile | null> {
    try {
      const response = await this.send(`${api()}/files/${encodeURIComponent(id)}?fields=${fields()}`)
      return toFile(await answerOf(response, rawFileSchema(), 'Google Drive'))
    } catch (error) {
      if (error instanceof MissingError) return null
      throw error
    }
  }

  async versions(id: string): Promise<FileVersion[]> {
    const found: { id: string; changed: number }[] = []
    let page = ''
    do {
      const query = new URLSearchParams({ pageSize: '1000', fields: 'nextPageToken,revisions(id,modifiedTime)' })
      if (page) query.set('pageToken', page)
      const response = await this.send(`${api()}/files/${encodeURIComponent(id)}/revisions?${query}`)
      const data = await answerOf(response, revisionPageSchema(), 'Google Drive')
      found.push(...data.revisions.map((revision) => ({ id: revision.id, changed: timeOf(revision.modifiedTime) })))
      page = data.nextPageToken
    } while (page)
    // Revisions have no numbers, and old ones get dropped: the time is the order.
    let order = -1
    return found
      .toSorted((a, b) => a.changed - b.changed)
      .map((version) => {
        order = Math.max(version.changed, order + 1)
        return { ...version, order }
      })
  }

  async readVersion(id: string, version: string, _isNewest: boolean, isHead = false): Promise<string> {
    const url = `${api()}/files/${encodeURIComponent(id)}/revisions/${encodeURIComponent(version)}?alt=media`
    return (await this.send(url, {}, rangeOf(isHead))).text()
  }

  async create(name: string, content: string, props: Record<string, string> = {}): Promise<DriveFile> {
    const { body, type } = multipart({ name, parents: ['appDataFolder'], appProperties: props }, content)
    const response = await this.send(`${upload()}/files?uploadType=multipart&fields=${fields()}`, { method: 'POST', body }, { 'Content-Type': type })
    return toFile(rawFileSchema().parse(await response.json()))
  }

  async update(id: string, content: string, props: Record<string, string> = {}): Promise<void> {
    const { body, type } = multipart({ appProperties: props }, content)
    await this.send(`${upload()}/files/${encodeURIComponent(id)}?uploadType=multipart&fields=id`, { method: 'PATCH', body }, { 'Content-Type': type })
  }

  // In batches: one request deletes up to BATCH_SIZE files, each would take a second on its own.
  async remove(ids: readonly string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += BATCH_SIZE) {
      const part = ids.slice(start, start + BATCH_SIZE)
      let statuses = await this.deleteBatch(part)
      if (statuses.includes(401)) {
        await this.auth.renew()
        statuses = await this.deleteBatch(part)
      }
      if (statuses.includes(401)) throw new SignInError('Google sign-in ran out')
      if (statuses.some((status) => status === 429 || status >= 500)) throw new OfflineError('Google Drive: busy')
      const failed = statuses.find((status) => status >= 300 && status !== 404)
      if (failed) throw new Error(`Google Drive: ${failed} deleting files`)
    }
  }

  // The status of each delete.
  private async deleteBatch(ids: readonly string[]): Promise<number[]> {
    const boundary = `firedial-${crypto.randomUUID()}`
    const CRLF = '\r\n'
    const parts = ids.map((id, index) =>
      [`--${boundary}`, 'Content-Type: application/http', `Content-ID: <${index}>`, '', `DELETE /drive/v3/files/${encodeURIComponent(id)}`, ''].join(CRLF)
    )
    const body = `${parts.join('')}--${boundary}--${CRLF}`
    const text = await (
      await this.send('https://www.googleapis.com/batch/drive/v3', { method: 'POST', body }, { 'Content-Type': `multipart/mixed; boundary=${boundary}` })
    ).text()
    return [...text.matchAll(/^HTTP\/1\.1 (\d{3})/gm)].map((match) => Number(match[1]))
  }

  // A folder of that name (FireDial's own, no quotes in it) in the user's own Drive, made by FireDial: the one there, or a new one.
  // FireDial sees only what it made itself (scope drive.file), so a folder of the user's isn't it.
  async folder(name: string): Promise<string> {
    const query = new URLSearchParams({
      spaces: 'drive',
      q: `name = '${name}' and mimeType = '${folderType()}' and trashed = false`,
      fields: 'files(id,name)'
    })
    const [found] = (await answerOf(await this.send(`${api()}/files?${query}`), listPageSchema(), 'Google Drive')).files
    if (found) return found.id
    const body = JSON.stringify({ name, mimeType: folderType() })
    return rawFileSchema().parse(
      await (await this.send(`${api()}/files?fields=id,name`, { method: 'POST', body }, { 'Content-Type': 'application/json' })).json()
    ).id
  }

  // A file the user sees, in that folder. Resumable: one request for the name, one for the content,
  // which may be bigger than a multipart upload takes (5 MB).
  async upload(name: string, content: Blob, parent: string): Promise<void> {
    const body = JSON.stringify({ name, parents: [parent] })
    const start = await this.send(
      `${upload()}/files?uploadType=resumable`,
      { method: 'POST', body },
      {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': content.type
      }
    )
    const location = start.headers.get('Location')
    if (!location) throw new Error('Google Drive gave no upload URL')
    await this.send(location, { method: 'PUT', body: content }, { 'Content-Type': content.type })
  }

  async backup(name: string, content: Blob): Promise<void> {
    await this.upload(name, content, await this.folder('FireDial'))
  }

  async email(): Promise<string> {
    return z
      .object({ user: z.catch(z.object({ emailAddress: z.catch(z.string(), '') }), { emailAddress: '' }) })
      .parse(await (await this.send(`${api()}/about?fields=user(emailAddress)`)).json()).user.emailAddress
  }
}
