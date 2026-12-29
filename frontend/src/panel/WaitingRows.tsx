import { useState, useSyncExternalStore } from 'react'
import { ChevronUp, CircleHelp, KeyRound, ShieldAlert } from 'lucide-react'
import { RequestBody } from '../agents/RequestBody'
import { waitingTitle, type WaitingItem, type WaitingList } from '../agents/waiting'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import '../agents/review.css'

const icons = { approval: ShieldAlert, question: CircleHelp, 'sign-in': KeyRound }
const kinds = { approval: 'Approval needed', question: 'Answer needed', 'sign-in': 'Sign-in needed' } as const

/** What waits for the owner. A request unfolds in its place, with the same buttons as in its chat. The next one stays folded, so a second click never answers it. */
export function WaitingRows({ list, userId, chatTitle, onSignIn, onChat }: {
  list: WaitingList; userId: string; chatTitle: (id: string) => string; onSignIn: (item: WaitingItem) => void; onChat: (chat: string, request?: string) => void
}) {
  const { t, language } = useLocale(), { items, error } = useSyncExternalStore(list.subscribe, list.get), [open, setOpen] = useState('')
  return <>
    {error && <p className="waiting-note" role="alert">{t('This list could not be updated.')} <button type="button" className="text-button" onClick={() => void list.refresh()}>{t('Retry')}</button></p>}
    {items.length > 0 && <ul className="waiting-rows">{items.map(item => {
      const Icon = icons[item.kind], place = item.chat ? chatTitle(item.chat) : item.signIn?.account, unfolded = open === item.key, title = waitingTitle(item, language)
      return <li key={item.key} className={unfolded ? 'open' : undefined}>
        <div><span className="waiting-icon"><Icon size={16} aria-hidden="true" /></span>
          <span className="waiting-words"><strong title={title}>{title}</strong><small>{t(kinds[item.kind])}{place && <> · {place}</>}</small></span>
          <button type="button" className={unfolded ? 'icon-button' : 'waiting-open'} aria-expanded={item.kind === 'sign-in' ? undefined : unfolded} aria-label={unfolded ? deskText(language, 'less') : deskText(language, item.kind === 'approval' ? 'review' : item.kind === 'question' ? 'answer' : 'signIn') + ': ' + title}
            onClick={() => item.kind === 'sign-in' ? onSignIn(item) : setOpen(unfolded ? '' : item.key)}>{unfolded ? <ChevronUp size={16} /> : deskText(language, item.kind === 'approval' ? 'review' : item.kind === 'question' ? 'answer' : 'signIn')}</button></div>
        {unfolded && item.kind !== 'sign-in' && <div className="waiting-body review-inside"><RequestBody item={item} userId={userId} refresh={list.refresh} titled />
          {item.chat && <button type="button" className="text-button" onClick={() => onChat(item.chat, item.request)}>{t('Open chat')}</button>}</div>}
      </li>
    })}</ul>}
  </>
}
