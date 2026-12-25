// A page without sparks: everywhere the same picture, below it a few words.

import { el, icon } from './dom.ts'

export function emptyPage(words: string): HTMLElement {
  const picture = icon('empty')
  picture.setAttribute('aria-hidden', 'true')
  return el('div', { class: 'Empty' }, picture, el('span', {}, words))
}
