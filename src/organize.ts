// Organize: the page for tidying up. On the left All, Duplicates, Offline, Unlabeled and every label, on
// the right the sparks of the one picked. The page around it (newtab.ts) keeps the marks, the bars
// below and the sidebar; what this needs of it is in Host.

import {
  addLabels,
  checkTitle,
  isBlocked,
  isSparkId,
  isViewId,
  LabelName,
  labelKey,
  labelOrder,
  labelProblem,
  LimitError,
  LIMITS,
  renameLabel,
  sameLabel,
  titleProblem,
  toLabel,
  toLabelName,
  viewTitled
} from './model.ts'
import type { Doc, Spark, SparkId, ViewId } from './model.ts'
import { contentsOf, nameOf, rangeOf, shortUrl, toPlace } from './contents.ts'
import type { Contents, Picked, Place } from './contents.ts'
import type { ChipRuler } from './ui/chipruler.ts'
import { closest, el, html, icon } from './ui/dom.ts'
import { closedByKey, editable } from './ui/editable.ts'
import { emptyPage } from './ui/empty.ts'
import { clickedAt, isOnText, nameField } from './ui/namefield.ts'
import { drawBox, startDrag } from './ui/pointerdrag.ts'
import type { Drop } from './ui/pointerdrag.ts'
import { clickDone } from './ui/press.ts'
import { Reveal } from './ui/reveal.ts'
import { addScrollbar } from './ui/scrollbar.ts'
import { scrollHints } from './ui/scrollhint.ts'
import { urlField } from './ui/urlfield.ts'

const REVEAL_TIME = 3000 // ms
const LINE_ENDS = 127 // px: the icon, the arrow, the gap before the chips and half the paddings, as in newtab.css

// What's marked, or held while dragging: the first ones marked come first.
export interface Marks {
  sparks: SparkId[]
  views: ViewId[]
  labels: LabelName[]
}

// Sparks and labels, say.
export const isMixed = ({ sparks, views, labels }: Marks): boolean => [sparks, views, labels].filter((each) => each.length).length > 1

export interface Host {
  doc: () => Doc
  isEditing: () => boolean
  change: (mutate: (doc: Doc) => undefined) => Promise<boolean> // undoable; draws the page anew afterwards; whether it was saved
  marks: () => Marks
  mark: (marks: Partial<Marks>, record?: boolean) => void // these and nothing else; undoable, unless record is false
  openUrls: (urls: readonly string[]) => void // in new tabs; many ask first
  openBlocked: (url: string) => void // one the browser doesn't let us open: copied
  labelChip: (label: LabelName) => HTMLElement
  ruler: ChipRuler
  icon: (spark: Spark) => HTMLElement // .Line__icon: the same one again until what it shows changes
  loadIcons: (sparks: readonly Spark[]) => void // those not known yet: they come with renderIcons
  addSpark: (label: LabelName | null, url: string) => void // as typed into the + of a view
  tellAdded: (count: number, to: string) => void // so many sparks were added to a label
  nameView: (sparks: readonly SparkId[]) => void // the sidebar's + asks for the new view's name
  makeViews: (labels: readonly LabelName[]) => void // each label becomes a view
  dropOnView: (view: ViewId, held: Marks) => void
  throwAway: (held: Marks) => void
  merge: (held: Marks) => void // as the Merge button: the first of each stays
  canMerge: (held: Marks) => boolean
  holding: (held: Marks | null) => void // a drag starts or ends: the bars and the sidebar's + show what takes it
  offline: () => { urls: ReadonlySet<string>; checked: boolean } // found offline; checked: Check ran once
  picked: () => void // another entry is picked: the row at the bottom shows what belongs to it
}

export interface Organize {
  render: () => void // the page isn't shown: does nothing
  renderMarks: () => void // the marks only, in place
  renderIcons: () => void // the sparks' icons only, in place
  place: () => Place
  restore: (place: unknown) => void // from the browser's history; anything else is ignored
  picked: () => Picked
  startBox: (press: PointerEvent) => void // also from around the board
  shownSparks: () => SparkId[] // for Ctrl+A
  mergeableSparks: (ids: readonly SparkId[]) => SparkId[][] // of duplicates marked, those that would become one, group by group
  revealSparks: (ids: readonly SparkId[]) => void
  revealLabels: (names: readonly LabelName[]) => void
}

export function createOrganize(board: HTMLElement, host: Host): Organize {
  return new Board(board, host)
}

const isSame = (a: Picked, b: Picked): boolean => a.kind === b.kind && (a.kind !== 'label' || b.kind !== 'label' || sameLabel(a.name, b.name))

function within(node: Element, selector: string): HTMLElement | null {
  const found = node.closest(selector)
  return found instanceof HTMLElement ? found : null
}

function sparkIdOf(node: HTMLElement | null): SparkId | null {
  const id = Number(node?.dataset['id'])
  return isSparkId(id) ? id : null
}

const ENTRIES = [
  { kind: 'all', sign: 'grid', name: 'All' },
  { kind: 'duplicates', sign: 'copy', name: 'Duplicates' },
  { kind: 'offline', sign: 'globe-off', name: 'Offline' },
  { kind: 'unlabeled', sign: 'tag-off', name: 'Unlabeled' }
] as const

// The column of the sidebar's icons, kept free without one: all names on a side start in one line.
function sideIcon(sign?: string): HTMLElement {
  return el('span', { class: 'Group__icon', 'aria-hidden': 'true' }, sign !== undefined && icon(sign))
}

function heading(sign: string, text: string): HTMLElement {
  return el('h3', { class: 'Section__head' }, sideIcon(sign), text)
}

function openButton(text: string): HTMLElement {
  return el('button', { type: 'button', class: 'IconButton Open', title: text, 'aria-label': text }, icon('open'))
}

function entryRow({ kind, sign, name }: (typeof ENTRIES)[number]): HTMLElement {
  return el('button', { type: 'button', class: 'Group Board__special', 'data-special': kind }, sideIcon(sign), el('span', {}, name), el('small'))
}

// The one picked: its look, and what a screen reader says of it.
function setPicked(row: HTMLElement, control: Element | null, isPicked: boolean): void {
  row.classList.toggle('Group--active', isPicked)
  if (isPicked) control?.setAttribute('aria-current', 'true')
  else control?.removeAttribute('aria-current')
}

// In Edit a row is a switch: marked or not.
function setPressed(control: Element | null, isPressed: boolean | null): void {
  if (isPressed === null) control?.removeAttribute('aria-pressed')
  else control?.setAttribute('aria-pressed', String(isPressed))
}

// Stands for the labels there's no room for, and shows them all.
function moreChip(labels: readonly LabelName[]): HTMLElement {
  const name = 'Show all labels'
  return el('button', { type: 'button', class: 'Chip Chip--more', title: labels.join(', '), 'aria-label': name, 'aria-expanded': 'false' }, `+${labels.length}`)
}

function fewerChip(): HTMLElement {
  const name = 'Show fewer labels'
  return el('button', { type: 'button', class: 'Chip Chip--more Chip--fewer', title: name, 'aria-label': name, 'aria-expanded': 'true' }, icon('chevron'))
}

interface ChipRow {
  id: SparkId
  line: HTMLElement
  box: HTMLElement
  labels: LabelName[]
  shown: number // the rest is in +3; one more than there are: unfolded
}

interface Row<Key> {
  key: Key
  node: HTMLElement
}

class Board implements Organize {
  private readonly board: HTMLElement
  private readonly host: Host
  private readonly labelList = el('div', { class: 'Board__list' })
  private readonly sparkList = el('div', { class: 'Board__list' })
  private readonly side: HTMLElement
  private readonly plus = el('button', { type: 'button', class: 'NewGroup Skeleton', 'aria-label': 'Add label' }, icon('plus'))
  private readonly sparkPlus = el('button', { type: 'button', class: 'AddLine Skeleton', 'aria-label': 'Add spark' }, icon('plus'))
  private readonly entries = ENTRIES.map((entry) => ({ kind: entry.kind, node: entryRow(entry) }))
  // Copied for each row: with thousands of them, faster than making it anew.
  private readonly openAll = openButton('Open in new tabs')
  private readonly emptyLine = el(
    'a',
    { class: 'Line', draggable: false },
    el('span', { class: 'Line__text' }, el('b', { class: 'NameFrame' }), el('small')),
    openButton('Open in new tab')
  )
  private readonly reveal = new Reveal(REVEAL_TIME)

  private drawnFrom: Doc | null = null
  private contents: Contents = { labels: new Map(), sparks: [], byId: new Map(), byLabel: new Map(), unlabeled: [], similar: [] }
  private groups: Spark[][] = [] // on the right; only Duplicates has more than one
  private labelRows: Row<LabelName>[] = []
  private labelsDrawn: { contents: Contents; renaming: Board['renaming'] } | null = null // what they were made from
  private lines: Row<SparkId>[] = []
  private chipRows: ChipRow[] = [] // of the same lines
  private readonly unfolded = new Set<SparkId>() // all their labels shown

  private room = 0 // px for the chips of a line

  private current: Picked = { kind: 'duplicates' }
  private told: Picked | null = null // the one the page last heard of
  private next: LabelName | null = null // a label being added: picked once it's there
  private becomes: LabelName | null = null // what a merge under way makes of the picked label
  private renamed: { from: LabelName; to: LabelName } | null = null // saved, but its row still shows the old name
  private isLost = false // the picked label went in the last change
  private goTo: Place['at'] | null = null // where both lists are scrolled at the next redraw
  private readonly staying = new Set<SparkId>() // merged or renamed: listed in Duplicates until it's picked again
  private renaming: { of: LabelName | SparkId; input: HTMLInputElement } | null = null
  private adding: HTMLInputElement | null = null // the field open in place of the + for a spark
  private isDrawing = false
  private held: Marks | null = null
  private lastLabel: LabelName | null = null // where Shift starts
  private lastSpark: SparkId | null = null
  private isBoxing = false
  private readonly markedIn = new Map<string, Picked>() // where sparks were marked: undo goes back there

  constructor(board: HTMLElement, host: Host) {
    this.board = board
    this.host = host
    this.side = el('div', { class: 'Board__side' }, heading('grid', 'Sparks'), this.sparkList)
    board.prepend(el('div', { class: 'Board__labels' }, this.labelList, this.plus), this.side)
    scrollHints(this.labelList)
    scrollHints(this.sparkList)
    addScrollbar(this.labelList)
    addScrollbar(this.sparkList)
    this.plus.addEventListener('click', () => {
      this.askLabel()
    })
    this.sparkPlus.addEventListener('click', () => {
      this.askSpark()
    })
    this.listen()
    const sizes = new ResizeObserver(() => {
      this.refit()
    })
    sizes.observe(this.sparkList)
    sizes.observe(host.ruler.widest)
  }

  // What the page asks for

  picked(): Picked {
    const { current } = this
    return current.kind === 'label' ? { kind: 'label', name: this.latest(current.name) } : current
  }

  place(): Place {
    return { picked: this.picked(), at: [this.labelList.scrollTop, this.sparkList.scrollTop] }
  }

  restore(place: unknown): void {
    const found = toPlace(place)
    if (!found) return
    this.show(found.picked)
    this.goTo = found.at
    this.render()
  }

  shownSparks(): SparkId[] {
    return this.groups.flat().map((spark) => spark.id)
  }

  mergeableSparks(ids: readonly SparkId[]): SparkId[][] {
    if (this.current.kind !== 'duplicates') return []
    return this.contents.similar
      .map((group) => {
        const inGroup = new Set(group.map((spark) => spark.id))
        return ids.filter((id) => inGroup.has(id))
      })
      .filter((group) => group.length > 1)
  }

  revealSparks(ids: readonly SparkId[]): void {
    if (this.current.kind === 'duplicates') {
      const listed = new Set(this.shownSparks())
      for (const id of ids) this.staying.add(id)
      if (ids.some((id) => !listed.has(id))) this.render()
    }
    this.reveal.show(() => [{ list: this.sparkList, rows: this.lines.filter(({ key }) => ids.includes(key)).map(({ node }) => node) }])
  }

  revealLabels(names: readonly LabelName[]): void {
    const [first] = names
    const name = first === undefined ? undefined : this.contents.labels.get(labelKey(first))
    if (this.isLost && name !== undefined) this.pick({ kind: 'label', name })
    const keys = new Set(names.map(labelKey))
    this.reveal.show(() => [{ list: this.labelList, rows: this.labelRows.filter(({ key }) => keys.has(labelKey(key))).map(({ node }) => node) }])
  }

  // Drawing

  render(): void {
    if (!this.board.checkVisibility()) return
    const focus = this.focused()
    const at = this.goTo ?? this.place().at
    const before = this.current
    this.measureRoom()
    this.goTo = null
    this.isDrawing = true
    this.readDoc()
    this.settle()
    if (this.isLost && !isSame(before, this.current)) {
      at[1] = 0
      this.adding = null
    }
    this.groups = this.pickedGroups()
    const cursor = this.keepRenaming() ?? this.keepAdding()
    if (!at[0]) this.labelList.scrollTop = 0
    if (!at[1]) this.sparkList.scrollTop = 0
    this.drawLabels()
    this.drawSparks()
    this.dropUnseenMarks()
    this.isDrawing = false
    this.renderMarks()
    // Last, and only where needed: it lays the page out.
    if (at[0]) this.labelList.scrollTop = at[0]
    if (at[1]) this.sparkList.scrollTop = at[1]
    if (cursor) cursor()
    else focus?.()
    this.reveal.redraw()
    this.tellPicked()
  }

  // Whatever picked another one: a click, Back, undo, or its label being gone.
  private tellPicked(): void {
    const picked = this.picked()
    if (this.told && isSame(this.told, picked)) return
    this.told = picked
    this.host.picked()
  }

  private readDoc(): void {
    const doc = this.host.doc()
    if (doc === this.drawnFrom) return
    this.drawnFrom = doc
    this.contents = contentsOf(doc)
    this.isLost = false
    this.markedIn.clear() // as the page's trail of marks
  }

  // A label's name after a rename its row doesn't show yet.
  private latest(name: LabelName): LabelName {
    return this.renamed && sameLabel(name, this.renamed.from) ? this.renamed.to : name
  }

  // The label picked may be gone: then it's what it became, or the first one.
  private settle(): void {
    const { labels } = this.contents
    const find = (name: LabelName | null): LabelName | undefined => (name === null ? undefined : labels.get(labelKey(name)))
    const next = find(this.next)
    if (next !== undefined) this.show({ kind: 'label', name: next })
    if (this.current.kind !== 'label') return
    const { name: picked } = this.current
    const old = this.renamed && sameLabel(picked, this.renamed.to) ? this.renamed.from : null
    const name = find(picked) ?? find(this.latest(picked)) ?? find(this.becomes) ?? find(old)
    if (name === undefined) this.isLost = true
    const [first] = labels.values()
    const found = name ?? first
    this.current = found === undefined ? { kind: 'duplicates' } : { kind: 'label', name: found }
  }

  private pickedGroups(): Spark[][] {
    const { current, contents } = this
    switch (current.kind) {
      case 'all':
        return [contents.sparks]
      case 'duplicates':
        return this.duplicates()
      case 'offline':
        return [this.offline()]
      case 'unlabeled':
        return [contents.unlabeled]
      case 'label':
        break
    }
    return [contents.byLabel.get(labelKey(current.name)) ?? []]
  }

  private offline(): Spark[] {
    const { urls } = this.host.offline()
    return urls.size ? this.contents.sparks.filter((spark) => urls.has(spark.url)) : []
  }

  // With those that are no duplicates any more but stay for now, each by itself, where its name puts it.
  private duplicates(): Spark[][] {
    const { similar, sparks } = this.contents
    if (!this.staying.size) return similar
    const inGroup = new Set(similar.flat().map((spark) => spark.id))
    const alone = sparks.filter(({ id }) => this.staying.has(id) && !inGroup.has(id)).map((spark) => [spark])
    if (!alone.length) return similar
    const rank = new Map(sparks.map((spark, index) => [spark, index]))
    const rankOf = ([first]: Spark[]): number => (first && rank.get(first)) ?? 0
    return [...similar, ...alone].sort((a, b) => rankOf(a) - rankOf(b))
  }

  private drawLabels(): void {
    const { similar, unlabeled } = this.contents
    const counts = {
      all: String(this.contents.sparks.length),
      duplicates: String(similar.length),
      offline: this.host.offline().checked ? String(this.offline().length) : '',
      unlabeled: String(unlabeled.length)
    }
    for (const { kind, node } of this.entries) {
      setPicked(node, node, this.current.kind === kind)
      html('small', node).textContent = counts[kind]
    }
    this.makeLabelRows()
    for (const { key: name, node } of this.labelRows) setPicked(node, node.querySelector('.Name'), isSame(this.current, { kind: 'label', name }))
  }

  // Anew only when a label, a count or the open field changed: picking another one is quick then.
  private makeLabelRows(): void {
    const { contents, renaming } = this
    const drawn = this.labelsDrawn
    if (drawn && drawn.contents === contents && drawn.renaming === renaming) return
    this.labelsDrawn = { contents, renaming }
    this.labelRows = [...contents.labels].map(([key, name]) => ({ key: name, node: this.labelRow(name, contents.byLabel.get(key)?.length ?? 0) }))
    this.labelList.replaceChildren(
      ...this.entries.map(({ node }) => node),
      el('hr', { class: 'Board__line' }),
      heading('tag', 'Labels'),
      ...this.labelRows.map(({ node }) => node)
    )
  }

  private labelRow(name: LabelName, count: number): HTMLElement {
    const frame = this.renaming?.of === name ? this.renaming.input : el('button', { type: 'button', class: 'Name NameFrame' }, name)
    const row = el('div', { class: 'Group', 'data-kind': 'normal', 'data-label': name }, sideIcon(), frame, el('small', {}, String(count)))
    if (count) row.append(this.openAll.cloneNode(true))
    return row
  }

  private drawSparks(): void {
    const isTwins = this.current.kind === 'duplicates'
    const order = labelOrder()
    this.lines = []
    this.chipRows = []
    const drawn = this.groups.map((group) =>
      group.map((spark) => {
        const box = el('span', { class: 'Line__labels' })
        const node = this.line(spark, box)
        this.lines.push({ key: spark.id, node })
        this.chipRows.push({ id: spark.id, line: node, box, labels: this.otherLabels(spark).sort(order), shown: -1 })
        return node
      })
    )
    this.fitChips()
    this.sparkList.replaceChildren(
      el(
        'div',
        { class: 'Board__sparks' },
        ...(isTwins ? drawn.map((nodes) => el('div', { class: 'Board__twins' }, ...nodes)) : drawn.flat()),
        this.takesSparks() && (this.adding ?? this.sparkPlus)
      )
    )
    this.side.querySelector('.Empty')?.remove()
    const words = this.lines.length ? null : this.emptyWords()
    if (words !== null) this.side.append(emptyPage(words))
    this.host.loadIcons(this.groups.flat()) // the lines don't wait for them
  }

  renderIcons(): void {
    for (const { key, node } of this.lines) {
      const spark = this.contents.byId.get(key)
      const before = node.querySelector('.Line__icon')
      const now = spark && this.host.icon(spark)
      if (now && now !== before) before?.replaceWith(now)
    }
  }

  // In Edit a line is a button that marks the spark; else it's the link that opens it.
  private line(spark: Spark, chips: HTMLElement): HTMLElement {
    const { current } = this
    const line = document.importNode(this.emptyLine, true)
    line.href = spark.url
    line.dataset['id'] = String(spark.id)
    if (this.host.isEditing()) line.setAttribute('role', 'button')
    const url = html('small', line)
    url.title = spark.url
    url.textContent = shortUrl(spark.url, current.kind === 'duplicates')
    html('.Line__text', line).after(chips)
    line.prepend(this.host.icon(spark))
    const name = html('b', line)
    name.textContent = nameOf(spark)
    if (this.renaming?.of !== spark.id) return line
    name.replaceWith(this.renaming.input)
    return el('div', { class: 'Line', 'data-id': spark.id }, ...line.children) // a field in a link takes no clicks
  }

  private otherLabels({ labels }: Spark): LabelName[] {
    const { current } = this
    return current.kind === 'label' ? labels.filter((label) => !sameLabel(label, current.name)) : [...labels]
  }

  // A line stays one line high: as many chips as fit, then how many more there are. Unfolded, it grows
  // to show all. Only lines where that changed get new ones.
  private fitChips(): void {
    const fits = this.host.ruler.fit(
      this.chipRows.map(({ labels }) => labels),
      this.room
    )
    for (const [index, row] of this.chipRows.entries()) {
      const fit = fits[index] ?? 0
      const isUnfolded = fit < row.labels.length && this.unfolded.has(row.id)
      const shown = isUnfolded ? row.labels.length + 1 : fit
      if (shown === row.shown) continue
      row.shown = shown
      this.fillChips(row, isUnfolded)
    }
  }

  private fillChips({ line, box, labels, shown }: ChipRow, isUnfolded: boolean): void {
    const active = document.activeElement
    const hadFocus = active !== null && box.contains(active)
    const focusVisible = hadFocus && active.matches(':focus-visible')
    const left = labels.slice(shown)
    const last = isUnfolded ? [fewerChip()] : left.length ? [moreChip(left)] : []
    line.classList.toggle('Line--unfolded', isUnfolded)
    box.replaceChildren(...labels.slice(0, shown).map((label) => this.host.labelChip(label)), ...last)
    if (hadFocus) last[0]?.focus({ preventScroll: true, focusVisible })
  }

  private unfold(spark: Spark): void {
    if (!this.unfolded.delete(spark.id)) this.unfolded.add(spark.id)
    this.fitChips()
  }

  // Title and URL keep half of the line; the arrow and the gaps are in the other half.
  private measureRoom(): void {
    this.room = (this.sparkList.clientWidth - 8) / 2 - LINE_ENDS // the list is wider than its rows, by the bar's room
  }

  // The window, Settings or the letters changed size.
  private refit(): void {
    if (!this.board.checkVisibility()) return
    this.measureRoom()
    this.fitChips()
  }

  // A label without sparks has its + instead.
  private emptyWords(): string | null {
    switch (this.current.kind) {
      case 'duplicates':
        return 'No duplicate sparks'
      case 'unlabeled':
        return 'No unlabeled sparks'
      case 'offline':
        return this.host.offline().checked ? 'No offline sparks' : 'Not checked yet'
      case 'all':
      case 'label':
        break
    }
    return null
  }

  // As in a view: a label's sparks and All end with a +.
  private takesSparks(): boolean {
    const { kind } = this.current
    return kind === 'label' || kind === 'all'
  }

  // Marks, and while dragging what's held and what takes it: only classes change
  renderMarks(): void {
    if (this.findUnseenMarks()) return // drawn anew
    const isEditing = this.host.isEditing()
    const marks = this.host.marks()
    const what = this.held ?? marks
    const goes = this.goes(what)
    this.markLabels(isEditing, marks, what, goes)
    this.markSparks(isEditing, marks, what, goes)
    this.plus.classList.toggle('Skeleton--target', Boolean(this.held?.sparks.length))
  }

  // What Merge would take away: all but the first. Several kinds at once can't be merged.
  private goes({ sparks, labels, views }: Marks): Marks {
    if (isMixed({ sparks, labels, views })) return { sparks: [], labels: [], views: [] }
    const titles = views.flatMap((id) => this.contents.labels.get(labelKey(this.host.doc().views.find((view) => view.id === id)?.title ?? '')) ?? [])
    return { sparks: this.mergeableSparks(sparks).flatMap((group) => group.slice(1)), labels: [...labels.slice(1), ...titles.slice(1)], views: [] }
  }

  private markLabels(isEditing: boolean, marks: Marks, what: Marks, goes: Marks): void {
    const keysOf = (names: readonly LabelName[]): Set<string> => new Set(names.map(labelKey))
    const [marked, held, doomed, going] = [marks.labels, this.held?.labels ?? [], what.labels, goes.labels].map(keysOf)
    for (const { key: name, node } of this.labelRows) {
      const key = labelKey(this.latest(name))
      const isMarked = marked?.has(key) ?? false
      node.classList.toggle('Group--marked', isMarked)
      node.classList.toggle('Dragged', held?.has(key) ?? false)
      node.classList.toggle('Doomed', isEditing && (doomed?.has(key) ?? false))
      node.classList.toggle('Goes', isEditing && (going?.has(key) ?? false))
      setPressed(node.querySelector('.Name'), isEditing ? isMarked : null)
    }
  }

  private markSparks(isEditing: boolean, marks: Marks, what: Marks, goes: Marks): void {
    const [marked, held, doomed, going] = [new Set(marks.sparks), new Set(this.held?.sparks), new Set(what.sparks), new Set(goes.sparks)]
    const joining = new Set(this.held ? this.joinable(this.held.sparks) : [])
    for (const { key, node } of this.lines) {
      const isMarked = marked.has(key)
      node.classList.toggle('Line--marked', isMarked)
      node.classList.toggle('Line--only', isEditing && isMarked && marked.size === 1 && !isMixed(marks))
      node.classList.toggle('Dragged', held.has(key))
      node.classList.toggle('Doomed', isEditing && doomed.has(key))
      node.classList.toggle('Goes', isEditing && going.has(key))
      node.classList.toggle('Line--target', joining.has(key) && !(held.size === 1 && held.has(key)))
      node.classList.toggle('Line--dim', joining.size > 0 && !joining.has(key) && !held.has(key))
      if (node.matches('a')) setPressed(node, isEditing ? isMarked : null)
    }
  }

  // Undo may bring back marks of sparks listed under another entry: that one is shown then. True
  // when marks changed or the board was drawn anew.
  private findUnseenMarks(): boolean {
    const { sparks } = this.host.marks()
    if (!sparks.length || this.isDrawing || this.host.doc() !== this.drawnFrom || !this.board.checkVisibility()) return false
    const listed = new Set(this.lines.map(({ key }) => key))
    const key = sparks.toSorted((a, b) => a - b).join()
    if (sparks.every((id) => listed.has(id))) {
      if (!this.isBoxing) this.markedIn.set(key, this.current)
      return false
    }
    const entry = this.markedIn.get(key)
    if (!entry || isSame(entry, this.current)) return this.dropUnseenMarks()
    this.goTo = [this.labelList.scrollTop, 0]
    this.show(entry)
    this.render()
    return true
  }

  // A spark that left the list, or a label that's gone, isn't marked any more: Delete would take
  // what nobody sees.
  private dropUnseenMarks(): boolean {
    const { sparks, labels, views } = this.host.marks()
    const listed = new Set(this.lines.map(({ key }) => key))
    const known = new Set([...this.contents.labels.values()].map((name) => labelKey(this.latest(name))))
    const seen = { sparks: sparks.filter((id) => listed.has(id)), labels: labels.filter((name) => known.has(labelKey(name))), views }
    if (seen.sparks.length === sparks.length && seen.labels.length === labels.length) return false
    this.host.mark(seen, false)
    return true
  }

  // Puts the keyboard's focus back on the same row, or its arrow, once it's drawn anew.
  private focused(): (() => void) | null {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !this.board.contains(active)) return null
    const focusVisible = active.matches(':focus-visible') // no ring where there was none
    if (active === this.sparkPlus) {
      return () => {
        active.focus({ preventScroll: true, focusVisible })
      }
    }
    const row = within(active, '.Group, .Line')
    if (!row || active.matches('input')) return null
    const { special, label, id } = row.dataset
    const place = special ? `[data-special="${special}"]` : label === undefined ? `.Line[data-id="${id ?? ''}"]` : `.Group[data-label="${CSS.escape(label)}"]`
    const part = active === row ? '' : active.matches('.Open') ? ' .Open' : active.matches('.Chip--more') ? ' .Chip--more' : ' .Name'
    return () => {
      const node = this.board.querySelector(`${place}${part}`)
      if (node instanceof HTMLElement) node.focus({ preventScroll: true, focusVisible })
    }
  }

  // Picking

  private show(picked: Picked): void {
    this.current = picked
    this.next = null
    this.becomes = null
    this.isLost = false
    this.renaming = null
    this.adding = null
    this.staying.clear()
    this.lastLabel = null
    this.lastSpark = null
  }

  private pick(picked: Picked): void {
    if (!isSame(picked, this.current)) this.goTo = [this.labelList.scrollTop, 0]
    this.show(picked)
    this.clearMarks()
    this.render()
  }

  private clearMarks(): void {
    const { sparks, labels, views } = this.host.marks()
    if (sparks.length || labels.length || views.length) this.host.mark({})
  }

  // Clicks and keyboard

  private listen(): void {
    const { board, host } = this
    board.addEventListener('pointerdown', (event) => {
      this.onPress(event)
    })
    board.addEventListener('click', (event) => {
      this.onClick(event)
    })
    board.addEventListener('mousedown', (event) => {
      if (event.button === 1 && closest(event, '.Group, .Line')) event.preventDefault() // no autoscroll
    })
    board.addEventListener('auxclick', (event) => {
      if (event.button !== 1 || closest(event, 'input')) return
      if (closest(event, '.Chip--more')) {
        event.preventDefault() // not the link around it
        return
      }
      const urls = this.urlsAt(event)
      if (closest(event, '.Group, .Line')) event.preventDefault()
      if (urls.length) host.openUrls(urls)
    })
    board.addEventListener('keydown', (event) => {
      if (closest(event, 'input') || (event.key !== 'Enter' && event.key !== ' ')) return
      event.stopPropagation() // the page would take a row for a view
      const line = closest(event, '.Line')
      if (event.key !== ' ' || line !== event.target || !host.isEditing()) return
      event.preventDefault()
      line?.click()
    })
  }

  private labelAt(event: Event): LabelName | undefined {
    const name = closest(event, '.Group[data-label]')?.dataset['label']
    const listed = name === undefined ? undefined : this.contents.labels.get(labelKey(name))
    return listed === undefined ? undefined : this.latest(listed)
  }

  private sparkAt(event: Event): Spark | undefined {
    const id = sparkIdOf(closest(event, '.Line'))
    return id === null ? undefined : this.contents.byId.get(id)
  }

  private urlsAt(event: Event): string[] {
    const [label, spark] = [closest(event, '.Group[data-label]')?.dataset['label'], this.sparkAt(event)]
    if (label !== undefined) return (this.contents.byLabel.get(labelKey(label)) ?? []).map(({ url }) => url)
    return spark ? [spark.url] : []
  }

  private onClick(event: MouseEvent): void {
    if (closest(event, 'input')) return
    if (closest(event, '.Open')) {
      event.preventDefault() // not the link around it
      this.host.openUrls(this.urlsAt(event))
      return
    }
    if (closest(event, '.Chip--more')) {
      event.preventDefault()
      const spark = this.sparkAt(event)
      if (spark) this.unfold(spark)
      return
    }
    const kind = ENTRIES.find((entry) => entry.kind === closest(event, '.Board__special')?.dataset['special'])?.kind
    const [label, spark] = [this.labelAt(event), this.sparkAt(event)]
    if (kind) this.pick({ kind })
    else if (label !== undefined) this.clickLabel(label, event)
    else if (spark) this.clickSpark(spark, event)
    else if (!closest(event, 'button') && !event.ctrlKey && !event.metaKey && !event.shiftKey) this.clearMarks()
  }

  private clickLabel(label: LabelName, event: MouseEvent): void {
    const marks = this.host.marks()
    const { labels } = marks
    const wantsMark = event.ctrlKey || event.metaKey || event.shiftKey
    if (labels.includes(label)) {
      this.host.mark({ ...marks, labels: labels.filter((name) => name !== label) })
    } else if (this.host.isEditing() && wantsMark) this.markLabel(label, event.shiftKey)
    else if (this.host.isEditing() && isSame(this.picked(), { kind: 'label', name: label }) && closest(event, '.Name')) this.renameInPlace(label, event)
    else this.pick({ kind: 'label', name: label })
  }

  // As in a file manager: the one picked counts as marked first, unless some of its sparks are.
  private markLabel(label: LabelName, isRange: boolean): void {
    const marks = this.host.marks()
    const { labels } = marks
    const current = this.picked()
    const picked = current.kind === 'label' && !marks.sparks.length ? current.name : null
    const all = [...this.contents.labels.values()].map((name) => this.latest(name))
    const first = labels.length || picked === null ? labels : [picked]
    const last = this.lastLabel !== null && labels.includes(this.lastLabel) ? this.lastLabel : picked
    const range = isRange ? rangeOf(all, last ?? all[0] ?? null, label) : [label]
    this.lastLabel = label
    this.host.mark({ ...marks, labels: [...new Set([...first, ...range])] })
  }

  private clickSpark(spark: Spark, event: MouseEvent): void {
    const { host } = this
    if (!host.isEditing()) {
      if (!isBlocked(spark.url)) return // the link opens it
      event.preventDefault()
      host.openBlocked(spark.url)
      return
    }
    event.preventDefault()
    const marks = host.marks()
    const { sparks } = marks
    const isPlain = !event.shiftKey && !event.ctrlKey && !event.metaKey
    if (sparks.includes(spark.id)) {
      if (sparks.length === 1 && !isMixed(marks) && isPlain && closest(event, '.NameFrame')) {
        this.renameInPlace(spark, event)
        return
      }
      host.mark({ ...marks, sparks: sparks.filter((id) => id !== spark.id) })
    } else {
      const range = event.shiftKey ? rangeOf(this.shownSparks(), sparks.length ? this.lastSpark : null, spark.id) : [spark.id]
      host.mark({ ...marks, sparks: [...new Set([...sparks, ...range])] })
    }
    this.lastSpark = spark.id
  }

  // Names

  private renameInPlace(what: LabelName | Spark, click: MouseEvent): void {
    const [of, text, label] = typeof what === 'string' ? [what, what, 'Label name'] : [what.id, what.title, 'Spark name']
    const at = clickedAt(click, closest(click, '.NameFrame'))
    const input = nameField(text, label, (name) => {
      if (this.isDrawing || this.renaming?.input !== input) return // only moved to its new row, or done
      this.renaming = null
      void this.saveName(what, name).then((now) => {
        if (isByKey()) this.focusRow(now)
      })
    })
    const isByKey = closedByKey(input)
    if (typeof what === 'string') this.clearMarks()
    this.renaming = { of, input }
    this.render()
    input.focus()
    if (at === null) input.select()
    else input.setSelectionRange(at, at)
  }

  // A redraw moves an open field, with what's typed, to its new row; without a row, it's gone. What
  // puts the cursor back.
  private keepRenaming(): (() => void) | null {
    if (!this.renaming) return null
    const { of, input } = this.renaming
    const hasRow = typeof of === 'string' ? this.contents.labels.get(labelKey(of)) === of : this.groups.some((group) => group.some((spark) => spark.id === of))
    if (!hasRow || !this.host.isEditing()) {
      this.renaming = null
      return null
    }
    return cursorIn(input)
  }

  // The same for the field of the +.
  private keepAdding(): (() => void) | null {
    return this.adding && cursorIn(this.adding)
  }

  // What the row is called afterwards. No text: the old name stays.
  private async saveName(what: LabelName | Spark, text: string): Promise<LabelName | SparkId> {
    if (text) return typeof what === 'string' ? this.renameLabel(what, text) : this.renameSpark(what.id, text)
    await clickDone()
    this.render()
    return typeof what === 'string' ? what : what.id
  }

  private async renameLabel(label: LabelName, text: string): Promise<LabelName> {
    const { views } = this.host.doc()
    const isRefused = viewTitled(views, label) !== undefined && titleProblem(views, 'normal', text) !== null
    const to = isRefused ? null : (this.contents.labels.get(labelKey(text)) ?? toLabelName(text))
    const renamed = to === null ? null : { from: label, to }
    this.renamed = renamed
    await this.host.change((doc) => {
      if (viewTitled(doc.views, label)) checkTitle(doc.views, 'normal', text) // its view is renamed too
      renameLabel(doc, label, text)
    })
    if (this.renamed === renamed) this.renamed = null
    if (to !== null) this.revealLabels([to])
    return to ?? label
  }

  private async renameSpark(id: SparkId, text: string): Promise<SparkId> {
    this.staying.add(id)
    await this.host.change((doc) => {
      const spark = doc.sparks.find((each) => each.id === id)
      if (spark) spark.title = toLabel(text)
    })
    this.revealSparks([id])
    return id
  }

  // For the keyboard, which was in the row's field; not when something else has the focus by now.
  private focusRow(of: LabelName | SparkId): void {
    if (document.activeElement !== document.body) return
    const node =
      typeof of === 'string'
        ? this.labelRows.find(({ key }) => sameLabel(key, of))?.node.querySelector('.Name')
        : this.lines.find(({ key }) => key === of)?.node
    if (node instanceof HTMLElement) node.focus({ preventScroll: true, focusVisible: true })
  }

  // The + below the labels asks for a name; with sparks dropped on it, they get the label.
  private askLabel(sparks: readonly SparkId[] = []): void {
    if (!this.plus.isConnected) return
    const input = el('input', { class: 'NewGroupInput', placeholder: 'Add name', maxlength: LIMITS.label, 'aria-label': 'Label name' })
    this.plus.replaceWith(input)
    input.focus()
    editable(
      input,
      () => {
        input.replaceWith(this.plus)
        if (input.value.trim()) void this.addLabel(input.value, sparks)
      },
      () => {
        input.value = ''
      }
    )
  }

  private async addLabel(text: string, sparks: readonly SparkId[]): Promise<void> {
    const known = this.contents.labels.get(labelKey(text))
    const name = known ?? toLabelName(text)
    if (!sparks.length) {
      this.next = name
      this.goTo = [this.labelList.scrollTop, 0]
    }
    let count = 0
    const isSaved = await this.host.change((doc) => {
      if (name === null) throw new LimitError(labelProblem(text) ?? 'A label needs a name')
      if (known === undefined) doc.labels.push(name)
      count = giveLabel(doc, sparks, name)
    })
    if (isSaved && sparks.length && name !== null) this.host.tellAdded(count, name)
    this.next = null
    if (name !== null) this.revealLabels([name])
  }

  // The + below a label's sparks asks for a URL.
  private askSpark(): void {
    const close = (): boolean => {
      if (this.isDrawing || this.adding !== input) return false // only drawn anew, or gone
      this.adding = null
      input.replaceWith(this.sparkPlus)
      if (isByKey()) this.sparkPlus.focus({ focusVisible: true })
      return true
    }
    const input = urlField((url) => {
      const { current } = this
      if (close()) this.host.addSpark(current.kind === 'label' ? this.latest(current.name) : null, url)
    }, close)
    const isByKey = closedByKey(input)
    input.classList.add('AddLine', 'AddLine--editing')
    this.adding = input
    this.sparkPlus.replaceWith(input)
    input.focus()
  }

  // Dragging and the box

  private onPress(event: PointerEvent): void {
    event.stopPropagation() // around the board, a press starts the page's own box
    if (!this.host.isEditing() || event.button !== 0 || closest(event, 'input, button:not(.Name, .Group)')) return
    const [label, spark] = [this.labelAt(event), this.sparkAt(event)]
    const name = closest(event, '.Name')
    const marks = this.host.marks()
    const { labels, sparks } = marks
    if (spark && (sparks.includes(spark.id) || isOnLineText(event))) {
      if (this.renaming?.of === spark.id) return
      const held = sparks.includes(spark.id) ? marks : { sparks: [spark.id], labels: [], views: [] }
      this.drag(event, held, isMixed(held) ? `${countOf(held)} items` : held.sparks.length > 1 ? `${held.sparks.length} sparks` : nameOf(spark), spark.id)
    } else if (label !== undefined && (labels.includes(label) || (name && isOnText(event, name)))) {
      const held = labels.includes(label) ? marks : { sparks: [], labels: [label], views: [] }
      this.drag(event, held, isMixed(held) ? `${countOf(held)} items` : held.labels.join(', '), label)
    } else this.startBox(event)
  }

  private drag(event: PointerEvent, held: Marks, text: string, grabbed: LabelName | SparkId): void {
    startDrag(event, {
      text,
      lists: '.Board__list, #groups',
      dropAt: (node) => this.dropAt(node, held, grabbed),
      held: (isHeld) => {
        this.held = isHeld ? held : null
        this.host.holding(this.held)
        this.renderMarks()
      }
    })
  }

  // Several kinds at once can only be deleted.
  private dropAt(node: Element, held: Marks, grabbed: LabelName | SparkId): Drop | null {
    return (isMixed(held) ? null : this.dropOnBoard(node, held, grabbed)) ?? this.dropOutside(node, held)
  }

  private dropOnBoard(node: Element, held: Marks, grabbed: LabelName | SparkId): Drop | null {
    const mark = 'Group--drop'
    const row = within(node, '.Board .Group[data-label]')
    const listed = this.contents.labels.get(labelKey(row?.dataset['label'] ?? ''))
    const label = listed === undefined ? undefined : this.latest(listed)
    if (row && label !== undefined && label !== grabbed) return { node: row, mark, run: () => void this.dropOnLabel(label, held) }
    const line = within(node, '.Line')
    const id = sparkIdOf(line)
    if (line && id !== null && id !== grabbed && this.joinable(held.sparks).includes(id)) {
      return {
        node: line,
        mark,
        run: () => {
          this.host.merge({ ...held, sparks: [id, ...held.sparks.filter((each) => each !== id)] })
        }
      }
    }
    if (!this.plus.contains(node) || !held.sparks.length) return null
    return {
      node: this.plus,
      mark,
      run: () => {
        this.askLabel(held.sparks)
      }
    }
  }

  // The sidebar, and Delete and Merge below.
  private dropOutside(node: Element, held: Marks): Drop | null {
    const { host } = this
    const view = within(node, '#groups .Group[data-kind="normal"]')
    const id = Number(view?.dataset['id'])
    const add = within(node, '#newGroup')
    const [trash, merge] = [within(node, '#trash'), within(node, '#merge')]
    const drop = (target: HTMLElement, mark: string, run: () => void): Drop => ({ node: target, mark, run })
    if (trash) return drop(trash, 'BarButton--over', () => host.throwAway(held))
    if (isMixed(held)) return null
    if (view && isViewId(id)) return drop(view, 'Group--drop', () => host.dropOnView(id, held))
    if (add && held.sparks.length) return drop(add, 'Group--drop', () => host.nameView(held.sparks))
    if (add && held.labels.some((label) => !viewTitled(host.doc().views, label))) return drop(add, 'Group--drop', () => host.makeViews(held.labels))
    return merge && host.canMerge(held) ? drop(merge, 'BarButton--over', () => host.merge(held)) : null
  }

  // The duplicates that sparks held can be dropped on: the others of their group.
  private joinable(ids: readonly SparkId[]): SparkId[] {
    const [first] = ids
    if (this.current.kind !== 'duplicates' || first === undefined) return []
    const group = (this.groups.find((sparks) => sparks.some((spark) => spark.id === first)) ?? []).map((spark) => spark.id)
    return group.length > 1 && ids.every((id) => group.includes(id)) ? group : []
  }

  private async dropOnLabel(label: LabelName, held: Marks): Promise<void> {
    if (held.sparks.length) {
      let count = 0
      const isSaved = await this.host.change((doc) => {
        count = giveLabel(doc, held.sparks, label)
      })
      if (isSaved) this.host.tellAdded(count, label)
      return
    }
    const current = this.picked()
    if (current.kind === 'label' && held.labels.some((name) => sameLabel(name, current.name))) this.becomes = label
    this.host.merge({ ...held, labels: [label, ...held.labels.filter((name) => name !== label)] })
  }

  // Labels and sparks, wherever it starts. Painted while it's drawn, undone in one step.
  startBox(press: PointerEvent): void {
    const { host } = this
    const before = host.marks()
    const added = press.shiftKey ? before : { sparks: [], labels: [], views: [] }
    let painted = ''
    const paint = (touches: (node: Element) => boolean): void => {
      const sparks = this.lines.filter(({ node }) => touches(node)).map(({ key }) => key)
      const labels = this.labelRows.filter(({ node }) => touches(node)).map(({ key }) => this.latest(key))
      const next = { ...added, sparks: [...new Set([...added.sparks, ...sparks])], labels: [...new Set([...added.labels, ...labels])] }
      const now = JSON.stringify(next)
      if (now === painted) return
      painted = now
      this.isBoxing = true
      host.mark(next, false)
    }
    drawBox(press, paint, (isKept) => {
      const after = host.marks()
      host.mark(before, false)
      this.isBoxing = false
      if (isKept) host.mark(after)
    })
  }
}

const countOf = ({ sparks, views, labels }: Marks): number => sparks.length + views.length + labels.length

// On a spark's icon or what its row says, not beside it: there a box starts, as on empty space.
function isOnLineText(event: PointerEvent): boolean {
  if (closest(event, '.Line__icon, .Chip')) return true
  const text = closest(event, 'b, small')
  return text !== null && isOnText(event, text)
}

// Puts the cursor back where it is now; null when it's not in this field.
function cursorIn(input: HTMLInputElement): (() => void) | null {
  if (document.activeElement !== input) return null
  const [start, end] = [input.selectionStart, input.selectionEnd]
  return () => {
    input.focus({ preventScroll: true })
    input.setSelectionRange(start, end)
  }
}

function giveLabel(doc: Doc, ids: readonly SparkId[], label: LabelName): number {
  const given = new Set(ids)
  return addLabels(
    doc.sparks.filter((spark) => given.has(spark.id)),
    [label]
  )
}
