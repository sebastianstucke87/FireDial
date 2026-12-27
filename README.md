<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="browsers/shared/logo-dark.svg"/>
    <img height="96" src="browsers/shared/logo-light.svg" alt="FireDial"/>
  </picture>
</h1>

Minimal speed dial for your bookmarks in Firefox and Chrome! Completely free and open source: no ads, no account, no tracking, no BS.

<img src="browsers/shared/screenshots/views.png" alt="The view Open Web in light, with a screenshot of each page"/>

<p>
  <img width="49%" src="browsers/shared/screenshots/search.png" alt="A search in dark, lime: the sparks, views and labels it finds"/>
  <img width="49%" src="browsers/shared/screenshots/explain.png" alt="Three steps: label your bookmarks, show Game but hide 3D, find the games in one click with the view Online 2D Games"/>
  <img width="49%" src="browsers/shared/screenshots/tidy.png" alt="Three built-in views: Duplicates with sparks to merge, Offline with pages that are gone, Unlabeled with sparks to label"/>
  <img width="49%" src="browsers/shared/screenshots/edit.png" alt="The duplicates in dark, cyan: four sparks selected, the settings with the custom color beside them"/>
</p>

## Install

- Chrome: https://chromewebstore.google.com/detail/khflkpkeicdbceieebokdclnedonmphk
- Firefox: https://addons.mozilla.org/firefox/addon/firedial

## Usage

- Right-click a page or link: **Add to FireDial**. If a page blocks it, click FireDial among the extensions: Firefox adds the page, Chrome opens the menu.
- **Edit**: settings, bookmark import, examples, backups, resets. **About** in Edit: keys and clicks.
- Views show sparks by label, e.g. _Work or News_, _all but Private_.
- **Views | Labels** in the sidebar: labels open, rename, merge and delete like views.
- **Duplicates** and **Unlabeled** find sparks to tidy up, **Empty** views and labels without any, **Offline** those whose page is gone, after **Check all**.
- Search: the page shows the sparks, views and labels found, **Enter** keeps the text as a filter, the last suggestion searches the web. `+` before a label filters by it, `-` leaves it out. **Add view** keeps the search as a view.
- **Sync** keeps all browsers the same, through your own Google Drive or OneDrive.
- Or just your browser's sync: sparks are bookmarks (**Other Bookmarks → FireDial**), previews stay local.

## Build

```bash
git clone https://github.com/sebastianstucke87/FireDial.git
cd FireDial
npm ci
npm run build
```

The builds are in `dist/chrome`, `dist/edge` and `dist/firefox`. `npm test` runs the checks and the tests in headless Chrome, Edge and Firefox.

To load your build in Chrome:

1. Open `chrome://extensions`
2. Turn on `Developer mode`
3. Click `Load unpacked` and pick `dist/chrome`

The same in Edge: `edge://extensions`, `Developer mode`, `Load unpacked`, `dist/edge`.

To load it until Firefox restarts:

1. Open `about:debugging#/runtime/this-firefox`
2. Click `Load Temporary Add-on...`
3. Pick `dist/firefox/manifest.json`

Words used in the code, enforced by `npm test`:

- **Browser** (`firefox`, `chrome`, `edge`): where FireDial runs. Names folders, code and `dist`. What differs per browser lives in `src/browser/`.
- **Store** (Firefox Add-ons, Chrome Web Store, Edge Add-ons): where FireDial is published. Names GitHub environments, secrets and `browsers/<browser>/store/`.

## Trust

- FireDial collects no data: [privacy policy](https://firedial.org/privacy.html). Sync is optional and goes to your own Google Drive or OneDrive.
- FireDial is not for sale.
- FireDial is published at:
  - Website: [firedial.org](https://firedial.org/)
  - GitHub: [github.com/sebastianstucke87/FireDial](https://github.com/sebastianstucke87/FireDial)
  - Google, Chrome Web Store: [chromewebstore.google.com/detail/khflkpkeicdbceieebokdclnedonmphk](https://chromewebstore.google.com/detail/khflkpkeicdbceieebokdclnedonmphk)
  - Mozilla, Firefox Add-ons: [addons.mozilla.org/firefox/addon/firedial](https://addons.mozilla.org/firefox/addon/firedial)

  Anything else claiming to be FireDial is fake; report it to the organization that hosts it. FireDial takes no money: no donations, no payments, no sponsors. Anyone asking for money in FireDial's name is a scam.

- Contact: [Open an issue](https://github.com/sebastianstucke87/FireDial/issues) or [report a vulnerability](https://github.com/sebastianstucke87/FireDial/security/advisories/new).
