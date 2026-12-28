// The phone page's two round buttons: the open view, with the list to pick another, and the account.

import type { ViewId } from '../model.ts'
import { $, html, targetOf } from '../ui/dom.ts'
import { Dropdown, part } from '../ui/dropdown.ts'
import type { Group } from './pick.ts'

function setIcon(button: HTMLElement, name: string): void {
  $('use', SVGUseElement, button).setAttribute('href', `#i-${name}`) // the first: a dropdown's chevron comes after
}

// iPhones send no mousedown for a tap beside the controls, but a pointerdown.
function onTapOutside(root: HTMLElement, close: () => void): void {
  document.addEventListener('pointerdown', (event) => {
    const target = targetOf(event)
    if (!target || !root.contains(target)) close()
  })
}

export class ViewPick {
  private readonly root = html('#viewPick')
  private readonly dropdown = new Dropdown(this.root, 'View', { lead: 'grid' })
  private readonly onPick: (id: ViewId) => void
  private shown = ''

  constructor(onPick: (id: ViewId) => void) {
    this.onPick = onPick
    // A tap on the dimmed page only closes the list. The click comes when nothing is dimmed any more.
    const bar = html('#bottom')
    let isEaten = false
    document.addEventListener('pointerdown', (event) => {
      const target = targetOf(event)
      isEaten = this.root.classList.contains('Dropdown--open') && !(target && bar.contains(target))
    })
    document.addEventListener(
      'click',
      (event) => {
        if (!isEaten) return
        isEaten = false
        event.preventDefault()
        event.stopPropagation()
      },
      true
    )
    onTapOutside(this.root, () => {
      this.dropdown.close()
    })
  }

  show(groups: readonly Group[]): void {
    const now = JSON.stringify(groups)
    if (now === this.shown) return // an open list keeps its focus
    this.shown = now
    const picked = groups.flatMap(({ choices }) => choices).find(({ isPicked }) => isPicked)
    this.dropdown.setParts(
      groups.map(({ name, choices }) =>
        part(
          name,
          choices.map((choice) => ({ value: choice.id, label: choice.name })),
          picked?.id ?? null,
          (id) => {
            if (id !== null) this.onPick(id)
          }
        )
      )
    )
    setIcon(this.root, picked?.icon ?? 'grid')
  }
}

// The status, Sync now and Sign out. It says the status by its icon and its name.
export class AccountMenu {
  private readonly root = html('#accountBox')
  private readonly button = $('#account', HTMLButtonElement)
  private readonly menu = html('#accountMenu')
  private readonly status = html('#status')
  private readonly said = html('#statusSaid')

  constructor() {
    this.button.addEventListener('click', () => {
      this.setOpen(this.menu.hasAttribute('hidden'))
    })
    onTapOutside(this.root, () => {
      this.setOpen(false)
    })
    this.root.addEventListener('focusout', ({ relatedTarget }) => {
      if (relatedTarget instanceof Node && !this.root.contains(relatedTarget)) this.setOpen(false)
    })
    document.addEventListener('keydown', ({ key }) => {
      if (key !== 'Escape' || this.menu.hidden) return
      this.setOpen(false)
      this.button.focus()
    })
  }

  show(icon: string, text: string): void {
    setIcon(this.button, icon)
    this.button.setAttribute('aria-label', text || 'Sync') // nothing synced yet: no status
    this.status.textContent = text
    this.said.textContent = this.menu.hidden ? text : '' // screen readers don't hear a hidden status
  }

  private setOpen(open: boolean): void {
    this.menu.hidden = !open
    this.button.setAttribute('aria-expanded', String(open))
  }
}
