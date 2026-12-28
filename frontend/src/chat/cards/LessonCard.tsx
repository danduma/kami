import { useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { answerApproval } from '../../api/controller'
import { useLocale } from '../../locale'
import type { SavedApproval } from './approval'
import { canSave, lessonText, saidWhere, type Lesson } from './lesson'

/** What Kami wants to learn, with the words of the owner that it comes from. It holds only once
 *  they have saved it, and in their own words if they edit it. */
export function LessonBody({ request, lesson, userId, refresh }: { request: SavedApproval; lesson: Lesson; userId: string; refresh: () => Promise<void> }) {
  const { t, language } = useLocale(), word = (key: Parameters<typeof lessonText>[1], name?: string) => lessonText(language, key, name)
  const [text, setText] = useState(lesson.text), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const held = useRef(false), field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (editing) field.current?.focus() }, [editing])
  async function decide(allow: boolean) {
    if (held.current) return
    held.current = true; setBusy(true); setError('')
    try { await answerApproval(userId, request, allow, false, allow && text !== lesson.text ? text : undefined); await refresh() }
    catch { setError('The decision could not be sent. Try again.'); await refresh(); held.current = false; setBusy(false) }
  }
  return <>
    {request.reason && <div className="lesson-part"><p>{request.reason}</p></div>}
    {lesson.old && <div className="lesson-part"><small>{word('before')}</small><p className="lesson-old">{lesson.old}</p></div>}
    <div className="lesson-part"><small>{lesson.old ? word('now') + ' · ' : ''}{lesson.topic ? word('topic', lesson.topic) : word('everywhere')}</small>
      {editing ? <textarea ref={field} aria-label={word('now')} rows={Math.min(16, Math.max(4, text.split('\n').length + 2))} value={text} disabled={busy} onChange={event => setText(event.target.value)} />
        : <p className="lesson-text">{text || word('gone')}</p>}</div>
    {!!lesson.said?.length && <div className="lesson-part"><small>{word('said')}</small>
      {lesson.said.map((quote, index) => <blockquote key={index}>{quote.text}<footer>{saidWhere(quote, language)}</footer></blockquote>)}</div>}
    <small>{word('hint')}</small>
    {error && <div role="alert" className="feedback">{t(error)}</div>}
    <div className="chat-card-actions">
      {editing ? <button type="button" className="model-secondary" disabled={busy} onClick={() => { setText(lesson.text); setEditing(false) }}>{t('Cancel')}</button>
        : <><button type="button" className="model-secondary" disabled={busy} onClick={() => void decide(false)}>{word('no')}</button>
          <button type="button" className="model-secondary" disabled={busy} onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" /> {t('Edit')}</button></>}
      <button type="button" className="primary-button" disabled={busy || !canSave(lesson, text)} onClick={() => void decide(true)}>{t('Save')}</button>
    </div>
  </>
}
