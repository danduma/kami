import { PanelLeft, Search, SquarePen } from 'lucide-react'
import { useLocale } from '../locale'
import { AccountDock, type AccountProps } from './AccountDock'
import { deskText } from './deskText'
import { places, type RailPage } from './places'
import { shortcutLabel } from './shortcuts'
import { Sliding } from './Sliding'

/** What the sidebar of a wide screen has around its chats. */
export type Around = {
  page?: RailPage; /** The pages where something is unread. */ unread: Partial<Record<RailPage, boolean>>; ready: boolean; account: AccountProps
  onOpen: (page: RailPage) => void; onSearch: () => void; onClose: () => void
}

/** The top of the sidebar, beside the buttons of the window. */
export function SidebarTop({ ready, onSearch, onClose }: Around) {
  const { language } = useLocale(), close = deskText(language, 'closeSidebar'), search = deskText(language, 'search')
  return <div className="sidebar-head">
    <button type="button" className="icon-button sidebar-search" aria-haspopup="dialog" aria-label={search} title={search + ' ' + shortcutLabel('search')} disabled={!ready} onClick={onSearch}><Search size={18} /></button>
    <button type="button" className="icon-button sidebar-toggle" aria-expanded aria-controls="chat-sidebar" aria-label={close} title={close + ' ' + shortcutLabel('sidebar')} onClick={onClose}><PanelLeft size={18} /></button>
  </div>
}

/** Whose list it is, as on the phone, with the settings and a new chat. */
export function SidebarName({ account, creating, onCreate }: { account: AccountProps; creating: boolean; onCreate: () => void }) {
  const { t } = useLocale()
  return <div className="sidebar-name"><AccountDock {...account} named />
    <button type="button" className="icon-button new-chat" aria-label={t('New chat')} title={t('New chat')} disabled={creating} onClick={onCreate}><SquarePen size={18} /></button></div>
}

/** The five places, in a dock below the chats. */
export function PlacesDock({ page, unread, ready, onOpen }: Pick<Around, 'page' | 'unread' | 'ready' | 'onOpen'>) {
  const { t } = useLocale()
  return <div className="sidebar-foot"><Sliding group="places" role="navigation" className="places-dock" aria-label={t('Main navigation')}>{places.map(({ id, label, Icon }) =>
    <button key={id} type="button" className="sidebar-place" title={t(label)} disabled={!ready && id !== 'chats'} aria-current={page === id ? 'page' : undefined} onClick={() => onOpen(id)}>
      <Icon size={20} strokeWidth={1.65} aria-hidden="true" /><span>{t(label)}</span>{unread[id] && page !== id && <i className="row-dot" role="img" aria-label={t('New messages')} />}</button>)}</Sliding></div>
}
