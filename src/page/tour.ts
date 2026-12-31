// The tour: FireDial shows itself, step by step, on examples that are gone with it. Here its card:
// which step plays, again and again, until the user goes on or takes over.

import { el, html, icon, targetOf } from '../ui/dom.ts'
import { narrow, store } from './state.ts'
import { endTour, keepPrefs, ownPrefs } from './touring.ts'
import { giveColorBack, putExamples, repair, withOwnColor } from './tourexamples.ts'
import { calm, hidePointer, mountPointer, unlight, waiter } from './tourpointer.ts'
import { cleanSteps, isPickingColor, STEPS } from './toursteps.ts'

export async function loadTour(): Promise<void> {
  const prefs = await ownPrefs()
  await store.load()
  await putExamples({ ...prefs, labelColor: 'colorful' })
  keepPrefs(() => withOwnColor(store.doc.prefs))
}

const button = (name: string, classes = ''): HTMLButtonElement => el('button', { type: 'button', class: `Button ${classes}` }, name)

export function runTour(): void {
  // there's no Edit in a narrow window
  if (narrow.matches) {
    endTour()
    return
  }
  narrow.addEventListener('change', () => {
    if (narrow.matches) endTour()
  })
  document.body.classList.add('Touring')
  mountPointer()

  const flames = STEPS.map(() => icon('flame'))
  const end = button('End tour', 'Tour__end')
  const text = el('b', { class: 'Tour__step', 'aria-live': 'polite' })
  const line = el('i')
  const back = button('', 'Tour__hold')
  const hold = button('', 'Tour__hold')
  const next = button('', 'Button--primary Tour__hold')
  back.append(icon('back'), 'Back')
  const card = el(
    'div',
    { class: 'RefreshCard Tour', role: 'region', 'aria-label': 'Tour' },
    el('span', { class: 'Tour__flames', 'aria-hidden': 'true' }, ...flames),
    end,
    text,
    el('div', { class: 'Tour__line', 'aria-hidden': 'true' }, line),
    el('div', { class: 'Tour__move' }, back, hold, next)
  )

  let step = 0
  let isHeld = false // nothing plays: the user's turn, or all is shown
  let running = new AbortController()
  let playing = Promise.resolve() // one after the other: a step that's over finishes first
  let progress: Animation | undefined
  let time = STEPS.map((each) => each.time)

  // Said anew only when it's another: it's read out.
  const say = (words: string): void => {
    if (text.textContent !== words) text.textContent = words
  }

  const setHold = (held: boolean): void => {
    isHeld = held
    hold.replaceChildren(icon(held ? 'play' : 'pause'), held ? 'Play' : 'Pause')
  }

  const stop = (): void => {
    running.abort()
    progress?.pause()
    unlight()
    hidePointer()
    cleanSteps()
    playing = playing.then(giveColorBack)
  }

  const pause = (): void => {
    if (isHeld) return
    stop()
    setHold(true)
    card.classList.add('paused')
  }

  async function rounds(at: number, signal: AbortSignal): Promise<void> {
    const now = STEPS[at]
    const wait = waiter(signal)
    const isOver = (): boolean => signal.aborted
    if (!now) return
    for (let round = 0; !isOver(); round++) {
      try {
        say(now.text)
        await repair()
        await wait(0)
        await now.ready()
        const started = performance.now()
        progress?.cancel()
        progress = line.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: time[at] ?? now.time, fill: 'forwards' })
        if (calm.matches) progress.finish() // nothing creeps along
        await wait(900) // time to read what comes
        await now.act(wait, round, say)
        time = time.with(at, performance.now() - started)
        // without motion it's shown once, and stays
        if (calm.matches) {
          unlight()
          setHold(true)
          return
        }
      } catch (error) {
        if (isOver()) return
        console.warn('FireDial tour:', error)
        await wait(1000).catch(() => undefined)
      }
    }
  }

  const play = (to: number): void => {
    if (to >= STEPS.length) {
      endTour()
      return
    }
    step = Math.max(0, to)
    stop()
    progress?.cancel()
    running = new AbortController()
    const { signal } = running
    setHold(false)
    card.classList.remove('paused')
    say(STEPS[step]?.text ?? '')
    back.disabled = step === 0
    if (back.disabled && document.activeElement === back) next.focus()
    const isLast = step === STEPS.length - 1
    next.replaceChildren(...(isLast ? ['End tour', icon('check')] : ['Next', icon('next')]))
    end.classList.toggle('Tour__end--unseen', isLast) // once is enough; its room stays
    for (const [index, flame] of flames.entries()) flame.classList.toggle('lit', index <= step)
    const at = step
    playing = playing.then(() => rounds(at, signal))
  }

  end.addEventListener('click', () => {
    endTour()
  })
  back.addEventListener('click', () => {
    play(step - 1)
  })
  next.addEventListener('click', () => {
    play(step + 1)
  })
  hold.addEventListener('click', () => {
    if (isHeld) play(step)
    else pause()
  })

  // A click of the user's own is a pause: from here on it's theirs, until Play or Next. So is going
  // for a color while the tour picks one.
  const takeOver = (event: Event): void => {
    const target = targetOf(event)
    if (!event.isTrusted || card.contains(target)) return
    const isAiming = event instanceof PointerEvent && event.pointerType === 'mouse' && isPickingColor() && target?.closest('.Swatch') !== null
    if (event.type !== 'pointermove' || isAiming) pause()
  }
  for (const type of ['pointerdown', 'click', 'pointermove']) addEventListener(type, takeOver, true)

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && progress?.playState === 'running') progress.pause()
    else if (!document.hidden && !isHeld && progress?.playState === 'paused') progress.play()
  })

  html('#cards').append(card)
  play(0)
  next.focus()
}
