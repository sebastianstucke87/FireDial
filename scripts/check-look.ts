// What stylelint can't say about the look, checked without running anything: every class and custom
// property is both defined and used, disabled things are --disabled, whatever moves stands still with
// reduced motion, no status is red or green, and a setting has no explanatory line.

import { readdirSync, readFileSync } from 'node:fs'

const CSS = 'src/newtab.css'
const MOVES = /\b(transform|translate|scale|rotate|left|right|top|bottom|width|height|all)\b/
// Read by ui/toast.ts from outside the page's own CSS
const OUTSIDE = /^--firedial-toast-/

interface Declaration {
  selectors: string[]
  reduced: boolean
  property: string
  value: string
  line: number
}

const problems: string[] = []
const read = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r', '')
const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length
const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
    .filter((path) => /\.(ts|html)$/.test(path))

// The phone page's own rules come after the new tab page's, as in its bundle, and the shared ones last, so a line of
// newtab.css has its number.
const css = [CSS, 'src/mobile/mobile.css', 'shared/tokens.css', 'shared/dark.css']
  .map(read)
  .join('')
  .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))

const declarations: Declaration[] = []
const classes = new Map<string, number>()
const open: string[] = []
let start = 0
for (const { 0: sign, index } of css.matchAll(/[{};]/g)) {
  const chunk = css.slice(start, index)
  const text = chunk.trim()
  const line = lineAt(css, start + chunk.length - chunk.trimStart().length)
  start = index + 1
  if (sign === '{') {
    if (!text.startsWith('@')) for (const [, name = ''] of text.matchAll(/\.([A-Za-z_][\w-]*)/g)) if (!classes.has(name)) classes.set(name, line)
    open.push(text.replace(/\s+/g, ' '))
    continue
  }
  const colon = text.indexOf(':')
  if (colon > 0 && !text.startsWith('@'))
    declarations.push({
      selectors: (open.at(-1) ?? '').split(/,(?![^(]*\))/).map((selector) => selector.trim()),
      reduced: open.some((block) => block.includes('prefers-reduced-motion')),
      property: text.slice(0, colon).trim(),
      value: text.slice(colon + 1).trim(),
      line
    })
  if (sign === '}') open.pop()
}

const sources = filesIn('src')
  .filter((path) => !path.endsWith('.test.ts'))
  .map((path) => ({ path, text: read(path) }))
const code = [...sources.map((source) => source.text), read('shared/logo.svg')].join('\n')
const tests = filesIn('e2e').map(read).join('\n')

// classes
for (const [name, line] of classes) {
  const [stem = '', part] = name.split(/(?<=.)(?:--|__)/)
  const whole = new RegExp(String.raw`(?<![\w-])${name}(?![\w-])`)
  const built = part !== undefined && ['--', '__'].some((joint) => code.includes(`${stem}${joint}\${`))
  if (!whole.test(code) && !built) problems.push(`${CSS}:${line}: .${name} is in no code or html`)
}

const GIVES_CLASSES = [
  /\bclass="([^"]*)"/g,
  /\bclass: ['"`]([^'"`$]*)['"`]/g,
  /classList\.(?:add|toggle|remove)\(\s*'([^']*)'/g,
  /new Reveal\([^,]*,\s*'([^']*)'/g
]
const given = new Set<string>()
for (const { path, text } of sources)
  for (const pattern of GIVES_CLASSES)
    for (const match of text.matchAll(pattern))
      for (const name of (match[1] ?? '').split(/\s+/).filter((each) => /^[A-Za-z][\w-]*$/.test(each))) {
        // a hook: something asks for it by a selector
        const asked = new RegExp(String.raw`\.${name}(?![\w-])|contains\('${name}'\)`)
        if (classes.has(name) || given.has(name) || asked.test(code) || asked.test(tests)) continue
        given.add(name)
        problems.push(`${path}:${lineAt(text, match.index)}: .${name} has no rule and nothing asks for it`)
      }

// custom properties: set in the CSS or by the code, and read by one of the two
const defined = new Map<string, number>()
for (const { property, line } of declarations) if (property.startsWith('--') && !defined.has(property)) defined.set(property, line)
const setByCode = new Set([...code.matchAll(/(?:setProperty\('|[`'; ])(--[a-z][\w-]*)(?=['`]\s*,|:)/g)].map((match) => match[1] ?? ''))
const readInCss = new Set<string>()
for (const { value, line } of declarations)
  for (const [, name = ''] of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
    readInCss.add(name)
    if (!defined.has(name) && !setByCode.has(name)) problems.push(`${CSS}:${line}: ${name} is never defined`)
  }
for (const [name, line] of defined)
  if (!readInCss.has(name) && !OUTSIDE.test(name) && !code.includes(`'${name}'`) && !code.includes(`var(${name})`))
    problems.push(`${CSS}:${line}: ${name} is never used`)

// disabled
for (const { selectors, property, value, line } of declarations)
  if (property === 'color' && selectors.some((selector) => /(?<!not\():disabled/.test(selector)) && value !== 'var(--disabled)')
    problems.push(`${CSS}:${line}: disabled is var(--disabled), not ${value}`)

// reduced motion: what animates or moves is named again there and set to none
const still = (kind: string): Set<string> =>
  new Set(declarations.filter((each) => each.reduced && each.property === kind && each.value === 'none').flatMap((each) => each.selectors))
const stopped = { animation: still('animation'), transition: still('transition') }
for (const { selectors, reduced, property, value, line } of declarations) {
  if (reduced || value === 'none') continue
  const kind = property === 'animation' ? 'animation' : property === 'transition' && MOVES.test(value) ? 'transition' : null
  if (!kind) continue
  for (const selector of selectors) if (!stopped[kind].has(selector)) problems.push(`${CSS}:${line}: ${selector}: its ${kind} goes on with reduced motion`)
}

// status is said in words, never by red or green; the accent is the user's own pick
const STATUS = /SyncStatus|--alert\b|offline|#allowSites|Card(?![a-z])|toast/i
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\([^)]*\)|\b(?:oklch|oklab|lch|lab|hwb)\([^)]*\)|(?<![\w-])(?:red|crimson|maroon|green|lime|olive)(?![\w-])/gi
const ACCENT = /^--(accent|on-accent|off-accent|focus)/

function isRedOrGreen(color: string): boolean {
  if (!/^(#|rgb|hsl)/i.test(color)) return true // a named one, or a kind this can't read
  const numbers = (color.match(/[\d.]+/g) ?? []).map(Number)
  if (/^hsl/i.test(color)) return (numbers[1] ?? 0) > 20 && isHue(numbers[0] ?? 0)
  const hex = color.slice(1)
  const long = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex
  const [r = 0, g = 0, b = 0] = color.startsWith('#') ? [0, 2, 4].map((at) => Number.parseInt(long.slice(at, at + 2), 16)) : numbers
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  if (chroma < 40) return false // grey
  const most = Math.max(r, g, b)
  const sixth = most === r ? (g - b) / chroma : most === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4
  return isHue((sixth * 60 + 360) % 360)
}
const isHue = (hue: number): boolean => hue <= 20 || hue >= 345 || (hue >= 90 && hue <= 160)

// every color a value can come to, through its tokens in every theme
function colorsOf(value: string, seen = new Set<string>()): string[] {
  const found: string[] = [...(value.match(COLOR) ?? [])]
  for (const [, name = ''] of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
    if (ACCENT.test(name) || seen.has(name)) continue
    seen.add(name)
    for (const each of declarations) if (each.property === name) found.push(...colorsOf(each.value, seen))
  }
  return found
}

for (const { selectors, property, value, line } of declarations) {
  const selector = selectors.find((each) => STATUS.test(each))
  if (!selector || property.startsWith('--')) continue
  const color = colorsOf(value).find(isRedOrGreen)
  if (color) problems.push(`${CSS}:${line}: ${selector}: a status in red or green (${color}); say it in words`)
}
// the notification's own colors
const TOAST = 'src/ui/toast.ts'
const toast = read(TOAST)
for (const match of toast.matchAll(COLOR))
  if (!match[0].startsWith('rgba(0, 0, 0') && isRedOrGreen(match[0]))
    problems.push(`${TOAST}:${lineAt(toast, match.index)}: a notification in red or green (${match[0]})`)

// a setting is its label, its controls with their icons and units, and the sync status: no line that
// explains. In dialogs, a field's error and the list of keys are what's there to be read.
const PAGE = 'src/newtab.html'
const SAYS = /^(label|button|output|svg|select|textarea)$/
const SAYING_CLASSES = /\b(SyncStatus|Setting__name|Field__error|Keys|Input)\b/
const TEXT_TAGS = /^(p|span|small|em|strong|b|i|a|h\d|dl|dt|dd|ul|ol|li)$/
const stack: { tag: string; says: boolean; setting: boolean }[] = []
const page = read(PAGE).replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '))
for (const match of page.matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|[^<]+/gi)) {
  const [part, closing, tag, attributes = ''] = match
  const top = stack.at(-1)
  const inSetting = top?.setting === true && !top.says
  const line = lineAt(page, match.index + part.length - part.trimStart().length)
  if (tag === undefined) {
    if (inSetting && part.trim()) problems.push(`${PAGE}:${line}: text in a setting: "${part.trim()}"`)
  } else if (closing) {
    const at = stack.findLastIndex((each) => each.tag === tag)
    if (at >= 0) stack.length = at
  } else {
    const names = /\bclass="([^"]*)"/.exec(attributes)?.[1] ?? ''
    const says = top?.says === true || SAYS.test(tag) || SAYING_CLASSES.test(names)
    if (inSetting && !says && TEXT_TAGS.test(tag)) problems.push(`${PAGE}:${line}: <${tag}> in a setting: only its label and controls`)
    if (!attributes.endsWith('/') && !/^(input|br|hr|img|meta|link)$/.test(tag))
      stack.push({ tag, says, setting: top?.setting === true || /(^| )Setting( |$)/.test(names) })
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else console.log(`${classes.size} classes and ${defined.size} custom properties, all of them used`)
