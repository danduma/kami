import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { brisk, Glide, rollGoal } from './glide'
import type { Play } from './transcript'

const line = 28, edge = 30

/** Brings in the text of an answer. What there is of it comes as a whole and slides up with the chat, like a message in a
 *  messenger. While more is written it grows downwards, line by line. The text is laid out at once and only uncovered, so
 *  that no word moves while it is read. What was there before the chat was opened does not move. */
export function Roll({ play, children }: { play?: Play; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), begins = useRef(play !== undefined)
  const roll = useRef<(play?: Play) => void>(undefined)
  useLayoutEffect(() => {
    const room = box.current!, cover = room.firstElementChild as HTMLElement, text = cover.firstElementChild as HTMLElement
    // `tall` is how much of the text shows, and `closed` how much of that has no room yet.
    const tall = new Glide(begins.current ? 0 : text.offsetHeight), closed = new Glide(0, brisk)
    let state: Play | undefined, moves = false, here = !begins.current, frame = 0, last = 0, width = text.offsetWidth
    const goal = () => rollGoal(text.offsetHeight, state !== 'part', line, tall.at)
    const draw = () => {
      room.style.height = Math.max(0, tall.at - closed.at) + 'px'; cover.style.height = tall.at + 'px'
      cover.style.setProperty('--roll-edge', Math.min(edge, Math.max(0, text.offsetHeight - tall.at)) + 'px')
    }
    const stop = () => { cancelAnimationFrame(frame); frame = 0; closed.jump(0); room.classList.remove('rolling'); room.style.height = cover.style.height = '' }
    const arrive = () => {
      if (here || !goal()) return
      here = true; tall.jump(goal()); closed.jump(tall.at); room.classList.add('arrives')
    }
    const tick = (now: number) => {
      const seconds = (now - last) / 1000
      last = now; arrive()
      const more = [tall.step(goal(), seconds), closed.step(0, seconds)].some(Boolean)
      if (more || state === 'part') draw()
      if (more) frame = requestAnimationFrame(tick)
      else if (state === 'part') frame = 0 // The edge stays until there is more.
      else stop()
    }
    const start = () => {
      if (!moves) return
      room.classList.add('rolling'); arrive(); draw()
      if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick) }
    }
    const growth = new ResizeObserver(() => {
      const resized = text.offsetWidth !== width
      width = text.offsetWidth
      // In a window of another width the text is simply there. A hidden chat has none.
      if (!moves || resized && state !== 'part') { stop(); if (width) { here = true; tall.jump(text.offsetHeight) } }
      else if (frame || Math.abs(text.offsetHeight - tall.at) >= .5) start()
    })
    growth.observe(text)
    roll.current = play => { state = play; if (play) moves = true; if (moves) start() }
    return () => { growth.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  useLayoutEffect(() => roll.current?.(play), [play])
  return <div ref={box} className="roll"><div>{children}</div></div>
}
