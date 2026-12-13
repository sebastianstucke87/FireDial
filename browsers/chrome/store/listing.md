# Chrome Web Store listing

What to fill in on the Chrome Web Store (Developer Dashboard → FireDial). Each release uploads `dist/chrome` and submits it for review (`release.yml`); everything here is set by hand.

## Store listing

### Description

```
FireDial turns your new tab into a speed dial of your bookmarks, in views. Add any page with a right-click.

Pick a layout, light or dark and a color. Search, undo, backups. Offline shows sparks whose page is gone.

Optional Sync keeps FireDial the same in Firefox, Chrome and Edge, through your own Google Drive or OneDrive.

No ads, no account, no tracking. Your sparks are Chrome bookmarks, so Chrome sync carries them. Free and open source.

Enjoy your new tab!
```

The summary is `description` in `browsers/chrome/manifest.json`.

### Category

Productivity → Tools

### Language

English

### Store icon

`store/icon.png` (orange; the icons inside Chrome are grey)

### Screenshots

`browsers/shared/screenshots/` scaled to 1280×800, the only size the store takes, with the captions in `browsers/firefox/store/listing.md`: the same everywhere.

### Small promo tile

`browsers/shared/promo-small.png` (440×280), made with the screenshots. No marquee tile.

### Homepage URL

https://firedial.org/

### Support URL

https://github.com/sebastianstucke87/FireDial/issues

## Privacy

### Single purpose

```
Shows the user's bookmarks as a speed dial on the new tab page.
```

### Permission justification

| Permission              | Justification                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bookmarks`             | Sparks are stored as bookmarks                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `contextMenus`          | The Add to FireDial context menu                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `activeTab`             | A preview image of the page being added                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `scripting`             | The short confirmation shown on that page after adding                                                                                                                                                                                                                                                                                                                                                                                                           |
| `search`                | Searching the web from the new tab with the user's default search engine                                                                                                                                                                                                                                                                                                                                                                                         |
| `downloads`             | Saving backups                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `identity`              | Signing in to Google or Microsoft for the optional Sync, which keeps the user's sparks in their own Google Drive or OneDrive app folder                                                                                                                                                                                                                                                                                                                          |
| `favicon`               | A page's icon from Chrome's own copy when no preview can be taken, so the site isn't asked                                                                                                                                                                                                                                                                                                                                                                       |
| `storage`               | Settings, undo history, preview images                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `unlimitedStorage`      | Preview images can outgrow the default quota                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `<all_urls>` (optional) | Asked for when the user imports bookmarks or restores a backup, sets Previews to Icon, clears or refreshes a preview, shows the Offline view or clicks its Check, turns on Sync, or clicks Allow site access in Settings → Permissions: to load site icons from the sites, to capture pages and to check whether a spark's page still answers (no cookies sent). For Load image, only the image's site, until the browser closes. Kept until the user removes it |

### Remote code

No, I am not using remote code.

### Data usage

Nothing collected by the developer. Sync is optional: it sends the user's sparks, settings, previews and offline checks to their own Google Drive app folder (scope `drive.appdata`) and the backups to a FireDial folder in their Drive (scope `drive.file`), or both to FireDial's app folder in their OneDrive (scope `Files.ReadWrite.AppFolder`), nowhere else. Tick "Website content" (previews) and the three certifications.

### Privacy policy URL

https://firedial.org/privacy.html

## Distribution

Public, all regions.
