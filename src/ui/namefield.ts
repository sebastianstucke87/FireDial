// Renaming a view or a label: the field takes the place of the name, and the text stays where it was.

import { LIMITS } from '../model.ts'
import { el } from './dom.ts'
import { editable } from './editable.ts'

// save: the new name; empty when nothing changed.
export function nameField(name: string, label: string, save: (name: string) => void): HTMLInputElement {
  const input = el('input', { class: 'NameInput', maxlength: LIMITS.label, 'aria-label': label })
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
