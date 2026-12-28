import { PanelLeft } from 'lucide-react'
import { HarnessAvatar } from '../HarnessAvatar'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { AccountDock, type AccountProps } from './AccountDock'
import { deskText } from './deskText'
import { places, type RailPage } from './places'
import { shortcutLabel } from './shortcuts'

type Props = AccountProps & {
  page?: RailPage; chatsOpen: boolean; /** The pages where something is unread. */ unread: Partial<Record<RailPage, boolean>>
  onOpen: (page: RailPage) => void; /** Opens the sidebar, which this stands in for on a wide screen. */ onSidebar?: () => void
}

/** The tab bar of a phone. On a wide screen it is a strip of icons, there while the sidebar is closed. */
export function NavigationRail({ page, chatsOpen, unread, onOpen, onSidebar, ...account }: Props) {
  const { t, language } = useLocale(), { called } = useChief(), kami = t('{name}: what it did and may do', { name: called }), open = deskText(language, 'openSidebar')
  return <nav className={onSidebar ? 'navigation-rail rail-slim' : 'navigation-rail'} aria-label={t('Main navigation')}>
    {onSidebar && <button type="button" className="icon-button sidebar-toggle" aria-expanded={false} aria-controls="chat-sidebar" aria-label={open} title={open + ' ' + shortcutLabel('sidebar')} onClick={onSidebar}><PanelLeft size={18} /></button>}
    <button type="button" className="rail-brand" disabled={!account.ready} aria-haspopup="dialog" aria-label={kami} title={kami} onClick={account.onKami}><HarnessAvatar className="rail-logo" /></button>
    <div className="rail-links">{places.map(({ id, label, Icon }) => <button key={id} type="button" className="rail-button" onClick={() => onOpen(id)} title={onSidebar && t(label)}
      disabled={!account.ready && id !== 'chats'} aria-describedby={unread[id] ? 'rail-unread-' + id : undefined}
      aria-current={page === id ? 'page' : undefined}
      aria-expanded={id === 'chats' && !onSidebar ? chatsOpen : undefined} aria-controls={id === 'chats' && !onSidebar ? 'chat-sidebar' : undefined}>
      <Icon size={20} strokeWidth={1.65} aria-hidden="true" /><span className="rail-label">{t(label)}</span>{unread[id] && <span id={'rail-unread-' + id} className="rail-unread" role="img" aria-label={t('New messages')} />}
    </button>)}</div>
    <div className="rail-bottom"><AccountDock {...account} /></div>
  </nav>
}
