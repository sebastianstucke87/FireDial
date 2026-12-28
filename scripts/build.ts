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
const licenses = [license('FireDial', 'LICENSE'), license('zod', 'node_modules/zod/LICENSE'), license('Onest font', 'src/fonts/OFL.txt')].join(
  `\n\n${'='.repeat(80)}\n\n` // a line where one license ends and the next begins
)

for (const target of targets) {
  const out = `dist/${target.browser}`
  await build({
    entryPoints: ['src/background.ts', 'src/newtab.ts', 'src/theme.ts', 'src/upscaler.ts'],
    outdir: `${out}/js`,
    bundle: true,
    format: 'esm',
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
  cpSync('src/newtab.html', `${out}/newtab.html`)
  cpSync('src/newtab.css', `${out}/newtab.css`)
  cpSync('src/defaults.json', `${out}/defaults.json`)
  cpSync('src/fonts', `${out}/fonts`, { recursive: true })
  writeFileSync(`${out}/LICENSES.txt`, licenses)
}

// The phone page: its icons in the page are newtab.html's.
const MOBILE = 'dist/mobile'
await build({
  entryPoints: ['src/mobile/main.ts', 'src/mobile/paint.ts', 'src/mobile/worker.ts', 'src/mobile/mobile.css'],
  outdir: MOBILE,
  bundle: true,
  minify: true,
  format: 'esm',
  external: ['*.woff2'],
  target: ['chrome120', 'firefox121', 'safari16.4']
})
const symbols = [...readFileSync('src/newtab.html', 'utf8').matchAll(/<symbol id="i-(\w+)".*<\/symbol>/g)]
const sprite = ['logo', 'search', 'x', 'empty'].map((name) => {
  const symbol = symbols.find((each) => each[1] === name)
  if (!symbol) throw new Error(`newtab.html has no symbol ${name}`)
  return symbol[0]
})
const page = readFileSync('src/mobile/index.html', 'utf8')
writeFileSync(`${MOBILE}/index.html`, page.replace('<!-- sprite -->', `<svg class="Sprite" aria-hidden="true">${sprite.join('')}</svg>`))
cpSync('src/mobile/manifest.webmanifest', `${MOBILE}/manifest.webmanifest`)
cpSync('src/mobile/icons', `${MOBILE}/icons`, { recursive: true })
cpSync('src/fonts', `${MOBILE}/fonts`, { recursive: true })
writeFileSync(`${MOBILE}/LICENSES.txt`, licenses)

cpSync('site', 'dist/site', { recursive: true })
cpSync(MOBILE, 'dist/site/mobile', { recursive: true })
console.log(`FireDial ${version}`)
