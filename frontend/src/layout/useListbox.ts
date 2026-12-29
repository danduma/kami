import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

export type ListOption = { value: string; label: string; icon?: ReactNode; note?: string; disabled?: boolean; /** The language the label is written in. */ lang?: string }

/** A button that opens a list to choose from, with the keys of a menu of the system. */
export function useListbox({ value, options, disabled, onChange }: { value: string; options: ListOption[]; disabled?: boolean; onChange: (value: string) => void }) {
  const id = useId(), [open, setOpen] = useState(false), [active, setActive] = useState(0)
  const typed = useRef({ text: '', at: 0 })
  const current = Math.max(0, options.findIndex(option => option.value === value))
  function show(at = current) { if (!disabled && options.length) { setActive(at); setOpen(true) } }
  function hide() { setOpen(false) }
  function choose(option?: ListOption) {
    if (!option || option.disabled || disabled) return
    hide()
    if (option.value !== value) onChange(option.value)
  }
  /** The next option from `start` that can be chosen, or the active one if there is none. */
  function next(start: number, by: 1 | -1, fits = (_: ListOption) => true) {
    for (let step = 0; step < options.length; step++) {
      const at = (start + by * step + options.length * (step + 1)) % options.length
      if (!options[at].disabled && fits(options[at])) return at
    }
    return open ? active : current
  }
  function key(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return
    const typing = Date.now() - typed.current.at < 700 && typed.current.text !== ''
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { if (open) setActive(event.key === 'ArrowDown' ? next(active + 1, 1) : next(active - 1, -1)); else show() }
    else if (open && event.key === 'Home') setActive(next(0, 1))
    else if (open && event.key === 'End') setActive(next(options.length - 1, -1))
    else if (event.key === 'Enter' || (event.key === ' ' && !typing)) { if (open) choose(options[active]); else show() }
    // Only this list closes, not the menu or dialog around it.
    else if (open && event.key === 'Escape') hide()
    else if (event.key.length === 1 && !event.altKey) {
      const text = (typing ? typed.current.text : '') + event.key.toLocaleLowerCase()
      typed.current = { text, at: Date.now() }
      const at = next((open ? active : current) + (text.length === 1 ? 1 : 0), 1, option => option.label.toLocaleLowerCase().startsWith(text))
      if (open) setActive(at); else show(at)
    } else return
    event.preventDefault(); event.stopPropagation()
  }
  return {
    id, open, active, setActive, hide, choose,
    chosen: options.find(option => option.value === value),
    /** It is not `disabled` while saving, which would take the focus away. */
    trigger: {
      type: 'button', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': open, 'aria-controls': open ? id : undefined, 'aria-disabled': disabled || undefined,
      'aria-activedescendant': open ? id + active : undefined, onKeyDown: key,
      // The space bar has already opened or chosen, and must not press the button as well.
      onKeyUp: (event: KeyboardEvent) => { if (event.key === ' ') event.preventDefault() },
      onClick: () => { if (open) hide(); else show() },
    } as const,
  }
}
