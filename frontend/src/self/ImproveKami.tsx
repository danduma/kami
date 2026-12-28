import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useLocale } from '../locale'
import { useSelf } from './useSelf'
import { selfText } from './words'

/** The owner says what should be different. Nothing is written into the chat. */
export function ImproveKami({ chat, close }: { chat: string; close: () => void }) {
  const { t, language } = useLocale(), { store } = useSelf(), dialog = useRef<HTMLDialogElement>(null)
  const [wish, setWish] = useState(''), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function send() {
    if (!store || busy || !wish.trim()) return
    setBusy(true); setFailed(false)
    try { await store.calls.ask(wish.trim(), chat); close(); void store.refresh() }
    catch { setFailed(true); setBusy(false) }
  }
  const title = selfText(language, 'improve')
  return <dialog ref={dialog} className="board-dialog feedback-dialog" aria-label={title} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }}>
    <form className="board-dialog-body" onSubmit={event => { event.preventDefault(); void send() }}>
      <header><h2>{title}</h2><button type="button" className="icon-button" aria-label={t('Close')} onClick={close}><X size={18} /></button></header>
      <label className="feedback-note"><span>{selfText(language, 'wish')}</span><textarea rows={4} maxLength={4000} autoFocus value={wish} onChange={event => setWish(event.target.value)} /></label>
      <p className="model-muted">{selfText(language, 'wishHint')}</p>
      {failed && <p className="feedback" role="alert">{selfText(language, 'notSent')}</p>}
      <div className="feedback-buttons"><button type="submit" className="primary-button" disabled={busy || !wish.trim()}>{selfText(language, 'send')}</button></div>
    </form>
  </dialog>
}
