import { blobToDataUrl, faviconPath } from '../images.ts'
import { allSites, searchPlace } from './shared.ts'
import type { Browser, BookmarkTree } from './shared.ts'

// Chrome has no type and no separators: a folder is a node without an address. Other Bookmarks is
// marked by a folder type; signed in, there are two, and the one that syncs to the account wins
// over the one on this device only.
export function chromeBookmarks(): BookmarkTree {
  return {
    isFolder: (node) => node.url == null,
    isBookmark: (node) => typeof node.url === 'string',
    isOtherBookmarks: (node) => node.folderType === 'other',
    otherBookmarks: (tops) => {
      const others = tops.filter((node) => node.folderType === 'other')
      return others.find((node) => node.syncing === true) ?? others[0]
    }
  }
}

// Chrome and the browsers made from it. product is what the user knows it as ("Chrome", "Brave").
export function chromeFor(product: string): Browser {
  return {
    product,
    // Chrome has no menu on tabs.
    menuContexts: ['all'],
    // Without a button in the manifest, a click opens the menu itself.
    onButton: () => undefined,
    bookmarks: chromeBookmarks(),
    closedSites: new Set(['https://chrome.google.com', 'https://chromewebstore.google.com']),
    // Chrome keeps the icons of sites it has been to, which need no site access.
    keepsIcons: true,
    iconOf: async (pageUrl) => {
      try {
        const response = await fetch(browser.runtime.getURL(faviconPath(pageUrl, 64)))
        if (!response.ok) return ''
        // Always a PNG; Edge just doesn't say so.
        const icon = await response.blob()
        return await blobToDataUrl(icon.type ? icon : new Blob([icon], { type: 'image/png' }))
      } catch {
        return ''
      }
    },
    sharpensPreviews: true,
    // Chrome only captures the tab in front: the page shows, with the note once it's captured.
    previewInFront: true,
    capture: (tab) => browser.tabs.captureVisibleTab(tab.windowId ?? browser.windows.WINDOW_ID_CURRENT, { format: 'jpeg', quality: 85 }),
    noteOnPage: (show) => show(),
    backTo: async (home) => {
      if (home?.id !== undefined) await browser.tabs.update(home.id, { active: true }).catch(() => undefined)
    },
    // Access to the sites, so the sparks synced in get their icons; sync starts either way.
    askSyncAccess: async () => {
      try {
        await browser.permissions.request(allSites())
      } catch {
        // asked outside a click, say: sync starts anyway
      }
      return true
    },
    dropSyncAccess: () => Promise.resolve(),
    // Chrome can't list the search engines: there's only its default one.
    searchEngines: () => Promise.resolve([]),
    searchWeb: (search, query, _engine, tab) => search.query({ text: query, ...searchPlace(tab) }),
    // In web pages, older Chrome has no browser.*, only chrome.*.
    pageApi: 'chrome'
  }
}
