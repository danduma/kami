import { createContext, useContext, useLayoutEffect, useReducer, useRef, type ReactNode } from 'react'
import { keepLeaving, type Arrival, type Kept } from './arrivals'
import { brisk, calm, Glide, Pop } from './glide'

/** `live` says whether what comes now is new. What is there when a chat opens does not move. `moved` keeps the end of the chat in view. */
type Motion = { live: () => boolean; moved: () => void }
const still: Motion = { live: () => false, moved: () => {} }
export const MotionContext = createContext(still)

/** Makes room for something in the chat in one gentle movement: when it comes, when its size changes and when it goes.
 *  What is new grows from its corner while the chat opens for it, like a message in WhatsApp. */
export function Grow({ gone = false, onGone, className, children }: { gone?: boolean; onGone?: () => void; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), motion = useContext(MotionContext)
  const now = useRef({ gone, onGone, motion }), move = useRef<() => void>(undefined)
  now.current = { gone, onGone, motion }
  useLayoutEffect(() => {
    const outside = box.current!, content = outside.firstElementChild as HTMLElement, arrives = now.current.motion.live()
    // A card can get taller while it comes. `full` is its height, without a jump.
    const glide = new Glide(arrives ? 0 : content.offsetHeight, brisk), full = new Glide(0, brisk)
    let frame = 0, last = 0, width = content.offsetWidth, pop = arrives ? new Pop() : undefined
    const goal = () => now.current.gone ? 0 : content.offsetHeight
    const whole = () => { pop = undefined; outside.classList.remove('arriving'); content.style.transform = content.style.opacity = '' }
    const stop = () => {
      cancelAnimationFrame(frame); frame = 0; glide.jump(goal()); whole()
      outside.classList.remove('growing'); outside.style.height = now.current.gone ? '0' : ''
      now.current.motion.moved()
      if (now.current.gone) now.current.onGone?.()
    }
    const draw = () => {
      if (pop) { glide.jump(full.at * pop.at); content.style.transform = 'scale(' + pop.at + ')'; content.style.opacity = String(pop.seen) }
      outside.style.height = glide.at + 'px'; now.current.motion.moved()
    }
    const tick = (time: number) => {
      if (pop) full.step(goal(), Math.max(0, time - last) / 1000)
      if (pop && !now.current.gone && pop.step(goal(), Math.max(0, time - last) / 1000)) { last = time; draw(); frame = requestAnimationFrame(tick); return }
      if (pop) { if (!now.current.gone) glide.jump(full.at); whole() }
      glide.pull = goal() < glide.at ? calm : brisk // As on the phone, where a chat that shrinks fast trembles.
      const more = glide.step(goal(), Math.max(0, time - last) / 1000)
      last = time
      if (more) { draw(); frame = requestAnimationFrame(tick) } else stop()
    }
    const change = () => {
      const resized = content.offsetWidth !== width
      width = content.offsetWidth
      if (frame && !resized) return
      if (resized || !now.current.motion.live()) { stop(); return }
      if (Math.abs(goal() - glide.at) < .5) { if (now.current.gone) stop(); return }
      if (pop) full.jump(goal())
      outside.classList.add('growing'); draw()
      last = performance.now(); frame = requestAnimationFrame(tick)
    }
    if (arrives) { outside.classList.add('arriving'); change() }
    const growth = new ResizeObserver(change)
    growth.observe(content)
    move.current = change
    return () => { growth.disconnect(); cancelAnimationFrame(frame); whole(); outside.classList.remove('growing'); outside.style.height = '' }
  }, [])
  useLayoutEffect(() => { if (gone) move.current?.() }, [gone])
  return <div ref={box} className={'grow' + (className ? ' ' + className : '') + (gone ? ' leaves' : '')} inert={gone}><div className="grow-in">{children}</div></div>
}

/** A list in the chat. What leaves it closes first. */
export function Arrivals({ items }: { items: readonly Arrival<ReactNode>[] }) {
  const kept = useRef<Kept<ReactNode>[]>([]), closed = useRef(new Set<string>()), [, again] = useReducer((count: number) => count + 1, 0)
  const list = keepLeaving(kept.current, items).filter(item => !item.gone || !closed.current.has(item.key))
  useLayoutEffect(() => { kept.current = list; for (const { key } of items) closed.current.delete(key) })
  return <>{list.map(({ key, node, bare, gone }) => bare ? node : <Grow key={key} gone={gone} onGone={() => { closed.current.add(key); again() }}>{node}</Grow>)}</>
}
