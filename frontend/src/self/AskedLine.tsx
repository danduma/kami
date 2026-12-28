import { Hammer, X } from 'lucide-react'
import { useLocale } from '../locale'
import { askedIn, isOver } from './changes'
import { useSelf } from './useSelf'
import { selfText } from './words'
import './self.css'

/** How far the changes are that the owner asked for in this chat. The work itself is in another one. */
export function AskedLine({ chat, onOpen }: { chat: string; onOpen: (chat: string) => void }) {
  const { language } = useLocale(), { store, self } = useSelf()
  const changes = askedIn(self, chat).slice(0, 3)
  if (!changes.length) return null
  return <ul className="asked-line" aria-label={selfText(language, 'improve')}>{changes.map(change => <li key={change.id}>
    <Hammer size={14} aria-hidden="true" />
    <span title={change.reason || change.request}>{change.title || change.request}</span>
    <em role="status">{selfText(language, change.state)}</em>
    {self?.chat && <button type="button" className="text-button" onClick={() => onOpen(self.chat!)}>{selfText(language, 'open')}</button>}
    {isOver(change) && <button type="button" className="icon-button" aria-label={selfText(language, 'hide')} title={selfText(language, 'hide')} onClick={() => { void store?.calls.edit(change.id, 'hide').then(store.refresh, () => {}) }}><X size={14} /></button>}
  </li>)}</ul>
}
