import { useCallback, useEffect, useRef, useState } from 'react'
import { siteOf, type BrowserSession, type BrowserSentence } from './store'

/** The latest value, but each one long enough to be read: an Agent often does three things in a second. */
export function useHeld<T>(value: T, same: (a: T, b: T) => boolean, time = 700) {
  const [shown, setShown] = useState(value), since = useRef(0)
  useEffect(() => {
    if (same(shown, value)) return
    const show = () => { since.current = Date.now(); setShown(value) }
    const timer = setTimeout(show, Math.max(0, since.current + time - Date.now()))
    return () => clearTimeout(timer)
  }, [value, shown, same, time])
  return shown
}

const start: BrowserSentence = { text: 'Waiting for page…' }
const sameSentence = (a: BrowserSentence, b: BrowserSentence) => a.text === b.text && a.name === b.name
/** The site, and what the Agent does there. */
export function useBrowserWords(session: BrowserSession | undefined) {
  return { site: siteOf(session?.url), sentence: useHeld(session?.latestOperation?.sentence ?? start, sameSentence) }
}

export type BrowserFrame = { id: number; src: string; page: string; /** Another page than the one below it. */ fresh: boolean }
/** The picture that is shown, and above it the next one until it can be seen, so that nothing flickers between them.
 *  Call `settled` when the upper one is there. A picture that comes meanwhile waits; only the latest does. */
export function useBrowserFrames(session: BrowserSession | undefined) {
  const src = session?.frame, page = session?.url ?? ''
  const [frames, setFrames] = useState<BrowserFrame[]>([])
  const own = useRef({ list: [] as BrowserFrame[], busy: false, id: 0, next: undefined as { src: string; page: string } | undefined }).current
  const add = useCallback((src: string, page: string) => {
    const below = own.list.at(-1)
    if (below?.src === src) return
    own.busy = true
    own.list = [...own.list, { id: ++own.id, src, page, fresh: below?.page !== page }]
    setFrames(own.list)
  }, [own])
  useEffect(() => {
    if (!src) { own.next = undefined; return }
    if (own.busy) own.next = { src, page }; else add(src, page)
  }, [src, page, add, own])
  const settled = useCallback((id: number, ok = true) => {
    const at = own.list.findIndex(frame => frame.id === id)
    if (at < 0 || at < own.list.length - 1) return
    own.list = ok ? own.list.slice(at) : own.list.slice(0, at)
    own.busy = false
    setFrames(own.list)
    const next = own.next
    own.next = undefined
    if (next) add(next.src, next.page)
  }, [add, own])
  return { frames, settled }
}

/** The shape of the picture in a chat: that of the page, but no taller than a phone's upper part and no flatter than a desktop window. */
export function browserShape({ width, height }: { width: number; height: number }) {
  const page = width / height
  return { page, shown: Math.max(.76, Math.min(1.7, page)), wide: page > 1 }
}
