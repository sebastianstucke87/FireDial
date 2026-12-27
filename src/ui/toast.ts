// The notification. FireDial's page calls showToast directly, the background script injects it
// into web pages, so one notification serves both.

import { currentBrowser } from '../browser/index.ts'
import { textOn } from '../color.ts'
import { accentOf } from '../model.ts'
import type { ViewId, Prefs, SparkId } from '../model.ts'

const TOAST_TIME = 6000 // ms

declare const chrome: typeof browser // Chrome's name for browser

// The spark a click on the notification leads to.

export interface Reveal {
  viewId: ViewId
  sparkId: SparkId
}

// Runs in web pages, so it can use nothing from outside itself. The shadow root keeps the page's
// styles out. Notifications stack, the newest at the bottom, and the oldest goes after three. Only
// the newest has the accent; the older ones are grey until those after them are gone. The same one
// again takes the place of the one before, counts on and is the newest. open: in FireDial itself, what
// a click does; elsewhere the spark opens in a new tab.
export function showToast(
  text: string,
  ms: number,
  background: string,
  color: string,
  reveal: Reveal | null,
  api: 'browser' | 'chrome',
  open?: () => void
): void {
  const stack = document.getElementById('firedial-toasts') ?? document.createElement('div')
  stack.id = 'firedial-toasts'
  stack.style.cssText =
    'all: initial; position: fixed; right: var(--firedial-toast-right, 16px); bottom: calc(var(--firedial-toast-bottom, 16px) + var(--firedial-cards, 0px)); z-index: 2147483647; display: flex; flex-direction: column; align-items: flex-end; gap: 8px'
  const host = document.createElement('div')
  host.style.cssText = 'all: initial; display: block'
  // Kept as properties, not attributes: the web page can't read those of a script of ours.
  const key = JSON.stringify([text, reveal])
  const same = [...stack.children].find((each) => Reflect.get(each, 'firedialKey') === key)
  const count = same ? Number(Reflect.get(same, 'firedialCount')) + 1 : 1
  same?.remove()
  Object.assign(host, {
    firedialKey: key,
    firedialCount: count,
    firedialRemove: () => {
      remove()
    }
  })
  const paint = (): void => {
    for (const each of stack.children) {
      if (!(each instanceof HTMLElement)) continue
      const isOld = each !== stack.lastElementChild
      each.style.setProperty('--firedial-toast-back', isOld ? '#3a3a42' : 'initial')
      each.style.setProperty('--firedial-toast-text', isOld ? '#f4f4f5' : 'initial')
    }
  }
  const remove = (): void => {
    host.remove()
    if (stack.children.length) paint()
    else stack.remove()
  }
  const toast = document.createElement('div')
  toast.setAttribute('role', 'status')
  toast.style.cssText = `display: flex; align-items: center; gap: 12px; box-sizing: border-box; max-width: min(480px, calc(100vw - 32px)); padding: 14px; border-radius: 14px; background: var(--firedial-toast-back, ${background}); color: var(--firedial-toast-text, ${color}); transition: background .2s, color .2s; font: 600 15px/1.4 var(--firedial-toast-font, system-ui, sans-serif); box-shadow: 0 10px 30px rgba(0, 0, 0, .35); cursor: ${reveal ? 'pointer' : 'default'}`
  const label = document.createElement('span')
  label.textContent = text
  label.style.cssText = 'display: -webkit-box; overflow: hidden; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 3'
  const dismiss = document.createElement('button')
  dismiss.textContent = '✕'
  dismiss.setAttribute('aria-label', 'Dismiss')
  dismiss.style.cssText = 'flex-shrink: 0; padding: 0 4px; border: 0; background: none; color: inherit; font: inherit; cursor: pointer'
  const flame = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  flame.setAttribute('viewBox', '0 0 24 24')
  flame.setAttribute(
    'style',
    'flex-shrink: 0; width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round'
  )
  const flamePath = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  flamePath.setAttribute(
    'd',
    'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z'
  )
  flame.append(flamePath)
  const times = document.createElement('span')
  times.textContent = `×${count}`
  times.style.cssText =
    'flex-shrink: 0; padding: 0 8px; border-radius: 99px; background: color-mix(in srgb, currentcolor 22%, transparent); font-size: 13px; line-height: 20px'
  toast.append(flame, label, ...(count > 1 ? [times] : []), dismiss)
  host.attachShadow({ mode: 'closed' }).append(toast)
  stack.append(host)
  document.documentElement.append(stack)
  // In the top layer, above an open modal and its blurred backdrop; shown anew so the newest is on top.
  stack.popover = 'manual'
  if (stack.matches(':popover-open')) stack.hidePopover()
  stack.showPopover()
  while (stack.children.length > 3) stack.firstElementChild?.remove()
  paint()
  setTimeout(remove, ms)
  toast.addEventListener('click', (event) => {
    if (!event.isTrusted) return // a click the web page made up, not the user's
    if (event.target === dismiss) {
      remove()
    } else if (open) {
      remove()
      open()
    } else if (reveal) {
      remove()
      // This runs in the page, where the extension API goes by the browser's name for it.
      void { browser: () => browser.runtime, chrome: () => chrome.runtime }[api]().sendMessage(reveal)
    }
  })
}

// showToast's arguments, in the colors the user picked.
export function toastArgs(text: string, prefs: Prefs, reveal: Reveal | null = null): [string, number, string, string, Reveal | null, 'browser' | 'chrome'] {
  const background = accentOf(prefs)
  return [text, TOAST_TIME, background, textOn(background), reveal, currentBrowser().pageApi]
}
