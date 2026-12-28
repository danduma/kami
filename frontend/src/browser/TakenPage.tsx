import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CornerDownLeft, Delete } from 'lucide-react'
import { useLocale } from '../locale'
import { click, isPress, onPage, press, Typing, type BrowserInput, type BrowserPress } from './hands'
import type { BrowserSession } from './store'
import { browserText } from './words'

const keys: [BrowserPress, ReactNode, string?][] = [['Tab', 'Tab', 'Tab'], ['Enter', <CornerDownLeft size={17} />], ['Backspace', <Delete size={17} />], ['ArrowLeft', <ArrowLeft size={17} />, '←'], ['ArrowUp', <ArrowUp size={17} />, '↑'], ['ArrowDown', <ArrowDown size={17} />, '↓'], ['ArrowRight', <ArrowRight size={17} />, '→']]

/** The page while the owner uses it: what is done on the picture is done on the page. */
export function TakenPage({ session, act, children }: { session: BrowserSession; act: (events: BrowserInput[]) => void; children: ReactNode }) {
  const { language } = useLocale(), page = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), typing = useRef(new Typing()).current
  const now = useRef({ session, act }); now.current = { session, act }
  const last = useRef({ at: 0, x: 0, y: 0, count: 0 }).current, finger = useRef<{ x: number; y: number; moved: boolean }>(undefined)
  const reset = () => { typing.text = ''; if (field.current) field.current.value = '' }
  const at = (event: { clientX: number; clientY: number }) => { const box = page.current!.getBoundingClientRect(); return onPage(now.current.session, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height) }
  const wheel = (event: { clientX: number; clientY: number }, deltaX: number, deltaY: number) => { const scale = now.current.session.width / page.current!.getBoundingClientRect().width; now.current.act([{ type: 'input_mouse', eventType: 'mouseWheel', ...at(event), deltaX: deltaX * scale, deltaY: deltaY * scale }]) }
  useEffect(() => {
    const element = page.current!
    // React listens to the wheel passively, and the window behind would move as well.
    const turned = (event: WheelEvent) => { if (event.ctrlKey) return; event.preventDefault(); const lines = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? element.clientHeight : 1; wheel(event, event.deltaX * lines, event.deltaY * lines) }
    element.addEventListener('wheel', turned, { passive: false }); field.current?.focus({ preventScroll: true })
    return () => element.removeEventListener('wheel', turned)
  }, [])
  const counted = (event: PointerEvent) => {
    const again = event.timeStamp - last.at < 450 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 6
    Object.assign(last, { at: event.timeStamp, x: event.clientX, y: event.clientY, count: again ? last.count % 3 + 1 : 1 })
    return last.count
  }
  const down = (event: PointerEvent) => {
    if (event.button || !event.isPrimary) return
    event.preventDefault(); field.current?.focus({ preventScroll: true }); reset()
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.pointerType === 'touch') { finger.current = { x: event.clientX, y: event.clientY, moved: false }; return }
    act([{ type: 'input_mouse', eventType: 'mousePressed', ...at(event), button: 'left', clickCount: counted(event) }])
  }
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') { act([{ type: 'input_mouse', eventType: 'mouseMoved', ...at(event) }]); return }
    const from = finger.current
    if (!from || !event.isPrimary || !from.moved && Math.hypot(event.clientX - from.x, event.clientY - from.y) < 8) return
    wheel(event, from.x - event.clientX, from.y - event.clientY)
    finger.current = { x: event.clientX, y: event.clientY, moved: true }
  }
  const up = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') { if (!event.button) act([{ type: 'input_mouse', eventType: 'mouseReleased', ...at(event), button: 'left', clickCount: last.count || 1 }]); return }
    if (finger.current && !finger.current.moved) { const place = at(event); act(click(place.x, place.y, counted(event))) }
    finger.current = undefined
  }
  const pressed = (key: BrowserPress) => { reset(); act(press(key)) }
  return <>
    <div ref={page} className="browser-taken" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { finger.current = undefined }} onContextMenu={event => event.preventDefault()}>
      {children}
      {/* The letters go through a field that nobody sees, so that every keyboard and pasting work. */}
      <textarea ref={field} aria-label={browserText(language, 'type')} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} data-1p-ignore data-lpignore="true"
        onInput={event => { if (!(event.nativeEvent as InputEvent).isComposing) act(typing.change(event.currentTarget.value)) }}
        onCompositionEnd={event => act(typing.change(event.currentTarget.value))}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey && !isPress(event.key) || !isPress(event.key) || event.key === 'Backspace' && typing.text) return
          event.preventDefault(); event.stopPropagation(); pressed(event.key)
        }} />
    </div>
    <div className="browser-keys" role="group" aria-label={browserText(language, 'keys')}>{keys.map(([key, face, name = key]) => <button type="button" key={key} aria-label={key === 'Backspace' ? browserText(language, 'erase') : name} onPointerDown={event => event.preventDefault()} onClick={() => pressed(key)}>{face}</button>)}</div>
  </>
}
