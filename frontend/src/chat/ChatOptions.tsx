import { useEffect, useRef, type ReactNode } from 'react'
import { Ellipsis, SlidersHorizontal } from 'lucide-react'
import { useLocale } from '../locale'
import { deskText } from '../layout/deskText'

/** The settings of one chat. They stay mounted while closed, so a change that is being saved goes on. */
export function ChatOptions({ open, setOpen, more, children }: { /** The model and permission have a place of their own. */ more?: boolean; open: boolean; setOpen: (open: boolean) => void; children: ReactNode }) {
  const { t, language } = useLocale(), label = more ? deskText(language, 'more') : t('Chat options')
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, setOpen])
  return <div className="chat-options" ref={root} onKeyDown={event => {
    // The first Escape closes an open picker, which handles the key itself.
    if (event.key === 'Escape' && open && !event.defaultPrevented) { setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} type="button" className="icon-button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>{more ? <Ellipsis size={18} /> : <SlidersHorizontal size={18} />}</button>
    <div className="chat-options-panel" hidden={!open}>{children}</div>
  </div>
}
