// A page without sparks: everywhere the same picture, below it the one click that helps here, or a
// few words where there's nothing to do.

import { el, icon } from './dom.ts'

export function emptyPage(words: string, run?: () => void): HTMLElement {
  const picture = icon('empty')
  picture.setAttribute('aria-hidden', 'true')
  if (!run) return el('div', { class: 'Empty' }, picture, el('span', {}, words))
  const action = el('button', { type: 'button', class: 'Empty__action' }, words)
  action.addEventListener('click', run)
  return el('div', { class: 'Empty' }, picture, action)
}
