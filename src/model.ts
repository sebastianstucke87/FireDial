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
  undo: 10_000,
  url: 4_000,
  label: 400,
  backupBytes: 1024 ** 3,
  imageBytes: 20 * 1024 ** 2, // an image file or one from a link, before it's scaled down
  labelsPerSpark: 50
} as const

const THEMES = ['light', 'dark', 'system'] as const
const COLORS = ['firedial', 'rose', 'berry', 'violet', 'ocean', 'teal', 'forest', 'custom'] as const
const LAYOUTS = ['wide', 'tiles', 'square', 'list'] as const
const LABEL_COLORS = ['monochrome', 'solid', 'colorful'] as const
export const MIN_COLUMNS = 3
export const MAX_COLUMNS = 8
const DENSITY_STEPS = 5
export const MIN_GROUP_WIDTH = 180 // px
export const MAX_GROUP_WIDTH = 400 // px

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

export function toLabel(text: string): Label {
  return Label.parse(text.trim().slice(0, LIMITS.label))
}

export function labelTextSchema() {
  return z.pipe(textSchema(), z.transform(toLabel))
}

// A label as people write it: free text, spaces and capitals stay. Case doesn't tell two labels
// apart. A label exists only while a spark carries it or a view is called by it.
export const LabelName = z.string().brand<'LabelName'>()
export type LabelName = z.infer<typeof LabelName>

function tidy(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}
export function labelKey(name: string): string {
  return tidy(name).toLocaleLowerCase()
}
export function sameLabel(a: string, b: string): boolean {
  return labelKey(a) === labelKey(b)
}

// What's wrong with a label as typed, in words for the user; null when it's fine.
export function labelProblem(text: string): string | null {
  const name = tidy(text)
  if (!name) return 'A label needs a name'
  if (name.includes(',')) return 'A label has no comma'
  if (name.length > LIMITS.label) return `A label has at most ${LIMITS.label} characters`
  return null
}

export function toLabelName(text: string): LabelName | null {
  return labelProblem(text) ? null : LabelName.parse(tidy(text))
}

// Each label once, as first written.
function onceEach(names: readonly LabelName[]): LabelName[] {
  const byKey = new Map<string, LabelName>()
  for (const name of names) {
    const key = labelKey(name)
    if (!byKey.has(key)) byKey.set(key, name)
  }
  return [...byKey.values()]
}

// Several labels typed at once: a comma separates them.
export function splitLabels(text: string): LabelName[] {
  return onceEach(text.split(',').flatMap((part) => toLabelName(part) ?? []))
}

// The valid labels, each once, at most as many as a spark holds.
export function toLabelNames(items: readonly unknown[]): LabelName[] {
  return onceEach(items.flatMap((item) => (typeof item === 'string' ? (toLabelName(item) ?? []) : []))).slice(0, LIMITS.labelsPerSpark)
}

const SORTS = ['manual', 'name', 'address', 'date'] as const
const KINDS = ['all', 'unlabeled', 'offline', 'normal'] as const
export type Sort = (typeof SORTS)[number]
const VIEW_SORTS = ['manual', 'name', 'date'] as const // as the sparks' sorts: a view has no URL
export type ViewSort = (typeof VIEW_SORTS)[number]
type Kind = (typeof KINDS)[number]

function labelsSchema() {
  return z.catch(
    z.pipe(
      z.array(z.unknown()),
      z.transform((items: unknown[]) => toLabelNames(items))
    ),
    []
  )
}

// all: the base. With it a spark needs every included label, without it any one of them.
function ruleSchema() {
  return z.object({ all: z.catch(z.boolean(), false), include: labelsSchema(), exclude: labelsSchema() })
}
export type Rule = z.infer<ReturnType<typeof ruleSchema>>
function noRule(): Rule {
  return { all: false, include: [], exclude: [] }
}

export function viewSchema() {
  return z.object({
    id: ViewId,
    kind: z.catch(
      z.pipe(
        z.transform((kind: unknown) => (kind === 'unsorted' ? 'unlabeled' : kind)),
        z.enum(KINDS)
      ),
      'normal'
    ), // Unlabeled was once Unsorted
    title: z.pipe(
      textSchema(),
      z.transform((text: string) => toLabelName(text) ?? LabelName.parse('View'))
    ),
    sort: z.catch(z.enum(SORTS), 'name'),
    order: z.catch(z.array(SparkId), []), // the view's own order, kept while it's sorted otherwise
    rule: z.catch(ruleSchema(), noRule())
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
    labels: labelsSchema()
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
  showUnlabeled: boolean // Unlabeled in the sidebar
  showOffline: boolean // Offline in the sidebar, and sparks checked when opened
  viewSort: ViewSort // of the views in the sidebar
  labelColor: LabelColor
  mergeDuplicates: boolean // sparks with the same address become one
}

// views in the sidebar's own order; sparks in All's own order.
export interface Doc {
  views: View[]
  sparks: Spark[]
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
    showUnlabeled: true,
    showOffline: true,
    viewSort: 'manual',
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
export function isBlocked(url: string): boolean {
  return /^\s*(file|about|chrome|javascript|vbscript|data|blob):/i.test(url)
}

export function normalizeUrl(url: string): string {
  const trimmed = url.trim()
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
}

// #rrggbb from what someone typed: with or without the #, three or six digits.
export function toHexColor(text: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1]?.toLowerCase()
  if (!digits) return null
  return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`
}

// What the search box opens instead of searching for. A web address without a scheme gets
// https://, one on the local network http://.
export function searchUrl(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  if (/^(https?|ftp|file|about):/i.test(trimmed)) return trimmed
  if (!/^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+|\[[0-9a-f:]+\])(:\d+)?([/?#]\S*)?$/i.test(trimmed)) return null
  return /^(localhost|\d+\.\d+\.\d+\.\d+|\[)/i.test(trimmed) ? `http://${trimmed}` : `https://${trimmed}`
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
  // One setting once showed or hid both All and Unlabeled: it carries over to each.
  const split = (raw: unknown): unknown =>
    raw !== null && typeof raw === 'object' && 'showBuiltIn' in raw ? { showAll: raw.showBuiltIn, showUnlabeled: raw.showBuiltIn, ...raw } : raw
  return z.pipe(
    z.transform(split),
    z.object({
      columns: step(fallback.columns, MIN_COLUMNS, MAX_COLUMNS),
      density: step(fallback.density, 1, DENSITY_STEPS),
      groupWidth: z.catch(
        z.pipe(
          z.coerce.number(),
          z.transform((value: number) =>
            clamp(Math.round(oldGroupWidths[Math.round(value) - 1] ?? value) || fallback.groupWidth, MIN_GROUP_WIDTH, MAX_GROUP_WIDTH)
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
      showUnlabeled: z.catch(z.boolean(), fallback.showUnlabeled),
      showOffline: z.catch(z.boolean(), false), // on for new installs; those from before it came stay as they were
      viewSort: z.catch(z.enum(VIEW_SORTS), fallback.viewSort),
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
// plus those its rule picks by their labels. All, Unlabeled and Offline are views with a rule of their own:
// Offline shows the sparks whose URL was found offline, which the shelf brings along.
// Rules look at labels only, never at other views, so views can't nest or loop.

export interface Item {
  id: SparkId
  title: string
  url: string
  labels: LabelName[]
}

export interface Shelf<S extends Item> {
  views: View[]
  sparks: S[] // in All's own order
  offline?: ReadonlySet<string> // the URLs found offline; none without it
}

export function carries(spark: Item, name: string): boolean {
  return spark.labels.some((label) => sameLabel(label, name))
}

export function makeView(id: ViewId, kind: Kind, title: LabelName): View {
  return { id, kind, title, sort: 'name', order: [], rule: kind === 'all' ? { ...noRule(), all: true } : noRule() }
}

// Own sparks always show, whatever the rule says. Base All: the sparks with every included label,
// so all of them when none is; base None: those with any of them. An excluded label takes a spark out.
function inNormal(spark: Item, view: View): boolean {
  if (carries(spark, view.title)) return true
  const { all, include, exclude } = view.rule
  const has = (name: LabelName): boolean => carries(spark, name)
  return (all ? include.every(has) : include.some(has)) && !exclude.some(has)
}

function shows(view: View, spark: Item, offline: ReadonlySet<string> = new Set()): boolean {
  if (view.kind === 'all') return true
  if (view.kind === 'unlabeled') return !spark.labels.length
  if (view.kind === 'offline') return offline.has(spark.url)
  return inNormal(spark, view)
}

// The sparks a view shows, in All's order.
export function membersOf<S extends Item>(shelf: Shelf<S>, view: View): S[] {
  return shelf.sparks.filter((spark) => shows(view, spark, shelf.offline))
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
function shownName(spark: Item): string {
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
// end, in All's order. All's own order is the order of the sparks. What Offline shows isn't in the
// doc: its order only loses the sparks that are gone, and shows the others at the end.
export function normalizeOrders<S extends Item>(shelf: Shelf<S>): void {
  const ids = new Set(shelf.sparks.map((spark) => spark.id))
  for (const view of shelf.views) {
    if (view.kind === 'all') {
      view.order = shelf.sparks.map((spark) => spark.id)
      continue
    }
    if (view.kind === 'offline') {
      view.order = view.order.filter((id) => ids.has(id))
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
  return relabel(sparks, (labels) => labels.filter((label) => !names.some((name) => sameLabel(label, name))))
}

// Adding to a view gives its own label. All, Unlabeled and Offline have none: nothing changes.
export function addTo(sparks: readonly Item[], view: View): number {
  return view.kind === 'normal' ? addLabels(sparks, [view.title]) : 0
}

// Takes the view's own label away; the sparks its rule still shows stay, and are counted.
export function removeFrom(view: View, sparks: readonly Item[]): { changed: number; stillShown: number } {
  if (view.kind !== 'normal') return { changed: 0, stillShown: sparks.length }
  const changed = removeLabels(sparks, [view.title])
  return { changed, stillShown: sparks.filter((spark) => shows(view, spark)).length }
}

function normalViews(views: readonly View[]): View[] {
  return views.filter((view) => view.kind === 'normal')
}

export function viewTitled(views: readonly View[], title: string): View | undefined {
  return normalViews(views).find((view) => sameLabel(view.title, title))
}

// The labels in use on sparks or as a view's title, each once, alphabetically: what a rule can pick.
export function knownLabels(shelf: Shelf<Item>): LabelName[] {
  return onceEach([...normalViews(shelf.views).map((view) => view.title), ...shelf.sparks.flatMap((spark) => spark.labels)]).sort(labelOrder())
}

function renameIn(names: readonly LabelName[], from: string, to: LabelName): LabelName[] {
  return onceEach(names.map((name) => (sameLabel(name, from) ? to : name)))
}

// A label gets a new name on every spark and in every rule. Where the new name is in use, the two
// become one.
function renameLabel<S extends Item>(shelf: Shelf<S>, from: string, to: LabelName): void {
  relabel(shelf.sparks, (labels) => renameIn(labels, from, to))
  for (const view of shelf.views) {
    const { include, exclude } = view.rule
    view.rule = { ...view.rule, include: renameIn(include, from, to), exclude: renameIn(exclude, from, to) }
  }
}

const titleOf = (text: string): LabelName => {
  const title = toLabelName(text)
  if (!title) throw new LimitError(labelProblem(text) ?? 'A view needs a name')
  return title
}

// Renames a view and its label. A title another view has makes the two one view: that one stays,
// with its rule and order. The view that's left.
export function renameView<S extends Item>(shelf: Shelf<S>, view: View, text: string): View {
  const title = titleOf(text)
  if (view.kind !== 'normal') {
    view.title = title
    return view
  }
  const other = viewTitled(shelf.views, title)
  const target = other && other !== view ? other : view
  renameLabel(shelf, view.title, target === view ? title : target.title)
  if (target === view) view.title = title
  else shelf.views = shelf.views.filter((each) => each !== view)
  return target
}

// A new normal view, at the end; an error when the title is taken.
export function newView<S extends Item>(shelf: Shelf<S>, id: ViewId, text: string): View {
  const title = titleOf(text)
  if (viewTitled(shelf.views, title)) throw new LimitError(`There is a view called ${title} already`)
  const view = makeView(id, 'normal', title)
  shelf.views.push(view)
  return view
}

// The view goes, its label stays on the sparks, so rules that use it keep working. With its
// sparks, those that carry its label go too, from every view.
export function deleteView<S extends Item>(shelf: Shelf<S>, view: View, withSparks: boolean): S[] {
  if (view.kind !== 'normal') return []
  shelf.views = shelf.views.filter((each) => each !== view)
  if (!withSparks) return []
  const gone = shelf.sparks.filter((spark) => carries(spark, view.title))
  shelf.sparks = shelf.sparks.filter((spark) => !carries(spark, view.title))
  return gone
}

// The views as the sidebar lists them: in their own order, or sorted as sparks are, with the newest
// first by date. Sorted, All, Unlabeled and Offline come first, in their own order.
export function arrangeViews(views: readonly View[], sort: ViewSort): View[] {
  if (sort === 'manual') return [...views]
  const order = labelOrder()
  const sorted = normalViews(views).toSorted((a, b) => (sort === 'name' ? order(a.title, b.title) : b.id - a.id))
  return [...views.filter((view) => view.kind !== 'normal'), ...sorted]
}

// Moves views before or after another one in the sidebar, together and in their order. In a sorted
// sidebar, as in a sorted view: the own order starts from what's shown.
export function moveViews(doc: Doc, ids: readonly ViewId[], target: ViewId, after: boolean): void {
  doc.views = arrangeViews(doc.views, doc.prefs.viewSort)
  doc.prefs.viewSort = 'manual'
  const moving = new Set(ids)
  if (moving.has(target)) return
  const rest = doc.views.filter((each) => !moving.has(each.id))
  const at = rest.findIndex((each) => each.id === target)
  if (at < 0) return
  rest.splice(after ? at + 1 : at, 0, ...doc.views.filter((each) => moving.has(each.id)))
  doc.views = rest
}

export function allocView(doc: Doc, text: string): View {
  const view = newView(doc, ViewId.parse(doc.nextViewId), text)
  doc.nextViewId += 1
  return view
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
  return !doc.sparks.length && shape(doc) === shape(fresh) && JSON.stringify(normalizePrefs(doc.prefs)) === JSON.stringify(fresh.prefs)
}

// Every doc has All, Unlabeled and Offline once each, and normal views with titles of their own:
// what undo or sync bring in otherwise is put right. Then each view's order follows what it shows.
export function canonicalize(doc: Doc): void {
  restoreOffline(doc)
  const seen = new Set<string>()
  doc.views = doc.views.filter((view) => {
    const key = view.kind === 'normal' ? `normal:${labelKey(view.title)}` : view.kind
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  for (const [kind, title] of [
    ['unlabeled', LabelName.parse('Unlabeled')],
    ['all', LabelName.parse('All')]
  ] as const) {
    if (seen.has(kind)) continue
    doc.views.unshift(makeView(ViewId.parse(doc.nextViewId), kind, title))
    doc.nextViewId += 1
  }
  if (!seen.has('offline')) {
    const at = doc.views.findIndex((view) => view.kind === 'unlabeled') + 1
    doc.views.splice(at, 0, makeView(ViewId.parse(doc.nextViewId), 'offline', LabelName.parse('Offline')))
    doc.nextViewId += 1
  }
  for (const view of doc.views) if (view.kind !== 'normal') view.rule = view.kind === 'all' ? { ...noRule(), all: true } : noRule()
  normalizeOrders(doc)
}

// A FireDial from before Offline reads it as a normal view, and sync may bring that back. Without
// an Offline view, a normal one called Offline that shows nothing of its own turns back into it.
function restoreOffline(doc: Doc): void {
  if (doc.views.some((view) => view.kind === 'offline')) return
  const old = doc.views.find(
    (view) =>
      view.kind === 'normal' &&
      sameLabel(view.title, 'Offline') &&
      !view.rule.all &&
      !view.rule.include.length &&
      !view.rule.exclude.length &&
      !doc.sparks.some((spark) => carries(spark, view.title))
  )
  if (old) old.kind = 'offline'
}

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

export function checkLimits(doc: Doc): void {
  if (doc.views.length > LIMITS.views) throw new LimitError(`FireDial holds at most ${LIMITS.views} views`)
  if (doc.sparks.length > LIMITS.sparks) throw new LimitError(`FireDial holds at most ${LIMITS.sparks} sparks`)
}

export function newThumbId(): ThumbId {
  return ThumbId.parse(crypto.randomUUID())
}

export function emptyDoc(): Doc {
  return {
    views: [
      makeView(ViewId.parse(0), 'all', LabelName.parse('All')),
      makeView(ViewId.parse(1), 'unlabeled', LabelName.parse('Unlabeled')),
      makeView(ViewId.parse(2), 'offline', LabelName.parse('Offline'))
    ],
    sparks: [],
    prefs: defaultPrefs(),
    nextViewId: 3,
    nextSparkId: 0
  }
}
