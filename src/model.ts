// The data FireDial works on: branded types, limits and the checks that make them.
//
// Nothing here that mutation tests change runs when the file is loaded: schemas are made by
// functions, when they're used. A change in code that runs on load would need every test, not
// just those that cover it. What runs on load has nothing to change: numbers, `as const` lists,
// brands without checks of their own.

import * as z from 'zod/mini'

export const LIMITS = {
  views: 10_000,
  sparks: 100_000,
  labels: 100_000,
  undo: 10_000,
  url: 4_000,
  label: 400,
  backupBytes: 1024 ** 3,
  imageBytes: 20 * 1024 ** 2, // an image file or one from a link, before it's scaled down
  labelsPerSpark: 50
} as const

const THEMES = ['light', 'dark', 'system'] as const
const COLORS = ['firedial', 'rose', 'berry', 'violet', 'ocean', 'teal', 'forest', 'custom'] as const
const LAYOUTS = ['wide', 'tiles', 'square', 'list', 'rows'] as const
const LABEL_COLORS = ['monochrome', 'solid', 'colorful'] as const
export const MIN_COLUMNS = 3
export const MAX_COLUMNS = 8
const DENSITY_STEPS = 5
export const MIN_COLUMN_WIDTH = 220 // px: the sidebar, with room around Views and Labels in the switch
export const MAX_COLUMN_WIDTH = 400 // px

type Theme = (typeof THEMES)[number]
type Color = (typeof COLORS)[number]
type Layout = (typeof LAYOUTS)[number]
type LabelColor = (typeof LABEL_COLORS)[number]

const Id = z.int().check(z.nonnegative())
export const SparkId = Id.brand<'SparkId'>()
export const ViewId = Id.brand<'ViewId'>()
export const ThumbId = z.string().check(z.minLength(1)).brand<'ThumbId'>()
export const Label = z.string().check(z.maxLength(LIMITS.label)).brand<'Label'>()
export const SparkUrl = z.string().check(z.minLength(1), z.maxLength(LIMITS.url)).brand<'SparkUrl'>()

export type SparkId = z.infer<typeof SparkId>
export type ViewId = z.infer<typeof ViewId>
export type ThumbId = z.infer<typeof ThumbId>
export type Label = z.infer<typeof Label>
export type SparkUrl = z.infer<typeof SparkUrl>

// Text from outside: a number counts, anything else is empty.
export function textSchema() {
  return z.catch(
    z.union([
      z.string(),
      z.pipe(
        z.number(),
        z.transform((value: number) => String(value))
      )
    ]),
    ''
  )
}

// The text's first characters, at most that many: one of two halves, as an emoji is, goes as a whole.
export function cut(text: string, length: number): string {
  return text.length > length ? text.slice(0, length).replace(/[\ud800-\udbff]$/, '') : text
}

export function toLabel(text: string): Label {
  return Label.parse(cut(text.trim(), LIMITS.label))
}

export function labelTextSchema() {
  return z.pipe(textSchema(), z.transform(toLabel))
}

// A label as people write it: free text, spaces and capitals stay. Case doesn't tell two labels
// apart. Once a spark carries it, a view is called by it, a filter names it or it's made in the sidebar,
// a label is there until it's deleted.
export const LabelName = z.string().brand<'LabelName'>()
export type LabelName = z.infer<typeof LabelName>

function tidy(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}
const keys = new Map<string, string>()
export function labelKey(name: string): string {
  const known = keys.get(name)
  if (known !== undefined) return known
  const key = tidy(name).toLocaleLowerCase()
  if (keys.size > 2 * LIMITS.labels) keys.clear() // typed texts too; room for every label, or each key is made again
  keys.set(name, key)
  return key
}
export function sameLabel(a: string, b: string): boolean {
  return a === b || labelKey(a) === labelKey(b)
}

// What's wrong with a name as typed, in words for the user; null when it's fine.
export function labelProblem(text: string): string | null {
  const name = tidy(text)
  if (!name) return 'Add a name'
  if (name.length > LIMITS.label) return `Names can't be over ${LIMITS.label} characters`
  return null
}

// The name typed, or an error that says what's wrong with it.
export function nameTyped(text: string): LabelName {
  const problem = labelProblem(text)
  if (problem !== null) throw new LimitError(problem)
  return LabelName.parse(tidy(text))
}

export function toLabelName(text: string): LabelName | null {
  return labelProblem(text) ? null : LabelName.parse(tidy(text))
}

// Each label once, as first written.
export function onceEach<Name extends string>(names: readonly Name[]): Name[] {
  const byKey = new Map<string, Name>()
  for (const name of names) {
    const key = labelKey(name)
    if (!byKey.has(key)) byKey.set(key, name)
  }
  return [...byKey.values()]
}

// The valid labels, each once.
export function validLabels(items: readonly unknown[]): LabelName[] {
  return onceEach(items.flatMap((item) => (typeof item === 'string' ? (toLabelName(item) ?? []) : [])))
}

// Those a spark holds: at most as many as fit.
export function toLabelNames(items: readonly unknown[]): LabelName[] {
  return validLabels(items).slice(0, LIMITS.labelsPerSpark)
}

export function labelListSchema() {
  return z.pipe(
    z.array(z.unknown()),
    z.transform((items: unknown[]) => validLabels(items))
  )
}

const SORTS = ['manual', 'name', 'address', 'date'] as const
const KINDS = ['all', 'normal'] as const
// Views FireDial once came with: the sidebar lists their sparks without a view now (lists.ts).
// Unlabeled was Unsorted before; Organize was never released.
const GONE_KINDS = ['unsorted', 'unlabeled', 'offline', 'organize'] as const
export type Sort = (typeof SORTS)[number]
const VIEW_SORTS = ['manual', 'name', 'date'] as const // as the sparks' sorts: a view has no URL
export type ViewSort = (typeof VIEW_SORTS)[number]
const LABEL_SORTS = ['name', 'address', 'date'] as const // labels have no order of their own
export type LabelSort = (typeof LABEL_SORTS)[number]
type Kind = (typeof KINDS)[number]

function sparkLabelsSchema() {
  return z.catch(
    z.pipe(
      z.array(z.unknown()),
      z.transform((items: unknown[]) => toLabelNames(items))
    ),
    []
  )
}

// What a filter searches for, each once: any text, found as the search finds it.
export function toTexts(words: readonly string[]): string[] {
  return onceEach(words.map((text) => cut(tidy(text), LIMITS.label)).filter(Boolean))
}

// all: the base. With it a spark needs every included label and all texts, without it any one of
// them. A filter names as many labels as it likes. order: its chips as they show, by their keys; empty
// while that's how the lists have them, the labels before the texts. strict: the filter is all there is.
// One from before that had the view's own label left out, though the sparks with it always showed:
// withOwnLabel puts it in. It can't where several are needed at once: those views stay so until they're edited.
export interface Filter {
  all: boolean
  include: LabelName[]
  exclude: LabelName[]
  words: string[]
  order: string[]
  strict?: true
}

export function chipKey(kind: 'label' | 'text', name: string): string {
  return `${kind} ${labelKey(name)}`
}

// Every chip of the filter, once, as the lists have them.
function chipsIn({ include, exclude, words }: Filter): Set<string> {
  return new Set([...[...include, ...exclude].map((label) => chipKey('label', label)), ...words.map((text) => chipKey('text', text))])
}

// The same in the order they show. Those the filter's order doesn't name go last.
export function chipOrder(rule: Filter): string[] {
  const keys = chipsIn(rule)
  return [...new Set([...rule.order.filter((key) => keys.has(key)), ...keys])]
}

// The order names the filter's chips and nothing else. One that only repeats the lists is none, or two
// browsers with the same filter would keep telling each other.
function withOrder(rule: Filter): Filter {
  const order = chipOrder(rule)
  const isPlain = [...chipsIn(rule)].every((key, at) => key === order[at])
  return { ...rule, order: isPlain ? [] : order }
}

function filterSchema() {
  const words = z.pipe(
    z.array(z.unknown()),
    z.transform((items: unknown[]) => toTexts(items.filter((item) => typeof item === 'string')))
  )
  return z.pipe(
    z.object({
      all: z.catch(z.boolean(), false),
      include: z.catch(labelListSchema(), []),
      exclude: z.catch(labelListSchema(), []),
      words: z.catch(words, []),
      order: z.catch(listOf(z.string()), []), // none in a filter from before it was kept
      strict: z.catch(z.optional(z.boolean()), false)
    }),
    z.transform(({ strict, ...rule }): Filter => withOrder(strict ? { ...rule, strict } : rule))
  )
}
function noFilter(): Filter {
  return { all: false, include: [], exclude: [], words: [], order: [] }
}

export function viewSchema() {
  return z.object({
    id: ViewId,
    // a view of a kind that's gone isn't one any more: lists leave it out
    kind: z.pipe(z.optional(z.unknown()).check(z.refine((kind) => !GONE_KINDS.some((gone) => gone === kind))), z.catch(z.enum(KINDS), 'normal')),
    title: z.pipe(
      textSchema(),
      z.transform((text: string) => toLabelName(text) ?? LabelName.parse('View'))
    ),
    sort: z.catch(z.enum(SORTS), 'name'),
    order: z.catch(z.array(SparkId), []), // the view's own order, kept while it's sorted otherwise
    rule: z.catch(filterSchema(), noFilter())
  })
}
export type View = z.infer<ReturnType<typeof viewSchema>>

export function sparkSchema() {
  return z.object({
    id: SparkId,
    title: labelTextSchema(),
    url: z.pipe(
      z.pipe(
        textSchema(),
        z.transform((url: string) => url.trim())
      ),
      SparkUrl
    ),
    thumb: z.catch(z.nullable(ThumbId), null),
    labels: sparkLabelsSchema()
  })
}

export type Spark = z.infer<ReturnType<typeof sparkSchema>>

export interface Prefs {
  columns: number
  density: number
  groupWidth: number // px
  theme: Theme
  color: Color
  customColor: string // #rrggbb, kept while another color is chosen
  showTitle: boolean
  showIcons: boolean // sparks show their site's icon, not their preview
  showCounts: boolean
  layout: Layout
  showLabels: boolean // chips on the sparks
  showAll: boolean // All in the sidebar
  showDuplicates: boolean // these four as well
  showEmpty: boolean
  showOffline: boolean
  showUnlabeled: boolean
  viewSort: ViewSort // of the views in the sidebar
  labelListSort: ViewSort // of the labels in the sidebar
  labelSort: LabelSort // of the sparks in every label
  labelColor: LabelColor
  mergeDuplicates: boolean // sparks with the same address become one
}

// views in the sidebar's own order; sparks in All's own order. labels: all of them in the order they
// were added, those no spark has too; one that came with sync may still be missing. arranged: the
// labels put in order by hand, the others go behind them.
export interface Doc {
  views: View[]
  sparks: Spark[]
  labels: LabelName[]
  arranged: LabelName[]
  prefs: Prefs
  nextViewId: number // ids are never reused: undo may bring back any of them
  nextSparkId: number
}

// A new copy each time.
export function defaultPrefs(): Prefs {
  return {
    columns: 5,
    density: 3,
    groupWidth: 236,
    theme: 'system',
    color: 'firedial',
    customColor: '#3f3f46',
    showTitle: true,
    showIcons: false,
    showCounts: true,
    layout: 'wide',
    showLabels: true,
    showAll: true,
    showDuplicates: true,
    showEmpty: true,
    showOffline: true,
    showUnlabeled: true,
    viewSort: 'manual',
    labelListSort: 'name',
    labelSort: 'name',
    labelColor: 'monochrome',
    mergeDuplicates: true
  }
}

export function accentOf(prefs: Prefs): string {
  if (prefs.color === 'custom') return prefs.customColor
  // The same colors as data-color in newtab.css: the background script has no stylesheet.
  const values: Readonly<Record<Exclude<Color, 'custom'>, string>> = {
    firedial: '#c2410c',
    rose: '#be123c',
    berry: '#a3307a',
    violet: '#6d28d9',
    ocean: '#1d4ed8',
    teal: '#0f766e',
    forest: '#166534'
  }
  return values[prefs.color]
}

// A change that would go over a limit. The message is shown to the user.
export class LimitError extends Error {}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

// What a progress bar says: "Syncing 42%", rounded down so 100% means done. Without a total yet,
// just what is going on.
export function percent(doing: string, done: number, total: number): string {
  return total ? `${doing} ${Math.floor((done / total) * 100)}%` : doing
}

export function isSparkId(value: unknown): value is SparkId {
  return SparkId.safeParse(value).success
}
export function isViewId(value: unknown): value is ViewId {
  return ViewId.safeParse(value).success
}
export function isThumbId(value: unknown): value is ThumbId {
  return ThumbId.safeParse(value).success
}
export function isTheme(value: unknown): value is Theme {
  return z.enum(THEMES).safeParse(value).success
}
export function isColor(value: unknown): value is Color {
  return z.enum(COLORS).safeParse(value).success
}
export function isLayout(value: unknown): value is Layout {
  return z.enum(LAYOUTS).safeParse(value).success
}
export function isLabelColor(value: unknown): value is LabelColor {
  return z.enum(LABEL_COLORS).safeParse(value).success
}

// The items of a list that are valid; the others are left out.
export function validItems<S extends z.ZodMiniType>(schema: S, items: readonly unknown[]): z.output<S>[] {
  return items.flatMap((item) => {
    const result = schema.safeParse(item)
    return result.success ? [result.data] : []
  })
}

export function listOf<S extends z.ZodMiniType>(schema: S) {
  return z.pipe(
    z.array(z.unknown()),
    z.transform((items: unknown[]) => validItems(schema, items))
  )
}

export function toSparkUrl(text: string): SparkUrl | null {
  const result = SparkUrl.safeParse(text.trim())
  return result.success ? result.data : null
}

// Browsers don't let extensions open file:, about: and chrome: URLs, so those sparks copy their URL.
// Script and inline-document URLs (javascript:, data:, …) are never run from FireDial's page: copied too.
// Judged by the scheme the browser reads, which skips tabs, newlines and control characters in front.
// What it can't read as a URL isn't opened either.
export function isBlocked(url: string): boolean {
  const scheme = URL.parse(url)?.protocol
  return scheme === undefined || /^(file|about|chrome|javascript|vbscript|data|blob):$/.test(scheme)
}

// An address without a scheme: on the local network it gets http://, else https://.
function withScheme(address: string): string {
  return /^(\[|(localhost|\d+\.\d+\.\d+\.\d+)(?=[:/?#]|$))/i.test(address) ? `http://${address}` : `https://${address}`
}

export function normalizeUrl(url: string): string {
  const trimmed = url.trim()
  // localhost:3000 and a.example:8080 are hosts with a port, not schemes. tel:123 has no dot: a scheme.
  const hasPort = /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+):\d+([/?#]|$)/i.test(trimmed)
  return !hasPort && /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : withScheme(trimmed)
}

// #rrggbb from what someone typed: with or without the #, three or six digits.
export function toHexColor(text: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1]?.toLowerCase()
  if (!digits) return null
  return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`
}

// What the search box opens instead of searching for: an address, with or without a scheme.
export function searchUrl(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  if (/^(https?|ftp|file|about):/i.test(trimmed)) return trimmed
  // No host starts with a hyphen: -node.js is meant for a label.
  if (!/^(localhost|[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+|\[[0-9a-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(trimmed)) return null
  return withScheme(trimmed)
}

function step(fallback: number, min: number, max: number) {
  return z.catch(
    z.pipe(
      z.coerce.number(),
      z.transform((value: number) => clamp(Math.round(value) || fallback, min, max))
    ),
    fallback
  )
}

function prefsSchema() {
  const fallback = defaultPrefs()
  const oldGroupWidths = [196, 236, 296] // px: the width was once a step from 1 to 3
  // One setting once showed or hid All together with a view that's gone.
  const split = (raw: unknown): unknown => (raw !== null && typeof raw === 'object' && 'showBuiltIn' in raw ? { showAll: raw.showBuiltIn, ...raw } : raw)
  return z.pipe(
    z.transform(split),
    z.object({
      columns: step(fallback.columns, MIN_COLUMNS, MAX_COLUMNS),
      density: step(fallback.density, 1, DENSITY_STEPS),
      groupWidth: z.catch(
        z.pipe(
          z.coerce.number(),
          z.transform((value: number) =>
            clamp(Math.round(oldGroupWidths[Math.round(value) - 1] ?? value) || fallback.groupWidth, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
          )
        ),
        fallback.groupWidth
      ),
      theme: z.catch(z.enum(THEMES), fallback.theme),
      color: z.catch(
        z.pipe(
          z.transform((color: unknown) => (color === 'graphite' ? 'custom' : color)),
          z.enum(COLORS)
        ),
        fallback.color
      ), // graphite is now the custom color's default
      customColor: z.pipe(
        textSchema(),
        z.transform((text: string) => toHexColor(text) ?? fallback.customColor)
      ),
      showTitle: z.catch(z.boolean(), true),
      showIcons: z.catch(z.boolean(), false),
      showCounts: z.catch(z.boolean(), true),
      layout: z.catch(z.enum(LAYOUTS), fallback.layout),
      showLabels: z.catch(z.boolean(), fallback.showLabels),
      showAll: z.catch(z.boolean(), fallback.showAll),
      showDuplicates: z.catch(z.boolean(), fallback.showDuplicates),
      showEmpty: z.catch(z.boolean(), fallback.showEmpty),
      showOffline: z.catch(z.boolean(), fallback.showOffline),
      showUnlabeled: z.catch(z.boolean(), fallback.showUnlabeled),
      viewSort: z.catch(z.enum(VIEW_SORTS), fallback.viewSort),
      labelListSort: z.catch(z.enum(VIEW_SORTS), fallback.labelListSort),
      labelSort: z.catch(z.enum(LABEL_SORTS), fallback.labelSort),
      labelColor: z.catch(z.enum(LABEL_COLORS), fallback.labelColor),
      mergeDuplicates: z.catch(z.boolean(), false) // on for new installs; those from before it came stay as they were
    })
  )
}

// Made once for many reads: making it takes longer than reading.
export function prefsReader(): (raw: unknown) => Prefs {
  const schema = prefsSchema()
  return (raw) => {
    const result = schema.safeParse(raw)
    return result.success ? result.data : defaultPrefs()
  }
}

export function normalizePrefs(raw: unknown): Prefs {
  return prefsReader()(raw)
}

// Views: what the sidebar lists. A view shows the sparks that carry its own label (its title),
// plus those its filter picks by their labels and by texts. All shows every spark.
// Filters never look at other views, so views can't nest or loop.

export interface Item {
  id: SparkId
  title: string
  url: string
  labels: LabelName[]
}

export interface Shelf<S extends Item> {
  views: View[]
  sparks: S[] // in All's own order
  labels?: LabelName[] // in the order they were added
  arranged?: LabelName[] // in the user's own order
}

export function carries(spark: Pick<Item, 'labels'>, name: string): boolean {
  return spark.labels.some((label) => sameLabel(label, name))
}

// The text is in the title, the URL or a label, whatever the case. Any white space counts as one
// space, in both: a page's title may have two of them, or one that doesn't break.
export function mentions(spark: Omit<Item, 'id'>, text: string): boolean {
  const needle = tidy(text).toLocaleLowerCase()
  return [spark.title, spark.url, ...spark.labels].some((each) => tidy(each).toLocaleLowerCase().includes(needle))
}

export function makeView(id: ViewId, kind: Kind, title: LabelName): View {
  return { id, kind, title, sort: 'name', order: [], rule: kind === 'all' ? { ...noFilter(), all: true } : ownFilter(title) }
}

// What a new view asks for: its own label.
function ownFilter(title: LabelName): Filter {
  return { ...noFilter(), include: [title], strict: true }
}

// A new view with a filter to start with. Any of it: its own label is one more. Where all of it is
// needed one more would leave nothing.
export function filterFor(title: LabelName, rule: Filter): Filter {
  const include = onceEach(rule.all ? rule.include : [title, ...rule.include])
  return withOrder({ ...rule, include, exclude: without(rule.exclude, include), strict: true })
}

// A filter from before strict says now what it did: the view's own label is one of those it asks for.
export function withOwnLabel(view: View): Filter {
  const { rule, title } = view
  const count = rule.include.length + rule.words.length
  if (view.kind !== 'normal' || rule.strict || (rule.all && count > 1)) return rule
  if (rule.all && !count) return { ...rule, strict: true } // every spark: its own are among them
  const isIn = isOneOf(rule.include, title)
  const include = isIn ? rule.include : [title, ...rule.include]
  const order = rule.order.length && !isIn ? [chipKey('label', title), ...rule.order] : rule.order
  return withOrder({ ...rule, all: false, include, exclude: without(rule.exclude, include), order, strict: true })
}

// Own sparks always show, unless the filter is strict. Base All: the sparks with every included label and
// all texts, so all of them when there are none; base None: those with any of them. An excluded
// label takes a spark out.
function inNormal(spark: Omit<Item, 'id'>, view: View): boolean {
  if (!view.rule.strict && carries(spark, view.title)) return true
  return asks(view.rule, spark)
}

function asks({ all, include, exclude, words }: Filter, spark: Omit<Item, 'id'>): boolean {
  const has = (name: LabelName): boolean => carries(spark, name)
  const says = (text: string): boolean => mentions(spark, text)
  return (all ? include.every(has) && words.every(says) : include.some(has) || words.some(says)) && !exclude.some(has)
}

export function shows(view: View, spark: Item): boolean {
  return view.kind === 'all' || inNormal(spark, view)
}

// The sparks a view shows, in All's order.
export function membersOf<S extends Item>(shelf: Shelf<S>, view: View): S[] {
  return shelf.sparks.filter((spark) => shows(view, spark))
}

// A to Z, whatever the case: a comparer for sort, made once per sort, since making one is slow.
export function labelOrder(): (a: string, b: string) => number {
  return new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare
}

// What an address sorts by: no scheme, no www.
function addressKey(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/*/i, '').replace(/^www\./i, '')
}

// A spark without a title shows its address instead, and sorts by it too.
export function shownName(spark: Item): string {
  return spark.title || addressKey(spark.url)
}

// The sparks a view shows, in its order: its own one, or its sort with the newest first by date.
export function arrange<S extends Item>(shelf: Shelf<S>, view: View): S[] {
  const members = membersOf(shelf, view)
  const byId = (a: S, b: S): number => a.id - b.id
  const order = labelOrder()
  switch (view.sort) {
    case 'name':
      return members.sort((a, b) => order(shownName(a), shownName(b)) || byId(a, b))
    case 'address':
      return members.sort((a, b) => order(addressKey(a.url), addressKey(b.url)) || byId(a, b))
    case 'date':
      return members.sort((a, b) => byId(b, a))
    case 'manual':
      break
  }
  const rank = new Map(view.order.map((id, index) => [id, index]))
  return members.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
}

// Each view's own order holds exactly what it shows: what left drops out, what's new goes to the
// end, in All's order. All's own order is the order of the sparks.
export function normalizeOrders<S extends Item>(shelf: Shelf<S>): void {
  const ids = new Set(shelf.sparks.map((spark) => spark.id))
  for (const view of shelf.views) {
    if (view.kind === 'all') {
      view.order = [...ids]
      continue
    }
    const members = new Set(membersOf(shelf, view).map((spark) => spark.id))
    const kept = view.order.filter((id) => members.delete(id))
    view.order = [...kept, ...shelf.sparks.filter((spark) => members.has(spark.id)).map((spark) => spark.id)]
  }
}

// Dragging in a sorted view: its order starts from what's shown, then it keeps its own order.
function toManual<S extends Item>(shelf: Shelf<S>, view: View): void {
  if (view.sort === 'manual') return
  view.order = arrange(shelf, view).map((spark) => spark.id)
  view.sort = 'manual'
}

// Puts the sparks before or after the target in the view's own order, in their order there;
// without a target, at the end. In All this is the order of the sparks themselves.
export function moveInView<S extends Item>(shelf: Shelf<S>, view: View, ids: readonly SparkId[], target: SparkId | null, after: boolean): void {
  toManual(shelf, view)
  const moving = new Set(ids)
  if (target !== null && moving.has(target)) return
  const rest = view.order.filter((id) => !moving.has(id))
  const at = target === null ? rest.length : rest.indexOf(target) + (after ? 1 : 0)
  if (target !== null && at < (after ? 1 : 0)) return
  rest.splice(at, 0, ...view.order.filter((id) => moving.has(id)))
  view.order = rest
  if (view.kind === 'all') {
    const byId = new Map(shelf.sparks.map((spark) => [spark.id, spark]))
    shelf.sparks = rest.flatMap((id) => byId.get(id) ?? [])
  }
}

// Sets each spark's labels to what change makes of them; the number of sparks that changed.
function relabel(sparks: readonly Item[], change: (labels: LabelName[]) => LabelName[]): number {
  const next = sparks.map((spark) => onceEach(change(spark.labels)))
  if (next.some((labels) => labels.length > LIMITS.labelsPerSpark)) throw new LimitError(`A spark has at most ${LIMITS.labelsPerSpark} labels`)
  let changed = 0
  sparks.forEach((spark, index) => {
    const labels = next[index] ?? spark.labels
    if (labels.length === spark.labels.length && labels.every((label, at) => label === spark.labels[at])) return
    spark.labels = labels
    changed += 1
  })
  return changed
}

export function addLabels(sparks: readonly Item[], names: readonly LabelName[]): number {
  return relabel(sparks, (labels) => [...labels, ...names])
}

export function removeLabels(sparks: readonly Item[], names: readonly string[]): number {
  const isGone = amongLabels(names)
  return relabel(sparks, (labels) => labels.filter((label) => !isGone(label)))
}

// Adding to a view gives its own label, and a view that didn't ask for it does now. All has none:
// nothing changes.
export function addTo(sparks: readonly Item[], view: View): number {
  if (view.kind !== 'normal') return 0
  const changed = addLabels(sparks, [view.title])
  if (sparks.length) askForOwn(view)
  return changed
}

// The view's own label is one of its chips again. Where all of several are needed one more would take
// sparks out: it's only not left out any more then.
function askForOwn(view: View): void {
  if (!view.rule.strict || isOneOf(view.rule.include, view.title)) return
  if (isAnyOf(view.rule)) view.rule = { ...view.rule, all: false }
  includeLabels(view, [view.title])
}

// Takes the view's own label away; the sparks its filter still shows stay, and are counted.
export function removeFrom(view: View, sparks: readonly Item[]): { changed: number; stillShown: number } {
  if (view.kind !== 'normal') return { changed: 0, stillShown: sparks.length }
  const changed = removeLabels(sparks, [view.title])
  return { changed, stillShown: sparks.filter((spark) => shows(view, spark)).length }
}

export function normalViews(views: readonly View[]): View[] {
  return views.filter((view) => view.kind === 'normal')
}

export function viewTitled(views: readonly View[], title: string): View | undefined {
  return normalViews(views).find((view) => sameLabel(view.title, title))
}

// The user's own views that show the spark and have this label of it as their title or in their
// filter's included labels: where the label puts the spark.
export function viewsOfLabel(views: readonly View[], spark: Omit<Item, 'id'>, label: LabelName): View[] {
  const asked = ({ title, rule }: View): LabelName[] => (rule.strict ? rule.include : [title, ...rule.include])
  return normalViews(views).filter((view) => inNormal(spark, view) && isOneOf(asked(view), label))
}

// Every label, each once, alphabetically: on sparks, in a filter, or kept without a spark. What a filter
// can pick. A view's title alone is none: its label may have been deleted.
export function knownLabels(shelf: Shelf<Item>): LabelName[] {
  return onceEach([...labelsOfViews(shelf), ...(shelf.labels ?? []), ...shelf.sparks.flatMap((spark) => spark.labels)]).sort(labelOrder())
}

function labelsOfViews({ views }: Shelf<Item>): LabelName[] {
  return normalViews(views).flatMap(({ title, rule }) => [...(rule.strict ? [] : [title]), ...rule.include, ...rule.exclude])
}

// Every label, the oldest first. Those not listed yet are as old as the first spark that has them.
function labelsByAge(shelf: Shelf<Item>): LabelName[] {
  const oldest = new Map<string, { name: LabelName; id: SparkId }>()
  for (const { id, labels } of shelf.sparks) {
    for (const name of labels) {
      const known = oldest.get(labelKey(name))
      if (!known || id < known.id) oldest.set(labelKey(name), { name, id })
    }
  }
  const worn = [...oldest.values()].sort((a, b) => a.id - b.id).map(({ name }) => name)
  return onceEach([...(shelf.labels ?? []), ...worn, ...labelsOfViews(shelf)])
}

// The labels as the sidebar lists them, sorted as views are. names: all of them, A to Z.
export function arrangeLabels(shelf: Shelf<Item>, sort: ViewSort, names: readonly LabelName[] = knownLabels(shelf)): LabelName[] {
  if (sort === 'name') return [...names]
  const byAge = labelsByAge(shelf)
  const order = sort === 'date' ? byAge.reverse() : onceEach([...(shelf.arranged ?? []), ...byAge])
  const place = new Map(order.map((name, index) => [labelKey(name), index]))
  return [...names].sort((a, b) => (place.get(labelKey(a)) ?? 0) - (place.get(labelKey(b)) ?? 0))
}

// Moves labels before or after another one in the sidebar, as moveViews does with views.
export function moveLabels(doc: Doc, names: readonly LabelName[], target: LabelName, after: boolean): void {
  const all = arrangeLabels(doc, doc.prefs.labelListSort)
  doc.prefs.labelListSort = 'manual'
  const moving = new Set(names.map(labelKey))
  doc.arranged = moved(
    all,
    (name) => moving.has(labelKey(name)),
    (name) => sameLabel(name, target),
    after
  )
}

// Those moving go together, and in their order, before or after the target, unless it's one of them.
function moved<T>(all: readonly T[], isMoving: (item: T) => boolean, isTarget: (item: T) => boolean, after: boolean): T[] {
  const rest = all.filter((item) => !isMoving(item))
  const at = rest.findIndex(isTarget)
  return at < 0 ? [...all] : rest.toSpliced(after ? at + 1 : at, 0, ...all.filter(isMoving))
}

function isOneOf(names: readonly string[], name: string): boolean {
  return names.some((each) => sameLabel(each, name))
}

// isOneOf for many names against a long list: the list is gone through once, not for every name.
function amongLabels(names: readonly string[]): (name: string) => boolean {
  const keys = new Set(names.map(labelKey))
  return (name) => keys.has(labelKey(name))
}

function without(names: readonly LabelName[], gone: readonly string[]): LabelName[] {
  const isGone = amongLabels(gone)
  return names.filter((name) => !isGone(name))
}

function setLabels(shelf: Shelf<Item>, labels: LabelName[]): void {
  if (shelf.labels) shelf.labels = onceEach(labels)
}

// With one thing to match, all of it and any of it are the same.
const isAnyOf = ({ all, include, words }: Filter): boolean => !all || include.length + words.length === 1

const chipsAs = ({ all, include, exclude, words }: Filter): string =>
  JSON.stringify([all, ...[include, exclude, words].map((each) => each.map(labelKey).sort())])
export const isSameFilter = (a: Filter, b: Filter): boolean => chipsAs(a) === chipsAs(b)

// One filter that shows what these views show, with the chips of all. A label isn't left out any more
// when another view asks for it or shows a spark with it. dropped: how many of those one would miss, as
// not all sparks with them were shown before. One filter can't say "this and that, or something else":
// views that need all of several aren't merged.
function joinFilters(views: readonly View[], shown: readonly Item[]): { rule: Filter; dropped: number } {
  const [first] = views
  if (first?.rule.strict && views.every(({ rule }) => rule.strict && isSameFilter(rule, first.rule))) return { rule: first.rule, dropped: 0 }
  const whole = views.find(({ rule }) => rule.all && !chipsIn(rule).size) // every spark, those of the others too
  if (whole) return { rule: whole.rule, dropped: 0 }
  if (!views.every(({ rule }) => isAnyOf(rule))) throw new LimitError("Views with Match all can't be merged")
  const include = onceEach(views.flatMap(({ rule }) => rule.include))
  const left = onceEach(views.flatMap(({ rule }) => rule.exclude))
  const exclude = without(left, include).filter((label) => !shown.some((spark) => carries(spark, label)))
  const isAllShown = (label: LabelName): boolean => views.some(({ rule }) => !rule.exclude.length && isOneOf(rule.include, label))
  const dropped = without(left, exclude).filter((label) => !isAllShown(label)).length
  const words = toTexts(views.flatMap(({ rule }) => rule.words))
  const order = views.some(({ rule }) => rule.order.length) ? views.flatMap(({ rule }) => chipOrder(rule)) : []
  return { rule: withOrder({ all: false, include, exclude, words, order, strict: true }), dropped }
}

// The first of the views shows what all of them do, the others go. The labels stay as they are. How many
// labels are no longer left out.
export function joinViews<S extends Item>(shelf: Shelf<S>, views: readonly View[]): number {
  const [first, ...others] = views
  if (!first || !others.length) return 0
  const { rule, dropped } = joinFilters(views, [...new Set(views.flatMap((view) => membersOf(shelf, view)))])
  first.rule = rule
  shelf.views = shelf.views.filter((view) => !others.includes(view))
  return dropped
}

// Labels become one, called to: on every spark and in every filter. The views stay, and keep their
// names. What a filter includes then it no longer excludes: both at once would show nothing.
export function joinLabels<S extends Item>(shelf: Shelf<S>, from: readonly string[], to: LabelName): void {
  const all = [...from, to] // to as well: spelled one way from now on
  const [isRenamed, isFrom] = [amongLabels(all), amongLabels(from)]
  const rename = (names: readonly LabelName[]): LabelName[] => onceEach(names.map((name) => (isRenamed(name) ? to : name)))
  const [old, renamed] = [new Set(all.map((name) => chipKey('label', name))), chipKey('label', to)]
  const others = from.filter((name) => !sameLabel(name, to))
  // one there already stays in its place, also where it was never put in order
  const isThere = isOneOf(shelf.labels ?? [], to)
  const inPlace = (names: readonly LabelName[]): LabelName[] => rename(isThere ? without(names, others) : names)
  relabel(shelf.sparks, rename)
  setLabels(shelf, inPlace(shelf.labels ?? []))
  if (shelf.arranged) shelf.arranged = inPlace(shelf.arranged)
  for (const view of normalViews(shelf.views)) {
    const [include, exclude] = [rename(view.rule.include), rename(view.rule.exclude)]
    const order = view.rule.order.map((key) => (old.has(key) ? renamed : key))
    const rule = isFrom(view.title) ? asIs(view.rule) : view.rule
    view.rule = withOrder({ ...rule, include, exclude: isOneOf(include, to) ? without(exclude, [to]) : exclude, order })
  }
}

// Its chips are all there is: the view's own label is gone.
const asIs = (rule: Filter): Filter => ({ ...rule, strict: true })

// A label gets a new name, and so do the views called after it; where that name is in use, the two
// labels become one, spelled as that one is. The name it has then.
export function renameLabel<S extends Item>(shelf: Shelf<S>, from: string, text: string): LabelName {
  const typed = nameTyped(text)
  const to = knownLabels(shelf).find((name) => sameLabel(name, typed) && !sameLabel(name, from)) ?? typed
  for (const view of normalViews(shelf.views)) if (sameLabel(view.title, from)) view.title = to
  joinLabels(shelf, [from], to)
  return to
}

// The labels go, from every spark and filter; the sparks and the views stay. A view that asked for
// nothing but them asks for nothing now: with Match all it would show everything.
export function deleteLabels<S extends Item>(shelf: Shelf<S>, names: readonly string[]): void {
  removeLabels(shelf.sparks, names)
  setLabels(shelf, without(shelf.labels ?? [], names))
  if (shelf.arranged) shelf.arranged = without(shelf.arranged, names)
  const isGone = amongLabels(names)
  const left = (labels: readonly LabelName[]): LabelName[] => labels.filter((label) => !isGone(label))
  for (const view of normalViews(shelf.views)) {
    const rule = isGone(view.title) ? asIs(view.rule) : view.rule
    const include = left(rule.include)
    const isEmpty = rule.include.length > 0 && include.length + rule.words.length === 0
    view.rule = withOrder({ ...rule, all: rule.all && !isEmpty, include, exclude: left(rule.exclude) })
  }
}

// The labels of one doc once another has its sparks and views, which says nothing about the list: those no
// spark or view had stay, and so do those still in use. An older FireDial sees none with a comma: they stay too.
export function labelsLeft(own: Doc, next: Doc, isOlder: boolean): LabelName[] {
  const [was, is] = [own, next].map((doc) => new Set(knownLabels({ ...doc, labels: [] }).map(labelKey)))
  const isUnseen = (name: string): boolean => isOlder && hasComma(name) && !is?.has(labelKey(name))
  const left = own.labels.filter((name) => isUnseen(name) || !was?.has(labelKey(name)) || is?.has(labelKey(name)))
  return onceEach([...left, ...labelsByAge(own).filter(isUnseen)])
}

// Keeps the labels of before that a change left without a spark: they stay until they're deleted.
export function keepLabels(shelf: Shelf<Item>, before: readonly LabelName[]): void {
  const known = new Set(knownLabels(shelf).map(labelKey))
  setLabels(shelf, [...(shelf.labels ?? []), ...before.filter((name) => !known.has(labelKey(name)))])
}

// Whatever is done, a label stays when its last spark goes, or loses it: only those in gone go. New ones
// are listed from now on.
export function keepingLabels<Result>(shelf: Shelf<Item>, gone: readonly string[], edit: () => Result): Result {
  const listed = shelf.labels
  const before = labelsByAge(shelf)
  setLabels(shelf, before)
  let result: Result
  try {
    result = edit()
  } catch (error) {
    if (listed) shelf.labels = listed // refused: nothing has changed
    throw error
  }
  setLabels(shelf, [...(shelf.labels ?? []), ...without(before, gone), ...labelsByAge(shelf)])
  // Nothing new, and the list as it was says the same: left alone, or a change of nothing would be one.
  const now = JSON.stringify(shelf.labels)
  if (listed && now === JSON.stringify(before) && now === JSON.stringify(labelsByAge({ ...shelf, labels: listed }))) shelf.labels = listed
  return result
}

// A view shows what has these labels too, so it no longer excludes them. One that starts with All
// needs every label it includes: another one would only take sparks out, so none is added there.
// The new ones show last, as they do in Edit view.
export function includeLabels(view: View, names: readonly LabelName[]): void {
  const { all, include, exclude } = view.rule
  const added = all ? [] : names
  const order = chipOrder(view.rule)
  view.rule = withOrder({ ...view.rule, include: onceEach([...include, ...added]), exclude: without(exclude, names), order })
}

// Renames a view and its label; where another label has that name, the two labels become one. While
// another view is called the same, the label stays as it is: this one asks for the new one as well.
export function renameView<S extends Item>(shelf: Shelf<S>, view: View, text: string): void {
  const typed = nameTyped(text)
  if (view.kind !== 'normal') return
  const from = view.title
  const to = knownLabels(shelf).find((name) => sameLabel(name, typed) && !sameLabel(name, from)) ?? typed
  const isShared = !sameLabel(from, to) && normalViews(shelf.views).some((other) => other !== view && sameLabel(other.title, from))
  view.title = to
  if (!isShared) {
    joinLabels(shelf, [from], to)
    return
  }
  view.rule = asIs(view.rule)
  askForOwn(view)
}

// A new normal view, at the end. Another one may be called the same.
export function newView<S extends Item>(shelf: Shelf<S>, id: ViewId, text: string): View {
  const title = nameTyped(text)
  const view = makeView(id, 'normal', knownLabels(shelf).find((name) => sameLabel(name, title)) ?? title)
  shelf.views.push(view)
  return view
}

// The view goes, its label stays. With its sparks, all it shows go too, from every view.
export function deleteView<S extends Item>(shelf: Shelf<S>, view: View, withSparks: boolean): void {
  if (view.kind !== 'normal') return
  const gone = new Set(withSparks ? membersOf(shelf, view) : [])
  shelf.views = shelf.views.filter((each) => each !== view)
  shelf.sparks = shelf.sparks.filter((spark) => !gone.has(spark))
}

// The views as the sidebar lists them: All first, then the user's own in their order, or sorted as
// sparks are, with the newest first by date.
export function arrangeViews(views: readonly View[], sort: ViewSort): View[] {
  const [all, own] = [views.filter((view) => view.kind === 'all'), normalViews(views)]
  const order = labelOrder()
  if (sort === 'name') own.sort((a, b) => order(a.title, b.title))
  if (sort === 'date') own.sort((a, b) => b.id - a.id)
  return [...all, ...own]
}

// Moves views before or after another one in the sidebar, together and in their order. In a sorted
// sidebar, as in a sorted view: the own order starts from what's shown.
export function moveViews(doc: Doc, ids: readonly ViewId[], target: ViewId, after: boolean): void {
  doc.views = arrangeViews(doc.views, doc.prefs.viewSort)
  doc.prefs.viewSort = 'manual'
  const moving = new Set(ids)
  doc.views = moved(
    doc.views,
    ({ id }) => moving.has(id),
    ({ id }) => id === target,
    after
  )
}

// An older FireDial misses its Unlabeled and Offline in what this one writes to the cloud, and gives
// them the next two ids. A new view leaves those out: a change to them there would replace it.
export const LEFT_OUT = 2

// The id of a new view, wherever it comes from.
export function allocViewId(doc: Pick<Doc, 'nextViewId'>): ViewId {
  const id = ViewId.parse(doc.nextViewId + LEFT_OUT)
  doc.nextViewId = id + 1
  return id
}

export function allocView(doc: Doc, text: string): View {
  return newView(doc, allocViewId(doc), text)
}

export function allocSpark(doc: Doc, fields: Omit<Spark, 'id' | 'labels'> & { labels?: LabelName[] }): Spark {
  const spark = { id: SparkId.parse(doc.nextSparkId), labels: [], ...fields }
  doc.nextSparkId += 1
  doc.sparks.push(spark)
  return spark
}

// "New View #3": one more than the highest number in use.
export function nextViewName(views: readonly View[]): string {
  const numbers = views
    .map((view) => /^New View #(\d+)$/.exec(view.title)?.[1])
    .map(Number)
    .filter(Number.isInteger)
  return `New View #${Math.max(0, ...numbers) + 1}`
}

// As FireDial comes: nothing in it that a backup would keep.
export function isVanilla(doc: Doc): boolean {
  const fresh = emptyDoc()
  const shape = (each: Doc): string => JSON.stringify(each.views.map(({ kind, title, sort, rule }) => ({ kind, title, sort, rule })))
  return !doc.sparks.length && !doc.labels.length && shape(doc) === shape(fresh) && JSON.stringify(normalizePrefs(doc.prefs)) === JSON.stringify(fresh.prefs)
}

// Every doc has All once, and each view once: what undo or sync bring in otherwise is put right.
// Then each view's order follows what it shows.
export function canonicalize(doc: Doc): void {
  const seen = new Set<string | ViewId>()
  doc.views = doc.views.filter((view) => {
    const key = view.kind === 'normal' ? view.id : view.kind
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (!seen.has('all')) doc.views.unshift(makeView(allocViewId(doc), 'all', LabelName.parse('All')))
  doc.labels = onceEach(doc.labels)
  doc.arranged = onceEach(doc.arranged)
  for (const view of doc.views) {
    if (view.kind === 'all') Object.assign(view, { title: LabelName.parse('All'), rule: { ...noFilter(), all: true } })
    else view.rule = withOrder(withOwnLabel(view))
  }
  normalizeOrders(doc)
}

// What a filter got later: its texts, then the order of its chips, and strict along with that.
export const FILTER_EXTRAS = ['words', 'order'] as const
type FilterExtra = (typeof FILTER_EXTRAS)[number]

// A FireDial from before one of them drops it from every view it writes. Whether what's stored
// comes from one that knows it.
export function knowsExtra(stored: unknown, extra: FilterExtra): boolean {
  const known = z.object({ rule: z.object({ [extra]: z.array(z.unknown()) }) })
  return z
    .catch(z.array(z.unknown()), [])
    .parse(stored)
    .some((view) => known.safeParse(view).success)
}

// Read without strict, a filter got the view's own label, and one that needs a single thing became one
// that asks for any: undone where it isn't so here.
function asKept({ rule, title }: View, kept: Filter): Filter {
  const { strict: _, ...read } = rule
  const include = isOneOf(kept.include, title) ? read.include : without(read.include, [title])
  const exclude = onceEach([...read.exclude, ...kept.exclude.filter((label) => sameLabel(label, title))])
  if (kept.all && (read.all || include.length + read.words.length === 1)) return { ...read, all: true, include, exclude, ...(kept.strict && { strict: true }) }
  return kept.strict ? { ...read, include, exclude, strict: true } : rule
}

// Without a view's texts its order lost the sparks only they show: those keep their places, the others
// have the new order in theirs.
export function keepPlaces(own: readonly SparkId[], read: readonly SparkId[]): SparkId[] {
  const [here, there] = [new Set(own), new Set(read)]
  const moved = read.filter((id) => here.has(id)).values()
  return [...own.map((id) => (there.has(id) ? (moved.next().value ?? id) : id)), ...read.filter((id) => !here.has(id))]
}

// It stays as it is here then.
export function keepExtra(doc: Doc, own: Doc, extra: FilterExtra): void {
  for (const view of normalViews(doc.views)) {
    const kept = normalViews(own.views).find((each) => each.id === view.id)
    if (!kept) continue
    view.rule = withOrder({ ...asKept(view, kept.rule), [extra]: [...kept.rule[extra]] })
    if (extra === 'words' && kept.rule.words.length) view.order = keepPlaces(kept.order, view.order)
  }
}

// A FireDial from before any text was a name drops labels with a comma, and calls a view called so View.
const hasComma = (name: string): boolean => name.includes(',')
const NO_NAME = LabelName.parse('View')
export const isCalledView = ({ kind, title }: View): boolean => kind === 'normal' && (hasComma(title) || sameLabel(title, NO_NAME))

// Those of own with a comma are back in their places.
function withCommas(read: readonly LabelName[], own: readonly LabelName[]): LabelName[] {
  return own.some(hasComma) ? onceEach([...own.filter((name) => hasComma(name) || read.includes(name)), ...read]) : [...read]
}

// What such a FireDial wrote gets back what it couldn't read, as own has it.
export function keepSparkCommas(doc: Doc, own: Doc): void {
  const labels = new Map(own.sparks.map((spark) => [spark.id, spark.labels]))
  for (const spark of doc.sparks) spark.labels = withCommas(spark.labels, labels.get(spark.id) ?? []).slice(0, LIMITS.labelsPerSpark)
}

// Of the views it calls View it has only the first: the others can't have been deleted there.
export function keepViewCommas(doc: Doc, own: Doc): void {
  const views = new Map(own.views.map((view) => [view.id, view]))
  for (const view of normalViews(doc.views)) {
    const kept = views.get(view.id)
    if (!kept || ![kept.title, ...kept.rule.include, ...kept.rule.exclude].some(hasComma)) continue
    if (view.title === NO_NAME) view.title = kept.title
    const [include, exclude] = [withCommas(view.rule.include, kept.rule.include), withCommas(view.rule.exclude, kept.rule.exclude)]
    view.rule = withOrder({ ...view.rule, include, exclude, order: [...kept.rule.order] })
    view.order = keepPlaces(kept.order, view.order)
  }
  const unseen = new Set(own.views.filter(isCalledView).slice(1))
  for (const [at, view] of own.views.entries()) {
    if (!unseen.has(view) || doc.views.some(({ id }) => id === view.id)) continue
    const before = own.views[at - 1]
    doc.views.splice(doc.views.findIndex(({ id }) => id === before?.id) + 1, 0, structuredClone(view))
  }
}

// Whether there's anything in it that such a FireDial can't read.
export const hasCommas = (doc: Doc): boolean => [...knownLabels(doc), ...doc.views.map(({ title }) => title)].some(hasComma)

// Duplicates: sparks whose addresses are the same, compared as Firefox stores them and nothing
// else: # and www count.
export function sameAddress(url: string): string {
  try {
    return new URL(url).href
  } catch {
    return url
  }
}

export function findByAddress<S extends Item>(sparks: readonly S[], url: string): S | undefined {
  const key = sameAddress(url)
  return sparks.find((spark) => sameAddress(spark.url) === key)
}

// The sparks that share an address with another, by address, each group in All's order.
export function duplicateGroups<S extends Item>(sparks: readonly S[]): [S, ...S[]][] {
  const byAddress = new Map<string, [S, ...S[]]>()
  for (const spark of sparks) {
    const key = sameAddress(spark.url)
    const group = byAddress.get(key)
    if (group) group.push(spark)
    else byAddress.set(key, [spark])
  }
  return [...byAddress.values()].filter((group) => group.length > 1)
}

// Each group of duplicates becomes one spark, in the place of the first: the labels of all, the
// name of the one added last (or of keep), and the sharpest preview, the newest of equally sharp
// ones. sharpness: a preview's pixels, 0 when unknown. In each view the spark takes every place
// one of them had: canonicalize then keeps the highest. The number of sparks that went.
export function mergeDuplicates(doc: Doc, sharpness: ReadonlyMap<ThumbId, number>, keep?: SparkId): number {
  let gone = 0
  for (const group of duplicateGroups(doc.sparks)) {
    const [first] = group
    const byAge = group.toSorted((a, b) => a.id - b.id)
    const kept = group.find((spark) => spark.id === keep) ?? byAge.at(-1) ?? first
    kept.labels = onceEach([kept, ...group].flatMap((spark) => spark.labels)).slice(0, LIMITS.labelsPerSpark)
    const sharp = (spark: Spark): number => (spark.thumb ? (sharpness.get(spark.thumb) ?? 0) : -1)
    kept.thumb = byAge.reduce((best, spark) => (sharp(spark) >= sharp(best) ? spark : best)).thumb
    const ids = new Set(group.map((spark) => spark.id))
    doc.sparks = doc.sparks.flatMap((spark) => (spark === first ? [kept] : ids.has(spark.id) ? [] : [spark]))
    for (const view of doc.views) view.order = view.order.map((id) => (ids.has(id) ? kept.id : id))
    gone += group.length - 1
  }
  return gone
}

// The domain of a URL, with subdomain and port, or the scheme of one without a host. Then what two
// URLs of one page have in common, and what else each has: its parameters and the part after #.
// Neither the scheme of a website nor a slash at the end makes another page.
function pageParts(url: string): { domain: string; page: string; extras: Set<string> } {
  const parsed = URL.parse(url)
  if (!parsed) return { domain: url, page: url, extras: new Set() }
  const { protocol, host, pathname, searchParams, hash } = parsed
  const site = /^https?:/.test(protocol) ? host : `${protocol}//${host}`
  const params = [...searchParams].map(([name, value]) => `${name}=${value}`)
  return { domain: host || protocol, page: `${site}${pathname.replace(/\/$/, '')}`, extras: new Set(hash ? [...params, hash] : params) }
}

// The first of these whose URL has all the parameters of the others, all being the same page.
function fullestOf<S extends Item>(sparks: readonly S[]): S | undefined {
  const parts = sparks.map((spark) => ({ spark, ...pageParts(spark.url) }))
  return parts.find((most) => parts.every(({ page, extras }) => page === most.page && extras.isSubsetOf(most.extras)))?.spark
}

// Whether merging these loses no URL.
export function isOnePage(sparks: readonly Item[]): boolean {
  return !sparks.length || fullestOf(sparks) !== undefined
}

// Sparks that look like duplicates, for the user to decide: the same title on the same domain, or the
// same page, one URL having all the parameters of the other. Groups and their sparks by name.
export function similarGroups<S extends Item>(sparks: readonly S[]): S[][] {
  const parent = new Map<S, S>()
  const top = (spark: S): S => {
    let at = spark
    for (let next = parent.get(at); next; next = parent.get(at)) at = next
    return at
  }
  const join = (a: S, b: S): void => {
    const [first, second] = [top(a), top(b)]
    if (first !== second) parent.set(second, first)
  }
  const parts = sparks.map((spark) => ({ spark, ...pageParts(spark.url) }))
  const titled = Map.groupBy(
    parts.filter(({ spark }) => spark.title.trim()),
    ({ spark, domain }) => `${domain}\n${labelKey(spark.title)}`
  )
  for (const [first, ...rest] of titled.values()) for (const { spark } of rest) if (first) join(first.spark, spark)
  for (const group of Map.groupBy(parts, ({ page }) => page).values()) {
    if (group.length < 2) continue
    const having = new Map<string, typeof group>()
    for (const part of group) {
      for (const extra of part.extras) {
        const same = having.get(extra)
        if (same) same.push(part)
        else having.set(extra, [part])
      }
    }
    for (const { spark, extras } of group) {
      // Only the URLs that share its rarest parameter can have them all: thousands of videos on one
      // page would otherwise be compared each with each, at every change.
      const others = [...extras].map((extra) => having.get(extra) ?? []).reduce((a, b) => (b.length < a.length ? b : a), group)
      for (const other of others) if (extras.isSubsetOf(other.extras)) join(spark, other.spark)
    }
  }
  const order = labelOrder()
  const byName = (a: S, b: S): number => order(shownName(a), shownName(b)) || a.id - b.id
  return [...Map.groupBy(sparks, top).values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort(byName))
    .sort(([a], [b]) => (a && b ? byName(a, b) : 0))
}

// These sparks become one, the first of them: its name and preview stay, the labels of all are on it.
// Of one page it takes the URL that has all their parameters, else its own stays. In each view, All
// too, it takes the place of the first of them there.
export function mergeSparks(doc: Doc, ids: readonly SparkId[]): void {
  const [kept, ...rest] = [...new Set(ids)].flatMap((id) => doc.sparks.find((spark) => spark.id === id) ?? [])
  if (!kept || !rest.length) return
  addLabels(
    [kept],
    rest.flatMap((spark) => spark.labels)
  )
  kept.thumb ??= rest.find((spark) => spark.thumb)?.thumb ?? null
  kept.url = fullestOf([kept, ...rest])?.url ?? kept.url
  const gone = new Set(rest.map((spark) => spark.id))
  doc.sparks = [...new Set(doc.sparks.map((spark) => (gone.has(spark.id) ? kept : spark)))]
  for (const view of doc.views) view.order = [...new Set(view.order.map((id) => (gone.has(id) ? kept.id : id)))]
}

export function checkLimits(doc: Doc): void {
  if (doc.labels.length > LIMITS.labels) throw new LimitError(`FireDial holds at most ${LIMITS.labels} labels`)
  if (doc.views.length > LIMITS.views) throw new LimitError(`FireDial holds at most ${LIMITS.views} views`)
  if (doc.sparks.length > LIMITS.sparks) throw new LimitError(`FireDial holds at most ${LIMITS.sparks} sparks`)
}

export function newThumbId(): ThumbId {
  return ThumbId.parse(crypto.randomUUID())
}

export function emptyDoc(): Doc {
  return {
    views: [makeView(ViewId.parse(0), 'all', LabelName.parse('All'))],
    sparks: [],
    labels: [],
    arranged: [],
    prefs: defaultPrefs(),
    nextViewId: 1,
    nextSparkId: 0
  }
}
