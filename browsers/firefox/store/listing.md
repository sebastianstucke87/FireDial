# Firefox Add-ons listing

What to fill in on addons.mozilla.org (Developer Hub → Edit Product Page). Name, summary, categories, license and reviewer notes come from `store/metadata.json` with each release; everything else is set here by hand.

## Name

FireDial

## Custom URL

`firedial`: https://addons.mozilla.org/firefox/addon/firedial/

## Icon

`store/icon.png` (512px), made with `node scripts/icon.local.ts`.

## Experimental

No.

## Summary

Same as `description` in `browsers/firefox/manifest.json`.

## Description

No longer than before, or the store folds it behind a click: at most 499 characters, in these five paragraphs.

```
FireDial makes your new tab a speed dial of your bookmarks, in your colors. Add pages with a right-click.

Add labels, pick which to show or hide, keep it as a view. Merge duplicates, delete dead links.

Search, undo, backups. Optional Sync for Chrome, Edge and Firefox through your own Google Drive or OneDrive.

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

`store/screenshots/`, 2560×1600 (1280×800 at 2×), the same as in the README and the other stores, made with `npm run build && node scripts/screenshots.ts`, nothing by hand. In the order of their numbers, light and dark by turns, and the two explainers, `explain` and `tidy`, apart. In the README the last four are a square: there `tidy` comes before `edit`, so that no two alike are beside or above each other.

| File            | Caption                                  |
| --------------- | ---------------------------------------- |
| `1-views.png`   | Your bookmarks as a speed dial, in views |
| `2-search.png`  | Search finds sparks, views and labels    |
| `3-explain.png` | Labels, filters and views                |
| `4-edit.png`    | Edit many sparks at once                 |
| `5-tidy.png`    | Duplicates, dead links and unlabeled     |

## Permissions, if a reviewer asks

| Permission              | Used for                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bookmarks`             | Sparks are stored as bookmarks                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `menus`                 | The Add to FireDial context menu                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `activeTab`             | A preview image of the page being added                                                                                                                                                                                                                                                                                                                                                                                                           |
| `scripting`             | The short confirmation shown on that page after adding                                                                                                                                                                                                                                                                                                                                                                                            |
| `search`                | Searching the web with the user's Firefox search engine                                                                                                                                                                                                                                                                                                                                                                                           |
| `downloads`             | Saving backups                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `storage`               | Settings, undo history, preview images                                                                                                                                                                                                                                                                                                                                                                                                            |
| `unlimitedStorage`      | Preview images can outgrow the default quota                                                                                                                                                                                                                                                                                                                                                                                                      |
| `identity`              | Signing in to Google or Microsoft for the optional Sync, which keeps the user's sparks in their own Google Drive or OneDrive app folder                                                                                                                                                                                                                                                                                                           |
| `<all_urls>` (optional) | Asked for when the user imports bookmarks or restores a backup, sets Previews to Icon, clears or refreshes a preview, clicks Check all in Offline, turns on Sync, or clicks Allow site access in Settings → Permissions: to load site icons from the sites, to capture pages and to check whether a spark's page still answers (no cookies sent). For Load image, only the image's site, until the browser closes. Kept until the user removes it |

Data collection (Firefox's own question): none required; optional `bookmarksInfo` and `websiteContent`, asked when Sync is turned on, as Sync sends sparks and previews to the user's own cloud.
