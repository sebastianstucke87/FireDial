// The field the + for a spark turns into. Enter or leaving it adds what's typed; Escape, or nothing
// typed, closes it.

import { LIMITS } from '../model.ts'
import { el } from './dom.ts'
import { editable } from './editable.ts'

export function urlField(add: (url: string) => void, close: () => void): HTMLInputElement {
  const input = el('input', { placeholder: 'Add URL', autocomplete: 'off', spellcheck: false, maxlength: LIMITS.url, 'aria-label': 'URL' })
  editable(
    input,
    () => {
      if (input.value.trim()) add(input.value)
      else close()
    },
    () => {
      input.value = ''
    }
  )
  return input
}
