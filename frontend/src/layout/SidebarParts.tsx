import { PanelLeft, Search, SquarePen } from 'lucide-react'
import { useLocale } from '../locale'
import { deskText } from './deskText'
import { places, type RailPage } from './places'
import { shortcutLabel } from './shortcuts'

/** Above the chats in the sidebar of a wide screen: search, a new chat and the other places. */
export function SidebarTop({ page, unread, ready, creating, onOpen, onSearch, onCreate, onClose }: {
  page?: RailPage; unread: Partial<Record<RailPage, boolean>>; ready: boolean; creating: boolean
  onOpen: (page: RailPage) => void; onSearch: () => void; onCreate: () => void; onClose: () => void
}) {
  const { t, language } = useLocale(), close = deskText(language, 'closeSidebar')
  return <>
    <div className="sidebar-head"><button type="button" className="icon-button sidebar-toggle" aria-expanded aria-controls="chat-sidebar" aria-label={close} title={close + ' ' + shortcutLabel('sidebar')} onClick={onClose}><PanelLeft size={18} /></button></div>
    <div className="sidebar-find">
      <button type="button" className="sidebar-search" aria-haspopup="dialog" disabled={!ready} onClick={onSearch}><Search size={15} aria-hidden="true" /><span>{deskText(language, 'search')}</span><kbd>{shortcutLabel('search')}</kbd></button>
      <button type="button" className="icon-button new-chat" aria-label={t('New chat')} title={t('New chat')} disabled={creating} onClick={onCreate}><SquarePen size={17} /></button>
    </div>
    <nav className="sidebar-places" aria-label={t('Main navigation')}>{places.filter(({ id }) => id !== 'chats').map(({ id, label, Icon }) =>
      <button key={id} type="button" className="sidebar-place" disabled={!ready} aria-current={page === id ? 'page' : undefined} onClick={() => onOpen(id)}>
        <Icon size={16} strokeWidth={1.65} aria-hidden="true" /><span>{t(label)}</span>{unread[id] && <i className="row-dot" role="img" aria-label={t('New messages')} />}</button>)}</nav>
  </>
}
