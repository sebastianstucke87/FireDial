// FireDial's words on the page, checked without a browser: every text the user can see in newtab.html,
// the manifests and the sources. Words that are called something else, no user's names or "…" in
// notifications, user's texts in a sentence only through userText(), one verb from control to question
// to result, and "!" for what can't be taken back.
// node scripts/check-words.ts [folder instead of src; files it lacks come from src]

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SyntaxKind } from 'typescript/ast'
import type { Expression, Node, SourceFile } from 'typescript/ast'
import * as is from 'typescript/ast/is'
import { serverFS } from 'typescript/fs'
import { API } from 'typescript/sync'

const root = process.cwd().replaceAll('\\', '/')
const folder = process.argv[2] ?? 'src'
const pathOf = (file: string): string => (existsSync(`${folder}/${file}`) ? `${folder}/${file}` : `src/${file}`)
const sources = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))

const problems = new Set<string>()
const report = (at: string, problem: string): void => {
  problems.add(`${at}: ${problem}`)
}

// ---- the words

const WORDS: readonly [RegExp, string][] = [
  [/\baddress(es)?\b(?! bar)/i, '"address": it\'s URL ("address bar" alone stays)'],
  [/\btitles?\b/i, '"title": sparks and views have a name'],
  [/^(?!.*\bmerge\b).*\bgroups?\b/i, '"group": it\'s view; a group is only what Merge makes one of'],
  [/\b(thumbnails?|screenshots?)\b/i, '"thumbnail/screenshot": it\'s preview (the setting "Screenshot" stays)'],
  [/\bdead\b/i, '"dead": it\'s offline'],
  [/\bsmart views?\b/i, 'no "smart view"'],
  [/\brules?\b/i, '"rule": it\'s filter'],
  [/\bwords?\b/i, '"word": it\'s text'],
  [/\btags?\b/i, '"tag": it\'s label'],
  // bookmarks are the browser's own ("Other Bookmarks" is its folder), or FireDial's folder of them
  [
    /^(?!.*(import|browser's bookmarks|bookmark folder|address bar|other bookmarks)).*\bbookmarks?\b/i,
    '"bookmark": only the browser\'s own and FireDial\'s bookmark folder'
  ]
]

function checkWords(at: string, text: string): void {
  for (const [wrong, problem] of WORDS) if (wrong.test(text)) report(at, `${problem}, in "${text}"`)
}

// Cloud names are one thing in texts: the HTML shows one, the code puts in the one in use.
const anyCloud = (text: string): string => text.replace(/Google Drive|OneDrive/g, '{}').trim()

const controlTexts = new Set<string>()
const warnControls = new Map<string, string>() // text -> where
const warnButtons = new Map<string, string>() // of questions that aren't plain

// ---- newtab.html

// Here "bookmarks" are the ones someone has before FireDial, which new users and the stores' readers know it by.
const PITCH = 'speed dial for your bookmarks'

interface Element {
  tag: string
  attributes: Map<string, string>
  children: Element[]
  text: string
  line: number
}

function parseHtml(source: string): Element {
  const top: Element = { tag: '', attributes: new Map(), children: [], text: '', line: 1 }
  const open = [top]
  const token = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-z][^\s/>]*(?:\s+[^\s=>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*\s*\/?>|[^<]+/gi
  let line = 1
  for (const [part] of source.matchAll(token)) {
    const parent = open.at(-1) ?? top
    if (part.startsWith('</')) {
      const tag = part.slice(2, -1).trim()
      const at = open.findLastIndex((each) => each.tag === tag)
      if (at > 0) open.length = at
    } else if (part.startsWith('<') && !part.startsWith('<!')) {
      const tag = /^<([^\s/>]+)/.exec(part)?.[1] ?? ''
      const attributes = new Map(
        [...part.slice(tag.length + 1).matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map((match) => [
          match[1] ?? '',
          match[2] ?? match[3] ?? match[4] ?? ''
        ])
      )
      const element = { tag, attributes, children: [], text: '', line }
      parent.children.push(element)
      if (!part.endsWith('/>') && !['meta', 'link', 'input', 'br', 'hr', 'img'].includes(tag)) open.push(element)
    } else if (!part.startsWith('<') && part.trim()) {
      parent.children.push({ tag: '#text', attributes: new Map(), children: [], text: part.replace(/\s+/g, ' '), line })
    }
    line += part.split('\n').length - 1
  }
  return top
}

const textOfElement = (element: Element): string => (element.tag === '#text' ? element.text : element.children.map(textOfElement).join('')).trim()
const inside = (element: Element, test: (each: Element) => boolean): boolean => test(element) || element.children.some((child) => inside(child, test))
const isWarn = (element: Element): boolean =>
  (element.attributes.get('class') ?? '').includes('Button--warn') || inside(element, (each) => each.attributes.get('href') === '#i-alert')

function checkHtml(element: Element, path: string): void {
  const at = `${path}:${element.line}`
  if (element.tag === 'style' || element.tag === 'script') return
  if (element.tag === '#text' && !(element.text.trim() === 'Screenshot')) checkWords(at, element.text.trim().replace(PITCH, 'speed dial'))
  for (const name of ['title', 'aria-label', 'placeholder', 'aria-description']) {
    const value = element.attributes.get(name)
    if (value !== undefined) checkWords(`${path}:${element.line}`, value)
  }
  if (element.tag === 'button') {
    const text = textOfElement(element)
    if (text) {
      controlTexts.add(text)
      for (const name of ['title', 'aria-label']) {
        const value = element.attributes.get(name)
        if (value !== undefined && value !== text) report(at, `${name} "${value}" differs from the button's text "${text}"`)
      }
    }
    if (isWarn(element)) warnControls.set(anyCloud(text), at)
  }
  for (const child of element.children) checkHtml(child, path)
}

checkHtml(parseHtml(readFileSync(pathOf('newtab.html'), 'utf8')), pathOf('newtab.html'))

// ---- the manifests: what the browser and the stores show

for (const browser of readdirSync('browsers')) {
  const path = `browsers/${browser}/manifest.json`
  if (!existsSync(path)) continue
  JSON.parse(readFileSync(path, 'utf8'), (key, value: unknown) => {
    if (/^(name|short_name|description|default_title)$/.test(key) && typeof value === 'string') checkWords(path, value.replace(PITCH, 'speed dial'))
    return value
  })
}

// ---- the sources

// The compiler reads the real project, with the checked folder's files in the place of src's.
const api = new API({
  cwd: root,
  fs: {
    readFile: (file) => {
      const path = file.replaceAll('\\', '/')
      if (!path.toLowerCase().startsWith(`${root.toLowerCase()}/src/`)) return serverFS.useOS
      const other = resolve(folder, path.slice(root.length + 5))
      return existsSync(other) ? readFileSync(other, 'utf8') : serverFS.useOS
    },
    directoryExists: serverFS.useOS,
    fileExists: serverFS.useOS,
    getAccessibleEntries: serverFS.useOS,
    realpath: serverFS.useOS,
    stat: serverFS.useOS,
    writeFile: serverFS.error,
    removeFile: serverFS.error
  }
})
const project = api.createSnapshot({ openProjects: ['tsconfig.json'] }).getProjects()[0]
if (!project) throw new Error('no project')
const files = sources.map((name) => {
  const file = project.program.getSourceFile(`${root}/src/${name}`)
  if (!file) throw new Error(`not in the project: src/${name}`)
  return { file, path: pathOf(name) }
})

const paths = new Map<SourceFile, string>(files.map(({ file, path }) => [file, path]))
function atOf(node: Node): string {
  const file = node.getSourceFile()
  return `${paths.get(file) ?? file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`
}

const calleeOf = (node: Node): string => {
  if (!is.isCallExpression(node) && !is.isNewExpression(node)) return ''
  const { expression } = node
  if (is.isIdentifier(expression)) return expression.text
  return is.isPropertyAccessExpression(expression) ? expression.name.text : ''
}
const argumentsOf = (node: Node): readonly Expression[] => (is.isCallExpression(node) || is.isNewExpression(node) ? [...(node.arguments ?? [])] : [])
const nameOf = (node: Node): string => (is.isIdentifier(node) || is.isStringLiteral(node) ? node.text : '')

// A literal or template as it reads, holes as {}; plural(n, 'spark') reads "{} spark".
const nounOf = (node: Node): string | null => {
  const noun = calleeOf(node) === 'plural' ? argumentsOf(node)[1] : undefined
  return noun && is.isStringLiteral(noun) ? `{} ${noun.text}` : null
}

function textOf(node: Node): string | null {
  const counted = nounOf(node)
  if (counted !== null) return counted
  if (is.isStringLiteral(node) || is.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (!is.isTemplateExpression(node)) return null
  return node.head.text + [...node.templateSpans].map((span) => (nounOf(span.expression) ?? '{}') + span.literal.text).join('')
}

// Where a literal can't be seen: selectors, classes, keys, attributes that aren't read, logs.
const HIDDEN_CALLS =
  /^(\$|\$\$|html|querySelector(All)?|closest|matches|getElementById|createElement(NS)?|addEventListener|removeEventListener|add|remove|toggle|contains|getAttribute|removeAttribute|toggleAttribute|setProperty|get|has|log|warn|error|info|debug|icon)$/
const HIDDEN_KEYS = /^(class|id|type|role|style|value|for|href|icon|symbol|data-.*|aria-(controls|owns|labelledby|describedby|haspopup|autocomplete))$/
const SHOWN_ATTRIBUTES = /^(title|aria-label|aria-description|placeholder)$/
const SHOWN_PROPERTIES = /^(textContent|innerText|title|placeholder|ariaLabel|label)$/

function isHidden(node: Node): boolean {
  const { parent } = node
  if (is.isTemplateSpan(parent)) return isHidden(parent.parent)
  // a class by its shape (Row--drop), and a plural's noun, read with its number
  if (/^\S*--\S*$/.test(textOf(node) ?? '') || calleeOf(parent) === 'plural') return true
  if (is.isImportDeclaration(parent) || is.isExportDeclaration(parent) || is.isLiteralTypeNode(parent) || is.isCaseClause(parent)) return true
  if (is.isElementAccessExpression(parent)) return true
  if (is.isPropertyAssignment(parent)) return parent.name === node || HIDDEN_KEYS.test(nameOf(parent.name))
  if (is.isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind
    if ([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken, SyntaxKind.InKeyword].includes(operator)) return true
    if (operator === SyntaxKind.EqualsToken) return /(className|style|cssText|dataset|transform)/.test(parent.left.getText())
  }
  if (is.isCallExpression(parent)) {
    const callee = calleeOf(parent)
    const [first] = argumentsOf(parent)
    if (callee === 'setAttribute') return first === node || !(first && SHOWN_ATTRIBUTES.test(nameOf(first)))
    if (callee === 'el') return argumentsOf(parent).findIndex((each) => each === node) < 2
    return HIDDEN_CALLS.test(callee)
  }
  if (is.isConditionalExpression(parent) || is.isParenthesizedExpression(parent) || is.isArrayLiteralExpression(parent)) return isHidden(parent)
  return false
}

// A single lowercase word is a key or a kind, unless it's put where it's read.
function isSaid(node: Node, text: string): boolean {
  if (/\s|^[A-Z]/.test(text)) return true
  const { parent } = node
  if (is.isPropertyAssignment(parent)) return SHOWN_PROPERTIES.test(nameOf(parent.name)) || SHOWN_ATTRIBUTES.test(nameOf(parent.name))
  if (is.isBinaryExpression(parent) && is.isPropertyAccessExpression(parent.left)) return SHOWN_PROPERTIES.test(parent.left.name.text)
  return calleeOf(parent) === 'el'
}

const nodes: Node[] = []
for (const { file } of files) {
  const visit = (node: Node): undefined => {
    nodes.push(node)
    node.forEachChild(visit)
  }
  visit(file)
}

const functions = new Map<string, Node>() // the functions and arrows declared by name
for (const node of nodes) {
  if (is.isFunctionDeclaration(node) && node.name && node.body) functions.set(node.name.text, node.body)
  if (is.isVariableDeclaration(node) && node.initializer && is.isArrowFunction(node.initializer)) functions.set(nameOf(node.name), node.initializer.body)
}

function returned(body: Node): Expression[] {
  if (!is.isBlock(body)) return is.isExpression(body) ? [body] : []
  const found: Expression[] = []
  const visit = (node: Node): undefined => {
    if (is.isReturnStatement(node) && node.expression) found.push(node.expression)
    if (!is.isArrowFunction(node) && !is.isFunctionDeclaration(node)) node.forEachChild(visit)
  }
  visit(body)
  return found
}

// The const or let a name stands for, looked up from where it's used.
function declared(name: string, from: Node): Expression | undefined {
  for (let node = from.parent; !is.isSourceFile(from); node = node.parent) {
    if (!is.isBlock(node) && !is.isSourceFile(node)) continue
    for (const statement of node.statements) {
      if (!is.isVariableStatement(statement)) continue
      const found = statement.declarationList.declarations.find((each) => nameOf(each.name) === name)
      if (found) return found.initializer
    }
    if (is.isSourceFile(node)) break
  }
  return undefined
}

// The texts an expression can read as, and the parts of them that are put in from elsewhere.
// strict: whatever can't be followed to a literal is a hole, even as the whole text.
function shown(expression: Node, isHole: boolean, seen = new Set<Node>(), strict = false): { texts: [Node, string][]; holes: Node[] } {
  const result: { texts: [Node, string][]; holes: Node[] } = { texts: [], holes: [] }
  const walk = (node: Node, inHole: boolean): void => {
    if (seen.has(node) || node.kind === SyntaxKind.NullKeyword) return
    seen.add(node)
    if (strict && !inHole && textOf(node) === null && isCount(node)) return
    const text = textOf(node)
    if (text !== null) {
      result.texts.push([node, text])
      if (is.isTemplateExpression(node)) for (const span of node.templateSpans) walk(span.expression, true)
      return
    }
    if (is.isConditionalExpression(node)) {
      walk(node.whenTrue, inHole)
      walk(node.whenFalse, inHole)
    } else if (is.isBinaryExpression(node)) {
      if (node.operatorToken.kind !== SyntaxKind.AmpersandAmpersandToken) walk(node.left, inHole)
      walk(node.right, inHole)
    } else if (is.isParenthesizedExpression(node) || is.isAwaitExpression(node)) walk(node.expression, inHole)
    else if (is.isSpreadElement(node)) walk(node.expression, inHole)
    else if (is.isArrayLiteralExpression(node)) for (const element of node.elements) walk(element, inHole)
    else if (is.isCallExpression(node)) {
      const callee = calleeOf(node)
      const body = functions.get(callee)
      if (['percent', 'cloudName', 'errorText'].includes(callee)) return
      else if ((callee === 'join' || callee === 'filter') && is.isPropertyAccessExpression(node.expression)) walk(node.expression.expression, inHole)
      else if (body && !inHole) for (const each of returned(body)) walk(each, false)
      else if (body) {
        // what a function puts in is told at its call
        const parts = returned(body).map((each) => shown(each, true, seen, strict))
        result.texts.push(...parts.flatMap((part) => part.texts))
        if (parts.some((part) => part.holes.length)) result.holes.push(node)
      } else if (inHole || (strict && !isOwn(node))) result.holes.push(node)
    } else {
      const value = is.isIdentifier(node) ? declared(node.text, node) : undefined
      if (value) walk(value, inHole)
      else if (inHole || (strict && !isOwn(node))) result.holes.push(node)
    }
  }
  walk(expression, isHole)
  return result
}

// A notifying function hands on its own argument, checked where it's called. FireDial's own words too:
// a LimitError's message, a bar's hint() (checked at "hint:"), and why sync stopped itself (state.problem
// is one only when off, a literal of sync.ts).
function isOwn(node: Node): boolean {
  if (is.isCallExpression(node)) return calleeOf(node) === 'hint'
  if (is.isPropertyAccessExpression(node) && node.getText() === 'state.problem') return true
  if (is.isPropertyAccessExpression(node)) return node.name.text === 'message' && typeOf(node.expression) === 'LimitError'
  if (!is.isIdentifier(node)) return false
  for (let each = node.parent; !is.isSourceFile(each); each = each.parent) {
    if (!is.isFunctionDeclaration(each) && !is.isArrowFunction(each)) continue
    const at = each.parameters.findIndex((parameter) => nameOf(parameter.name) === node.text)
    if (at < 0) continue
    const name = is.isFunctionDeclaration(each) ? each.name : is.isVariableDeclaration(each.parent) ? each.parent.name : undefined
    return name !== undefined && NOTIFY[nameOf(name)] === at
  }
  return false
}

const typeOf = (node: Node): string => project.checker.typeToString(project.checker.getTypeAtLocation(node))

const isCount = (node: Node): boolean => /^(number|boolean|\d+|"[^"]*")( \| (number|boolean|\d+|"[^"]*"))*$/.test(typeOf(node))

// What notifications say, and what a finished step says.
const notices: Expression[] = []
const results: Expression[] = []
const NOTIFY: Readonly<Record<string, number>> = { notify: 0, tell: 0, setDone: 0, toast: 1, showToast: 0, toastArgs: 0, showResult: 2, capturePage: 2 }
for (const node of nodes) {
  const callee = calleeOf(node)
  const at = NOTIFY[callee]
  const argument = at === undefined ? undefined : argumentsOf(node)[at]
  // showToast(...toastArgs()) is checked at toastArgs
  if (argument && !is.isSpreadElement(argument)) notices.push(argument)
  if (callee === 'endImport') results.push(...argumentsOf(node).slice(0, 2))
  if (is.isPropertyAssignment(node) && nameOf(node.name) === 'hint' && is.isArrowFunction(node.initializer)) notices.push(...returned(node.initializer.body))
}

// Menus, buttons and questions.
for (const node of nodes) {
  if (is.isPropertyAssignment(node) && ['label', 'text', 'button', 'plus', 'minus'].includes(nameOf(node.name))) {
    for (const [, text] of shown(node.initializer, false).texts) controlTexts.add(text)
  }
  if (!is.isObjectLiteralExpression(node)) continue
  const properties = new Map<string, Expression>()
  for (const property of node.properties) {
    if (is.isPropertyAssignment(property)) properties.set(nameOf(property.name), property.initializer)
    if (is.isShorthandPropertyAssignment(property) && is.isIdentifier(property.name)) properties.set(property.name.text, property.name)
  }
  const [title, text, button] = ['title', 'text', 'button'].map((name) => properties.get(name))
  if (!title || !text || !button) continue
  const word = textOf(button)
  if (word === null) continue
  if (properties.get('plain')?.kind !== SyntaxKind.TrueKeyword) warnButtons.set(anyCloud(word), atOf(node))
  const heading = textOf(title)
  if (heading !== null && heading.split(' ')[0] !== word.split(' ')[0]) report(atOf(node), `question "${heading}" is answered by "${word}": not the same verb`)
}

for (const [word, at] of warnControls) if (!warnButtons.has(word)) report(at, `"${word}" has "!", but no question that isn't plain has that button`)
for (const [word, at] of warnButtons) if (!warnControls.has(word)) report(at, `question answered by "${word}" isn't plain, but no control "${word}" has "!"`)

// A result uses its control's verb: "Restore" -> "Backup restored", "Restore failed".
const verbs = new Set([...controlTexts].map((text) => (text.split(' ')[0] ?? '').toLowerCase()))
const past = new Set(
  [...verbs].flatMap((verb) => [
    verb.endsWith('e') ? `${verb}d` : `${verb}ed`,
    `${verb}${verb.at(-1) ?? ''}ed`,
    ...(verb.endsWith('y') ? [`${verb.slice(0, -1)}ied`] : [])
  ])
)

function checkVerb(node: Node, text: string): void {
  const done = /^(?:(?:\{\}|Backup|Site access|Not) )*([a-z]+ed)\b/i.exec(text)?.[1]?.toLowerCase()
  if (done !== undefined && done !== 'failed' && !past.has(done)) report(atOf(node), `"${text}": no control says "${done.replace(/e?d$/, '')}"`)
  const failed = /^([A-Z][a-z]+) failed$/.exec(text)?.[1]
  if (failed !== undefined && !verbs.has(failed.toLowerCase())) report(atOf(node), `"${text}": no control says "${failed}"`)
}

for (const notice of notices) {
  const { texts, holes } = shown(notice, false, new Set(), true)
  for (const [node, text] of texts) {
    if (/…|\.\.\.|\bloading\b/i.test(text)) report(atOf(node), `notification says it's still at it: "${text}"`)
    checkVerb(node, text)
  }
  for (const hole of holes) if (!isCount(hole)) report(atOf(hole), `notification puts in "${hole.getText()}", which isn't a count: no names of the user's`)
}
for (const result of results) for (const [node, text] of shown(result, false).texts) checkVerb(node, text)

// The user's own words in a sentence go through userText(): told by their type (a label's, a name's,
// a URL's brand) or by where they come from (.title, .url, what's typed).
function isUsers(node: Node): boolean {
  if (textOf(node) !== null) return false // a template is judged itself
  if (is.isParenthesizedExpression(node) || is.isSpreadElement(node)) return isUsers(node.expression)
  if (is.isConditionalExpression(node)) return isUsers(node.whenTrue) || isUsers(node.whenFalse)
  if (is.isBinaryExpression(node)) return isUsers(node.right) || (node.operatorToken.kind !== SyntaxKind.AmpersandAmpersandToken && isUsers(node.left))
  if (is.isCallExpression(node)) {
    const [each] = argumentsOf(node)
    if (calleeOf(node) === 'map' && each && is.isArrowFunction(each)) return returned(each.body).some(isUsers)
    if (calleeOf(node) === 'join' && is.isPropertyAccessExpression(node.expression)) return isUsers(node.expression.expression)
  }
  if (isCount(node)) return false
  if (/\b(Label|LabelName|SparkUrl)\b/.test(typeOf(node))) return true
  if (is.isPropertyAccessExpression(node)) {
    const name = node.name.text
    return /^(title|url|terms|word)$/.test(name) || (name === 'value' && /^HTML(Input|TextArea)Element$/.test(typeOf(node.expression)))
  }
  const value = is.isIdentifier(node) ? declared(node.text, node) : undefined
  return value !== undefined && isUsers(value)
}

// The parts a sentence is put together from: a template, a "+", a list, an element's children.
function partsOf(node: Node): readonly Node[] {
  if (is.isTemplateExpression(node)) return [node.head, ...[...node.templateSpans].flatMap((span) => [span.expression, span.literal])]
  if (is.isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.PlusToken) return [node.left, node.right]
  if (is.isArrayLiteralExpression(node)) return [...node.elements]
  if (calleeOf(node) === 'el') return argumentsOf(node).slice(2)
  return ['replaceChildren', 'append', 'prepend'].includes(calleeOf(node)) ? argumentsOf(node) : []
}
const literalOf = (node: Node): string => {
  if (is.isTemplateHead(node) || is.isTemplateMiddle(node) || is.isTemplateTail(node)) return node.text
  if (is.isConditionalExpression(node)) return `${literalOf(node.whenTrue)} ${literalOf(node.whenFalse)}`
  return textOf(node) ?? ''
}

// search.ts's nameOf makes the name of a view out of the search: user's text through and through.
const isName = (node: Node): boolean => {
  for (let each = node; !is.isSourceFile(each); each = each.parent)
    if (is.isFunctionDeclaration(each)) return each.name?.text === 'nameOf' && each.getSourceFile().fileName.endsWith('src/search.ts')
  return false
}

for (const node of nodes) {
  const parts = partsOf(node)
  const words = parts.map(literalOf).join('')
  if (!/\p{L}{2}/u.test(words) || !/\s/.test(words) || isHidden(node) || calleeOf(node.parent) === 'Error' || isName(node)) continue
  for (const part of parts) {
    if (!is.isTemplateHead(part) && !is.isTemplateMiddle(part) && !is.isTemplateTail(part) && isUsers(part))
      report(atOf(part), `the user's "${part.getText()}" in a sentence of FireDial's: put it in with userText()`)
  }
}

// One step, one verb from its progress to its end: "Restoring", "Backup restored", "Restore failed".
for (const body of functions.values()) {
  const stems = new Map<string, Node>()
  const visit = (node: Node): undefined => {
    const callee = calleeOf(node)
    const [first] = argumentsOf(node)
    const text = first && (callee === 'openWork' || callee === 'endImport') ? textOf(first) : null
    const verb = text === null ? null : /^(\w+?)ing$|(\w+?)(?:ed)?(?: failed)?$/.exec(text)
    const stem = (verb?.[1] ?? verb?.[2])?.replace(/e$/, '').toLowerCase()
    if (stem !== undefined && first) stems.set(stem, first)
    node.forEachChild(visit)
  }
  visit(body)
  const [one, other] = [...stems]
  if (one && other) report(atOf(other[1]), `one step, two verbs: "${one[1].getText()}" and "${other[1].getText()}"`)
}

for (const node of nodes) {
  const text = textOf(node)
  if (nounOf(node) !== null && is.isTemplateSpan(node.parent)) continue // read with its template
  if (text !== null && !isHidden(node) && isSaid(node, text)) checkWords(atOf(node), text)
}

api.close()
for (const problem of problems) console.error(problem)
process.exitCode = problems.size ? 1 : 0
