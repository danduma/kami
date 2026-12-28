import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserSession, SessionBrowserState } from './store'

/** What the owner does on the page. The plugin passes on these fields and no others. */
export type BrowserInput =
  | { type: 'input_mouse'; eventType: 'mousePressed' | 'mouseReleased'; x: number; y: number; button: 'left'; clickCount: number }
  | { type: 'input_mouse'; eventType: 'mouseMoved'; x: number; y: number }
  | { type: 'input_mouse'; eventType: 'mouseWheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { type: 'input_keyboard'; eventType: 'char'; text: string }
  | { type: 'input_keyboard'; eventType: 'keyDown' | 'keyUp'; key: BrowserPress }
const presses = ['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'] as const
export type BrowserPress = typeof presses[number]
export const isPress = (key: string): key is BrowserPress => (presses as readonly string[]).includes(key)

export const press = (key: BrowserPress): BrowserInput[] => [{ type: 'input_keyboard', eventType: 'keyDown', key }, { type: 'input_keyboard', eventType: 'keyUp', key }]
export const click = (x: number, y: number, clickCount = 1): BrowserInput[] => (['mousePressed', 'mouseReleased'] as const).map(eventType => ({ type: 'input_mouse', eventType, x, y, button: 'left', clickCount }))
/** Turns a place in the picture, from 0 to 1, into one on the page. */
export const onPage = (session: BrowserSession, x: number, y: number) => ({ x: Math.round(Math.max(0, Math.min(1, x)) * session.width), y: Math.round(Math.max(0, Math.min(1, y)) * session.height) })

/** Turns the changes of a hidden field into what is typed on the page. So keyboards that correct words, join letters
 *  or paste all work. The field is empty again after every other key and after a click. */
export class Typing {
  text = ''
  change(next: string): BrowserInput[] {
    const before = Array.from(this.text), after = Array.from(next)
    let same = 0
    while (same < before.length && same < after.length && before[same] === after[same]) same++
    this.text = next
    const added = after.slice(same).join('')
    return [...before.slice(same).flatMap(() => press('Backspace')), ...(added ? [{ type: 'input_keyboard' as const, eventType: 'char' as const, text: added }] : [])]
  }
}

/** One request at a time. What comes meanwhile goes together in the next one, so letters keep their order. */
export class BrowserHands {
  private waiting: BrowserInput[] = []
  private busy = false
  private pause?: ReturnType<typeof setTimeout>
  private readonly send: (events: BrowserInput[]) => Promise<unknown>
  private readonly failed: () => void
  constructor(send: (events: BrowserInput[]) => Promise<unknown>, failed: () => void) { this.send = send; this.failed = failed }
  do = (events: BrowserInput[]) => {
    for (const event of events) {
      const last = this.waiting.at(-1)
      // Only where the pointer is now matters, and how far the page moved.
      if (event.type === 'input_mouse' && last?.type === 'input_mouse' && event.eventType === 'mouseMoved' && last.eventType === 'mouseMoved') this.waiting.splice(-1, 1, event)
      else if (event.type === 'input_mouse' && last?.type === 'input_mouse' && event.eventType === 'mouseWheel' && last.eventType === 'mouseWheel') this.waiting.splice(-1, 1, { ...event, deltaX: event.deltaX + last.deltaX, deltaY: event.deltaY + last.deltaY })
      else this.waiting.push(event)
    }
    void this.flush()
  }
  private async flush() {
    if (this.busy || !this.waiting.length) return
    const calm = this.waiting.every(event => event.type === 'input_mouse' && event.eventType === 'mouseMoved')
    if (calm) { this.pause ??= setTimeout(() => { this.pause = undefined; void this.pass() }, 100); return }
    await this.pass()
  }
  private async pass() {
    if (this.busy || !this.waiting.length) return
    clearTimeout(this.pause); this.pause = undefined
    this.busy = true
    const events = this.waiting.splice(0, 200)
    try { await this.send(events) } catch { this.waiting = []; this.failed() } finally { this.busy = false }
    void this.flush()
  }
}

const present = 60_000
/** The owner's use of one browser: from Take over until Give back, or until this view is gone. `front` tells whether
 *  the app is in front; away from it the browser goes back to Kami after ten minutes. */
export function useTakeOver(store: SessionBrowserState, session: BrowserSession | undefined, front: () => boolean) {
  const key = session?.key ?? '', held = session?.held === true
  const [state, setState] = useState<'watching' | 'asking' | 'using'>('watching'), [problem, setProblem] = useState<'failed' | 'ended'>()
  const now = useRef<{ using: boolean; gone: boolean }>({ using: false, gone: false }).current, looks = useRef(front)
  looks.current = front
  const stop = useCallback((why?: 'ended') => { if (!now.using) return; now.using = false; setState('watching'); setProblem(why) }, [now])
  const [hands] = useState(() => new BrowserHands(events => store.input(key, events), () => stop('ended')))
  const take = useCallback(async () => {
    setState('asking'); setProblem(undefined)
    try { await store.hold(key) } catch { if (!now.gone) { setState('watching'); setProblem('failed') } return }
    if (now.gone) { void store.release(key).catch(() => {}); return }
    now.using = true; setState('using')
  }, [store, key, now])
  // One that does not arrive ends by itself after ten minutes.
  const giveBack = useCallback(() => { stop(); void store.release(key).catch(() => {}) }, [store, key, stop])
  useEffect(() => { if (state === 'using' && !held) stop('ended') }, [state, held, stop])
  useEffect(() => {
    if (state !== 'using') return
    const timer = setInterval(() => { if (looks.current()) store.input(key, []).catch(() => stop('ended')) }, present)
    return () => clearInterval(timer)
  }, [state, store, key, stop])
  useEffect(() => { now.gone = false; return () => { now.gone = true; if (now.using) { now.using = false; void store.release(key).catch(() => {}) } } }, [store, key, now])
  return { state, problem, take, giveBack, act: hands.do }
}
