# Firefox Add-ons listing

What to fill in on addons.mozilla.org (Developer Hub → Edit Product Page). Name, summary, categories, license and reviewer notes come from `store/metadata.json` with each release; everything else is set here by hand.

## Name

FireDial

## Custom URL

`firedial`: https://addons.mozilla.org/firefox/addon/firedial/

## Icon

`browsers/shared/logo.png` (512px), made with `node scripts/icon.local.ts`.

## Experimental

No.

## Summary

Same as `description` in `browsers/firefox/manifest.json`.

## Description

```
FireDial turns your new tab into a speed dial of your bookmarks, in views. Add any page with a right-click.

Pick a layout, light or dark and a color. Search, undo, backups. Offline shows sparks whose page is gone.

Optional Sync keeps FireDial the same in Firefox, Chrome and Edge, through your own Google Drive or OneDrive.

No ads, no account, no tracking. Your sparks are Firefox bookmarks, so Firefox Sync carries them. Open source: https://github.com/sebastianstucke87/FireDial

Enjoy your new tab!
```

## Categories

Tabs, Bookmarks

## Tags

search, privacy (Firefox Add-ons' fixed list has nothing closer; categories carry Tabs and Bookmarks)

## Homepage

https://firedial.org/

## Support site

https://github.com/sebastianstucke87/FireDial/issues

## Support email

None.

## License

MIT

## Privacy policy

A link to the privacy policy on the site: the field mangles Markdown.

```text
FireDial collects no data. Optional Sync keeps your sparks in your own Google Drive or OneDrive. Its privacy policy: https://firedial.org/privacy.html
```

## Screenshots

The same as in the README and on the Chrome Web Store: `browsers/shared/screenshots/`, 2560×1600 (1280×800 at 2×), made with `npm run build && node scripts/screenshots.local.ts` from the demo sparks.

| File        | Caption                                      |
| ----------- | -------------------------------------------- |
| `light.png` | Your bookmarks as a speed dial, in views     |
| `dark.png`  | Light or dark, tiles or wide, your own color |
| `edit.png`  | Edit: colors and views                       |
| `list.png`  | Views pick sparks by their labels            |

## Permissions, if a reviewer asks

| Permission              | Used for                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bookmarks`             | Sparks are stored as bookmarks                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `menus`                 | The Add to FireDial context menu                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `activeTab`             | A preview image of the page being added                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `scripting`             | The short confirmation shown on that page after adding                                                                                                                                                                                                                                                                                                                                                                                                           |
| `search`                | Searching the web with the user's Firefox search engine                                                                                                                                                                                                                                                                                                                                                                                                          |
| `downloads`             | Saving backups                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `storage`               | Settings, undo history, preview images                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `unlimitedStorage`      | Preview images can outgrow the default quota                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `identity`              | Signing in to Google or Microsoft for the optional Sync, which keeps the user's sparks in their own Google Drive or OneDrive app folder                                                                                                                                                                                                                                                                                                                          |
| `<all_urls>` (optional) | Asked for when the user imports bookmarks or restores a backup, sets Previews to Icon, clears or refreshes a preview, shows the Offline view or clicks its Check, turns on Sync, or clicks Allow site access in Settings → Permissions: to load site icons from the sites, to capture pages and to check whether a spark's page still answers (no cookies sent). For Load image, only the image's site, until the browser closes. Kept until the user removes it |

Data collection (Firefox's own question): none required; optional `bookmarksInfo` and `websiteContent`, asked when Sync is turned on, as Sync sends sparks and previews to the user's own cloud.
