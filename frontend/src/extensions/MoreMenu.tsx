import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useLocale } from '../locale'

/** The three dots of a row, with what is needed rarely. */
export function MoreMenu({ title, disabled, children }: { title: string; disabled?: boolean; children: ReactNode }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false), menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  return <div className="plugin-more" ref={menu}>
    <button ref={trigger} type="button" className="plugin-icon-button" aria-label={t('More options') + ': ' + title} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}><MoreHorizontal size={20} /></button>
    {open && <div className="plugin-action-menu" role="menu" onClick={() => setOpen(false)}>{children}</div>}
  </div>
}
