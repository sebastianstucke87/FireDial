import assert from 'node:assert/strict'
import { test } from 'vitest'
import * as z from 'zod/mini'

import { parseBackup } from './backup.ts'
import {
  addTo,
  allocSpark,
  allocView,
  defaultPrefs,
  emptyDoc,
  LabelName,
  LimitError,
  LIMITS,
  makeView,
  newThumbId,
  SparkId,
  SparkUrl,
  toLabel,
  ViewId
} from './model.ts'
import type { Doc, Filter, Spark } from './model.ts'
import { Store, thumbKey } from './store.ts'
import type { KeyValue, Lock } from './store.ts'

// Small limits: the limit tests then build 1,000 sparks, not 100,000, which matters for mutation testing.
Object.assign(LIMITS, { views: 20, sparks: 1000 })

// Storage with the semantics Firefox has: values cloned on the way in and out, one change event per write.
function memory(initial: Record<string, unknown> = {}): KeyValue & { data: Map<string, unknown> } {
  const data = new Map(Object.entries(initial))
  const listeners: ((keys: ReadonlySet<string>) => void)[] = []
  const notify = (keys: string[]): void => {
    for (const listener of listeners) listener(new Set(keys))
  }
  return {
    data,
    get(keys) {
      const list = [keys].flat()
      return Promise.resolve(Object.fromEntries(list.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))])))
    },
    set(items) {
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value))
      notify(Object.keys(items))
      return Promise.resolve()
    },
    remove(keys) {
      for (const key of [keys].flat()) data.delete(key)
      return Promise.resolve()
    },
    onChanged(listener) {
      listeners.push(listener)
    }
  }
}

// One queue, like navigator.locks across tabs.
function queue(): Lock {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
}

const url = (text: string): SparkUrl => SparkUrl.parse(text)

function addSpark(doc: Doc, title: string, viewId?: ViewId): Spark {
  const spark = allocSpark(doc, { title: toLabel(title), url: url(`https://${title}.example/`), thumb: null })
  const view = doc.views.find((each) => each.id === viewId)
  if (view) addTo([spark], view)
  return spark
}

const add = (store: Store, title: string): Promise<boolean> =>
  store.commit((doc) => {
    addSpark(doc, title)
    return undefined
  })

const titles = (store: Store): string[] => store.doc.sparks.map((spark) => spark.title)

// Both states of merging duplicates: kept (as before the setting came) and merged.
const STATES = [false, true] as const
const state = (merge: boolean): string => (merge ? 'duplicates merged' : 'duplicates kept')

async function merging(kv: ReturnType<typeof memory>, store: Store, merge: boolean): Promise<void> {
  kv.data.set('prefs', { ...defaultPrefs(), mergeDuplicates: merge })
  await store.load()
}

async function tabs(count: number, kv = memory()): Promise<Store[]> {
  const lock = queue()
  const stores = Array.from({ length: count }, () => new Store(kv, lock))
  for (const store of stores) await store.load()
  return stores
}

test('undo and redo walk through changes', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  await add(store, 'a')
  await add(store, 'b')
  await store.undo()
  assert.deepEqual(titles(store), ['a'])
  await store.undo()
  assert.deepEqual(titles(store), [])
  assert.equal(store.canUndo, false)
  await store.redo()
  await store.redo()
  assert.deepEqual(titles(store), ['a', 'b'])
  assert.equal(store.canRedo, false)
})

test('a new change after undo drops the redo steps', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  await add(store, 'b')
  await store.undo()
  await add(store, 'c')
  assert.equal(store.canRedo, false)
  assert.deepEqual(titles(store), ['a', 'c'])
  assert.equal([...kv.data.keys()].filter((key) => key.startsWith('step:')).length, 2)
})

test('#18: tabs share one history', async () => {
  const [first, second] = await tabs(2)
  assert.ok(first && second)
  await add(first, 'a')
  assert.equal(await second.refresh(), true)
  assert.equal(second.canUndo, true)
  await second.undo()
  await first.refresh()
  assert.deepEqual(titles(first), [])
  assert.equal(first.canRedo, true)
})

test('history survives a restart', async () => {
  const kv = memory()
  const [before] = await tabs(1, kv)
  assert.ok(before)
  await add(before, 'a')
  const [after] = await tabs(1, kv)
  assert.ok(after)
  assert.equal(after.canUndo, true)
  await after.undo()
  assert.deepEqual(titles(after), [])
})

test('tabs writing at once lose nothing', async () => {
  const [first, second] = await tabs(2)
  assert.ok(first && second)
  await Promise.all([add(first, 'a'), add(second, 'b'), add(first, 'c'), add(second, 'd')])
  await first.refresh()
  assert.equal(first.doc.sparks.length, 4)
})

test('undo restores a removed spark at its place, image included', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  const thumb = newThumbId()
  await store.commit(
    (doc) => {
      addSpark(doc, 'a')
      const spark = addSpark(doc, 'b')
      spark.thumb = thumb
      addSpark(doc, 'c')
      return undefined
    },
    { thumbs: { [thumb]: 'data:image' } }
  )
  await store.commit((doc) => {
    doc.sparks = doc.sparks.filter((spark) => spark.title !== 'b')
    return undefined
  })
  await store.undo()
  assert.deepEqual(titles(store), ['a', 'b', 'c'])
  assert.equal((await store.thumbs([thumb])).get(thumb), 'data:image')
})

test('undo restores a removed view with its sparks and returns to it', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  let viewId: ViewId | undefined
  await store.commit((doc) => {
    const view = allocView(doc, 'Linux')
    viewId = view.id
    addSpark(doc, 'distrosea', view.id)
    return view.id
  })
  assert.ok(viewId !== undefined)
  const shown = viewId
  await store.commit(
    (doc) => {
      doc.sparks = []
      doc.views = doc.views.filter((view) => view.id !== shown)
      return undefined
    },
    { active: shown }
  )
  assert.equal(store.doc.views.length, 1)
  assert.equal(await store.undo(), shown)
  assert.equal(store.doc.views.length, 2)
  assert.deepEqual(titles(store), ['distrosea'])
})

test('removing every view leaves All', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  await store.commit((doc) => {
    doc.views = []
    return undefined
  })
  assert.deepEqual(
    store.doc.views.map((view) => view.kind),
    ['all']
  )
  assert.notEqual(store.doc.views[0]?.id, 0)
})

test('a change touching nothing leaves no step', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  await store.commit(() => undefined)
  assert.equal(store.canUndo, false)
})

for (const merge of STATES) {
  test(`#13: limits refuse a change and leave the doc alone; merged duplicates count once (${state(merge)})`, async () => {
    const kv = memory()
    const [store] = await tabs(1, kv)
    assert.ok(store)
    await merging(kv, store, merge)
    const commit = store.commit((doc) => {
      for (let count = 0; count <= LIMITS.sparks; count++) addSpark(doc, 'x')
      return undefined
    })
    if (merge) {
      await commit
      assert.equal(store.doc.sparks.length, 1)
      assert.equal(store.canUndo, true)
      return
    }
    await assert.rejects(commit, LimitError)
    assert.equal(store.doc.sparks.length, 0)
    assert.equal(store.canUndo, false)
  })
}

test('#13: the oldest undo steps fall off', async () => {
  const kv = memory({ schema: 4, history: { first: 5, cursor: 5 + LIMITS.undo, end: 5 + LIMITS.undo } })
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  const history = kv.data.get('history')
  assert.deepEqual(history, { first: 6, cursor: 6 + LIMITS.undo, end: 6 + LIMITS.undo })
})

test('the first start runs once: a second load changes nothing', async () => {
  const kv = memory({ views: [], sparks: [] })
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  const [again] = await tabs(1, kv)
  assert.ok(again)
  assert.deepEqual(titles(again), ['a'])
})

test('import replaces everything and clears history', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'old')
  const before = store.doc.nextSparkId
  await store.replaceAll({
    views: [{ key: 7, kind: 'normal', title: LabelName.parse('Imported'), sort: 'manual', rule: TRIP, order: [40] }],
    sparks: [{ key: 40, title: toLabel('new'), url: url('https://new.example/'), src: 'data:new', labels: [LabelName.parse('Imported')] }],
    labels: [LabelName.parse('kept')],
    arranged: [LabelName.parse('kept')],
    prefs: { ...store.doc.prefs, labelSort: 'address' }
  })
  assert.deepEqual(ruleOf(store), TRIP)
  assert.equal(store.doc.prefs.labelSort, 'address')
  assert.deepEqual(store.doc.labels, ['kept'])
  assert.deepEqual(kv.data.get('labels'), ['kept'])
  assert.deepEqual(kv.data.get('history'), { first: 0, cursor: 0, end: 0 })
  assert.deepEqual(titles(store), ['new'])
  assert.equal(store.canUndo, false)
  assert.ok(SparkId.parse(store.doc.sparks[0]?.id) >= before)
  assert.equal([...kv.data.keys()].filter((key) => key.startsWith('step:')).length, 0)
})

for (const merge of STATES) {
  test(`import: sparks and views keep their order and, by date, their age (${state(merge)})`, async () => {
    const kv = memory()
    const [store] = await tabs(1, kv)
    assert.ok(store)
    await merging(kv, store, merge)
    const rule = { all: false, include: [], exclude: [], words: [], order: [] }
    const view = (key: number, title: string) => ({ key, kind: 'normal' as const, title: LabelName.parse(title), sort: 'manual' as const, rule, order: [] })
    const spark = (key: number) => ({ key, title: toLabel(`s${key}`), url: url(`https://s${key}.example/`), src: '', labels: [] })
    await store.replaceAll({
      views: [view(8, 'C'), view(4, 'A'), view(6, 'B')],
      sparks: [spark(5), spark(1), spark(3)],
      labels: [],
      arranged: [],
      prefs: { ...store.doc.prefs, viewSort: 'date' }
    })
    assert.deepEqual(titles(store), ['s5', 's1', 's3'])
    const byAge = (items: readonly { id: number; title: string }[]): string[] => items.toSorted((a, b) => a.id - b.id).map((item) => item.title)
    assert.deepEqual(byAge(store.doc.sparks), ['s1', 's3', 's5'])
    const views = store.doc.views.filter((each) => each.kind === 'normal')
    assert.deepEqual(
      views.map((each) => each.title),
      ['C', 'A', 'B']
    )
    assert.deepEqual(byAge(views), ['A', 'B', 'C'])
    assert.equal(new Set(store.doc.views.map((each) => each.id)).size, store.doc.views.length)
    assert.equal(store.doc.prefs.viewSort, 'date', 'the sort comes along')
  })
}

for (const merge of STATES) {
  test(`import: sparks and views without an id count as the newest, the others keep their age (${state(merge)})`, async () => {
    const kv = memory()
    const [store] = await tabs(1, kv)
    assert.ok(store)
    await merging(kv, store, merge)
    const ids = [5, null, 1, undefined, 3, 'x', 2]
    const names = ['five', 'none A', 'one', 'none B', 'three', 'none C', 'two']
    const data = parseBackup({
      format: 'firedial',
      views: ids.map((id, index) => ({ id, kind: 'normal', title: names[index], sort: 'manual', order: [2, 5, 3, 1], rule: { all: true } })),
      sparks: ids.map((id, index) => ({ id, title: names[index], url: `https://s${index}.example/` })),
      prefs: { mergeDuplicates: merge }
    })
    await store.replaceAll(data)
    const byAge = (items: readonly { id: number; title: string }[]): string[] => items.toSorted((a, b) => a.id - b.id).map((item) => item.title)
    const oldestFirst = ['one', 'two', 'three', 'five', 'none A', 'none B', 'none C']
    const views = store.doc.views.filter((each) => each.kind === 'normal')
    assert.deepEqual(titles(store), names, 'in the order of the file')
    assert.deepEqual(byAge(store.doc.sparks), oldestFirst)
    assert.deepEqual(
      views.map((each) => each.title),
      names
    )
    assert.deepEqual(byAge(views), oldestFirst)
    for (const { order } of views) {
      const shown: (string | undefined)[] = order.map((id) => store.doc.sparks.find((spark) => spark.id === id)?.title)
      assert.deepEqual(shown, ['two', 'five', 'three', 'one', 'none A', 'none B', 'none C'], 'its own order, then the others')
    }
  })
}

test('collectGarbage keeps images the history can reach and drops the rest', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const [one, two] = [newThumbId(), newThumbId()]
  await store.commit(
    (doc) => {
      addSpark(doc, 'a').thumb = one
      return undefined
    },
    { thumbs: { [one]: 'data:one' } }
  )
  await store.commit(
    (doc) => {
      const spark = doc.sparks[0]
      if (spark) spark.thumb = two
      return undefined
    },
    { thumbs: { [two]: 'data:two' } }
  )
  assert.equal(await store.collectGarbage(), 0)
  await store.undo()
  await store.undo() // back to no sparks; both images only reachable through redo
  assert.equal(await store.collectGarbage(), 0)
  await add(store, 'b') // drops the redo steps
  assert.equal(await store.collectGarbage(), 2)
  assert.equal(kv.data.has(thumbKey(one)), false)
  assert.equal(kv.data.has(thumbKey(two)), false)
})

test('colors are kept per image, and go with the image', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const [kept, dropped] = [newThumbId(), newThumbId()]
  await store.commit(
    (doc) => {
      addSpark(doc, 'a').thumb = kept
      addSpark(doc, 'b').thumb = dropped
      return undefined
    },
    { thumbs: { [kept]: 'data:kept', [dropped]: 'data:dropped' } }
  )
  await store.saveFills(
    new Map([
      [kept, { wide: '#112233', square: '' }],
      [dropped, { wide: '#445566', square: '#445566' }]
    ])
  )
  await store.commit((doc) => {
    doc.sparks = doc.sparks.filter((spark) => spark.thumb === kept)
    return undefined
  })
  for (const key of [...kv.data.keys()].filter((name) => name.startsWith('step:'))) kv.data.delete(key) // nothing can undo back to the image
  await kv.set({ history: { first: 0, cursor: 0, end: 0 } })
  await store.load()
  await store.collectGarbage()
  assert.deepEqual([...(await store.fills())], [[kept, { wide: '#112233', square: '' }]])
  assert.deepEqual([...(await store.thumbIds())], [kept], 'the dropped image is no longer listed')
})

// Storage that also tells which keys each write had.
function spied(initial: Record<string, unknown> = {}): ReturnType<typeof memory> & { writes: string[][] } {
  const kv = memory(initial)
  const writes: string[][] = []
  return {
    ...kv,
    set(items) {
      writes.push(Object.keys(items).sort())
      return kv.set(items)
    },
    writes
  }
}

const stepCount = (kv: ReturnType<typeof memory>): number => [...kv.data.keys()].filter((key) => key.startsWith('step:')).length

test('the first start sets up an empty FireDial at revision 1, a later one reads what is there', async () => {
  const kv = spied()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  assert.equal(store.revision, 1)
  assert.deepEqual(kv.data.get('history'), { first: 0, cursor: 0, end: 0 })
  assert.deepEqual(
    store.doc.views.map((view) => view.title),
    ['All']
  )
  await store.commit((doc) => {
    allocView(doc, 'Work')
    doc.prefs.columns = 7
    return undefined
  })
  assert.equal(store.revision, 2)
  const writes = kv.writes.length
  const [again] = await tabs(1, kv)
  assert.ok(again)
  assert.equal(kv.writes.length, writes, 'no write')
  assert.equal(again.revision, 2)
  assert.equal(again.doc.prefs.columns, 7)
  assert.equal(again.doc.nextViewId, 4)
})

test('broken stored data reads as empty', async () => {
  const kv = memory({ schema: 4, rev: 'x', views: 'x', sparks: 7, labels: 'x', prefs: null, nextIds: 'x', history: 'x' })
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const views = [makeView(ViewId.parse(3), 'all', LabelName.parse('All'))]
  assert.deepEqual(store.doc, { ...emptyDoc(), views, nextViewId: 4 })
  assert.equal(store.revision, 0)
  assert.equal(store.canUndo, false)
  assert.equal(store.canRedo, false)
})

test('a change writes only what it touched, and counts the revision up', async () => {
  const kv = spied()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const write = async (mutate: (doc: Doc) => void): Promise<string[]> => {
    kv.writes.length = 0
    await store.commit((doc) => {
      mutate(doc)
      return undefined
    })
    return kv.writes.flat().filter((key) => !key.startsWith('step:'))
  }
  assert.deepEqual(await write((doc) => addSpark(doc, 'a')), ['history', 'nextIds', 'rev', 'sparks', 'views'])
  assert.deepEqual(await write((doc) => allocView(doc, 'Work')), ['history', 'nextIds', 'rev', 'views'])
  assert.deepEqual(await write((doc) => doc.views.reverse()), ['history', 'nextIds', 'rev', 'views'])
  assert.deepEqual(
    await write((doc) => {
      doc.prefs.columns = 6
    }),
    ['history', 'nextIds', 'prefs', 'rev']
  )
  assert.deepEqual(await write((doc) => doc.labels.push(LabelName.parse('kept'))), ['history', 'labels', 'nextIds', 'rev'])
  await store.undo()
  assert.equal(store.revision, 7)
  kv.writes.length = 0
  await store.undo()
  assert.deepEqual(kv.writes, [['history', 'nextIds', 'prefs', 'rev']])
  assert.equal(store.revision, 8)
})

test('only a commit at the expected revision goes through', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  const addA = (doc: Doc): undefined => {
    addSpark(doc, 'a')
    return undefined
  }
  assert.equal(await store.commit(addA, { ifRevision: 0 }), false)
  assert.deepEqual(titles(store), [])
  assert.equal(await store.commit(addA, { ifRevision: 1 }), true)
  assert.deepEqual(titles(store), ['a'])
})

test('undo returns to the view shown before, redo to the one shown after', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  const work = ViewId.parse(5)
  const home = ViewId.parse(0)
  await store.commit(
    (doc) => {
      addSpark(doc, 'a')
      return undefined
    },
    { active: work }
  )
  assert.equal(await store.undo(), work)
  assert.equal(await store.redo(), work)
  await store.commit((doc) => {
    addSpark(doc, 'b')
    return home
  })
  assert.equal(await store.undo(), null)
  assert.equal(await store.redo(), home)
})

for (const merge of STATES) {
  test(`data from outside may go over the limits (${state(merge)})`, async () => {
    const kv = memory()
    const [store] = await tabs(1, kv)
    assert.ok(store)
    await merging(kv, store, merge)
    await store.commit(
      (doc) => {
        for (let count = 0; count <= LIMITS.sparks; count++) addSpark(doc, 'x')
        return undefined
      },
      { unchecked: true }
    )
    assert.equal(store.doc.sparks.length, merge ? 1 : LIMITS.sparks + 1)
  })
}

test('undo keeps exactly the limit of steps after older ones went', async () => {
  const end = 4 + LIMITS.undo
  const kv = memory({ schema: 4, history: { first: 5, cursor: end, end } })
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  assert.deepEqual(kv.data.get('history'), { first: 5, cursor: end + 1, end: end + 1 })
})

test('undo keeps exactly the limit of steps, the oldest one goes', async () => {
  const end = LIMITS.undo - 1
  const kv = memory({ schema: 4, history: { first: 0, cursor: end, end }, 'step:0': {} })
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  assert.deepEqual(kv.data.get('history'), { first: 0, cursor: LIMITS.undo, end: LIMITS.undo })
  assert.ok(kv.data.has('step:0'))
  await add(store, 'b')
  assert.deepEqual(kv.data.get('history'), { first: 1, cursor: LIMITS.undo + 1, end: LIMITS.undo + 1 })
  assert.ok(!kv.data.has('step:0'))
})

test('a new change after undo removes the redo steps from storage, images are only listed when there are some', async () => {
  const kv = spied()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  await add(store, 'b')
  await store.undo()
  await store.undo()
  assert.equal(stepCount(kv), 2)
  kv.writes.length = 0
  await add(store, 'c')
  assert.equal(stepCount(kv), 1)
  assert.ok(!kv.writes.flat().includes('thumbIndex'))
})

test('undo and redo with nothing to go to write nothing, but catch up with the other tabs', async () => {
  const kv = spied()
  const [a, b] = await tabs(2, kv)
  assert.ok(a && b)
  await add(b, 'x')
  await b.undo()
  const writes = kv.writes.length
  assert.equal(await b.undo(), null)
  assert.equal(kv.writes.length, writes)
  assert.equal(await a.undo(), null)
  assert.equal(kv.writes.length, writes)
  assert.equal(a.canRedo, true, 'a caught up')
  await b.redo()
  const revision = b.revision
  assert.equal(await b.redo(), null)
  assert.equal(b.revision, revision)
  assert.equal(b.canUndo, true)
})

test('a lost undo step still moves through the history', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await add(store, 'a')
  kv.data.delete('step:0')
  assert.equal(await store.undo(), null)
  assert.equal(store.canUndo, false)
  assert.deepEqual(titles(store), ['a'])
})

test('other tabs hear about changes, not about colors, and refresh tells whether there was news', async () => {
  const kv = memory()
  const [a, b] = await tabs(2, kv)
  assert.ok(a && b)
  let heard = 0
  a.watch(() => {
    heard += 1
  })
  assert.equal(await a.refresh(), false)
  await add(b, 'x')
  assert.equal(heard, 1)
  await b.saveFills(new Map())
  assert.equal(heard, 1)
  assert.equal(await a.refresh(), true)
  assert.deepEqual(titles(a), ['x'])
})

for (const merge of STATES) {
  test(`import: views keep their order by key, unknown keys drop out, every image is kept, the old ones go (${state(merge)})`, async () => {
    const kv = memory()
    const [store] = await tabs(1, kv)
    assert.ok(store)
    await merging(kv, store, merge)
    const old = newThumbId()
    await store.commit(
      (doc) => {
        addSpark(doc, 'old').thumb = old
        return undefined
      },
      { thumbs: { [old]: 'data:old' } }
    )
    await store.saveFills(new Map([[old, { wide: '#000000', square: '#000000' }]]))
    const many = 450
    const rule = { all: false, include: [], exclude: [], words: [], order: [] }
    const one = LabelName.parse('One')
    const first = await store.replaceAll({
      views: [
        { key: 0, kind: 'normal', title: one, sort: 'manual', rule, order: [9, 2, 1] },
        { key: 1, kind: 'all', title: LabelName.parse('Everything'), sort: 'name', rule, order: [] },
        { key: 2, kind: 'normal', title: LabelName.parse('one'), sort: 'manual', rule, order: [] }
      ],
      sparks: [
        { key: 1, title: toLabel('p'), url: url('https://p.example/'), src: '', labels: [one] },
        { key: 2, title: toLabel('two'), url: url('https://two.example/'), src: '', labels: [one] },
        ...Array.from({ length: many }, (_, index) => ({
          key: 100 + index,
          title: toLabel(`p${index}`),
          url: url('https://p.example/'),
          src: `data:${index}`,
          labels: []
        }))
      ],
      labels: [],
      arranged: [],
      prefs: store.doc.prefs
    })
    const last = `p${many - 1}`
    assert.deepEqual(
      store.doc.views.map((view) => [view.kind, view.title, view.sort]),
      [
        ['normal', 'One', 'manual'],
        ['all', 'All', 'name'],
        ['normal', 'one', 'manual']
      ],
      'two may be called the same; All keeps its own title'
    )
    assert.equal(first, store.doc.views[1]?.id, 'All shows first')
    const [view] = store.doc.views
    assert.ok(view)
    assert.deepEqual(
      view.order.map((id) => store.doc.sparks.find((spark) => spark.id === id)?.title),
      ['two', merge ? last : 'p'],
      'merged: the newest copy, in the place of the highest'
    )
    const ids = store.doc.sparks.flatMap((spark) => (spark.thumb ? [spark.thumb] : []))
    assert.equal(ids.length, merge ? 1 : many)
    const images = await store.thumbs(ids)
    assert.equal(images.get(ids.at(-1) ?? newThumbId()), `data:${many - 1}`)
    assert.deepEqual(kv.data.get('thumbIndex'), ids, 'merged: only the image that stays is stored')
    assert.ok(!kv.data.has(thumbKey(old)))
    assert.ok(!kv.data.has('thumbFills'))
    assert.equal(store.doc.sparks.length, merge ? 2 : many + 2)
  })
}

for (const merge of STATES) {
  test(`import: an image already here keeps its id, so it doesn’t move again; merged, only the one that stays (${state(merge)})`, async () => {
    const kv = spied()
    const [store] = await tabs(1, kv)
    assert.ok(store)
    await merging(kv, store, merge)
    const [same, twice, gone] = [newThumbId(), newThumbId(), newThumbId()]
    await store.commit(
      (doc) => {
        addSpark(doc, 'same').thumb = same
        addSpark(doc, 'twice').thumb = twice
        addSpark(doc, 'gone').thumb = gone
        return undefined
      },
      { thumbs: { [same]: 'data:same', [twice]: 'data:same', [gone]: 'data:gone' } }
    )
    kv.writes.length = 0
    const rule = { all: false, include: [], exclude: [], words: [], order: [] }
    const spark = (key: number, src: string) => ({ key, title: toLabel(`s${key}`), url: url('https://s.example/'), src, labels: [] })
    await store.replaceAll({
      views: [{ key: 0, kind: 'all', title: LabelName.parse('All'), sort: 'name', rule, order: [] }],
      sparks: [spark(1, 'data:same'), spark(2, 'data:same'), spark(3, 'data:same'), spark(4, 'data:new')],
      labels: [],
      arranged: [],
      prefs: store.doc.prefs
    })
    const ids = store.doc.sparks.map((one) => one.thumb)
    if (merge) {
      assert.deepEqual(titles(store), ['s4'])
      assert.deepEqual([...(await store.thumbs(ids.flatMap((id) => (id ? [id] : [])))).values()], ['data:new'])
      for (const id of [same, twice, gone]) assert.ok(!kv.data.has(thumbKey(id)))
      return
    }
    assert.deepEqual(ids.slice(0, 2), [same, twice], 'an image on two sparks keeps both ids')
    assert.equal(new Set(ids).size, 4, 'one id per spark')
    const images = await store.thumbs(ids.flatMap((id) => (id ? [id] : [])))
    assert.deepEqual([...images.values()], ['data:same', 'data:same', 'data:same', 'data:new'])
    assert.ok(!kv.data.has(thumbKey(gone)))
    assert.ok(!kv.writes.flat().some((key) => key === thumbKey(same) || key === thumbKey(twice)), 'nor is it written again')
  })
}

for (const merge of STATES) {
  test(`import refuses more sparks than FireDial holds; merged duplicates count once (${state(merge)})`, async () => {
    const [store] = await tabs(1)
    assert.ok(store)
    const spark = { key: 0, title: toLabel('s'), url: url('https://s.example/'), src: '', labels: [] }
    const imported = store.replaceAll({
      views: [],
      sparks: Array.from({ length: LIMITS.sparks + 1 }, () => spark),
      labels: [],
      arranged: [],
      prefs: { ...store.doc.prefs, mergeDuplicates: merge }
    })
    if (!merge) {
      await assert.rejects(imported, LimitError)
      return
    }
    await imported
    assert.equal(store.doc.sparks.length, 1)
  })
}

test('only fills of image ids count', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const fill = { wide: '#000000', square: '#ffffff' }
  kv.data.set('thumbFills', { '': fill, a: fill, b: '#000000', c: { wide: '#000000' } })
  assert.deepEqual([...(await store.fills())], [['a', fill]])
})

test('the one color older versions kept for each preview goes once fills are saved', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  kv.data.set('thumbColors', { a: '#000000' })
  assert.equal((await store.fills()).size, 0)
  await store.saveFills(new Map())
  assert.ok(!kv.data.has('thumbColors'))
})

test('collectGarbage with nothing to drop writes nothing, and steps it cannot read do not stop it', async () => {
  const kv = spied()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const live = newThumbId()
  await store.commit(
    (doc) => {
      addSpark(doc, 'a').thumb = live
      return undefined
    },
    { thumbs: { [live]: 'data:a' } }
  )
  kv.data.set('step:0', 'garbage')
  const writes = kv.writes.length
  assert.equal(await store.collectGarbage(), 0)
  assert.equal(kv.writes.length, writes)
  assert.deepEqual(kv.data.get('thumbIndex'), [live])
})

test('an import is one revision on, for every tab, and shows All', async () => {
  const kv = memory()
  const [a, b] = await tabs(2, kv)
  assert.ok(a && b)
  const before = a.revision
  const all = await a.replaceAll({
    views: [],
    sparks: [{ key: 1, title: toLabel('x'), url: url('https://x.example/'), src: '', labels: [] }],
    labels: [],
    arranged: [],
    prefs: a.doc.prefs
  })
  assert.equal(a.revision, before + 1)
  assert.equal(all, a.doc.views.find((view) => view.kind === 'all')?.id)
  assert.equal(await b.refresh(), true)
  assert.equal(b.revision, before + 1)
  assert.equal(b.doc.sparks.length, 1)
})

test('a set-up FireDial loads without waiting for the other tabs', async () => {
  const kv = memory()
  await tabs(1, kv)
  const store = new Store(kv, () => Promise.reject(new Error('waited for the lock')))
  await store.load()
  assert.equal(store.revision, 1)
})

test('a first start in two tabs at once sets up FireDial only once', async () => {
  const kv = memory()
  const other = new Store(kv, queue())
  const store = new Store(kv, async (task) => {
    await other.load() // the other tab got the lock first
    await add(other, 'theirs')
    return task()
  })
  await store.load()
  assert.deepEqual(titles(store), ['theirs'])
})

test('a change touching nothing still catches up with the other tabs', async () => {
  const [a, b] = await tabs(2)
  assert.ok(a && b)
  await add(b, 'x')
  assert.equal(await a.commit(() => undefined), true)
  assert.deepEqual(titles(a), ['x'])
})

test('the images stored here are listed as they are, without the ones gone missing', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const [one, two, lost] = [newThumbId(), newThumbId(), newThumbId()]
  await store.commit(
    (doc) => {
      addSpark(doc, 'a').thumb = one
      addSpark(doc, 'b').thumb = two
      addSpark(doc, 'c').thumb = lost
      return undefined
    },
    { thumbs: { [one]: 'data:a', [two]: 'data:a', [lost]: 'data:lost' } }
  )
  kv.data.delete(thumbKey(lost))
  assert.deepEqual([...(await store.images())], ['data:a'])
})

const sameAddress = (store: Store, title: string, src = ''): Promise<boolean> => {
  const thumb = src ? newThumbId() : null
  return store.commit(
    (doc) => {
      allocSpark(doc, { title: toLabel(title), url: url('https://same.example/'), thumb })
      return undefined
    },
    thumb ? { thumbs: { [thumb]: src } } : {}
  )
}

for (const merge of STATES) {
  test(`a spark of an address there is already (${state(merge)})`, async () => {
    const kv = memory()
    const [store, other] = await tabs(2, kv)
    assert.ok(store && other)
    await merging(kv, store, merge)
    await sameAddress(store, 'one')
    await sameAddress(store, 'two')
    assert.deepEqual(titles(store), merge ? ['two'] : ['one', 'two'])
    await other.refresh()
    assert.deepEqual(titles(other), titles(store), 'what other tabs read')
  })

  test(`an import with duplicates (${state(merge)})`, async () => {
    const [store] = await tabs(1)
    assert.ok(store)
    const spark = (key: number) => ({ key, title: toLabel(`s${key}`), url: url('https://same.example/'), src: '', labels: [LabelName.parse(`l${key}`)] })
    await store.replaceAll({ views: [], sparks: [spark(1), spark(2)], labels: [], arranged: [], prefs: { ...store.doc.prefs, mergeDuplicates: merge } })
    assert.deepEqual(
      store.doc.sparks.map((each) => [each.title, each.labels]),
      merge
        ? [['s2', ['l2', 'l1']]]
        : [
            ['s1', ['l1']],
            ['s2', ['l2']]
          ]
    )
    assert.equal(store.doc.prefs.mergeDuplicates, merge)
  })
}

test('merging: the name of keep stays', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  await sameAddress(store, 'mine')
  let kept: SparkId | undefined
  await store.commit(
    (doc) => {
      kept = doc.sparks[0]?.id
      allocSpark(doc, { title: toLabel('from the page'), url: url('https://same.example'), thumb: null })
      return undefined
    },
    { keep: () => kept }
  )
  assert.deepEqual(titles(store), ['mine'])
  assert.equal(store.doc.sparks[0]?.id, kept)
})

test('merging: the sharpest preview stays, stored or new; none never wins', async () => {
  const kv = memory()
  const measured: string[] = []
  const store = new Store(kv, queue(), (src) => {
    measured.push(src)
    return Promise.resolve(src.length)
  })
  await store.load()
  await merging(kv, store, false)
  await sameAddress(store, 'plain')
  await sameAddress(store, 'sharp', 'data:sharpest')
  await sameAddress(store, 'blurry', 'data:b')
  await store.commit((doc) => {
    doc.prefs.mergeDuplicates = true
    return undefined
  })
  assert.deepEqual(titles(store), ['blurry'])
  assert.deepEqual(measured.toSorted(), ['data:b', 'data:sharpest'], 'only the previews of duplicates are read')
  const [thumb] = store.doc.sparks.map((spark) => spark.thumb)
  assert.ok(thumb)
  assert.deepEqual([...(await store.thumbs([thumb])).values()], ['data:sharpest'])
  await sameAddress(store, 'newer', 'data:less')
  const [next] = store.doc.sparks.map((spark) => spark.thumb)
  assert.ok(next)
  assert.deepEqual([...(await store.thumbs([next])).values()], ['data:sharpest'], 'a new one that is less sharp')
  await sameAddress(store, 'newest', 'data:sharpest yet')
  const [best] = store.doc.sparks.map((spark) => spark.thumb)
  assert.ok(best)
  assert.deepEqual([...(await store.thumbs([best])).values()], ['data:sharpest yet'], 'a new one that is sharper')
})

test('turning merging on is one undo step: the duplicates and the setting come back', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await merging(kv, store, false)
  await sameAddress(store, 'one')
  await sameAddress(store, 'two')
  await store.commit((doc) => {
    doc.prefs.mergeDuplicates = true
    return undefined
  })
  assert.deepEqual(titles(store), ['two'])
  await store.undo()
  assert.deepEqual(titles(store), ['one', 'two'])
  assert.equal(store.doc.prefs.mergeDuplicates, false)
  await store.redo()
  assert.deepEqual(titles(store), ['two'])
})

test('a new install merges duplicates, one from before the setting keeps them', async () => {
  const [fresh] = await tabs(1)
  assert.equal(fresh?.doc.prefs.mergeDuplicates, true)
  const kv = memory({ schema: 4, prefs: { columns: 6 }, sparks: [], views: [] })
  const [older] = await tabs(1, kv)
  assert.equal(older?.doc.prefs.mergeDuplicates, false)
})

const label = (text: string): LabelName => LabelName.parse(text)

test('labels kept without a spark are there in every tab and after a restart; undo and redo bring and take them', async () => {
  const kv = memory()
  const [store, other] = await tabs(2, kv)
  assert.ok(store && other)
  const many = Array.from({ length: LIMITS.labelsPerSpark + 5 }, (_, index) => label(`l${index}`))
  await store.commit((doc) => {
    doc.labels = many
    return undefined
  })
  await other.refresh()
  assert.deepEqual(other.doc.labels, many)
  await other.commit((doc) => {
    doc.labels = []
    return undefined
  })
  const [again] = await tabs(1, kv)
  assert.ok(again)
  assert.deepEqual(again.doc.labels, [])
  await again.undo()
  assert.deepEqual(again.doc.labels, many)
  await again.undo()
  assert.deepEqual(again.doc.labels, [])
  await again.redo()
  assert.deepEqual(again.doc.labels, many)
})

// What a FireDial with its own Unlabeled and Offline views left: its views, its settings and its undo steps.
function old(): ReturnType<typeof memory> {
  const view = (id: number, kind: string, title: string): object => ({
    id,
    kind,
    title,
    sort: 'name',
    order: [],
    rule: { all: kind === 'all', include: [], exclude: [], words: [] }
  })
  const unlabeled = view(1, 'unlabeled', 'Unlabeled')
  const side = (value: object | null, prefs: object): object => ({ sparks: [], views: [{ id: 1, value }], sparkOrder: null, viewOrder: null, prefs, active: 1 })
  return memory({
    schema: 4,
    rev: 9,
    views: [view(0, 'all', 'All'), unlabeled, view(2, 'offline', 'Offline'), view(3, 'normal', 'Work'), view(4, 'unsorted', 'Unsorted')],
    sparks: [{ id: 0, title: 'a', url: 'https://a.example/', thumb: null, labels: ['Work'] }],
    prefs: { ...defaultPrefs(), showUnlabeled: false, showOffline: true },
    nextIds: { view: 5, spark: 1 },
    history: { first: 0, cursor: 1, end: 1 },
    'step:0': { before: side(null, { showUnlabeled: true }), after: side(unlabeled, { showUnlabeled: false }) }
  })
}

test('the views an older FireDial came with are left out, and undo works', async () => {
  const kv = old()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const shape = (): unknown => store.doc.views.map((view) => [view.id, view.kind, view.title])
  const views = [
    [0, 'all', 'All'],
    [3, 'normal', 'Work']
  ]
  assert.deepEqual(shape(), views)
  assert.deepEqual(store.doc.labels, [])
  assert.equal(await store.undo(), 1)
  assert.deepEqual(shape(), views)
  await store.redo()
  assert.deepEqual(shape(), views)
})

// The filter of the one view of the user's own.
const ruleOf = (store: Store): Filter => store.doc.views.find((view) => view.kind === 'normal')?.rule ?? assert.fail('no view')
const TRIP: Filter = { all: true, include: [LabelName.parse('bus')], exclude: [], words: ['rome'], order: ['text rome', 'label bus'] }

test('the order of the chips and the sort in labels are undone and redone, also after a reload', async () => {
  const kv = memory()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  await store.commit((doc) => {
    allocView(doc, 'Trip').rule = { ...TRIP, order: [] }
    return undefined
  })
  await store.commit((doc) => {
    Object.assign(doc.views.find((view) => view.kind === 'normal')?.rule ?? {}, { order: TRIP.order })
    return undefined
  })
  await store.commit((doc) => {
    doc.prefs.labelSort = 'date'
    return undefined
  })
  const [again] = await tabs(1, kv)
  assert.ok(again)
  const seen = (): unknown => [ruleOf(again).order, again.doc.prefs.labelSort]
  assert.deepEqual(seen(), [TRIP.order, 'date'])
  await again.undo()
  assert.deepEqual(seen(), [TRIP.order, 'name'])
  await again.undo()
  assert.deepEqual(seen(), [[], 'name'])
  await again.redo()
  await again.redo()
  assert.deepEqual(seen(), [TRIP.order, 'date'])
})

test('an order that only repeats the lists of the rule is no change', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  await store.commit((doc) => {
    allocView(doc, 'Trip').rule = { ...TRIP, order: [] }
    return undefined
  })
  const { revision } = store
  await store.commit((doc) => {
    Object.assign(doc.views.find((view) => view.kind === 'normal')?.rule ?? {}, { order: ['label bus', 'text rome'] })
    return undefined
  })
  assert.equal(store.revision, revision)
  assert.deepEqual(ruleOf(store).order, [])
})

test('what an older FireDial stored has no order of chips, and labels by name; its undo steps work', async () => {
  const { order: _, ...rule } = TRIP
  const { labelSort: _sort, ...prefs } = defaultPrefs()
  const trip = (title: string): object => ({ id: 3, kind: 'normal', title, sort: 'name', order: [], rule })
  const side = (title: string, columns: number): object => ({
    sparks: [],
    views: [{ id: 3, value: trip(title) }],
    sparkOrder: null,
    viewOrder: null,
    prefs: { ...prefs, columns },
    active: 3
  })
  const kv = memory({
    schema: 4,
    rev: 9,
    views: [{ id: 0, kind: 'all', title: 'All', sort: 'name', order: [], rule: { all: true, include: [], exclude: [], words: [] } }, trip('Trip')],
    sparks: [],
    labels: [],
    arranged: [],
    prefs,
    nextIds: { view: 4, spark: 0 },
    history: { first: 0, cursor: 1, end: 1 },
    'step:0': { before: side('Before', 4), after: side('Trip', 5) }
  })
  const [store] = await tabs(1, kv)
  assert.ok(store)
  const seen = (): unknown => [store.doc.views[1]?.title, ruleOf(store), store.doc.prefs]
  assert.deepEqual(seen(), ['Trip', { ...rule, order: [] }, { ...prefs, labelSort: 'name' }])
  await store.undo()
  assert.deepEqual(seen(), ['Before', { ...rule, order: [] }, { ...prefs, columns: 4, labelSort: 'name' }])
})

test('All added to a storage without it keeps its id, whatever is changed first', async () => {
  const all = (store: Store): ViewId | undefined => store.doc.views.find((view) => view.kind === 'all')?.id
  for (const first of ['change', 'undo'] as const) {
    const kv = old()
    kv.data.set(
      'views',
      z
        .array(z.looseObject({ kind: z.string() }))
        .parse(kv.data.get('views'))
        .filter((view) => view.kind !== 'all')
    )
    const [store] = await tabs(1, kv)
    assert.ok(store)
    const id = all(store)
    assert.ok(id !== undefined)
    if (first === 'undo') await store.undo()
    for (const columns of [6, 7]) {
      await store.commit((doc) => {
        doc.prefs.columns = columns
        return undefined
      })
    }
    assert.equal(all(store), id, first)
    const [again] = await tabs(1, kv)
    assert.ok(again)
    assert.equal(all(again), id, first)
  }
})

test('an import writes its images a few at a time, each once', async () => {
  const kv = spied()
  const [store] = await tabs(1, kv)
  assert.ok(store)
  kv.writes.length = 0
  await store.replaceAll({
    views: [],
    sparks: Array.from({ length: 450 }, (_, key) => ({ key, title: toLabel('s'), url: url(`https://s${key}.example/`), src: `data:${key}`, labels: [] })),
    labels: [],
    arranged: [],
    prefs: store.doc.prefs
  })
  const images = kv.writes.map((keys) => keys.filter((key) => key.startsWith('thumb:')))
  assert.deepEqual(
    images.map((keys) => keys.length).filter((count) => count),
    [200, 200, 50]
  )
  assert.equal(new Set(images.flat()).size, 450)
  assert.ok(
    kv.writes.every((keys) => keys.length),
    'no write is empty'
  )
})

test('imported views leave out the next two ids, which an older FireDial gives to its Unlabeled and Offline', async () => {
  const [store] = await tabs(1)
  assert.ok(store)
  const { nextViewId } = store.doc
  await store.replaceAll({ views: [], sparks: [], labels: [], arranged: [], prefs: defaultPrefs() })
  assert.deepEqual(
    store.doc.views.map((view) => view.id),
    [nextViewId + 2]
  )
})

test('a change that joins the step before is one to undo with it, unless the store changed since', async () => {
  const [store = assert.fail()] = await tabs(1)
  await add(store, 'a')
  const add2 = (title: string, joins: number): Promise<boolean> =>
    store.commit(
      (doc) => {
        addSpark(doc, title)
        return undefined
      },
      { joins }
    )
  await add2('b', store.revision)
  assert.equal(store.position, 1)
  await add2('c', store.revision - 1)
  assert.equal(store.position, 2)
  await store.undo()
  assert.deepEqual(titles(store), ['a', 'b'])
  await store.undo()
  assert.deepEqual(titles(store), [])
})

test('there is nothing to undo before loading, or with a history that reads as broken', async () => {
  const kv = memory()
  assert.equal(new Store(kv, queue()).position, 0)
  await tabs(1, kv)
  kv.data.set('history', 'broken')
  const [store = assert.fail()] = await tabs(1, kv)
  assert.equal(store.position, 0)
  assert.equal(store.canUndo, false)
  await add(store, 'a')
  assert.equal(store.position, 1)
})

test('a list of images that reads as broken is empty', async () => {
  const kv = memory()
  const [store = assert.fail()] = await tabs(1, kv)
  kv.data.set('thumbIndex', 'broken')
  assert.deepEqual([...(await store.thumbIds())], [])
})

test('a change removes only undo steps that are there', async () => {
  const kv = memory()
  const missing: string[] = []
  const remove = kv.remove.bind(kv)
  kv.remove = (keys) => {
    missing.push(...[keys].flat().filter((key) => !kv.data.has(key)))
    return remove(keys)
  }
  const [store = assert.fail()] = await tabs(1, kv)
  await add(store, 'a')
  await add(store, 'b')
  await store.undo()
  await add(store, 'c')
  assert.deepEqual(missing, [])
})

const joining = (store: Store, title: string): Promise<boolean> =>
  store.commit(
    (doc) => {
      addSpark(doc, title)
      return undefined
    },
    { joins: store.revision }
  )

test('after undo, a change that would join is a step of its own', async () => {
  const [store = assert.fail()] = await tabs(1)
  await add(store, 'a')
  await add(store, 'b')
  await store.undo()
  await joining(store, 'c')
  assert.equal(store.position, 2)
  await store.undo()
  assert.deepEqual(titles(store), ['a'])
})

test('a change that would join a lost step is a step of its own', async () => {
  const kv = memory()
  const [store = assert.fail()] = await tabs(1, kv)
  await add(store, 'a')
  kv.data.delete('step:0')
  await joining(store, 'b')
  assert.equal(store.position, 2)
  assert.deepEqual(titles(store), ['a', 'b'])
})
