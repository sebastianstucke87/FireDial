// What stylelint can't say about the look, checked without running anything: every class and custom
// property is both defined and used, disabled things are --disabled, and whatever moves stands still
// with reduced motion.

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

const css = read(CSS).replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))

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
const code = sources.map((source) => source.text).join('\n')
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

if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else console.log(`${classes.size} classes and ${defined.size} custom properties, all of them used`)
