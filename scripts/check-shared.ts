// FireDial's orange is written in shared/ only, where the pages and the store pictures take it from.
// model.ts has it once more, as the background script has no stylesheet: model.test.ts compares the two.

import { globSync, readFileSync } from 'node:fs'

const [, orange = ''] = /--firedial: (#[0-9a-f]{6});/.exec(readFileSync('shared/tokens.css', 'utf8')) ?? []
if (!orange) throw new Error('shared/tokens.css has no --firedial')
const holds = (text: string): boolean => text.toLowerCase().includes(orange)

const elsewhere = globSync('{src,site,scripts,browsers}/**/*.{ts,css,html,svg,json,webmanifest}')
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => path !== 'src/model.ts' && !path.endsWith('.test.ts') && holds(readFileSync(path, 'utf8')))
const others = (readFileSync('shared/logo.svg', 'utf8').match(/#[0-9a-f]{6}/gi) ?? []).filter((color) => !holds(color))

if (elsewhere.length || others.length) {
  for (const path of elsewhere) console.error(`${path}: ${orange} is --firedial of shared/tokens.css`)
  for (const color of others) console.error(`shared/logo.svg: ${color} is not --firedial of shared/tokens.css`)
  process.exitCode = 1
} else console.log(`${orange} is in shared/ only`)
