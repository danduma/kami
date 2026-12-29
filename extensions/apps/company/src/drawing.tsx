import React, { useMemo } from 'react'
import { t } from '@kami/apps/company'
import { stateIn, topOf, valueOf, type Known } from './types'

const wide = 172, high = 74, gapX = 62, gapY = 26

/** What feeds what, from left to right. What goes back, such as money for wages, is a dashed line below. */
export function Drawing({ known, ids, open, chosen }: { known: Known; ids: string[]; open: (id: string) => void; chosen?: string }) {
  const { places, links, width, height } = useMemo(() => {
    const inside = new Set(ids), links = new Map<string, { from: string; to: string; what: string[] }>()
    const add = (from: string | undefined, to: string | undefined, what: string) => { if (!from || !to || from === to || !inside.has(from) || !inside.has(to)) return; const key = from + '>' + to, one = links.get(key) ?? { from, to, what: [] }; if (!one.what.includes(what)) one.what.push(what); links.set(key, one) }
    for (const { id, value } of known.boxes) { for (const one of value.gives ?? []) add(id, one.to, t(one.what)); for (const one of value.takes ?? []) add(one.from, id, t(one.what)) }
    const at = new Map(ids.map((id, n) => [id, n])), forward = [...links.values()].filter(one => at.get(one.from)! < at.get(one.to)!), column = new Map<string, number>()
    for (const id of ids) column.set(id, Math.max(0, ...forward.filter(one => one.to === id).map(one => (column.get(one.from) ?? 0) + 1)))
    // What feeds only a later box stands right before it.
    for (const id of [...ids].reverse()) { const next = forward.filter(one => one.from === id).map(one => column.get(one.to)!); if (next.length) column.set(id, Math.min(...next) - 1) }
    const columns = Array.from({ length: Math.max(0, ...column.values()) + 1 }, (_, n) => ids.filter(id => column.get(id) === n)), most = Math.max(...columns.map(one => one.length)), places = new Map<string, { x: number; y: number }>()
    // A line that comes back reaches its box from below, so that one stands lowest.
    const returns = (id: string) => Number([...links.values()].some(one => one.to === id && !forward.includes(one)))
    for (const some of columns) some.sort((a, b) => returns(a) - returns(b))
    columns.forEach((some, n) => some.forEach((id, row) => places.set(id, { x: n * (wide + gapX), y: (most - some.length) * (high + gapY) / 2 + row * (high + gapY) })))
    return { places, links: [...links.values()].map(one => ({ ...one, back: !forward.includes(one) })), width: columns.length * (wide + gapX) - gapX, height: most * (high + gapY) - gapY + 44 }
  }, [known.boxes, ids.join()])
  return <div className="drawing"><div style={{ width, height }}>
    <svg width={width} height={height} aria-hidden="true"><defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1l6 3-6 3" fill="none" stroke="context-stroke" strokeWidth="1.500" /></marker></defs>
      {links.map(({ from, to, back, what }) => { const a = places.get(from)!, b = places.get(to)!, low = height - 14
        return <path key={from + to} data-back={back || undefined} data-on={chosen === from || chosen === to || undefined} markerEnd="url(#tip)" d={back ? `M${a.x + wide / 2 + 14} ${a.y + high}C${a.x + wide / 2 + 14} ${low + 16} ${b.x + wide / 2 - 14} ${low + 16} ${b.x + wide / 2 - 14} ${b.y + high + 3}` : `M${a.x + wide} ${a.y + high / 2}C${a.x + wide + gapX / 2} ${a.y + high / 2} ${b.x - gapX / 2} ${b.y + high / 2} ${b.x - 3} ${b.y + high / 2}`}><title>{what.join(', ')}</title></path> })}</svg>
    {ids.map(id => { const box = known.boxes.find(one => one.id === id)!, top = topOf(known.numbers.get(id)?.measures), place = places.get(id)!
      return <button key={id} type="button" className="node" aria-pressed={id === chosen} data-state={stateIn(known, id)} style={{ left: place.x, top: place.y, width: wide, height: high }} onClick={() => open(id)}><strong>{t(box.value.name)}</strong>{top && <small><b>{valueOf(top)}</b> {t(top.name)}</small>}</button> })}
  </div></div>
}
