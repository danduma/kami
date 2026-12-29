import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { find, type Findable } from '../layout/find'
import { useLocale } from '../locale'
import './picker.css'

export type PickerOption = { value: string; label: string; icon?: ReactNode; note?: string; disabled?: boolean }

/** A choice that unfolds inside the menu it stands in, so that the menu never cuts it off. */
export function PickerSelect({ label, value, options, disabled, onChange }: { label: string; value: string; options: PickerOption[]; disabled?: boolean; onChange: (value: string) => void }) {
  const field = useId(), [open, setOpen] = useState(false), [active, setActive] = useState(0)
  const chosen = options.find(option => option.value === value)
  function show() { setActive(Math.max(0, options.findIndex(option => option.value === value))); setOpen(true) }
  function choose(option?: PickerOption) {
    if (!option || option.disabled || disabled) return
    setOpen(false)
    if (option.value !== value) onChange(option.value)
  }
  function move(by: 1 | -1) {
    for (let step = 1; step <= options.length; step++) {
      const next = (active + by * step + options.length * step) % options.length
      if (!options[next].disabled) return setActive(next)
    }
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (open) move(event.key === 'ArrowDown' ? 1 : -1); else if (!disabled) show() }
    else if (open && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); choose(options[active]) }
    // Only this list closes, not the menu around it.
    else if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false) }
  }
  return <div className="picker-select" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <span id={field + 'label'} className="picker-caption">{label}</span>
    {/* It is not `disabled` while saving, which would take the focus away. */}
    <button type="button" className="picker-select-trigger" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? field : undefined} aria-disabled={disabled}
      aria-activedescendant={open ? field + active : undefined} aria-labelledby={field + 'label ' + field + 'value'}
      onKeyDown={key} onClick={() => { if (open) setOpen(false); else if (!disabled) show() }}>
      {chosen?.icon}<span id={field + 'value'}>{chosen?.label ?? value}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div id={field} className="picker-rows" role="listbox" aria-labelledby={field + 'label'}>
      {options.map((option, index) => <div key={option.value} id={field + index} role="option" className="picker-row" aria-selected={option.value === value} aria-disabled={option.disabled}
        data-active={index === active || undefined} onPointerMove={() => { if (!option.disabled) setActive(index) }}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
        {option.icon}<span>{option.label}{option.note && <small>{option.note}</small>}</span>{option.value === value && <Check size={15} aria-hidden="true" />}
      </div>)}
    </div>}
  </div>
}

export type ModelRow = Findable & { key: string; /** The heading it stands under, if any. */ group?: string }

/** The models of a chat, with a search over their names and ids. */
export function ModelList({ rows, selected, disabled, onChoose }: { rows: ModelRow[]; selected?: string; disabled?: boolean; onChoose: (row: ModelRow) => void }) {
  const { t } = useLocale(), field = useId(), list = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(''), [moved, setMoved] = useState<number>()
  const found = grouped(find(rows, text, Infinity)), searchable = rows.length > 1
  const active = Math.min(moved ?? Math.max(0, text.trim() ? 0 : found.findIndex(row => row.key === selected)), found.length - 1)
  useEffect(() => { list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' }) }, [active, text])
  function key(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !found.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setMoved((active + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length) }
    if (event.key === 'Enter') { event.preventDefault(); if (!disabled) onChoose(found[active]) }
  }
  const at = found.length ? field + active : undefined
  return <div className="picker-models" style={{ '--rows': rows.length } as CSSProperties} onKeyDown={key}>
    {searchable && <div className="picker-search"><Search size={15} aria-hidden="true" />
      {/* On a touch screen the keyboard would cover the list. */}
      <input autoFocus={matchMedia('(hover: hover) and (pointer: fine)').matches} role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={field} aria-activedescendant={at}
        aria-label={t('Search models')} placeholder={t('Search models')} value={text} spellCheck={false} autoComplete="off" onChange={event => { setText(event.target.value); setMoved(undefined) }} />
    </div>}
    <div ref={list} id={field} className="picker-rows" role="listbox" aria-label={t('Models')} hidden={!found.length} tabIndex={searchable ? undefined : 0} aria-activedescendant={searchable ? undefined : at}>
      {found.map((row, index) => <div key={row.key} role="presentation">
        {row.group && found[index - 1]?.group !== row.group && <h3 role="presentation" className="picker-caption">{row.group}</h3>}
        <div id={field + index} role="option" className="picker-row" title={row.also} aria-selected={row.key === selected} aria-disabled={disabled} data-active={index === active || undefined}
          onPointerMove={() => { if (index !== active) setMoved(index) }} onMouseDown={event => event.preventDefault()} onClick={() => { if (!disabled) onChoose(row) }}>
          <span>{row.title}</span>{row.key === selected && <Check size={15} aria-hidden="true" />}</div>
      </div>)}
    </div>
    {!found.length && <p role="status">{t('No matching models.')}</p>}
  </div>
}

/** Models of one endpoint stay together when a search has sorted them. */
function grouped(rows: ModelRow[]) {
  const groups = new Map<string | undefined, ModelRow[]>()
  for (const row of rows) groups.set(row.group, [...groups.get(row.group) ?? [], row])
  return [...groups.values()].flat()
}

/** A row of small buttons, for the effort. */
export function PickerSegments({ label, value, options, disabled, onChange }: { label: string; value: string; options: { value: string; label: string }[]; disabled?: boolean; onChange: (value: string) => void }) {
  return <div className="model-picker-effort" role="group" aria-label={label}><span>{label}</span><div>
    {options.map(option => <button type="button" key={option.value} disabled={disabled} aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div></div>
}
