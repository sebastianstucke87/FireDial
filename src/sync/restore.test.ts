// A backup restored in one browser while others sync: all of them have what's in it then, and what they made meanwhile.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { exportParts, readBackup } from '../backup.ts'
import { addIcons, readIcons } from '../icons.ts'
import { allocSpark, allocView, canonicalize, emptyDoc, LabelName, newThumbId, normalViews, SparkUrl, toLabel } from '../model.ts'
import type { Doc } from '../model.ts'
import { addChecks } from '../offline.ts'
import { Store, thumbKey } from '../store.ts'
import { Sync } from '../sync.ts'
import { FakeCloud, memory, queueLock } from './fakecloud.ts'
import { plain } from './read.ts'

const OLD_IMAGE = 'data:image/png;base64,AAAA'
const NEW_IMAGE = 'data:image/png;base64,BBBB'
interface Browser {
  kv: ReturnType<typeof memory>
  store: Store
  sync: Sync
}

function world() {
  const clock = { now: 1_800_000_000_000 }
  const cloud = new FakeCloud({ now: () => clock.now })
  const open = async (device: string, prepare?: (doc: Doc) => void): Promise<Browser> => {
    const kv = memory()
    const store = new Store(
      kv,
      queueLock(),
      () => Promise.resolve(0),
      () => clock.now
    )
    await store.load()
    if (prepare) {
      await store.commit(
        (doc) => {
          prepare(doc)
          return undefined
        },
        { thumbs: images }
      )
    }
    const sync = new Sync(store, kv, cloud, () => clock.now)
    await sync.start(device)
    return { kv, store, sync }
  }
  // Until nobody has news for the others.
  const settle = async (...browsers: Browser[]): Promise<void> => {
    for (let round = 0; round < 3; round++) {
      for (const { sync } of browsers) {
        clock.now += 60_000
        await sync.run(true)
      }
    }
  }
  return { clock, cloud, open, settle }
}

const IMAGES = new Map([OLD_IMAGE, NEW_IMAGE].map((src) => [src, newThumbId()]))
const images = Object.fromEntries([...IMAGES].map(([src, id]) => [id, src]))
function spark(doc: Doc, name: string, labels: string[] = [], image = ''): void {
  allocSpark(doc, {
    title: toLabel(name),
    url: SparkUrl.parse(`https://${name}.example/`),
    thumb: IMAGES.get(image) ?? null,
    labels: labels.map((label) => LabelName.parse(label))
  })
}
const titles = (doc: Doc): string[] => doc.sparks.map(({ title }) => title)
const add = ({ store }: Browser, name: string): Promise<boolean> =>
  store.commit((doc) => {
    spark(doc, name)
    return undefined
  })
const imagesOf = ({ kv, store }: Browser): unknown[] => store.doc.sparks.map(({ thumb }) => thumb && kv.data.get(thumbKey(thumb)))

// As the page does it: the data in one go, then its icons and checks.
async function restore({ kv, store }: Browser, text: string): Promise<void> {
  const data = readBackup(text, store.doc.prefs.mergeDuplicates)
  await store.replaceAll(data)
  await addIcons(kv, data.icons)
  await addChecks(kv, data.checks)
}

// What the backup has: another order, labels, a filter, settings, a preview, an icon and a check.
function saved(): { doc: Doc; text: string } {
  const doc = emptyDoc()
  spark(doc, 'second', ['news'], OLD_IMAGE)
  spark(doc, 'first', ['mail', 'news'])
  doc.sparks.reverse()
  const view = allocView(doc, 'Reading')
  Object.assign(view.rule, { include: [LabelName.parse('news')], words: ['rome'], all: true })
  view.sort = 'date'
  doc.labels = ['news', 'mail', 'unused'].map((name) => LabelName.parse(name))
  doc.arranged = ['unused', 'news', 'mail'].map((name) => LabelName.parse(name))
  doc.prefs.columns = 7
  canonicalize(doc)
  const text = exportParts(
    doc,
    new Map([[IMAGES.get(OLD_IMAGE) ?? newThumbId(), OLD_IMAGE]]),
    new Map([['https://first.example', OLD_IMAGE]]),
    new Map([['https://second.example/', { at: 5, offline: true }]])
  ).join('')
  return { doc, text }
}
// Without the ids: a restore gives new ones.
const shown = (doc: Doc): unknown => ({
  sparks: doc.sparks.map(({ title, url, labels }) => [title, url, labels]),
  views: doc.views.map(({ kind, title, sort, rule }) => [kind, title, sort, rule]),
  lists: [doc.labels, doc.arranged],
  prefs: doc.prefs
})

test('a restore: every browser has exactly the backup, with its previews, icons and checks', async () => {
  const { open, settle } = world()
  const a = await open('A', (doc) => {
    for (const name of ['old', 'gone', 'first']) spark(doc, name, ['mail', 'private'], NEW_IMAGE)
    allocView(doc, 'Old')
    doc.prefs.columns = 3
  })
  const [b, c] = [await open('B'), await open('C')]
  assert.deepEqual(titles(c.store.doc), ['old', 'gone', 'first'])
  const { doc, text } = saved()
  await restore(a, text)
  await settle(a, b, c)
  for (const each of [a, b, c, await open('D')]) {
    assert.deepEqual(shown(each.store.doc), shown(doc))
    assert.equal(plain(each.store.doc), plain(a.store.doc))
    assert.deepEqual(imagesOf(each), [null, OLD_IMAGE])
    assert.deepEqual([...(await readIcons(each.kv, new Set(['https://first.example'])))], [['https://first.example', OLD_IMAGE]])
    assert.deepEqual(each.kv.data.get('check:https://second.example/'), { at: 5, offline: true })
  }
})

test('a restore while others make and change something: what is new stays, and a change brings its spark back', async () => {
  for (const isLater of [false, true]) {
    const { open, settle } = world()
    const a = await open('A', (doc) => {
      for (const name of ['old', 'gone']) spark(doc, name)
    })
    const b = await open('B')
    const others = async (): Promise<void> => {
      await add(b, 'new')
      await b.store.commit((doc) => {
        allocView(doc, 'New')
        for (const each of doc.sparks) if (each.title === 'old') each.title = toLabel('changed')
        return undefined
      })
    }
    if (!isLater) await others()
    await restore(a, saved().text)
    if (isLater) await others()
    await settle(...(isLater ? [a, b] : [b, a]))
    for (const { store } of [a, b]) {
      assert.deepEqual(titles(store.doc).toSorted(), ['changed', 'first', 'new', 'second'])
      assert.deepEqual(
        normalViews(store.doc.views)
          .map(({ title }) => title)
          .toSorted(),
        ['New', 'Reading']
      )
      assert.equal(plain(store.doc), plain(a.store.doc))
    }
  }
})

test('the same backup restored in two browsers at once: both sets are there, as one with duplicates merged', async () => {
  for (const merge of [true, false]) {
    const { open, settle } = world()
    const a = await open('A', (doc) => {
      doc.prefs.mergeDuplicates = merge
      spark(doc, 'old')
    })
    const b = await open('B')
    const { doc } = saved()
    doc.prefs.mergeDuplicates = merge
    const text = exportParts(doc, new Map()).join('')
    await restore(a, text)
    await restore(b, text)
    await settle(a, b)
    for (const { store } of [a, b]) {
      assert.deepEqual(titles(store.doc).toSorted(), merge ? ['first', 'second'] : ['first', 'first', 'second', 'second'])
      assert.equal(plain(store.doc), plain(a.store.doc))
    }
  }
})

test('a file from the first releases: what it lacks is as in any restore, and the same in every browser', async () => {
  const { open, settle } = world()
  const a = await open('A', (doc) => {
    spark(doc, 'old', ['mail'])
    doc.prefs.columns = 3
  })
  const b = await open('B')
  await restore(
    a,
    JSON.stringify({
      format: 'firedial',
      views: [{ id: 1, kind: 'normal', title: 'Work', sort: 'name', order: [4], rule: { all: false, include: ['Work'], exclude: [], words: [] } }],
      sparks: [
        { id: 4, title: 'two', url: 'https://two.example/', thumb: OLD_IMAGE, labels: ['Work'] },
        { id: 2, title: 'one', url: 'https://one.example/', thumb: '', labels: [] }
      ]
    })
  )
  const wanted = plain(a.store.doc)
  await settle(a, b)
  for (const each of [a, b]) {
    assert.equal(plain(each.store.doc), wanted)
    assert.deepEqual(titles(each.store.doc), ['two', 'one'])
    assert.deepEqual(imagesOf(each), [OLD_IMAGE, null])
  }
})

test('a restore in a browser that is closed before it could sync: sent with the next start', async () => {
  const { clock, cloud, open, settle } = world()
  const a = await open('A', (doc) => {
    spark(doc, 'old')
  })
  const b = await open('B')
  await restore(a, saved().text)
  const store = new Store(
    a.kv,
    queueLock(),
    () => Promise.resolve(0),
    () => clock.now
  )
  await store.load()
  const again = { kv: a.kv, store, sync: new Sync(store, a.kv, cloud, () => clock.now) }
  await settle(again, b)
  assert.deepEqual(titles(b.store.doc), ['first', 'second'])
  assert.equal(plain(b.store.doc), plain(store.doc))
})
