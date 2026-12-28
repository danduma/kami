import { useEffect, useRef, useState } from 'react'
import { FileText, FolderOpen, Goal, Layers2, LogOut, MessageCircle, Newspaper, Power, Settings2 } from 'lucide-react'
import { HarnessAvatar } from '../HarnessAvatar'
import { useChief } from '../bots/chief'
import { initial } from './initial'
import { useLocale } from '../locale'
import { AccountList, type AccountSwitch } from '../accounts/AccountList'

export type RailPage = 'chats' | 'today' | 'plans' | 'documents' | 'apps'
type Props = {
  userId: string; accounts: AccountSwitch; page?: RailPage; settingsOpen: boolean; chatsOpen: boolean
  ready: boolean; stopping: boolean; error: string; /** The pages where something is unread. */ unread: Partial<Record<RailPage, boolean>>
  onOpen: (page: RailPage) => void; onFiles: () => void; /** What Kami did and may do. */ onKami: () => void; onSettings: () => void; onStop: () => void; onSignOut: () => void
}
const items = [
  { id: 'chats', label: 'Chats', Icon: MessageCircle },
  { id: 'today', label: 'Today', Icon: Newspaper },
  { id: 'plans', label: 'Plans', Icon: Goal },
  { id: 'documents', label: 'Documents', Icon: FileText },
  { id: 'apps', label: 'Apps', Icon: Layers2 },
] as const

export function NavigationRail(props: Props) {
  const { t } = useLocale(), { called } = useChief(), kami = t('{name}: what it did and may do', { name: called })
  const [account, setAccount] = useState(false)
  const dock = useRef<HTMLDivElement>(null)
  const { others, marks } = props.accounts, elsewhere = others.find(name => marks[name] === 'waiting') ?? others.find(name => marks[name])
  useEffect(() => {
    if (!account) return
    const outside = (event: PointerEvent) => { if (!dock.current?.contains(event.target as Node)) setAccount(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [account])
  return <nav className="navigation-rail" aria-label={t('Main navigation')}>
    <button type="button" className="rail-brand" disabled={!props.ready} aria-haspopup="dialog" aria-label={kami} title={kami} onClick={props.onKami}><HarnessAvatar className="rail-logo" /></button>
    <div className="rail-links">{items.map(({ id, label, Icon }) => <button key={id} type="button" className="rail-button" onClick={() => props.onOpen(id)}
      disabled={!props.ready && id !== 'chats'} aria-describedby={props.unread[id] ? 'rail-unread-' + id : undefined}
      aria-current={props.page === id ? 'page' : undefined}
      aria-expanded={id === 'chats' ? props.chatsOpen : undefined} aria-controls={id === 'chats' ? 'chat-sidebar' : undefined}>
      <Icon size={20} strokeWidth={1.65} aria-hidden="true" /><span className="rail-label">{t(label)}</span>{props.unread[id] && <span id={'rail-unread-' + id} className="rail-unread" role="img" aria-label={t('New messages')} />}
    </button>)}</div>
    <div className="rail-bottom">
      <div className="rail-account" ref={dock} onKeyDown={event => { if (event.key === 'Escape') { setAccount(false); dock.current?.querySelector<HTMLButtonElement>('button')?.focus() } }}>
        <button id="account-menu-toggle" className="rail-avatar" type="button" aria-label={t('Account actions')} aria-describedby={elsewhere && 'rail-account-mark'} title={props.userId} aria-expanded={account} aria-current={props.settingsOpen ? 'page' : undefined} onClick={() => setAccount(value => !value)}><span aria-hidden="true">{initial(props.userId)}</span></button>
        {elsewhere && <span id="rail-account-mark" className={'account-mark ' + marks[elsewhere]} role="img" aria-label={elsewhere + ': ' + t(marks[elsewhere] === 'waiting' ? 'Waiting for you' : 'New messages')} />}
        {account && <div className="account-popover" role="group" aria-label={t('Account actions')}>
          <div className="rail-account-heading"><strong>{props.userId}</strong>{!props.ready ? <span>{t('Host unavailable')}</span> : !others.length && <span>{t('Personal workspace')}</span>}</div>
          <AccountList {...props.accounts} onSwitch={name => { setAccount(false); props.accounts.onSwitch(name) }} onAdd={() => { setAccount(false); props.accounts.onAdd() }} />
          <button type="button" onClick={() => { setAccount(false); props.onSettings() }}><Settings2 size={17} />{t('Settings')}</button>
          {/* The narrow screen has no room for these outside the menu. */}
          <button type="button" className="rail-files" disabled={!props.ready} onClick={() => { setAccount(false); props.onKami() }}><HarnessAvatar className="" size={20} />{kami}</button>
          <button type="button" className="rail-files" disabled={!props.ready} onClick={() => { setAccount(false); props.onFiles() }}><FolderOpen size={17} />{t('File system')}</button>
          <button type="button" onClick={props.onSignOut}><LogOut size={17} />{t('Sign out')}</button>
          <button type="button" className="stop-host" disabled={!props.ready || props.stopping} onClick={props.onStop}><Power size={17} />{t(props.stopping ? 'Stopping Host…' : 'Stop Host')}</button>
          {props.error && <p className="feedback" role="alert">{t(props.error)}</p>}
        </div>}
      </div>
    </div>
  </nav>
}
