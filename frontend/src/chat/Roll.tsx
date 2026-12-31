import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Pop, shownTo, Spring, Unveiling, type Line } from './glide'
import type { Play } from './transcript'

/** Where the lines of a text end, from `shown` on. */
function linesOf(text: HTMLElement, shown: number): Line[] {
  const box = text.getBoundingClientRect(), size = box.width / text.offsetWidth || 1, lines: Line[] = [] // It can be growing as a whole.
  const place = (y: number) => (y - box.top) / size
  for (let block = text.lastElementChild; block; block = block.previousElementSibling) {
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), found: Line[] = [], pieces = new Set<Element>()
    for (let node; (node = walk.nextNode());) {
      const parent = node.parentElement!, piece = parent.closest('.markdown-panel')
      if (piece) { if (!pieces.has(piece)) { pieces.add(piece); found.push({ bottom: place(piece.getBoundingClientRect().bottom), piece: true }) } continue }
      if (!node.nodeValue!.trim()) continue
      const range = document.createRange(), high = parseFloat(getComputedStyle(parent).lineHeight)
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) found.push({ bottom: place((rect.top + rect.bottom) / 2) + (high || rect.height / size) / 2 })
    }
    lines.push(...found)
    if (place(block.getBoundingClientRect().top) <= shown) break
  }
  lines.sort((a, b) => a.bottom - b.bottom)
  // Words in one line can have different sizes.
  return lines.filter((line, index) => !lines[index + 1] || lines[index + 1].bottom - line.bottom > 6)
}

/** Brings in the text of an answer. What there is of it grows from its corner while the chat opens for it, like a message in
 *  WhatsApp. While more is written it opens line by line, on a spring. It always ends below a whole line, so that a bubble around it
 *  is always a whole bubble. The text is laid out at once, so that no word moves while it is read. What was there before the
 *  chat was opened does not move. When other words take the place of those that stand there, `take` changes: they come in softly
 *  while the bubble goes from its old size to the new one. */
export function Roll({ play, take, children }: { play?: Play; take?: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), begins = useRef(play !== undefined)
  const roll = useRef<(play?: Play, take?: number) => void>(undefined)
  useLayoutEffect(() => {
    const room = box.current!, cover = room.firstElementChild as HTMLElement, text = cover.firstElementChild as HTMLElement
    const start = begins.current ? 0 : text.offsetHeight, tall = new Spring(start), words = new Unveiling(start)
    let pop: Pop | undefined, state: Play | undefined, moves = false, here = !begins.current, frame = 0, last = 0, width = text.offsetWidth, taken = take
    const draw = () => {
      room.style.height = tall.at * (pop?.at ?? 1) + 'px'
      cover.style.transform = pop ? 'scale(' + pop.at + ')' : ''; cover.style.opacity = pop ? String(pop.seen) : ''
      cover.style.height = tall.at + 'px'
      const from = words.lines[0]?.top ?? words.shown
      cover.style.maskImage = 'linear-gradient(#000 ' + from + 'px' + words.lines.map(({ top, bottom, seen }) => `,rgb(0 0 0/${seen.toFixed(3)}) ${top}px ${bottom}px`).join('') + ',transparent ' + words.shown + 'px)'
    }
    const stop = () => { cancelAnimationFrame(frame); frame = 0; pop = undefined; room.classList.remove('rolling'); room.style.height = cover.style.height = cover.style.transform = cover.style.opacity = cover.style.maskImage = '' }
    /** Lets in the lines that are whole. The first ones come together with their bubble. */
    const look = () => {
      const lines = linesOf(text, words.shown), to = shownTo(lines, text.offsetHeight, state !== 'part', words.shown, here)
      if (here) {
        if (to < words.shown) tall.jump(to) // What has gone stood above the rest, which stays where it is.
        words.open(to, lines)
      }
      else if (to) { here = true; words.jump(to); tall.jump(to); pop = new Pop() }
    }
    const tick = (now: number) => {
      const seconds = Math.max(0, now - last) / 1000
      last = now
      // One movement at a time: it opens for more once it is there.
      const comes = pop?.step(tall.at, seconds), grows = comes || tall.step(words.shown, seconds), more = words.step(tall.at, seconds) || grows
      if (!comes) pop = undefined
      if (more || state === 'part') draw()
      if (more) frame = requestAnimationFrame(tick)
      else if (state === 'part') frame = 0 // The line that waits stays hidden until there is more.
      else stop()
    }
    const go = () => {
      if (!moves) return
      room.classList.add('rolling'); look(); draw()
      if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick) }
    }
    const growth = new ResizeObserver(() => {
      const resized = text.offsetWidth !== width
      width = text.offsetWidth
      // In a window of another width the text is simply there. A hidden chat has none.
      if (!moves || resized && state !== 'part') { stop(); if (width) { here = true; tall.jump(text.offsetHeight); words.jump(text.offsetHeight) } }
      else if (frame || Math.abs(text.offsetHeight - tall.at) >= .5) go()
    })
    growth.observe(text)
    roll.current = (play, take) => { state = play; if (play) moves = true; if (take !== taken) { taken = take; if (here) words.jump(0) } if (moves) go() }
    return () => { growth.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  useLayoutEffect(() => roll.current?.(play, take), [play, take])
  return <div ref={box} className="roll"><div>{children}</div></div>
}
