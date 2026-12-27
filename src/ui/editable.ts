// A text field in place of something: Enter or leaving it saves, Esc cancels.

const fields = new WeakSet<Element>()

// Where a press starts a box, its default is prevented: Chrome then leaves the cursor in the field.
window.addEventListener('pointerdown', (event) => {
  const field = document.activeElement
  if (event.defaultPrevented && field instanceof HTMLInputElement && fields.has(field) && event.target !== field) field.blur()
})

export function editable(input: HTMLInputElement, save: () => void, cancel: () => void): void {
  fields.add(input)
  input.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      input.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancel() // before the blur: what's left in the field then has nothing to save
      input.blur()
    }
  })
  input.addEventListener('blur', () => {
    if (document.activeElement !== input) save() // still active: the window lost focus, not the field
  })
}

// Whether Enter or Escape closed the field, not a click elsewhere.
export function closedByKey(input: HTMLInputElement): () => boolean {
  let isByKey = false
  input.addEventListener(
    'keydown',
    (event) => {
      isByKey = event.key === 'Enter' || event.key === 'Escape'
    },
    { capture: true } // before the field closes
  )
  input.addEventListener('focus', () => {
    isByKey = false // open again
  })
  return () => isByKey
}
