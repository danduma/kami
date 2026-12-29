import React from 'react'
const { useEffect, useLayoutEffect, useRef, useState } = React

// Motion that every app of Kami shares. It only ever moves how something is drawn, never how much room it takes: in a
// chat the card around the page follows the height of the page, and that is one movement already.
export const ease = 'cubic-bezier(.22,1,.36,1)'
const root = typeof document === 'undefined' ? undefined : document.documentElement
const began = typeof performance === 'undefined' ? 0 : performance.now()

/** Whether the owner wants no motion, or the page is only a picture of itself. */
export const still = () => !root || root.inert || !root.animate || !!window.kami?.environment?.reducedMotion || matchMedia('(prefers-reduced-motion:reduce)').matches
/** Whether what comes now is new. A widget that Kami starts again in an old message is simply there. */
export const moves = () => !still() && ('kamiOpens' in root.dataset || performance.now() - began > 800)

const shift = node => { const at = getComputedStyle(node).transform; return at === 'none' ? 0 : new DOMMatrixReadOnly(at).m42 }

/** Lets the children of a list glide to their new places. What is new comes in, and what is gone fades out where it was. */
export function useGlidingList(ref) {
  const before = useRef(undefined), running = useRef(new WeakMap())
  const places = () => new Map([...ref.current.children].filter(node => !node.dataset.kGone).map(node => [node, { top: node.offsetTop, height: node.offsetHeight }]))
  useLayoutEffect(() => {
    const now = places(), old = before.current
    before.current = now
    if (!old || !moves()) return
    // A list that is replaced as a whole, or a very long one, would only be restless.
    const stayed = [...now.keys()].filter(node => old.has(node)).length
    if (now.size > 200 || old.size && !stayed) return
    const run = (node, frames, time = 320) => { const motion = node.animate(frames, { duration: time, easing: ease }); running.current.set(node, motion); return motion }
    for (const [node, { top }] of now) {
      const was = old.get(node)
      if (!was) { run(node, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }]); continue }
      const at = was.top - top + (running.current.get(node)?.playState === 'running' ? shift(node) : 0)
      if (Math.abs(at) > .5) { running.current.get(node)?.cancel(); run(node, [{ transform: `translateY(${at}px)` }, { transform: 'none' }]) }
    }
    for (const [node, { top, height }] of old) {
      if (now.has(node) || node.isConnected) continue
      const ghost = node.cloneNode(true)
      ghost.dataset.kGone = '1'; ghost.inert = true; ghost.setAttribute('aria-hidden', 'true')
      for (const part of [ghost, ...ghost.querySelectorAll('[id]')]) part.removeAttribute('id')
      // Out of the flow and cut off at the end of the list, so the page is no taller for it.
      ghost.style.cssText = `position:absolute;left:0;right:0;top:${top}px;height:${height}px;border:0;pointer-events:none`
      ref.current.append(ghost)
      ghost.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.98)' }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {}).then(() => ghost.remove())
    }
  })
  // Text that wraps in a new width moves the rows too. That is no change of the list.
  // The list can be gone already when the last size arrives.
  useEffect(() => {
    const sizes = new ResizeObserver(() => { if (ref.current) before.current = places() })
    sizes.observe(ref.current)
    return () => sizes.disconnect()
  }, [])
}

/** The numbers on their way from the last ones to these. The first ones start from `from`, if it is given. */
export function useNumbers(goal, from) {
  const at = useRef(undefined), [, draw] = useState(0), key = goal.join()
  // Decided while drawing, so that the first picture has the numbers to start from.
  if (!at.current) at.current = { now: from && moves() ? goal.map((value, n) => Number.isFinite(value) ? from[n] : value) : goal, key: from && moves() ? undefined : key }
  useLayoutEffect(() => {
    const move = at.current
    if (move.key === key) return
    move.key = key
    const start = move.now, began = performance.now()
    if (start.length !== goal.length || !moves()) { move.now = goal; draw(n => n + 1); return }
    let frame = 0
    const step = () => {
      const part = Math.min(1, (performance.now() - began) / 520), way = 1 - (1 - part) ** 4
      move.now = part === 1 ? goal : goal.map((value, n) => Number.isFinite(value) && Number.isFinite(start[n]) ? start[n] + (value - start[n]) * way : value)
      draw(n => n + 1)
      if (part < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    // Stopped on the way, it goes on from there.
    return () => { cancelAnimationFrame(frame); if (move.now !== goal) move.key = undefined }
  }, [key])
  // A new number of values cannot be moved to, so it is there at once.
  return at.current.now.length === goal.length ? at.current.now : goal
}

const places = value => { const [, part = ''] = String(value).split('.'); return part.length > 6 ? 2 : part.length }
const plain = digits => value => new Intl.NumberFormat(window.kami?.environment?.language, { maximumFractionDigits: digits, useGrouping: false }).format(value)
/** A number that counts to its new value. `format` turns it into words, such as an amount of money. */
export function Count({ value, format }) {
  const digits = places(value), [now] = useNumbers([value])
  return (format ?? plain(digits))(Number.isFinite(now) ? Number(now.toFixed(digits)) : value)
}

/** Text that changes: the new one comes up in its place. */
export function Swap({ children }) {
  const box = useRef(null), before = useRef(children)
  useLayoutEffect(() => {
    if (before.current === children) return
    before.current = children
    if (moves()) box.current.animate([{ opacity: 0, transform: 'translateY(35%)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: ease })
  }, [children])
  return <span ref={box} className="k-swap">{children}</span>
}

/** The mark of the chosen tab, which slides over from the one before. */
export function TabMark({ from }) {
  const mark = useRef(null)
  useLayoutEffect(() => {
    const node = mark.current, was = from.current
    // StrictMode runs this twice.
    if (was?.node === node) return
    const now = { node, left: node.parentElement.offsetLeft, width: node.offsetWidth }
    from.current = now
    if (was && now.width && moves()) node.animate([{ transform: `translateX(${was.left - now.left}px) scaleX(${was.width / now.width})` }, { transform: 'none' }], { duration: 300, easing: ease })
  }, [])
  return <i ref={mark} className="k-tab-mark" />
}
