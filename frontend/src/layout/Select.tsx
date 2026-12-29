import { useEffect, useLayoutEffect, useRef } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useListbox, type ListOption } from './useListbox'
import './select.css'

const gap = 4, edge = 8, tallest = 320

/** A choice in a form. Its list lies above everything, so no card or dialog cuts it off. */
export function Select({ label, name, value, options, placeholder, disabled, onChange }: {
  /** The label above it. */ label?: string; /** Its name where no label is shown. */ name?: string
  value: string; options: ListOption[]; /** Shown while no option is chosen. */ placeholder?: string; disabled?: boolean; onChange: (value: string) => void
}) {
  const list = useListbox({ value, options, disabled, onChange }), { id, open, hide, active, chosen } = list
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), rows = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    const menu = rows.current!
    menu.showPopover?.()
    function place() {
      const field = button.current!.getBoundingClientRect(), below = innerHeight - field.bottom - gap - edge, above = field.top - gap - edge
      if (field.bottom < 0 || field.top > innerHeight) return hide()
      const wanted = Math.min(menu.scrollHeight + menu.offsetHeight - menu.clientHeight, tallest), up = below < wanted && above > below
      const height = Math.min(wanted, up ? above : below)
      menu.style.minWidth = field.width + 'px'
      menu.style.maxHeight = height + 'px'
      menu.style.top = (up ? field.top - gap - height : field.bottom + gap) + 'px'
      menu.style.left = Math.max(edge, Math.min(field.left, innerWidth - edge - menu.offsetWidth)) + 'px'
    }
    const scrolled = (event: Event) => { if (event.target !== menu) place() }
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) hide() }
    place()
    addEventListener('resize', place); addEventListener('scroll', scrolled, true); document.addEventListener('pointerdown', outside)
    return () => { removeEventListener('resize', place); removeEventListener('scroll', scrolled, true); document.removeEventListener('pointerdown', outside) }
  }, [open])
  useEffect(() => { if (open) rows.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [open, active])
  return <div ref={root} className="select" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) hide() }}>
    {label && <label id={id + 'label'} htmlFor={id + 'field'}>{label}</label>}
    <button {...list.trigger} ref={button} id={id + 'field'} className="select-trigger" data-value={value} aria-label={label ? undefined : name} aria-labelledby={label ? id + 'label' : undefined}
      // Safari does not focus a button that is clicked, and the keys would go nowhere.
      onClick={event => { event.currentTarget.focus(); list.trigger.onClick() }}>
      {chosen?.icon}<span lang={chosen?.lang}>{chosen?.label ?? placeholder ?? value}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div ref={rows} id={id} popover="manual" className="select-options" role="listbox" aria-label={label ?? name}>
      <OptionRows list={list} value={value} options={options} />
    </div>}
  </div>
}

export function OptionRows({ list, value, options }: { list: ReturnType<typeof useListbox>; value: string; options: ListOption[] }) {
  return options.map((option, index) => <div key={option.value} id={list.id + index} role="option" className="picker-row" data-value={option.value} aria-selected={option.value === value} aria-disabled={option.disabled}
    data-active={index === list.active || undefined} onPointerMove={() => { if (!option.disabled) list.setActive(index) }}
    onMouseDown={event => event.preventDefault()} onClick={() => list.choose(option)}>
    {option.icon}<span lang={option.lang}>{option.label}{option.note && <small>{option.note}</small>}</span>{option.value === value && <Check size={15} aria-hidden="true" />}
  </div>)
}
