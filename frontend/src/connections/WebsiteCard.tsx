import { useEffect, useRef } from 'react'
import { LayoutGrid, ShieldCheck } from 'lucide-react'
import { useLocale } from '../locale'
import { schemes, useWebsite } from './useWebsite'
import './website.css'

export function WebsiteCard({ callId, host, name }: { callId: string; host: string; name: string }) {
  const { language, t } = useLocale()
  const site = useWebsite(callId, host, language)
  const { copy } = site
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (site.open) dialog.current?.showModal() }, [site.open])
  return <div className="website-card">
    <div><LayoutGrid size={22} /><div><strong>{name}</strong><small>{site.status ?? copy.connector}</small></div></div>
    {!site.status && <button type="button" disabled={site.busy} onClick={() => void site.connect()}>{t('Connect')}</button>}
    {site.error && !site.open && <small role="alert">{copy.error}</small>}
    {site.open && <dialog ref={dialog} className="website-sheet" aria-label={copy.title} onCancel={site.close} onClick={e => { if (e.target === e.currentTarget) site.close() }}>
      <form onSubmit={e => { e.preventDefault(); void site.add() }} autoComplete="off">
        <ShieldCheck size={44} />
        <h2>{copy.title}</h2><p>{copy.sub}</p>
        <p>{copy.warning}</p>
        <strong dir="ltr">{host}</strong>
        <input aria-label={copy.key} placeholder={copy.key} type="password" autoComplete="new-password" spellCheck={false} value={site.key} onChange={e => site.setKey(e.target.value)} />
        <div>{schemes.map(s => <button key={s} type="button" aria-pressed={site.scheme === s} onClick={() => site.select(s)}>{s}</button>)}</div>
        <small>{copy.note}</small>
        {site.error && <small role="alert">{copy.error}</small>}
        <button type="submit" disabled={!site.ready}>{copy.add}</button>
        <button type="button" onClick={site.close}>{t('Cancel')}</button>
      </form>
    </dialog>}
  </div>
}
