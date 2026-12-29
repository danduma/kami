import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { find, type Findable } from '../layout/find'
import { OptionRows } from '../layout/Select'
import { useListbox, type ListOption } from '../layout/useListbox'
import { useLocale } from '../locale'
import './picker.css'

/** A choice that unfolds inside the menu it stands in, so that the menu never cuts it off. */
export function PickerSelect({ label, value, options, disabled, onChange }: { label: string; value: string; options: ListOption[]; disabled?: boolean; onChange: (value: string) => void }) {
  const list = useListbox({ value, options, disabled, onChange }), { id, open, chosen } = list
  return <div className="picker-select" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) list.hide() }}>
    <span id={id + 'label'} className="picker-caption">{label}</span>
    <button {...list.trigger} className="picker-select-trigger" aria-labelledby={id + 'label ' + id + 'value'}>
      {chosen?.icon}<span id={id + 'value'}>{chosen?.label ?? value}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div id={id} className="picker-rows" role="listbox" aria-labelledby={id + 'label'}><OptionRows list={list} value={value} options={options} /></div>}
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
