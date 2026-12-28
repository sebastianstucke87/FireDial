// Builds the extension into dist/firefox, dist/chrome and dist/edge, the phone page
// (firedial.org/mobile) into dist/mobile, and the website with the phone page in it into dist/site.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'

// The version is the build's UTC time: YYYY.M.D.HHMM, e.g. 2026.11.10.1834 (18:34).
// Browsers take up to four dot-separated numbers without leading zeros, so 09:05 is 905, and
// Chrome numbers up to 65535 only, so no seconds. A release passes its tag's version in
// FIREDIAL_VERSION, so the tag and the build agree.
function calver(now: Date): string {
  const time = now.getUTCHours() * 100 + now.getUTCMinutes()
  return [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(), time].join('.')
}

const version = process.env['FIREDIAL_VERSION'] || calver(new Date())
if (!/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(version) || version.split('.').some((part) => Number(part) > 65_535)) {
  throw new Error(`Not a browser version: ${version}`)
}

interface Target {
  browser: 'firefox' | 'chrome' | 'edge'
  esbuild: string
  icons: string
}

const targets: Target[] = [
  { browser: 'firefox', esbuild: 'firefox142', icons: 'browsers/firefox/icons' },
  { browser: 'chrome', esbuild: 'chrome134', icons: 'browsers/chrome/icons' },
  // Edge's toolbar can't follow dark mode either: Chrome's grey icons.
  { browser: 'edge', esbuild: 'edge134', icons: 'browsers/chrome/icons' }
]

rmSync('dist', { recursive: true, force: true })

// FireDial's license, then those of what it bundles: zod in js/, the Onest font in fonts/.
const license = (title: string, file: string): string => `${title}\n\n${readFileSync(file, 'utf8').trimEnd()}\n`
const licenses = [license('FireDial', 'LICENSE'), license('zod', 'node_modules/zod/LICENSE'), license('Onest font', 'shared/fonts/OFL.txt')].join(
  `\n\n${'='.repeat(80)}\n\n` // a line where one license ends and the next begins
)

// The logo and its flame, drawn once in shared/logo.svg. In the pages the flame has the text's color, as an icon.
const [logo] = /<symbol id="i-logo"[^]*<\/symbol>/.exec(readFileSync('shared/logo.svg', 'utf8')) ?? []
const [flame] = /<path class="Logo__flame"[^>]*>/.exec(logo ?? '') ?? []
if (!logo || !flame) throw new Error('shared/logo.svg has no logo or no flame')
const flameIcon = flame.replaceAll(/ (class|transform)="[^"]*"/g, '')
const flameSymbol = `<symbol id="i-flame" viewBox="0 0 24 24">${flameIcon.replace(/ stroke="[^"]*"/, ' stroke="currentColor"')}</symbol>`

// The page with something put where its comment says.
function pageWith(file: string, comment: string, content: string): string {
  const page = readFileSync(file, 'utf8')
  if (!page.includes(comment)) throw new Error(`${file} has no ${comment}`)
  return page.replace(comment, content)
}
const newtab = pageWith('src/newtab.html', '<!-- logo -->', `${flameSymbol}${logo}`)

for (const target of targets) {
  const out = `dist/${target.browser}`
  await build({
    entryPoints: {
      'js/background': 'src/background.ts',
      'js/newtab': 'src/newtab.ts',
      'js/theme': 'src/theme.ts',
      'js/upscaler': 'src/upscaler.ts',
      newtab: 'src/newtab.css' // with shared/ in it: one stylesheet, nothing flashes
    },
    outdir: out,
    bundle: true,
    format: 'esm',
    external: ['*.woff2'],
    target: target.esbuild
  })
  const file = `browsers/${target.browser}/manifest.json`
  const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof manifest !== 'object' || manifest === null) throw new Error(`${file} is not an object`)
  mkdirSync(out, { recursive: true })
  writeFileSync(
    `${out}/manifest.json`,
    `${JSON.stringify({ ...manifest, version }, null, 4)}
`
  )
  cpSync(target.icons, `${out}/icons`, { recursive: true })
  writeFileSync(`${out}/newtab.html`, newtab)
  cpSync('src/defaults.json', `${out}/defaults.json`)
  cpSync('shared/fonts', `${out}/fonts`, { recursive: true })
  writeFileSync(`${out}/LICENSES.txt`, licenses)
}

// The phone page: its icons in the page are newtab.html's.
const PHONES = ['chrome120', 'firefox121', 'safari16.4']
const MOBILE = 'dist/mobile'
await build({
  entryPoints: ['src/mobile/main.ts', 'src/mobile/paint.ts', 'src/mobile/worker.ts', 'src/mobile/mobile.css'],
  outdir: MOBILE,
  bundle: true,
  minify: true,
  format: 'esm',
  external: ['*.woff2'],
  target: PHONES
})
const symbols = [...newtab.matchAll(/<symbol id="i-([\w-]+)"[^]*?<\/symbol>/g)]
const sprite = ['logo', 'search', 'x', 'empty', 'grid', 'sidebar', 'tag', 'tag-off', 'sync', 'globe-off', 'lock', 'alert'].map((name) => {
  const symbol = symbols.find((each) => each[1] === name)
  if (!symbol) throw new Error(`newtab.html has no symbol ${name}`)
  return symbol[0]
})
writeFileSync(`${MOBILE}/index.html`, pageWith('src/mobile/index.html', '<!-- sprite -->', `<svg class="Sprite" aria-hidden="true">${sprite.join('')}</svg>`))
cpSync('src/mobile/manifest.webmanifest', `${MOBILE}/manifest.webmanifest`)
cpSync('src/mobile/icons', `${MOBILE}/icons`, { recursive: true })
cpSync('shared/fonts', `${MOBILE}/fonts`, { recursive: true })
writeFileSync(`${MOBILE}/LICENSES.txt`, licenses)

// The website. The phone page has its own copy of the fonts: its worker keeps only what's under mobile/.
const SITE = 'dist/site'
cpSync('site', SITE, { recursive: true })
await build({ entryPoints: ['site/style.css'], outdir: SITE, bundle: true, minify: true, external: ['*.woff2'], target: PHONES, allowOverwrite: true })
cpSync('shared/fonts', `${SITE}/fonts`, { recursive: true })
cpSync('shared/logo.svg', `${SITE}/logo.svg`)
writeFileSync(`${SITE}/icon.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${flameIcon}</svg>\n`)
cpSync(MOBILE, `${SITE}/mobile`, { recursive: true })
console.log(`FireDial ${version}`)
