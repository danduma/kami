import { useEffect, useMemo, useRef, useState } from 'react'
import { LogOut, Power } from 'lucide-react'
import { ThemeChoice } from '../layout/Theme'
import { AccentChoice } from '../layout/Accent'
import { accountKindApi, kindHelp, kindLabels, type AccountKind } from '../accounts/kind'
import { request } from '../api/controller'
import { useLocale } from '../locale'
import { platform } from '../platform'
import { ServerChoice } from '../ServerChoice'
import { QuickKeys } from '../quick/QuickKeys'
import { Language } from './Language'
import { PhonePairing } from './PhonePairing'
import { YourChanges } from './YourChanges'

export type AccountActions = { ready: boolean; stopping: boolean; error: string; onSignOut: () => void; onStop: () => void }

export function General({ userId, part, account, onChat }: { userId: string; /** The part that it opens at. */ part?: 'phone' | 'changes'; account: AccountActions; onChat: (chat: string) => void }) {
  const { t } = useLocale(), pairing = useRef<HTMLDivElement>(null), changes = useRef<HTMLDivElement>(null)
  useEffect(() => { (part === 'phone' ? pairing : part === 'changes' ? changes : undefined)?.current?.scrollIntoView({ block: 'start' }) }, [part])
  return <div className="settings-general">
    <Language />
    <section><h2 className="settings-section-title">{t('Appearance')}</h2><ThemeChoice /><AccentChoice /></section>
    <QuickKeys />
    <div ref={pairing}><PhonePairing userId={userId} /></div>
    <div ref={changes}>{account.ready && <YourChanges onChat={onChat} />}</div>
    {platform.changeServer && <section><h2 className="settings-section-title">{t('Server')}</h2><div className="settings-server"><ServerChoice /></div></section>}
    <section><h2 className="settings-section-title">{t('Account')}</h2>
      <p className="model-muted">{userId}</p>
      {account.ready && <Kind userId={userId} />}
      <div className="model-settings-actions">
        <button type="button" className="model-secondary" onClick={account.onSignOut}><LogOut size={16} />{t('Sign out')}</button>
        <button type="button" className="model-secondary danger" disabled={!account.ready || account.stopping} onClick={account.onStop}><Power size={16} />{t(account.stopping ? 'Stopping Host…' : 'Stop Host')}</button>
      </div>
      {account.error && <p className="feedback" role="alert">{t(account.error)}</p>}
    </section>
  </div>
}

function Kind({ userId }: { userId: string }) {
  const { t } = useLocale(), [kind, setKind] = useState<AccountKind>(), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const calls = useMemo(() => accountKindApi((path, init) => request(path, init, userId)), [userId])
  useEffect(() => {
    const call = new AbortController()
    void calls.read(call.signal).then(setKind, () => {}) // An older Host has no kinds, and then there is nothing to choose.
    return () => call.abort()
  }, [calls])
  if (!kind) return null
  const choose = async (next: AccountKind) => {
    if (next === kind || busy) return
    setBusy(true); setFailed(false)
    try { setKind(await calls.save(next)) } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <div className="settings-kind">
    <div className="board-chips" role="radiogroup" aria-label={t('What is this account for?')}>{(Object.keys(kindLabels) as AccountKind[]).map(id =>
      <button key={id} type="button" role="radio" aria-checked={kind === id} disabled={busy} onClick={() => void choose(id)}>{t(kindLabels[id])}</button>)}</div>
    <p className="model-muted">{t(kindHelp)}</p>
    {failed && <p className="feedback" role="alert">{t('Could not save. Try again.')}</p>}
  </div>
}
