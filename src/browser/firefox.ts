import { allSites, searchPlace } from './shared.ts'
import type { Browser, BookmarkTree } from './shared.ts'

// What sync sends to Drive, in Firefox's words: sparks are bookmarks, previews show web pages.
export function syncData(): browser._manifest.OptionalDataCollectionPermission[] {
  return ['bookmarksInfo', 'websiteContent']
}

// Firefox tells folders, bookmarks and separators by type; nodes from older Firefox have none.
export function firefoxBookmarks(): BookmarkTree {
  const other = 'unfiled_____' // Firefox's Other Bookmarks
  return {
    isFolder: (node) => node.type === 'folder' || (node.type === undefined && node.url == null),
    isBookmark: (node) => node.type === 'bookmark' || (node.type === undefined && typeof node.url === 'string'),
    isOtherBookmarks: (node) => node.id === other,
    otherBookmarks: (tops) => tops.find((node) => node.id === other)
  }
}

export function firefox(): Browser {
  return {
    product: 'Firefox',
    menuContexts: ['all', 'tab'],
    // The menu is on the button's right-click.
    onButton: (listener) => {
      browser.action.onClicked.addListener(listener)
    },
    bookmarks: firefoxBookmarks(),
    closedSites: new Set(),
    // Firefox gives the tab's icon itself, and keeps no copies to ask for.
    keepsIcons: false,
    iconOf: () => Promise.resolve(''),
    // Firefox draws shrunk images sharp as they are.
    sharpensPreviews: false,
    // Firefox captures a tab in the background, so FireDial and its card stay in front.
    previewInFront: false,
    capture: (tab) => browser.tabs.captureTab(tab.id ?? browser.tabs.TAB_ID_NONE, { format: 'jpeg', quality: 85 }),
    noteOnPage: () => Promise.resolve(),
    backTo: () => Promise.resolve(),
    // Sync also asks whether FireDial may send sparks and previews off the computer: without it, no sync.
    askSyncAccess: () => browser.permissions.request({ ...allSites(), data_collection: syncData() }).catch(() => false),
    dropSyncAccess: async () => {
      await browser.permissions.remove({ data_collection: syncData() }).catch(() => false)
    },
    searchEngines: async (search) => (await search.get?.()) ?? [],
    searchWeb: async (search, query, engine, tab) => {
      await search.search({ query, ...(engine === undefined ? {} : { engine }), ...searchPlace(tab) })
    },
    pageApi: 'browser'
  }
}
