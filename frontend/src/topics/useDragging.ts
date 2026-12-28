import { useEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { dragTo, landing, wayFor, type Line } from './order'

type Drop = { topic: (slug: string, after?: string) => void; chat: (id: string, topic: string, after?: string) => void }
/** What takes part in the order. A topic takes its chats along. */
type Placed = Line & { node: HTMLElement }
type Drag = { node: HTMLElement; lines: Placed[]; from: number; to: number; own: string; start: number; y: number }

const threshold = 5, hold = 300, edge = 44, gap = 3, indent = 29
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const lineOf = (node: HTMLElement): Pick<Line, 'kind' | 'id'> => ({ kind: node.dataset.line as Line['kind'], id: node.dataset.lineId ?? '' })

/** Lets the owner drag the topics and chats of a list. A mouse drags at once. A finger holds a row first, since it also
 *  scrolls, and gets the menu of the row when it lets go without moving. Alt with an arrow key moves a row by one. */
export function useDragging(list: RefObject<HTMLElement | null>, drop: Drop) {
  const latest = useRef(drop)
  latest.current = drop
  useEffect(() => {
    const box = list.current!
    let pressed: { row: HTMLElement; x: number; y: number; id: number; touch: boolean; held: boolean } | undefined
    let drag: Drag | undefined, timer = 0, frame = 0, ended = false

    function measure(row: HTMLElement) {
      const topic = row.dataset.line === 'topic'
      const nodes = topic ? [...box.querySelectorAll<HTMLElement>('.sidebar-topic')] : [...box.querySelectorAll<HTMLElement>('[data-line]')].filter(node => node.offsetParent)
      const tops = nodes.map(node => node.getBoundingClientRect())
      const lines = nodes.map((node, at): Placed => ({ node, ...lineOf(topic ? node.querySelector<HTMLElement>('[data-line=topic]')! : node), top: tops[at].top, height: Math.min(tops[at].height + gap, at + 1 < nodes.length ? tops[at + 1].top - tops[at].top : Infinity) }))
      return { lines, from: nodes.indexOf(topic ? row.closest<HTMLElement>('.sidebar-topic')! : row) }
    }
    function lift(y: number) {
      const { lines, from } = measure(pressed!.row)
      if (from < 0) return
      drag = { node: lines[from].node, lines, from, to: from, own: landing(lines, from, from).topic, start: y + box.scrollTop, y }
      box.classList.add('is-dragging'); drag.node.classList.add('dragged')
      try { box.setPointerCapture(pressed!.id) } catch { /* The pointer is already gone. */ }
      frame = requestAnimationFrame(follow)
    }
    function follow() {
      if (!drag) return
      if (!drag.node.isConnected) { stop(); return }
      const { top, bottom } = box.getBoundingClientRect()
      const past = drag.y < top + edge ? drag.y - top - edge : drag.y > bottom - edge ? drag.y - bottom + edge : 0
      if (past) box.scrollTop += Math.max(-edge, Math.min(edge, past)) / 4
      const by = drag.y + box.scrollTop - drag.start, { lines, from, own } = drag
      drag.to = dragTo(lines, from, by)
      // Another topic than its own is marked, since the chat then uses the notes of that one. The chat moves in under it.
      const goal = lines[from].kind === 'chat' ? landing(lines, from, drag.to).topic : own, inward = goal && !own ? indent : own && !goal ? -indent : 0
      lines.forEach((line, at) => {
        const way = at === from ? by : wayFor(lines, from, drag!.to, at)
        line.node.style.transform = way ? 'translateY(' + way + 'px)' : ''
        if (at === from) line.node.style.translate = inward + 'px'
      })
      for (const line of lines) line.node.classList.toggle('drop-here', goal !== own && (goal ? line.kind === 'topic' && line.id === goal : line.kind === 'side'))
      frame = requestAnimationFrame(follow)
    }
    /** Ends the drag. Everything glides from where it was seen to its place. */
    function stop(change?: () => void) {
      clearTimeout(timer); cancelAnimationFrame(frame); pressed = undefined
      const old = drag
      if (!old) return
      drag = undefined
      const rows = () => [...box.querySelectorAll<HTMLElement>('[data-line]')], seen = new Map(rows().map(node => [node, node.getBoundingClientRect().top]))
      box.classList.remove('is-dragging'); old.node.classList.remove('dragged')
      for (const { node } of old.lines) { node.style.transform = node.style.translate = ''; node.classList.remove('drop-here') }
      if (change) flushSync(change)
      const name = (node: HTMLElement) => node.dataset.line + '/' + node.dataset.lineId, before = new Map([...seen].map(([node, top]) => [name(node), top]))
      if (!still()) for (const node of rows()) {
        const by = (before.get(name(node)) ?? NaN) - node.getBoundingClientRect().top
        if (Math.abs(by) >= 1) node.animate([{ transform: 'translateY(' + by + 'px)' }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)' })
      }
    }
    function moved(lines: Line[], from: number, to: number) {
      const { id, kind } = lines[from]
      if (kind === 'topic') latest.current.topic(id, lines.filter((_, at) => at !== from)[to - 1]?.id)
      else { const { topic, after } = landing(lines, from, to); latest.current.chat(id, topic, after) }
    }
    /** The press was no click. */
    function noClick() {
      const swallow = (event: Event) => { event.preventDefault(); event.stopPropagation() }
      ended = true
      box.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => { ended = false; box.removeEventListener('click', swallow, true) }, 60)
    }

    const down = (event: PointerEvent) => {
      const target = event.target as HTMLElement, row = target.closest<HTMLElement>('[data-line=topic], [data-line=chat]')
      if (pressed || !row || event.button || !event.isPrimary || target.closest('.icon-button, .topic-fold')) return
      const touch = event.pointerType === 'touch'
      pressed = { row, x: event.clientX, y: event.clientY, id: event.pointerId, touch, held: false }
      if (touch) timer = window.setTimeout(() => { pressed!.held = true; navigator.vibrate?.(10); lift(pressed!.y) }, hold)
    }
    const move = (event: PointerEvent) => {
      if (!pressed || event.pointerId !== pressed.id) return
      if (drag) { drag.y = event.clientY; return }
      if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < threshold) return
      if (pressed.touch) stop() // It scrolls.
      else lift(pressed.y)
    }
    const up = (event: PointerEvent) => {
      if (!pressed || event.pointerId !== pressed.id) return
      const { row, held, x, y } = pressed
      if (!drag) { stop(); return }
      drag.y = event.clientY
      cancelAnimationFrame(frame); follow()
      if (!drag) return
      const { lines, from, to } = drag
      noClick()
      stop(to === from ? undefined : () => moved(lines, from, to))
      if (held && Math.hypot(event.clientX - x, event.clientY - y) < threshold) row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
    }
    const cancel = () => stop()
    // The page must not scroll under a finger that drags, nor the browser open its own menu.
    const touch = (event: TouchEvent) => { if (drag && event.cancelable) event.preventDefault() }
    // Otherwise the browser would still press the row, and take the focus out of its menu.
    const lifted = (event: TouchEvent) => { if (ended && event.cancelable) event.preventDefault() }
    const menu = (event: Event) => { if (pressed?.touch) { event.preventDefault(); event.stopPropagation() } }
    const key = (event: KeyboardEvent) => {
      if (drag) { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); noClick(); stop() } return }
      const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0, link = event.target as HTMLElement
      const row = link.closest<HTMLElement>('[data-line=topic], [data-line=chat]')
      if (!event.altKey || !step || !row || !box.contains(row)) return
      event.preventDefault()
      const { lines, from } = measure(row), next = lines[from + step]
      // A chat stays in its topic. The menu moves it to another one.
      if (next?.kind !== lines[from].kind || next.kind === 'chat' && landing(lines, from, from + step).topic !== landing(lines, from, from).topic) return
      flushSync(() => moved(lines, from, from + step))
      link.focus()
    }
    box.addEventListener('pointerdown', down); box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', cancel)
    window.addEventListener('pointerup', up); window.addEventListener('blur', cancel); window.addEventListener('keydown', key, true)
    box.addEventListener('touchmove', touch, { passive: false }); box.addEventListener('touchend', lifted, { passive: false }); box.addEventListener('contextmenu', menu, true)
    return () => {
      stop()
      box.removeEventListener('pointerdown', down); box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', cancel)
      window.removeEventListener('pointerup', up); window.removeEventListener('blur', cancel); window.removeEventListener('keydown', key, true)
      box.removeEventListener('touchmove', touch); box.removeEventListener('touchend', lifted); box.removeEventListener('contextmenu', menu, true)
    }
  }, [list])
}
