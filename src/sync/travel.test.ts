import assert from 'node:assert/strict'
import { test } from 'vitest'

import { diff } from '../history.ts'
import type { Step } from '../history.ts'
import { addTo, allocSpark, allocView, canonicalize, emptyDoc, LabelName, SparkUrl, ThumbId, toLabel } from '../model.ts'
import type { Doc, Spark, View } from '../model.ts'
import { travel } from './travel.ts'

const name = (text: string): LabelName => LabelName.parse(text)
const names = (...texts: string[]): LabelName[] => texts.map(name)
const url = (title: string): SparkUrl => SparkUrl.parse(`https://${title}.example`)

function add(doc: Doc, title: string): Spark {
  return allocSpark(doc, { title: toLabel(title), url: url(title), thumb: null })
}

// Sparks with these titles, in this order.
function docOf(...titles: string[]): Doc {
  const doc = emptyDoc()
  for (const title of titles) add(doc, title)
  canonicalize(doc)
  return doc
}

const titles = (doc: Doc): string[] => doc.sparks.map((spark) => spark.title)
const viewTitles = (doc: Doc): string[] => doc.views.map((view) => view.title)
const spark = (doc: Doc, title: string): Spark => doc.sparks.find((each) => each.title === title) ?? assert.fail(title)
const view = (doc: Doc, title: string): View => doc.views.find((each) => each.title === title) ?? assert.fail(title)

function without(doc: Doc, ...gone: string[]): void {
  doc.sparks = doc.sparks.filter((each) => !gone.includes(each.title))
}
function arrange(doc: Doc, ...order: string[]): void {
  doc.sparks = order.map((title) => spark(doc, title))
}

// A change made here: the doc after it, and its step.
function change(before: Doc, edit: (doc: Doc) => void): { doc: Doc; step: Step } {
  const doc = structuredClone(before)
  edit(doc)
  canonicalize(doc)
  // a copy, as a stored step is: what happens to the doc later doesn't reach it
  return { doc, step: structuredClone(diff(before, doc, null, null) ?? assert.fail('nothing changed')) }
}

// What another browser did arrives.
function elsewhere(doc: Doc, edit: (doc: Doc) => void): void {
  edit(doc)
  canonicalize(doc)
}

test("undo of a title keeps another browser's later URL, labels and preview", () => {
  const { doc, step } = change(docOf('a', 'b'), (d) => {
    spark(d, 'a').title = toLabel('mine')
  })
  elsewhere(doc, (d) => {
    Object.assign(spark(d, 'mine'), { url: url('theirs'), labels: names('work'), thumb: ThumbId.parse('new') })
  })
  travel(doc, step, 'undo')
  assert.deepEqual(doc.sparks[0], { id: 0, title: 'a', url: 'https://theirs.example', labels: ['work'], thumb: 'new' })
  travel(doc, step, 'redo')
  assert.deepEqual(doc.sparks[0], { id: 0, title: 'mine', url: 'https://theirs.example', labels: ['work'], thumb: 'new' })
})

test("undo of one's own title change wins over another browser's later title", () => {
  const { doc, step } = change(docOf('a'), (d) => {
    spark(d, 'a').title = toLabel('mine')
  })
  elsewhere(doc, (d) => {
    spark(d, 'mine').title = toLabel('theirs')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['a'])
})

test('undo of adding takes only that spark away, redo brings it back', () => {
  const { doc, step } = change(docOf('a'), (d) => void add(d, 'mine'))
  elsewhere(doc, (d) => void add(d, 'theirs'))
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['a', 'theirs'])
  travel(doc, step, 'redo')
  assert.deepEqual(titles(doc), ['a', 'theirs', 'mine'])
})

test('undo of a deletion puts the spark back at its old place', () => {
  const { doc, step } = change(docOf('a', 'b', 'c'), (d) => {
    without(d, 'b')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['a', 'b', 'c'])
  travel(doc, step, 'redo')
  assert.deepEqual(titles(doc), ['a', 'c'])
})

test('a deleted spark comes back to its place when its neighbours are gone and others were added', () => {
  const { doc, step } = change(docOf('a', 'b', 'c', 'd', 'e'), (d) => {
    without(d, 'c')
  })
  elsewhere(doc, (d) => {
    without(d, 'b', 'd')
    add(d, 'new')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['a', 'c', 'e', 'new'])
})

test('a deleted spark comes back behind its old neighbour after another browser moved sparks', () => {
  const { doc, step } = change(docOf('a', 'b', 'c', 'd'), (d) => {
    without(d, 'a', 'c')
  })
  elsewhere(doc, (d) => {
    arrange(d, 'd', 'b')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['a', 'd', 'b', 'c'])
})

test('several sparks deleted side by side come back side by side', () => {
  const { doc, step } = change(docOf('a', 'b', 'c', 'd', 'e'), (d) => {
    without(d, 'b', 'c')
  })
  elsewhere(doc, (d) => {
    arrange(d, 'e', 'd', 'a')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['e', 'd', 'a', 'b', 'c'])
})

test('undo of moving puts the order back, what others added stays behind its neighbour', () => {
  const { doc, step } = change(docOf('a', 'b', 'c'), (d) => {
    arrange(d, 'c', 'a', 'b')
  })
  elsewhere(doc, (d) => {
    add(d, 'new')
    arrange(d, 'c', 'a', 'new', 'b')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['a', 'new', 'b', 'c'])
  travel(doc, step, 'redo')
  assert.deepEqual(titles(doc), ['c', 'a', 'new', 'b'])
})

test("undo of moving leaves another browser's later order", () => {
  const { doc, step } = change(docOf('a', 'b', 'c'), (d) => {
    arrange(d, 'c', 'a', 'b')
  })
  elsewhere(doc, (d) => {
    arrange(d, 'b', 'c', 'a')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['b', 'c', 'a'])
})

test('a spark this step changed and another browser deleted stays deleted', () => {
  const { doc, step } = change(docOf('a', 'b'), (d) => {
    spark(d, 'a').title = toLabel('mine')
  })
  elsewhere(doc, (d) => {
    without(d, 'mine')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(titles(doc), ['b'])
  travel(doc, step, 'redo')
  assert.deepEqual(titles(doc), ['b'])
})

test("redo after another browser's change keeps it", () => {
  const before = docOf('a')
  const { step } = change(before, (d) => {
    spark(d, 'a').title = toLabel('mine')
  })
  const doc = structuredClone(before)
  elsewhere(doc, (d) => {
    spark(d, 'a').url = url('theirs')
  })
  travel(doc, step, 'redo')
  assert.deepEqual(doc.sparks[0], { id: 0, title: 'mine', url: 'https://theirs.example', labels: [], thumb: null })
})

test('a step that lost its order still puts a deleted spark back, at the end', () => {
  const { doc, step } = change(docOf('a', 'b', 'c'), (d) => {
    without(d, 'a')
  })
  travel(doc, { before: { ...step.before, sparkOrder: null }, after: step.after }, 'undo')
  assert.deepEqual(titles(doc), ['b', 'c', 'a'])
})

test('a step with only one side of an order, list or setting leaves that one as it is', () => {
  const { doc, step } = change(docOf('a', 'b'), (d) => {
    arrange(d, 'b', 'a')
    d.labels = names('x')
    d.arranged = names('x')
    d.prefs.columns = 7
  })
  const lost = { sparkOrder: null, labels: null, arranged: null, prefs: null }
  for (const broken of [
    { before: { ...step.before, ...lost }, after: step.after },
    { before: step.before, after: { ...step.after, ...lost } }
  ]) {
    const copy = structuredClone(doc)
    travel(copy, broken, 'undo')
    assert.deepEqual([titles(copy), copy.labels, copy.arranged, copy.prefs.columns], [['b', 'a'], ['x'], ['x'], 7])
  }
})

// All, then a view for each title.
function views(...list: string[]): Doc {
  const doc = emptyDoc()
  for (const title of list) allocView(doc, title)
  canonicalize(doc)
  return doc
}

test("undo of a view's title keeps another browser's later sort", () => {
  const { doc, step } = change(views('Home'), (d) => {
    view(d, 'Home').title = name('Mine')
  })
  elsewhere(doc, (d) => {
    view(d, 'Mine').sort = 'date'
  })
  travel(doc, step, 'undo')
  assert.deepEqual([view(doc, 'Home').sort, viewTitles(doc)], ['date', ['All', 'Home']])
})

test('a deleted view comes back at its place, a view added elsewhere stays', () => {
  const { doc, step } = change(views('A', 'B', 'C'), (d) => {
    d.views = d.views.filter((each) => each.title !== 'B')
  })
  elsewhere(doc, (d) => void allocView(d, 'New'))
  travel(doc, step, 'undo')
  assert.deepEqual(viewTitles(doc), ['All', 'A', 'B', 'C', 'New'])
  travel(doc, step, 'redo')
  assert.deepEqual(viewTitles(doc), ['All', 'A', 'C', 'New'])
})

test('undo of moving views puts their order back', () => {
  const { doc, step } = change(views('A', 'B'), (d) => {
    d.views = [view(d, 'All'), view(d, 'B'), view(d, 'A')]
  })
  travel(doc, step, 'undo')
  assert.deepEqual(viewTitles(doc), ['All', 'A', 'B'])
})

test("undo of moving views leaves another browser's later order", () => {
  const { doc, step } = change(views('A', 'B', 'C'), (d) => {
    d.views = ['All', 'C', 'A', 'B'].map((title) => view(d, title))
  })
  elsewhere(doc, (d) => {
    d.views = ['All', 'B', 'C', 'A'].map((title) => view(d, title))
  })
  travel(doc, step, 'undo')
  assert.deepEqual(viewTitles(doc), ['All', 'B', 'C', 'A'])
})

test('a view this step changed and another browser deleted stays deleted', () => {
  const { doc, step } = change(views('A', 'B'), (d) => {
    view(d, 'A').sort = 'date'
  })
  elsewhere(doc, (d) => {
    d.views = d.views.filter((each) => each.title !== 'A')
  })
  travel(doc, step, 'undo')
  assert.deepEqual(viewTitles(doc), ['All', 'B'])
})

test('only the changed settings go back', () => {
  const { doc, step } = change(emptyDoc(), (d) => {
    d.prefs.columns = 7
  })
  elsewhere(doc, (d) => {
    d.prefs.density = 1
  })
  travel(doc, step, 'undo')
  assert.deepEqual([doc.prefs.columns, doc.prefs.density], [5, 1])
  travel(doc, step, 'redo')
  assert.deepEqual([doc.prefs.columns, doc.prefs.density], [7, 1])
})

for (const list of ['labels', 'arranged'] as const) {
  const start = (): Doc => ({ ...emptyDoc(), [list]: names('a', 'b', 'c') })

  test(`${list}: undo takes back added and removed ones and keeps others' new ones`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('a', 'c', 'mine')
    })
    elsewhere(doc, (d) => {
      d[list].push(name('theirs'))
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['a', 'b', 'c', 'theirs'])
    travel(doc, step, 'redo')
    assert.deepEqual(doc[list], ['a', 'c', 'mine', 'theirs'])
  })

  test(`${list}: one that another browser removed stays removed`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('a', 'b', 'c', 'mine')
    })
    elsewhere(doc, (d) => {
      d[list] = names('a', 'c', 'mine')
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['a', 'c'])
  })

  test(`${list}: a removed one that another browser added again is there once, where it put it`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('a', 'c')
    })
    elsewhere(doc, (d) => {
      d[list] = names('b', 'a', 'c')
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['b', 'a', 'c'])
  })

  test(`${list}: undo puts a new order back`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('c', 'a', 'b')
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['a', 'b', 'c'])
  })

  test(`${list}: one that comes back is where it was`, () => {
    for (const gone of ['a', 'b', 'c']) {
      const { doc, step } = change(start(), (d) => {
        d[list] = names('a', 'b', 'c').filter((each) => each !== gone)
      })
      travel(doc, step, 'undo')
      assert.deepEqual(doc[list], ['a', 'b', 'c'])
    }
  })

  test(`${list}: undo of a new order, with one another browser added in between`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('c', 'a', 'b')
    })
    elsewhere(doc, (d) => {
      d[list] = names('c', 'theirs', 'a', 'b')
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['a', 'theirs', 'b', 'c'])
  })

  test(`${list}: undo of a new order brings none back that another browser deleted`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('c', 'a', 'b')
    })
    elsewhere(doc, (d) => {
      d[list] = names('c', 'b')
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['b', 'c'])
  })

  test(`${list}: undo of a new order leaves the one another browser made since`, () => {
    const { doc, step } = change(start(), (d) => {
      d[list] = names('c', 'a', 'b')
    })
    elsewhere(doc, (d) => {
      d[list] = names('b', 'c', 'a')
    })
    travel(doc, step, 'undo')
    assert.deepEqual(doc[list], ['b', 'c', 'a'])
  })
}

// The same numbers on every run.
function dice(seed: number): (sides: number) => number {
  let state = seed
  return (sides) => {
    state = (state * 48_271) % 2_147_483_647
    return state % sides
  }
}

test('undo then redo gives the same doc when nothing else happened', () => {
  const roll = dice(7)
  const edits = [
    (d: Doc, i: number) => void add(d, `new${i}`),
    (d: Doc) => void d.sparks.splice(roll(d.sparks.length), 1),
    (d: Doc) => void d.sparks.push(...d.sparks.splice(roll(d.sparks.length), 1)),
    (d: Doc, i: number) => {
      const each = d.sparks[roll(d.sparks.length)]
      if (each) each.title = toLabel(`renamed${i}`)
    },
    (d: Doc, i: number) => void addTo(d.sparks.slice(0, roll(4)), allocView(d, `View${i}`)),
    (d: Doc) => void d.views.splice(1 + roll(d.views.length), 1),
    (d: Doc) => {
      d.views.reverse()
    }
  ]
  let doc = docOf('a', 'b', 'c', 'd')
  for (let i = 0; i < 120; i++) {
    const next = structuredClone(doc)
    for (let n = roll(3); n >= 0; n--) edits[roll(edits.length)]?.(next, i * 3 + n)
    canonicalize(next)
    const step = diff(doc, next, null, null)
    if (!step) continue
    const back = structuredClone(next)
    travel(back, step, 'undo')
    assert.deepEqual([back.sparks, back.views], [doc.sparks, doc.views], `undo ${i}`)
    travel(back, step, 'redo')
    assert.deepEqual(back, next, `redo ${i}`)
    doc = next
  }
})

test('undo in a doc of 10,000 sparks is quick', () => {
  const big = docOf(...Array.from({ length: 10_000 }, (_, at) => `s${at}`))
  const { doc, step } = change(big, (d) => {
    d.sparks = d.sparks.filter((_, at) => at % 2 === 0)
  })
  elsewhere(doc, (d) => {
    d.sparks.reverse()
  })
  const start = performance.now()
  travel(doc, step, 'undo')
  const took = performance.now() - start
  assert.equal(doc.sparks.length, 10_000)
  assert.ok(took < 200, `${took} ms`)
})
