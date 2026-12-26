import { useEffect, useMemo, useRef } from 'react'
import { X } from 'lucide-react'
import { request } from '../api/controller'
import { useLocale } from '../locale'
import { feedbackApi, maxFeedbackNote, verdicts } from './feedback'
import { useFeedback } from './useFeedback'
import './messenger.css'

/** What the owner thinks of a message, so that later ones fit better. */
export function FeedbackDialog({ userId, chat, message, close }: { userId: string; chat: string; message: string; close: () => void }) {
  const { t } = useLocale(), dialog = useRef<HTMLDialogElement>(null)
  const calls = useMemo(() => feedbackApi((path, init) => request(path, init, userId)), [userId])
  const form = useFeedback(calls, chat, message)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="board-dialog feedback-dialog" aria-label={t('Give feedback')} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }}>
    <form className="board-dialog-body" onSubmit={event => { event.preventDefault(); form.save(close) }}>
      <header><h2>{t('Give feedback')}</h2><button type="button" className="icon-button" aria-label={t('Close')} onClick={close}><X size={18} /></button></header>
      <div className="feedback-choices" role="group" aria-label={t('Give feedback')}>{verdicts.map(({ verdict, label }) =>
        <button key={verdict} type="button" aria-pressed={form.verdict === verdict} onClick={() => form.choose(verdict)}>{t(label)}</button>)}</div>
      <label className="feedback-note"><span>{t('Why? (optional)')}</span><textarea rows={3} maxLength={maxFeedbackNote} value={form.note} onChange={event => form.write(event.target.value)} /></label>
      {form.problem && <p className="feedback" role="alert">{t(form.problem)}</p>}
      <div className="feedback-buttons">
        {form.saved && <button type="button" className="text-button" disabled={form.busy} onClick={() => form.takeBack(close)}>{t('Take back')}</button>}
        <button type="submit" className="primary-button" disabled={!form.verdict || form.busy}>{t('Save')}</button>
      </div>
    </form>
  </dialog>
}
