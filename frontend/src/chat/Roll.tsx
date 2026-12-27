import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Glide, rollGoal } from './glide'
import type { Play } from './transcript'

const line = 28, edge = 30

/** Rolls in the text of an answer line by line. The text is laid out at once and only uncovered, so
 *  that no word moves while it is read. What was there before the chat was opened does not move. */
export function Roll({ play, children }: { play?: Play; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), begins = useRef(play !== undefined)
  const roll = useRef<(play?: Play) => void>(undefined)
  useLayoutEffect(() => {
    const outside = box.current!, text = outside.firstElementChild as HTMLElement
    const glide = new Glide(begins.current ? 0 : text.offsetHeight)
    let state: Play | undefined, moves = false, frame = 0, last = 0, width = text.offsetWidth
    const draw = () => {
      outside.style.height = glide.at + 'px'
      outside.style.setProperty('--roll-edge', Math.min(edge, Math.max(0, text.offsetHeight - glide.at)) + 'px')
    }
    const stop = () => { cancelAnimationFrame(frame); frame = 0; outside.classList.remove('rolling'); outside.style.height = '' }
    const tick = (now: number) => {
      const goal = rollGoal(text.offsetHeight, state !== 'part', line, glide.at), more = glide.step(goal, (now - last) / 1000)
      last = now
      if (more || state === 'part') draw()
      if (more) frame = requestAnimationFrame(tick)
      else if (state === 'part') frame = 0 // The edge stays until there is more.
      else stop()
    }
    const start = () => {
      if (!moves) return
      outside.classList.add('rolling'); draw()
      if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick) }
    }
    const growth = new ResizeObserver(() => {
      const resized = text.offsetWidth !== width
      width = text.offsetWidth
      // In a window of another width the text is simply there. A hidden chat has none.
      if (!moves || resized && state !== 'part') { stop(); if (width) glide.jump(text.offsetHeight) }
      else if (frame || Math.abs(text.offsetHeight - glide.at) >= .5) start()
    })
    growth.observe(text)
    roll.current = play => { state = play; if (play) moves = true; if (moves) start() }
    return () => { growth.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  useLayoutEffect(() => roll.current?.(play), [play])
  return <div ref={box} className="roll">{children}</div>
}
