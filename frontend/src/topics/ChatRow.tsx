import type { ReactNode } from 'react'
import { ChevronRight, Ellipsis, LoaderCircle } from 'lucide-react'
import { useLocale } from '../locale'
import { useWide } from '../layout/wide'

/** Whether a chat waits for the owner. */
export type Asks = (chat: string) => 'approval' | 'question' | null | undefined
export type OpenMenu = (anchor: HTMLElement, x: number, y: number) => void

export function UnreadMark({ count }: { count: number }) {
  const { t } = useLocale()
  return count > 0 ? <span className="unread-mark"><span aria-hidden="true">{count > 99 ? '99+' : count}</span><span className="sr-only">{t('Unread messages: {count}', { count })}</span></span> : null
}

/** A folder in the list: whether it is open, what it shows, and how many chats are in it. */
export type Fold = { open: boolean; inside: string; count: number; /** The chat on screen is one of them. */ here: boolean }

/** One line in the list of chats. It opens its chat, or with `fold` it only shows and hides the chats in it. With `menu` it has a menu, also on a right click and from the keyboard.
 *  On a wide screen it is a name and little more: what is new or waits there stands on its right, and no time. */
export function ChatRow({ id, line, title, icon, mark, note, chats, working, selected, asking, unread, fold, action, menu, onChoose }: {
  id: string; /** Its place in the list. A topic and a chat can be dragged. */ line?: { kind: 'topic' | 'own' | 'chat'; id: string }; title: string; icon?: ReactNode; /** What it is, on the right of a wide row that has nothing to say. */ mark?: ReactNode; note?: string; selected: boolean; asking?: 'approval' | 'question' | null; unread: number
  /** It is a topic to go into, with so many chats. */ chats?: number; /** Kami is answering there. */ working?: boolean
  fold?: Fold; /** A button beside the menu. */ action?: ReactNode; menu?: OpenMenu; onChoose: (id: string) => void
}) {
  const { t } = useLocale(), wide = useWide(), asks = asking && t(asking === 'approval' ? 'Approval needed' : 'Answer needed')
  return <div className={'chat-row' + (selected ? ' selected' : '') + (fold && !fold.open && fold.here ? ' holds-selected' : '') + (unread ? ' is-unread' : '')} data-line={line?.kind} data-line-id={line?.id} onContextMenu={menu && (event => {
    event.preventDefault()
    menu(event.currentTarget.querySelector<HTMLElement>('.chat-link')!, event.clientX, event.clientY)
  })}>
    <button type="button" className="chat-link" aria-current={selected ? 'page' : undefined} aria-expanded={fold?.open} aria-controls={fold?.inside} title={title} aria-keyshortcuts={line && line.kind !== 'own' ? 'Alt+ArrowUp Alt+ArrowDown' : undefined} onClick={() => onChoose(id)}
      onKeyDown={menu && (event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        event.preventDefault()
        const box = event.currentTarget.getBoundingClientRect()
        menu(event.currentTarget, box.left + 12, box.bottom)
      })}>
      {fold && <ChevronRight className="fold-arrow" size={14} strokeWidth={2} aria-hidden="true" />}
      {icon}
      <span className="chat-label">{title}
        {asks && !wide && <small className="session-attention"><span aria-hidden="true" />{asks}</small>}
        {note && !wide && <small>{note}</small>}
        {chats && <span className="sr-only">, {t('Chats: {count}', { count: chats })}</span>}
      </span>
      {fold && !fold.open && !asks && !unread ? <span className="row-count"><span aria-hidden="true">{fold.count}</span><span className="sr-only">{t('Chats: {count}', { count: fold.count })}</span></span>
        : !wide ? <UnreadMark count={unread} /> : asks ? <i className="row-dot waiting" role="img" aria-label={asks} title={asks} />
        : working ? <LoaderCircle className="row-working spinner" size={13} role="img" aria-label={t('Working')} />
        : unread ? <UnreadMark count={unread} /> : mark}
    </button>
    {action}
    {menu && <button type="button" className="icon-button row-actions" aria-label={t('Actions for {name}', { name: title })} aria-haspopup="menu" onClick={event => {
      const box = event.currentTarget.getBoundingClientRect()
      menu(event.currentTarget, box.right - 190, box.bottom)
    }}><Ellipsis size={18} /></button>}
  </div>
}
