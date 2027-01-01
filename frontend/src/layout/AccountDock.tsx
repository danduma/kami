import { useEffect, useRef, useState } from 'react'
import { FolderOpen, LogOut, Power, Settings } from 'lucide-react'
import { HarnessAvatar } from '../HarnessAvatar'
import { AccountList, type AccountSwitch } from '../accounts/AccountList'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { initial } from './initial'

export type AccountProps = {
  userId: string; accounts: AccountSwitch; settingsOpen: boolean; ready: boolean; stopping: boolean; error: string
  onFiles: () => void; /** What Kami did and may do. */ onKami: () => void; onSettings: () => void; onStop: () => void; onSignOut: () => void
}

/** The account at the end of the navigation, with its menu. At the top of the sidebar it is `named`, and the settings have a button. */
export function AccountDock({ named, ...props }: AccountProps & { named?: boolean }) {
  const { t } = useLocale(), { called } = useChief(), kami = t('{name}: what it did and may do', { name: called })
  const [open, setOpen] = useState(false), dock = useRef<HTMLDivElement>(null)
  const { others, marks } = props.accounts, elsewhere = others.find(name => marks[name] === 'waiting') ?? others.find(name => marks[name])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!dock.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const then = (action: () => void) => () => { setOpen(false); action() }
  return <div className={named ? 'rail-account account-row' : 'rail-account'} ref={dock} onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); dock.current?.querySelector<HTMLButtonElement>('button')?.focus() } }}>
    <button id="account-menu-toggle" className="rail-avatar" type="button" aria-label={t('Account actions')} aria-describedby={elsewhere && 'rail-account-mark'} title={props.userId} aria-expanded={open} aria-current={props.settingsOpen ? 'page' : undefined} onClick={() => setOpen(value => !value)}><span aria-hidden="true">{initial(props.userId)}</span>{named && <strong>{props.userId}</strong>}</button>
    {elsewhere && <span id="rail-account-mark" className={'account-mark ' + marks[elsewhere]} role="img" aria-label={elsewhere + ': ' + t(marks[elsewhere] === 'waiting' ? 'Waiting for you' : 'New messages')} />}
    {named && <button type="button" className="icon-button" aria-label={t('Settings')} title={t('Settings')} onClick={then(props.onSettings)}><Settings size={18} /></button>}
    {open && <div className="account-popover" role="group" aria-label={t('Account actions')}>
      <div className="rail-account-heading"><strong>{props.userId}</strong>{!props.ready ? <span>{t('Host unavailable')}</span> : !others.length && <span>{t('Personal workspace')}</span>}</div>
      <AccountList {...props.accounts} onSwitch={name => then(() => props.accounts.onSwitch(name))()} onAdd={then(props.accounts.onAdd)} />
      <button type="button" onClick={then(props.onSettings)}><Settings size={17} />{t('Settings')}</button>
      <button type="button" disabled={!props.ready} onClick={then(props.onKami)}><HarnessAvatar className="" size={20} />{kami}</button>
      <button type="button" disabled={!props.ready} onClick={then(props.onFiles)}><FolderOpen size={17} />{t('File system')}</button>
      <button type="button" onClick={props.onSignOut}><LogOut size={17} />{t('Sign out')}</button>
      <button type="button" className="stop-host" disabled={!props.ready || props.stopping} onClick={props.onStop}><Power size={17} />{t(props.stopping ? 'Stopping Host…' : 'Stop Host')}</button>
      {props.error && <p className="feedback" role="alert">{t(props.error)}</p>}
    </div>}
  </div>
}
