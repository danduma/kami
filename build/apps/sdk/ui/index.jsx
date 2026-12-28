import React from 'react'
import './style.js'
import { Count, still, Swap, TabMark, useGlidingList } from './motion.jsx'
export { BarChart, LineChart } from './charts.jsx'
export { Count }
const { useEffect, useId, useRef, useState } = React
const names = (...values) => values.filter(Boolean).join(' ')

export function Page({ title, children, className, ...props }) {
  return <main {...props} className={names('k-page', className)}>{title && <h1 className="k-title">{title}</h1>}{children}</main>
}
export function Section({ title, children, className, ...props }) {
  return <section {...props} className={names('k-section', className)}>{title && <h2>{title}</h2>}{children}</section>
}
/** Its rows glide when one comes, goes or moves. Give each a key of its own, such as the id of its record. */
export function List({ children, className, ...props }) {
  const list = useRef(null)
  useGlidingList(list)
  return <ul {...props} ref={list} className={names('k-list', className)}>{React.Children.map(children, child => child == null || child === false ? null : <li>{child}</li>)}</ul>
}
export function Row({ title, note, before, after, onPress, className, ...props }) {
  const Tag = onPress ? 'button' : 'div'
  return <Tag {...props} {...(onPress && { type: 'button', onClick: onPress })} className={names('k-row', className)}>
    {before}<span className="k-row-text"><span>{title}</span>{note && <span>{note}</span>}</span>{after}
  </Tag>
}
export function Button({ kind, onPress, className, ...props }) {
  return <button type="button" onClick={onPress} {...props} data-kind={kind} className={names('k-button', className)} />
}
export function Buttons({ className, ...props }) { return <div {...props} className={names('k-buttons', className)} /> }

function Labelled({ label, note, error, children }) {
  const id = useId()
  return <label className="k-field"><span>{label}</span>
    {children({ 'aria-invalid': error ? true : undefined, 'aria-describedby': error || note ? id : undefined })}
    {(error || note) && <small id={id} className={error ? 'k-field-error' : undefined}>{error || note}</small>}
  </label>
}
export function Field({ label, note, error, multiline, onChange, ...props }) {
  const Tag = multiline ? 'textarea' : 'input'
  return <Labelled label={label} note={note} error={error}>{extra => <Tag {...extra} {...props} onChange={event => onChange?.(event.target.value)} />}</Labelled>
}
export function Select({ label, note, error, options, onChange, ...props }) {
  return <Labelled label={label} note={note} error={error}>{extra => <select {...extra} {...props} onChange={event => onChange?.(event.target.value)}>
    {options.map(option => typeof option === 'string' ? <option key={option}>{option}</option> : <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>}</Labelled>
}
export function Toggle({ label, note, checked, onChange, ...props }) {
  return <label className="k-row"><span className="k-row-text"><span>{label}</span>{note && <span>{note}</span>}</span>
    <input {...props} type="checkbox" role="switch" className="k-toggle" checked={checked} onChange={event => onChange?.(event.target.checked)} /></label>
}
/** A round box to tick off, such as a task. Put it before the title of a Row. */
export function Tick({ label, checked, onChange, ...props }) {
  return <span className="k-tick"><input {...props} type="checkbox" aria-label={label} checked={checked} onChange={event => onChange?.(event.target.checked)} />
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12.5l3.4 3.4L17 9" pathLength="1" /></svg></span>
}
export function Tabs({ label, tabs, value, onChange }) {
  const mark = useRef(undefined)
  const move = event => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    const at = (tabs.findIndex(tab => tab.id === value) + step + tabs.length) % tabs.length
    event.preventDefault(); onChange(tabs[at].id); event.currentTarget.children[at].focus()
  }
  return <div className="k-tabs" role="tablist" aria-label={label} onKeyDown={move}>
    {tabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={tab.id === value} tabIndex={tab.id === value ? 0 : -1} onClick={() => onChange(tab.id)}>{tab.id === value && <TabMark from={mark} />}{tab.label}</button>)}
  </div>
}
/** A panel with the app's own content. For a short list of choices, use app.ui.sheet. */
export function Sheet({ open, title, closeLabel = 'Close', onClose, children }) {
  // The content comes once the panel is visible, or a field in it could not take the focus.
  const dialog = useRef(null), heading = useId(), [shown, setShown] = useState(false)
  useEffect(() => {
    const node = dialog.current
    if (open && !node.open) { node.setAttribute('autofocus', ''); node.showModal(); setShown(true) }
    if (open || !node.open) return
    const close = () => { delete node.dataset.closing; node.close(); setShown(false) }
    if (still()) { close(); return }
    // It leaves the way it came. Opened again meanwhile, it stays.
    node.dataset.closing = ''
    const leaving = node.animate([{}, matchMedia('(min-width:600px)').matches ? { opacity: 0, transform: 'scale(.97)' } : { transform: 'translateY(100%)' }], { duration: 200, easing: 'ease-in', fill: 'forwards' })
    leaving.onfinish = () => { close(); leaving.cancel() }
    return () => { if (leaving.playState === 'running') { leaving.cancel(); delete node.dataset.closing } }
  }, [open])
  return <dialog ref={dialog} tabIndex={-1} className="k-sheet" aria-labelledby={heading} onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <header><h2 id={heading}>{title}</h2><Button onPress={onClose}>{closeLabel}</Button></header>{shown && children}
  </dialog>
}
export function Stats({ className, ...props }) { return <div {...props} className={names('k-stats', className)} /> }
/** A `value` that is a number counts when it changes, and `format` writes it. */
export function Stat({ label, value, note, format }) {
  return <div className="k-stat"><span className="k-muted">{label}</span><strong>{typeof value === 'number' ? <Count value={value} format={format} /> : typeof value === 'string' ? <Swap>{value}</Swap> : value}</strong>{note && <span className="k-muted">{note}</span>}</div>
}
export function Empty({ title, children, action }) {
  return <div className="k-empty"><strong>{title}</strong>{children && <span className="k-muted">{children}</span>}{action}</div>
}
export function Loading({ children }) { return <div className="k-empty k-muted" role="status">{children}</div> }
export function Problem({ children, action }) { return <div className="k-problem" role="alert"><span>{children}</span>{action}</div> }
