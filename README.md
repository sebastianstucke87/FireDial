<h1><img height="96" src="shared/logo.svg" alt="FireDial"/></h1>

Minimal speed dial for your bookmarks in Chrome, Edge and Firefox! Completely free and open source: no ads, no account, no tracking, no BS.

<img src="browsers/shared/screenshots/views.png" alt="The view Open Web in light, with a screenshot of each page"/>

<p>
  <img width="49%" src="browsers/shared/screenshots/search.png" alt="A search in dark, lime: the sparks, views and labels it finds"/>
  <img width="49%" src="browsers/shared/screenshots/explain.png" alt="Three steps: label your bookmarks, show Game but hide 3D, find the games in one click with the view Online 2D Games"/>
  <img width="49%" src="browsers/shared/screenshots/tidy.png" alt="Three built-in views: Duplicates with sparks to merge, Offline with pages that are gone, Unlabeled with sparks to label"/>
  <img width="49%" src="browsers/shared/screenshots/edit.png" alt="The duplicates in dark, cyan: four sparks selected, the settings with the custom color beside them"/>
</p>

## Install

- Chrome: https://chromewebstore.google.com/detail/khflkpkeicdbceieebokdclnedonmphk
- Edge: https://microsoftedge.microsoft.com/addons/detail/kfabobigmlkcmdjogbplkagckegkfoce
- Firefox: https://addons.mozilla.org/firefox/addon/firedial

## Usage

- **Add a page:** right-click a page or link → `Add to FireDial`, or click the FireDial extension icon.
- **Bring your bookmarks:** `Edit` → `Import bookmarks`.
- **Search:** finds sparks, views and labels. Enter keeps the text as a filter, the last suggestion searches the web.
- **Filter by label:** `+work` shows only that label, `-work` hides it. `Add view` saves the filter for later.
- **Clean up:** the built-in views show duplicates, pages without a label and pages that are gone.
- **Sync your browsers:** `Edit` → `Sync with Google Drive` or `Sync with OneDrive`.
- **On your phone:** sign in at [firedial.org/mobile](https://firedial.org/mobile/) to see and search your synced sparks. In Firefox for Android, install FireDial: on any website, `⋮` → `Extensions` → `FireDial` opens that page.
- **Shortcuts:** `Edit` → `About`.

## Build

```bash
git clone https://github.com/sebastianstucke87/FireDial.git
cd FireDial
npm ci
npm run build
```

Chrome:

1. Open `chrome://extensions`
2. Turn on `Developer mode`
3. Click `Load unpacked` and pick `dist/chrome`

Edge:

1. Open `edge://extensions`
2. Turn on `Developer mode`
3. Click `Load unpacked` and pick `dist/edge`

Firefox:

1. Open `about:debugging#/runtime/this-firefox`
2. Click `Load Temporary Add-on...` and pick `dist/firefox/manifest.json`

Website: its pages are in `site`, the build puts them together with the phone page in `dist/site`.

The colors, the font and the logo of all of them are in `shared`.

## Trust

FireDial collects no data, takes no money and is not for sale.

- **Privacy:** [what FireDial handles and where it stays](https://firedial.org/privacy.html).
- **Official:** [firedial.org](https://firedial.org/), [GitHub](https://github.com/sebastianstucke87/FireDial), [Chrome Web Store](https://chromewebstore.google.com/detail/khflkpkeicdbceieebokdclnedonmphk), [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/kfabobigmlkcmdjogbplkagckegkfoce) and [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/firedial). Anything else called FireDial is fake. Anyone asking for money in its name is a scam.
- **Contact:** [open an issue](https://github.com/sebastianstucke87/FireDial/issues) or [report a vulnerability](https://github.com/sebastianstucke87/FireDial/security/advisories/new).
