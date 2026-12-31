// The sites' icons: found, kept and shown.

import { parseMap } from '../bookmarks.ts'
import { allSites } from '../browser/index.ts'
import { loadIcons } from '../favicons.ts'
import { iconWidth, isSmallIcon, originOf, SiteIcons } from '../icons.ts'
import { isStoredImage, readImage } from '../images.ts'
import { planImport } from '../import.ts'
import type { ImportPlan } from '../import.ts'
import { addLabels, allocSpark, allocView, findByAddress, LimitError, plural, viewTitled } from '../model.ts'
import { percent } from '../said.ts'
import type { Spark, SparkId } from '../model.ts'
import { $, el, html } from '../ui/dom.ts'
import { isSyncing } from '../ui/sync.ts'
import { change } from './changes.ts'
import { isRows } from './look.ts'
import { confirm } from './start.ts'
import { notify, store, thisBrowser } from './state.ts'
import { renderSparks } from './tiles.ts'
import { isTour, keyValue } from './touring.ts'
import { asTallAsWelcome } from './welcome.ts'

// The browser's bookmarks, once: read only, into labels and views; then each site's icon, which is
// what the access to all sites is for. It is kept once given.

const ICON_SIZE = 96 // px at most: under SMALL_IMAGE, so it shows as an icon

// Access to all sites is asked for only with something to import, by the Import button itself.
// fromWelcome: its question as tall as the welcome it takes the place of.
// What an import of the browser's bookmarks will do, in words.
function importText(plan: ImportPlan): string {
  const known = plan.known ? `${plan.known} ${plan.known === 1 ? 'is' : 'are'} in FireDial already` : ''
  const labels = plan.labeled.length ? `${plural(plan.labeled.length, 'spark')} there get${plan.labeled.length === 1 ? 's' : ''} their folders as labels` : ''
  if (!plan.sparks.length) return `${[known, labels].filter(Boolean).join('; ')}.`
  const rest = [known, labels].filter(Boolean).join('; ')
  return `Import ${plural(plan.sparks.length, 'bookmark')} from ${plural(plan.folders, 'folder')}${rest ? ` (${rest})` : ''}.`
}

export async function importBookmarks(fromWelcome = false): Promise<void> {
  const [root] = await browser.bookmarks.getTree()
  const { bookmarkMap } = await keyValue.get('bookmarkMap')
  const plan = root ? planImport(root, store.doc, parseMap(bookmarkMap).root, thisBrowser.bookmarks, store.doc.prefs.mergeDuplicates) : null
  if (!plan?.sparks.length && !plan?.labeled.length) {
    notify(plan?.known ? 'Nothing new to import' : 'No bookmarks to import')
    return
  }
  let access: Promise<boolean> = Promise.resolve(false)
  const asked = confirm.ask(
    {
      title: 'Import bookmarks',
      text: `${importText(plan)} Folders become labels; top folders also become views. The browser's bookmarks stay as they are.`,
      button: 'Import',
      plain: true // Undo takes it back
    },
    () => {
      access = browser.permissions.request(allSites()).catch(() => false)
    }
  )
  if (fromWelcome) asTallAsWelcome(confirm.form)
  const sure = await asked
  confirm.form.style.minHeight = ''
  if (!sure) return
  // Without site access, the sparks come in all the same, with the icons the browser has.
  await access
  const added = new Set<SparkId>()
  let labeled = 0
  await change((doc) => {
    for (const title of plan.views) if (!viewTitled(doc.views, title)) allocView(doc, title)
    for (const spark of plan.sparks) added.add(allocSpark(doc, { ...spark, thumb: null }).id)
    for (const { url, labels } of plan.labeled) {
      const known = findByAddress(doc.sparks, url)
      try {
        if (known) labeled += addLabels([known], labels)
      } catch (error) {
        if (!(error instanceof LimitError)) throw error // a spark with all the labels it can hold keeps them
      }
    }
    return undefined
  })
  const parts = [
    added.size ? `Imported ${plural(added.size, 'bookmark')}` : '',
    added.size && plan.views.length ? plural(plan.views.length, 'new view') : '',
    labeled ? `${added.size ? 'labeled' : 'Labeled'} ${plural(labeled, 'spark')}` : ''
  ].filter(Boolean)
  if (parts.length) notify(parts.join(', '))
  await findIcons(
    store.doc.sparks.filter((spark) => added.has(spark.id)),
    'all'
  )
}

// An answer as a small PNG, if it's an image at all. Through an <img>, which reads ICO and SVG too.
async function iconImage(response: Response): Promise<string | null> {
  const blob = await readImage(response)
  if (!blob.type.startsWith('image/')) return null
  const url = URL.createObjectURL(blob)
  try {
    const img = el('img', { src: url, alt: '' })
    await img.decode()
    const width = img.naturalWidth || ICON_SIZE
    const height = img.naturalHeight || ICON_SIZE
    const scale = Math.min(1, ICON_SIZE / Math.max(width, height))
    const canvas = el('canvas', { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) })
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const originsOf = (sparks: readonly Spark[]): string[] => [...new Set(sparks.map((spark) => originOf(spark.url)).filter((origin) => origin !== null))]

// The browser's copy of a site's icon. For a site it has no icon of, Chrome gives its own globe,
// which isn't the site's icon.
let globe: Promise<string> | null = null
async function browserIcon(url: string): Promise<string> {
  globe ??= thisBrowser.iconOf('https://example.invalid/')
  const icon = await thisBrowser.iconOf(url)
  return isStoredImage(icon) && icon !== (await globe) ? icon : ''
}

// Sparks without a preview show their site's icon. Known ones show at once; the others are looked
// for meanwhile (the browser's own copy first, then the site, if allowed) and show once found.
export const siteIcons = new SiteIcons(keyValue)
const lookingFor = new Set<string>()

// With Previews set to Icon, every spark shows its site's icon. In the tour none is looked for: no site is asked for an example.
export const wantsIcon = (spark: Spark): boolean => !isTour && (!spark.thumb || store.doc.prefs.showIcons || isRows())

export function iconOf(spark: Spark): string {
  const origin = wantsIcon(spark) ? originOf(spark.url) : null
  return origin ? siteIcons.get(origin) : ''
}

// The sites to look for: those never looked for, or found without an icon a while ago ('due'); all
// without an icon ('all': site access was just allowed, say); or all without one, in the browser's
// copies only ('browser': cheap, for sites just visited). With site access, a small icon the site
// itself wasn't asked for is looked for too: the browser's copies are small (Chrome's are 32 px).
// Found icons show as they come in; a look at the sites themselves shows its progress.
export async function findIcons(sparks: readonly Spark[], which: 'due' | 'all' | 'browser' = 'due'): Promise<void> {
  const pages = new Map<string, string>() // a page of each site, for the browser's copy
  for (const spark of sparks) {
    const origin = wantsIcon(spark) ? originOf(spark.url) : null
    if (origin && !pages.has(origin)) pages.set(origin, spark.url)
  }
  const origins = [...pages.keys()]
  await siteIcons.load(origins)
  const access = which !== 'browser' && (await browser.permissions.contains(allSites()).catch(() => false))
  const looked = which === 'due' ? siteIcons.due(origins) : origins.filter((origin) => !siteIcons.get(origin))
  const due = [...new Set([...looked, ...(access ? siteIcons.upgradable(origins) : [])])].filter((origin) => !lookingFor.has(origin))
  if (!due.length || (which === 'browser' && !thisBrowser.keepsIcons)) return
  for (const origin of due) lookingFor.add(origin)
  const found = new Map<string, string>()
  try {
    const fromBrowser = await Promise.all(due.map(async (origin) => [origin, await browserIcon(pages.get(origin) ?? origin)] as const))
    for (const [origin, icon] of fromBrowser) if (icon) found.set(origin, icon)
    await keepIcons(found) // the others stay as they were, for now
    if (which === 'browser') return
    const current = (origin: string): string => found.get(origin) || siteIcons.get(origin)
    const rest = due.filter((origin) => (!current(origin) || isSmallIcon(current(origin))) && !thisBrowser.closedSites.has(origin))
    // A site's icon replaces a smaller one only.
    const bigger = (origin: string, src: string): boolean => (iconWidth(src) ?? Infinity) > (iconWidth(current(origin)) ?? 0)
    if (rest.length && access) {
      // Shown in batches, not one by one: each one shown draws the sparks anew.
      let batch = new Map<string, string>()
      const show = (): Promise<void> => {
        const shown = batch
        batch = new Map()
        return keepIcons(shown)
      }
      const timer = setInterval(() => void show(), ICON_BATCH)
      showIconCard(0, rest.length)
      const fromSites = await loadIcons(rest, iconImage, {
        onDone: (done) => {
          showIconCard(done, rest.length)
        },
        onIcon: (origin, src) => {
          if (bigger(origin, src)) batch.set(origin, src)
        }
      }).finally(() => {
        clearInterval(timer)
      })
      await show()
      for (const [origin, src] of fromSites) if (bigger(origin, src)) found.set(origin, src)
    }
    // The ones without an icon: not asked again for a while; the sites asked: not again for a bigger one.
    await siteIcons.save(due, found, new Set(access ? rest : []))
  } finally {
    for (const origin of due) lookingFor.delete(origin)
    iconCard.hidden = true
    // Icons found go to Drive too, so other browsers have them.
    if (found.size && isSyncing()) void browser.runtime.sendMessage({ sync: 'now' }).catch(() => undefined)
  }
}

export const ICON_BATCH = 300 // ms of found icons shown together

// Icons found: kept and shown. Nothing found draws nothing.
async function keepIcons(found: ReadonlyMap<string, string>): Promise<void> {
  if (!found.size) return
  await siteIcons.save([...found.keys()], found)
  await renderSparks()
}

// Icons the browser has no copy of come from the sites, which takes access to them. Asked for by the
// click that makes sparks show icons; once granted, the browser asks no more.
export function askIconAccess(): Promise<boolean> {
  return browser.permissions.request(allSites()).catch(() => false)
}

const iconCard = html('#iconCard')
const iconBar = $('#iconBar', HTMLProgressElement)

function showIconCard(done: number, total: number): void {
  html('#iconCardText').textContent = percent('Finding icons', done, total)
  iconBar.value = done / total
  iconCard.hidden = false
}

export function setUpSiteicons(): void {
  // The notifications go above the cards of work going on.
  new ResizeObserver(([entry]) => {
    const height = entry?.target.getBoundingClientRect().height ?? 0
    document.documentElement.style.setProperty('--firedial-cards', height ? `${height + 8}px` : '0px')
  }).observe(html('#cards'))
}
