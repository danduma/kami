import { useEffect, useRef, useState } from 'react'
import { MailCheck, Paperclip, Pencil } from 'lucide-react'
import { answerDraft, saveDraft } from '../../api/controller'
import { useLocale } from '../../locale'
import { canAlways, canSend, draftFields, draftProblem, draftText, editableFields, editedDraft, hasEdits, keepDraft, type DraftText, type SavedDraft } from './draft'
import { messagesText, reviewText } from '../../agents/review'
import { CardFrame } from './CardView'

const labels = { to: 'To', cc: 'Cc', bcc: 'Bcc', subject: 'Subject', body: 'Message' } as const

/** A message the Host holds until the owner sends it. What the card shows is what goes out.
 *  The owner can edit it here, save it for later, or send it at once. */
export function DraftCard({ draft, userId }: { draft: SavedDraft; userId: string }) {
  const { language } = useLocale()
  return <div className="message" data-request={draft.id} tabIndex={-1}><CardFrame icon={<MailCheck size={17} />} title={reviewText(language, 'send')} note={<DraftNote draft={draft} />}><DraftBody draft={draft} userId={userId} /></CardFrame></div>
}
export function DraftNote({ draft }: { draft: SavedDraft }) {
  const { t, language } = useLocale()
  return <>{draft.account && t('From {account}', { account: draft.account })}{draft.account && draft.scheduled && ' · '}{draft.scheduled && reviewText(language, 'task', draft.scheduled)}</>
}

/** The message, which the owner can edit here, and the buttons. */
export function DraftBody({ draft, userId }: { draft: SavedDraft; userId: string }) {
  const { t, language } = useLocale(), always = !!draft.always
  const [text, setText] = useState(() => editedDraft(draft)), [editing, setEditing] = useState(() => hasEdits(draft))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const message = useRef<HTMLTextAreaElement>(null), opened = useRef(false)
  useEffect(() => { if (editing && opened.current) message.current?.focus() }, [editing])
  function change(patch: Partial<DraftText>) {
    const next = { ...text, ...patch }
    setText(next); keepDraft(draft, next)
  }
  function edit(on: boolean) {
    opened.current = true; setEditing(on); setError('')
    if (!on) { setText(draftText(draft)); keepDraft(draft, undefined) }
  }
  async function run(work: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError('')
    // The Host then sends the list again: without this card, or with the saved text.
    try { await work(); keepDraft(draft, undefined); setEditing(false) }
    catch (cause) { setError(draftProblem(cause)) }
    setBusy(false)
  }
  return <>
    {draft.reason && <p className="chat-card-reason">{draft.reason}</p>}
    {editing ? <div className="draft-fields">
      {editableFields(draft).map(field => <label key={field}>{t(labels[field])}{field === 'body'
        ? <textarea ref={message} aria-label={t(labels[field])} rows={Math.min(18, Math.max(7, text.body.split('\n').length + 1))} value={text.body} disabled={busy} onChange={event => change({ body: event.target.value })} />
        : <input aria-label={t(labels[field])} value={text[field] ?? ''} disabled={busy} onChange={event => change({ [field]: event.target.value })} />}</label>)}
    </div> : <div className="draft-text">
      <dl>{draftFields.filter(field => field !== 'body' && text[field]).map(field => <div key={field}><dt>{t(labels[field])}</dt><dd>{text[field]}</dd></div>)}</dl>
      <p>{text.body}</p>
    </div>}
    {!!draft.attachments?.length && <div>{draft.attachments.map((name, index) => <small key={index}><Paperclip size={12} aria-hidden="true" /> {name}</small>)}</div>}
    <small>{always ? messagesText(language, 'coversMessages', draft.always) : t('Nothing is sent until you press Send.')}</small>
    {error && <div role="alert" className="feedback">{t(error)}</div>}
    <div className="chat-card-actions">
      {editing
        ? <><button type="button" className="model-secondary" disabled={busy} onClick={() => edit(false)}>{t('Cancel')}</button>
          <button type="button" className="model-secondary" disabled={busy || !canSend(draft, text)} onClick={() => void run(() => saveDraft(userId, draft, text))}>{t('Save')}</button></>
        : <><button type="button" className="model-secondary" disabled={busy} onClick={() => void run(() => answerDraft(userId, draft))}>{t('Don’t send')}</button>
          <button type="button" className="model-secondary" disabled={busy} onClick={() => edit(true)}><Pencil size={14} aria-hidden="true" /> {t('Edit')}</button></>}
      <button type="button" className="primary-button" disabled={busy || !canSend(draft, text)} onClick={() => void run(() => answerDraft(userId, draft, text))}>{t('Send')}</button>
      {always && <button type="button" className="model-secondary draft-always" disabled={busy || !canSend(draft, text) || !canAlways(draft, text)} onClick={() => void run(() => answerDraft(userId, draft, text, true))}>{reviewText(language, 'always')}</button>}
    </div>
  </>
}
