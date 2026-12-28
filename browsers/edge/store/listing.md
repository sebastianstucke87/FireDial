# Edge Add-ons listing

What to fill in on Edge Add-ons (Partner Center → Microsoft Edge → FireDial). The first version was uploaded by hand; since then each release uploads `dist/edge` and submits it for review (`release.yml`, once `EDGE_ADD_ONS_UPLOAD` is `true`). Everything here is set by hand.

## Availability

Public, all markets.

## Properties

- Category: Productivity
- Website: https://firedial.org/
- Support contact: https://github.com/sebastianstucke87/FireDial/issues
- Mature content: no

## Privacy

### Single purpose

```
Shows the user's bookmarks as a speed dial on the new tab page.
```

### Permission justification

The same as on the Chrome Web Store: `browsers/chrome/store/listing.md`, with Edge for Chrome.

### Remote code

No, I am not using remote code.

### Data usage

Nothing collected by the developer. Sync is optional: it sends the user's sparks, settings, previews and offline checks to their own Google Drive app folder (scope `drive.appdata`) and the backups to a FireDial folder in their Drive (scope `drive.file`), or both to FireDial's app folder in their OneDrive (scope `Files.ReadWrite.AppFolder`), nowhere else. Tick no kind of data, only the certifications: any tick makes the store say that FireDial collects personal data.

### Privacy policy URL

https://firedial.org/privacy.html

## Store listing (English)

### Description

At least 250 characters. The store shows five lines, blank ones included, and folds the rest behind a click: five lines of at most 108 characters.

```
FireDial makes your new tab a speed dial of your bookmarks, in your colors. Add pages with a right-click.
Add labels, pick which to show or hide, keep it as a view. Merge duplicates, delete dead links.
Search, undo, backups. Optional Sync for Chrome, Edge and Firefox through your own Google Drive or OneDrive.
No ads, no account, no tracking. Your sparks are Edge bookmarks, so Edge sync carries them. Open source.
Enjoy your new tab!
```

The name and the short description come from `browsers/edge/manifest.json`.

### Extension logo

`store/logo.png` (300×300, made with `node scripts/icon.local.ts`).

### Small promotional tile

`store/promo-small.png` (440×280)

### Large promotional tile

`store/promo-large.png` (1400×560)

### Screenshots

`store/screenshots/`, 1280×800, in the order of their numbers, with the captions in `browsers/firefox/store/listing.md`: the same everywhere. Made with `npm run build && node scripts/screenshots.ts`, as the promotional tiles are.

### Search terms

speed dial, new tab, bookmarks, start page, dashboard, tiles, sync

## Notes for certification

```
FireDial replaces the new tab page. Open a new tab to see it; Edit (top right) holds the settings. Sync with Google Drive or OneDrive is optional and not needed to test anything else.
```
