import { useEffect, useRef, useState } from 'react'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { platform } from '../platform'
import { panelWidth, partWidth, savedWanted, wantedOf, workWidth } from './size'

const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }

/** The edge between the chat and the panel. It gives the panel its width, also when the window or the sidebar changes. */
export function PanelResize({ kind }: { kind: 'work' | 'part' }) {
  const { language } = useLocale(), handle = useRef<HTMLDivElement>(null), key = platform.storage + '-panel-' + kind
  const wanted = useRef(0), drag = useRef<{ id: number; x: number; width: number }>(undefined), fit = useRef(() => {}), room = useRef(0)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const root = handle.current!.closest<HTMLElement>('.app')!
    wanted.current = savedWanted(kind, read(key))
    fit.current = () => {
      // The columns may still be on their way, so the room is what the sidebar will leave.
      const style = getComputedStyle(root), side = root.classList.contains('app-sidebar-open') ? parseFloat(style.getPropertyValue('--sidebar-width')) || 304 : parseFloat(style.getPropertyValue('--rail-width')) || 56
      room.current = root.clientWidth - side
      const next = panelWidth(kind, room.current, wanted.current)
      root.style.setProperty('--panel-width', next + 'px'); setWidth(next)
    }
    fit.current()
    const size = new ResizeObserver(() => fit.current()), change = new MutationObserver(() => fit.current())
    size.observe(root); change.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => { size.disconnect(); change.disconnect() }
  }, [kind, key])
  const choose = (next: number) => { wanted.current = wantedOf(kind, panelWidth(kind, room.current, kind === 'work' ? next : next / room.current), room.current); fit.current() }
  const keep = () => { try { localStorage.setItem(key, String(wanted.current)) } catch { /* It lasts until the page closes. */ } }
  const moving = (on: boolean) => { for (const node of [handle.current!.closest('.app')!, document.body]) node.classList.toggle('sidebar-resizing', on) }
  const end = () => { if (drag.current) { drag.current = undefined; moving(false); keep() } }
  return <div ref={handle} className="panel-resize" role="separator" aria-orientation="vertical" aria-label={deskText(language, 'resizePanel')} tabIndex={0}
    aria-valuemin={kind === 'work' ? workWidth.min : partWidth.min} aria-valuemax={panelWidth(kind, room.current, kind === 'work' ? workWidth.max : 1)} aria-valuenow={width}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { id: event.pointerId, x: event.clientX, width }; moving(true)
    }}
    onPointerMove={event => { if (drag.current?.id === event.pointerId) choose(drag.current.width + drag.current.x - event.clientX) }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => { wanted.current = savedWanted(kind, null); fit.current(); keep() }}
    onKeyDown={event => {
      const step = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0
      if (!step) return
      event.preventDefault(); choose(width + step); keep()
    }} />
}
