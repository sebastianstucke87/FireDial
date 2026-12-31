// The user's OneDrive, only FireDial's app folder in it (scope Files.ReadWrite.AppFolder), which
// OneDrive shows the user as Apps/FireDial. Sync's files go in its Sync folder and backups next to
// it, so Delete from OneDrive leaves the backups. OneDrive keeps no hidden values per file: props
// go in the file's description, written right after its content.

import * as z from 'zod/mini'

import type { Auth, Drive, DriveFile, FileVersion } from './drive.ts'
import { answerOf, MissingError, OfflineError, SignInError, timeOf, rangeOf } from './drive.ts'
import { LimitError } from './model.ts'

const BATCH_SIZE = 20 // requests in one $batch, Graph's most

function graph(): string {
  return 'https://graph.microsoft.com/v1.0'
}
function appFolder(): string {
  return `${graph()}/me/drive/special/approot`
}
function syncFolder(): string {
  return 'Sync'
}

function fields(): string {
  return 'id,name,description,file,lastModifiedDateTime'
}

function itemSchema() {
  return z.object({
    id: z.string(),
    name: z.catch(z.string(), ''),
    description: z.catch(z.string(), ''),
    file: z.optional(z.unknown()),
    lastModifiedDateTime: z.catch(z.string(), '')
  })
}
type Item = z.infer<ReturnType<typeof itemSchema>>

function pageSchema() {
  return z.object({ value: z.array(itemSchema()), '@odata.nextLink': z.catch(z.string(), '') })
}
function versionPageSchema() {
  return z.object({
    value: z.array(z.object({ id: z.string(), lastModifiedDateTime: z.catch(z.string(), '') })),
    '@odata.nextLink': z.catch(z.string(), '')
  })
}

// Graph gives the description back with HTML's escapes: &quot; for ", &#58; for :.
export function unescapeHtml(text: string): string {
  const named: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" }
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    const lower = code.toLowerCase()
    if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16))
    if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)))
    return named[lower] ?? whole // no escape: as it is
  })
}

// The props a description holds; none when it holds anything else.
export function propsOf(description: string): Record<string, string> {
  try {
    return z.record(z.string(), z.string()).parse(JSON.parse(unescapeHtml(description)))
  } catch {
    return {}
  }
}

function toFile(item: Item): DriveFile {
  return { id: item.id, name: item.name, props: propsOf(item.description), changed: timeOf(item.lastModifiedDateTime) }
}

function item(id: string): string {
  return `${graph()}/me/drive/items/${encodeURIComponent(id)}`
}

const MOST_BYTES = 262_144_000 // 250 MB: what OneDrive takes in one request

export class OneDrive implements Drive {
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
        throw new OfflineError('No connection to OneDrive', { cause: error })
      }
    }
    let response = await attempt(await this.auth.token())
    if (response.status === 401) response = await attempt(await this.auth.renew())
    if (response.status === 401) throw new SignInError('Microsoft sign-in ran out')
    if (!response.ok) {
      // Busy or down: like being offline, it passes.
      if (response.status === 429 || response.status >= 500) throw new OfflineError(`OneDrive: ${response.status}`)
      const error = `OneDrive: ${response.status} ${await response.text()}`
      throw response.status === 404 ? new MissingError(error) : new Error(error)
    }
    return response
  }

  // Only files: the Sync folder holds nothing else, but a folder made there is none of sync's.
  async list(): Promise<DriveFile[]> {
    const files: DriveFile[] = []
    let url = `${appFolder()}:/${syncFolder()}:/children?${new URLSearchParams({ $select: fields(), $top: '1000' })}`
    while (url) {
      let response: Response
      try {
        response = await this.send(url)
      } catch (error) {
        if (error instanceof MissingError) break // no Sync folder yet: nothing synced
        throw error
      }
      const page = await answerOf(response, pageSchema(), 'OneDrive')
      files.push(...page.value.filter((each) => each.file !== undefined).map(toFile))
      url = page['@odata.nextLink']
    }
    return files
  }

  async read(id: string): Promise<string> {
    return (await this.send(`${item(id)}/content`)).text()
  }

  async find(id: string): Promise<DriveFile | null> {
    try {
      const response = await this.send(`${item(id)}?${new URLSearchParams({ $select: fields() })}`)
      return toFile(await answerOf(response, itemSchema(), 'OneDrive'))
    } catch (error) {
      if (error instanceof MissingError) return null
      throw error
    }
  }

  // The version ids are numbers like 12.0. They give the order: the times have whole seconds only.
  async versions(id: string): Promise<FileVersion[]> {
    const versions: FileVersion[] = []
    let url = `${item(id)}/versions`
    while (url) {
      const page = await answerOf(await this.send(url), versionPageSchema(), 'OneDrive')
      versions.push(...page.value.map((each) => ({ id: each.id, order: Number(each.id), changed: timeOf(each.lastModifiedDateTime) })))
      url = page['@odata.nextLink']
    }
    return versions.toSorted((a, b) => a.order - b.order)
  }

  // Graph refuses the newest version by its id: that one is the file itself.
  async readVersion(id: string, version: string, isNewest: boolean, isHead = false): Promise<string> {
    const url = isNewest ? item(id) : `${item(id)}/versions/${encodeURIComponent(version)}`
    return (await this.send(`${url}/content`, {}, rangeOf(isHead))).text()
  }

  private async describe(id: string, props: Record<string, string>): Promise<void> {
    if (!Object.keys(props).length) return
    await this.send(item(id), { method: 'PATCH', body: JSON.stringify({ description: JSON.stringify(props) }) }, { 'Content-Type': 'application/json' })
  }

  async create(name: string, content: string, props: Record<string, string> = {}): Promise<DriveFile> {
    const url = `${appFolder()}:/${syncFolder()}/${encodeURIComponent(name)}:/content`
    const created = itemSchema().parse(await (await this.send(url, { method: 'PUT', body: content }, { 'Content-Type': 'text/plain' })).json())
    await this.describe(created.id, props)
    return { id: created.id, name: created.name, props, changed: timeOf(created.lastModifiedDateTime) }
  }

  async update(id: string, content: string, props: Record<string, string> = {}): Promise<void> {
    await this.send(`${item(id)}/content`, { method: 'PUT', body: content }, { 'Content-Type': 'text/plain' })
    await this.describe(id, props)
  }

  // In batches, like Google Drive. Files gone already answer 404.
  async remove(ids: readonly string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += BATCH_SIZE) {
      const part = ids.slice(start, start + BATCH_SIZE)
      const statuses = await this.deleteBatch(part)
      if (statuses.some((status) => status === 429 || status >= 500)) throw new OfflineError('OneDrive: busy')
      const failed = statuses.find((status) => status >= 300 && status !== 404)
      if (failed) throw new Error(`OneDrive: ${failed} deleting files`)
    }
  }

  // The status of each delete, in the order asked.
  private async deleteBatch(ids: readonly string[]): Promise<number[]> {
    const requests = ids.map((id, index) => ({ id: String(index), method: 'DELETE', url: `/me/drive/items/${encodeURIComponent(id)}` }))
    const response = await this.send(`${graph()}/$batch`, { method: 'POST', body: JSON.stringify({ requests }) }, { 'Content-Type': 'application/json' })
    const { responses } = z.object({ responses: z.catch(z.array(z.object({ id: z.string(), status: z.number() })), []) }).parse(await response.json())
    const statuses = new Map(responses.map(({ id, status }) => [id, status]))
    return ids.map((_, index) => statuses.get(String(index)) ?? 500) // unanswered: try again later
  }

  async backup(name: string, content: Blob): Promise<void> {
    if (content.size > MOST_BYTES) throw new LimitError('The backup is too large for OneDrive')
    await this.send(
      `${appFolder()}:/${encodeURIComponent(name)}:/content`,
      { method: 'PUT', body: content },
      { 'Content-Type': content.type || 'application/octet-stream' }
    )
  }

  async email(): Promise<string> {
    const me = z
      .object({ mail: z.catch(z.string(), ''), userPrincipalName: z.catch(z.string(), '') })
      .parse(await (await this.send(`${graph()}/me?$select=mail,userPrincipalName`)).json())
    return me.mail || me.userPrincipalName
  }
}
