import React from 'react'
const { useEffect, useId, useRef, useState } = React

/** A choice in Kami's look. The list opens above everything, also inside a Sheet. */
export function Select({ label, note, error, options, value, onChange, placeholder, disabled, className, ...props }) {
  const id = useId(), button = useRef(null), list = useRef(null), typed = useRef({ text: '', at: 0 })
  const [open, setOpen] = useState(false), [at, setAt] = useState(0)
  const all = options.map(option => typeof option === 'string' ? { value: option, label: option } : option)
  const chosen = all.findIndex(option => option.value === (value ?? ''))
  const show = () => { if (disabled) return; setAt(Math.max(0, chosen)); setOpen(true) }
  const close = focus => { setOpen(false); if (focus) button.current?.focus() }
  const take = n => { close(true); if (all[n] && n !== chosen) onChange?.(all[n].value) }
  useEffect(() => {
    if (!open) return
    const node = list.current, place = button.current.getBoundingClientRect()
    // In the top layer nothing cuts it off. An old browser draws it at the same place without that.
    node.showPopover?.()
    const below = innerHeight - place.bottom, up = below < Math.min(node.scrollHeight, 320) + 12 && place.top > below
    Object.assign(node.style, { left: Math.max(8, Math.min(place.left, innerWidth - Math.max(place.width, 160) - 8)) + 'px', minWidth: place.width + 'px', maxHeight: Math.min(320, (up ? place.top : below) - 12) + 'px', ...(up ? { bottom: innerHeight - place.top + 4 + 'px', top: 'auto' } : { top: place.bottom + 4 + 'px', bottom: 'auto' }) })
    node.focus()
    const away = event => { if (!node.contains(event.target)) setOpen(false) }
    const moved = event => { if (event.target !== node) setOpen(false) }
    addEventListener('pointerdown', away, true); addEventListener('scroll', moved, true); addEventListener('resize', moved)
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('scroll', moved, true); removeEventListener('resize', moved) }
  }, [open])
  useEffect(() => { if (open) list.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [open, at])
  const find = key => {
    const now = Date.now(), before = typed.current
    typed.current = { text: (now - before.at < 700 ? before.text : '') + key.toLowerCase(), at: now }
    const found = all.findIndex(option => String(option.label).toLowerCase().startsWith(typed.current.text))
    if (found >= 0) setAt(found)
  }
  const keys = event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) setAt(n => Math.max(0, Math.min(all.length - 1, n + step)))
    else if (event.key === 'Home') setAt(0)
    else if (event.key === 'End') setAt(all.length - 1)
    else if (event.key === 'Enter' || event.key === ' ') take(at)
    else if (event.key === 'Escape') { event.stopPropagation(); close(true) }
    else if (event.key === 'Tab') { close(true); return }
    else if (event.key.length === 1) find(event.key)
    else return
    event.preventDefault()
  }
  return <div className={['k-field', className].filter(Boolean).join(' ')}>{label && <span id={id + 'l'}>{label}</span>}
    <button {...props} ref={button} type="button" className="k-select" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-labelledby={label ? `${id}l ${id}v` : undefined} aria-invalid={error ? true : undefined} aria-describedby={error || note ? id : undefined}
      onClick={() => open ? close() : show()} onKeyDown={event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); show() } }}>
      <span id={id + 'v'} data-empty={chosen < 0 || undefined}>{all[chosen]?.label ?? placeholder ?? '–'}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" /></svg>
    </button>
    {open && <div ref={list} popover="manual" role="listbox" tabIndex={-1} className="k-options" aria-labelledby={label ? id + 'l' : undefined} aria-label={label ? undefined : props['aria-label']} aria-activedescendant={id + at} onKeyDown={keys}>
      {all.map((option, n) => <div key={option.value} id={id + n} role="option" aria-selected={n === chosen} data-at={n === at || undefined} onPointerMove={() => setAt(n)} onClick={() => take(n)}>{option.label}</div>)}
    </div>}
    {(error || note) && <small id={id} className={error ? 'k-field-error' : undefined}>{error || note}</small>}
  </div>
}
