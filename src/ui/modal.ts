// Every dialog: flame and title on top, a close button as long as it can be dismissed. The page's
// markup holds only what's inside: a <dialog> with a <form>. [data-close] buttons close it. The head
// and the buttons (or a footer after a divider) stay in sight; what's between them scrolls.

import { $, closest, el, icon } from './dom.ts'
import { addScrollbar } from './scrollbar.ts'
import { scrollHints } from './scrollhint.ts'

const opened: HTMLDialogElement[] = [] // the topmost last

// Keeps the notifications above every dialog and its blurred backdrop, whichever came first: what
// is shown last lies on top. An open dialog blocks clicks on all that's outside it, so they go inside.
export function raiseToasts(): void {
  const stack = document.getElementById('firedial-toasts')
  if (!stack) return
  ;(opened.at(-1) ?? document.documentElement).append(stack) // hides it as well
  stack.showPopover()
}

// A notification that says what to do first: one at a time, and only until it's done.
export function markHint(): void {
  const host = document.getElementById('firedial-toasts')?.lastElementChild
  if (host) Object.assign(host, { firedialHint: true })
}
// but: the same one again counts on.
export function dropHints(but?: string): void {
  for (const host of [...(document.getElementById('firedial-toasts')?.children ?? [])]) {
    const remove: unknown = Reflect.get(host, 'firedialRemove')
    if (Reflect.get(host, 'firedialHint') !== true || Reflect.get(host, 'firedialKey') === JSON.stringify([but, null])) continue
    if (typeof remove === 'function') Reflect.apply(remove, undefined, [])
  }
}

export class Modal {
  readonly dialog: HTMLDialogElement
  readonly form: HTMLFormElement
  private readonly titleText = el('span')
  private readonly closeButton = el('button', { type: 'button', class: 'IconButton Modal__close', 'data-close': true, 'aria-label': 'Close' }, icon('x'))
  private canDismiss = true

  constructor(dialog: HTMLDialogElement, title: string, dismissible = true) {
    this.dialog = dialog
    this.form = $('form', HTMLFormElement, dialog)
    const end = [...this.form.children].findIndex((child) => child.matches('.Modal__actions, .Divider'))
    const body = el('div', { class: 'Modal__body' }, ...[...this.form.children].slice(0, end < 0 ? undefined : end))
    this.form.prepend(el('header', { class: 'Modal__head' }, el('h2', { class: 'Modal__title' }, icon('flame'), this.titleText), this.closeButton), body)
    scrollHints(body, dialog.id || 'question')
    addScrollbar(body)
    this.title = title
    this.dismissible = dismissible
    dialog.addEventListener('click', (event) => {
      if (closest(event, '[data-close]')) this.close()
    })
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation() // it's the modal's Esc, not the page's
      if (this.canDismiss) this.close()
    })
    dialog.addEventListener('cancel', (event) => {
      if (!this.canDismiss) event.preventDefault()
    })
    dialog.addEventListener('close', () => {
      if (dialog.open) return // from closing it before, come only now
      opened.splice(0, opened.length, ...opened.filter((each) => each !== dialog))
      raiseToasts()
    })
  }

  set title(text: string) {
    this.titleText.textContent = text
    this.dialog.setAttribute('aria-label', text)
  }

  set dismissible(on: boolean) {
    this.canDismiss = on
    this.closeButton.hidden = !on
  }

  // Resolves 'save' when the form was submitted (Save button or Enter), else the close value ('' for Esc/Cancel).
  open(): Promise<string> {
    return new Promise((resolve) => {
      const { dialog, form } = this
      const done = (result: string): void => {
        form.removeEventListener('submit', onSubmit)
        dialog.removeEventListener('close', onClose)
        // A field of a closed dialog keeps no focus, so the page's keys work again.
        const focused = document.activeElement
        if (focused instanceof HTMLElement && dialog.contains(focused)) focused.blur()
        resolve(result)
      }
      // Resolve on submit itself: the close event can lag behind (e.g. in a background tab).
      const onSubmit = (): void => {
        done('save')
      }
      const onClose = (): void => {
        if (dialog.open) return // from closing it before, come only now
        done(dialog.returnValue)
      }
      form.addEventListener('submit', onSubmit)
      dialog.addEventListener('close', onClose)
      dialog.returnValue = ''
      dropHints()
      dialog.showModal()
      opened.push(dialog)
      raiseToasts()
    })
  }

  close(): void {
    this.dialog.close()
  }
}
