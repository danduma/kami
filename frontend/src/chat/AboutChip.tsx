import { AppWindow, FileText, X } from 'lucide-react'
import { documentTitle } from '../documents/text'
import { useLocale } from '../locale'
import type { About } from './about'

/** What a message is about: a document, a passage of it, or the window that the owner was in. */
export function AboutChip({ about, onRemove }: { about: About; onRemove?: () => void }) {
  const { t } = useLocale(), Icon = about.kind === 'window' ? AppWindow : FileText
  const quote = about.kind === 'document' ? about.quote : about.title
  return <div className="about-chip"><Icon size={14} aria-hidden="true" />
    <span><strong>{about.kind === 'window' ? about.app : documentTitle(about.name)}</strong>{quote && <span>{quote}</span>}</span>
    {onRemove && <button type="button" className="quote-remove" aria-label={t('Remove {name}', { name: about.kind === 'window' ? about.app : about.name })} title={t('Remove {name}', { name: about.kind === 'window' ? about.app : about.name })} onClick={onRemove}><X size={14} /></button>}
  </div>
}
