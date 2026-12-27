// What an older FireDial can't read, and what its silence about it means: nothing of that is lost here.

import { keepPlaces, knownLabels, labelKey, labelsByAge, LabelName, LIMITS, normalViews, onceEach, sameLabel, withOrder } from './model.ts'
import type { Doc, View } from './model.ts'

// A FireDial from before any text was a name drops labels with a comma, and calls a view called so View.
function hasComma(name: string): boolean {
  return name.includes(',')
}

function noName(): LabelName {
  return LabelName.parse('View')
}

export function isCalledView({ kind, title }: View): boolean {
  return kind === 'normal' && (hasComma(title) || sameLabel(title, noName()))
}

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
    if (view.title === noName()) view.title = kept.title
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
export function hasCommas(doc: Doc): boolean {
  return [...knownLabels(doc), ...doc.views.map(({ title }) => title)].some(hasComma)
}

// The labels of one doc once another has its sparks and views, which says nothing about the list: those no
// spark or view had stay, and so do those still in use. An older FireDial sees none with a comma: they stay too.
export function labelsLeft(own: Doc, next: Doc, isOlder: boolean): LabelName[] {
  const used = (doc: Doc): Set<string> => new Set(knownLabels({ ...doc, labels: [] }).map(labelKey))
  const [was, is] = [used(own), used(next)]
  const isUnseen = (name: string): boolean => isOlder && hasComma(name) && !is.has(labelKey(name))
  const left = own.labels.filter((name) => isUnseen(name) || !was.has(labelKey(name)) || is.has(labelKey(name)))
  return onceEach([...left, ...labelsByAge(own).filter(isUnseen)])
}
