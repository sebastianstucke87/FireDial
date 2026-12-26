// The user's own words in a sentence of FireDial's: a name, a URL or a text stands in a small block.
// A sentence is put together from its parts, never searched for them, so no name can change it.

import { el } from './dom.ts'

export type Sentence = string | readonly (string | HTMLElement)[]

export const userText = (text: string): HTMLElement => el('code', { class: 'UserText' }, text)
export const partsOf = (sentence: Sentence): readonly (string | HTMLElement)[] => (typeof sentence === 'string' ? [sentence] : sentence)
// The same words for tooltips and aria-labels.
export const plainText = (sentence: Sentence): string =>
  partsOf(sentence)
    .map((part) => (typeof part === 'string' ? part : part.textContent))
    .join('')
