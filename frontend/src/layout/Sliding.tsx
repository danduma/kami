import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'
import './sliding.css'

const chosen = ':scope > :is([aria-selected="true"], [aria-checked="true"], [aria-current="page"])'
type Box = { left: number; top: number; width: number; height: number }
/** Where the mark was last in a group, for a choice whose other side is another page with a row of its own. */
const lastIn = new Map<string, Box>()

/** A few choices in a row or a column. The mark behind the chosen one slides to the next. */
export function Sliding({ group, children, className = '', ...props }: HTMLAttributes<HTMLDivElement> & { group?: string }) {
  const row = useRef<HTMLDivElement>(null), mark = useRef<HTMLElement>(null), shown = useRef<Element | null>(null)
  function put(box: Box, slides: boolean) {
    const { style } = mark.current!
    style.transition = slides ? '' : 'none'
    style.transform = `translate(${box.left}px, ${box.top}px)`
    style.width = box.width + 'px'
    style.height = box.height + 'px'
    if (!slides) void mark.current!.offsetWidth // Settles here before anything moves from it.
  }
  function follow(moves: boolean) {
    const next = row.current?.querySelector<HTMLElement>(chosen)
    mark.current!.hidden = !next
    if (!next) { shown.current = null; return }
    const box = { left: next.offsetLeft, top: next.offsetTop, width: next.offsetWidth, height: next.offsetHeight }, before = group && lastIn.get(group)
    if (moves && !shown.current && before) put(before, false)
    put(box, moves && next !== shown.current && !!(shown.current || before))
    shown.current = next
    if (group) lastIn.set(group, box)
  }
  const element = row
  useLayoutEffect(() => {
    // Only another choice is worth a movement. Anything else in the row just keeps the mark in its place.
    if (row.current?.querySelector(chosen) !== shown.current) follow(true)
  })
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(() => {
      const next = element.current?.querySelector<HTMLElement>(chosen), { style } = mark.current!
      if (next && (style.width !== next.offsetWidth + 'px' || style.height !== next.offsetHeight + 'px' || style.transform !== `translate(${next.offsetLeft}px, ${next.offsetTop}px)`)) follow(false)
    })
    sizes.observe(element.current!)
    for (const child of element.current!.children) if (child !== mark.current) sizes.observe(child)
    return () => sizes.disconnect()
  }, [])
  return <div {...props} ref={row} className={'sliding ' + className}>{children}<i ref={mark} className="sliding-mark" aria-hidden="true" hidden /></div>
}
