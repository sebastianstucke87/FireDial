// Renaming a view, a label or a spark: the field takes the place of the frame around the name (both
// have the class NameFrame), and the text stays where it was.

import { LIMITS } from '../model.ts'
import { el } from './dom.ts'
import { editable } from './editable.ts'

// save: the new name; empty when nothing changed.
export function nameField(name: string, label: string, save: (name: string) => void): HTMLInputElement {
  const input = el('input', { class: 'NameInput NameFrame', maxlength: LIMITS.label, 'aria-label': label })
  input.value = name
  editable(
    input,
    () => {
      const typed = input.value.trim()
      save(typed === name ? '' : typed)
    },
    () => {
      input.value = name
    }
  )
  return input
}

// Where in the name a click was: the cursor goes there once the field is open, as in one that was
// open before. Null for a click by keyboard.
export function clickedAt(event: MouseEvent, frame: Element | null): number | null {
  const text = frame?.firstChild
  if (!event.detail || !(text instanceof Text)) return null
  const range = document.createRange()
  for (let at = 0; at < text.length; at++) {
    range.setStart(text, at)
    range.setEnd(text, at + 1)
    const { left, width } = range.getBoundingClientRect()
    if (event.clientX < left + width / 2) return at
  }
  return text.length
}

// A frame is wider than its name: whether a press is on the name itself.
export function isOnText(event: MouseEvent, frame: Element): boolean {
  const range = document.createRange()
  range.selectNodeContents(frame)
  const { left, right } = range.getBoundingClientRect()
  return event.clientX >= left && event.clientX <= right
}
