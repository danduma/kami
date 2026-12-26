import { useMemo } from 'react'
import { request } from '../api/controller'
import { feedbackApi, verdictLabel } from '../chat/feedback'
import { plainText } from '../chat/plainText'
import { useFeedbackList } from '../chat/useFeedback'
import { useLocale } from '../locale'
import '../memory/memory.css'

/** What the owner said about messages, which they can take back here. */
export function FeedbackList({ userId }: { userId: string }) {
  const { t, language } = useLocale()
  const calls = useMemo(() => feedbackApi((path, init) => request(path, init, userId)), [userId])
  const { items, problem, retry, remove } = useFeedbackList(calls)
  if (!items?.length && !problem) return null
  return <section aria-label={t('Your feedback')}>
    <h3>{t('Your feedback')}</h3>
    <p className="model-muted">{t('What you said about messages. The rules learned from it are in Memory, where you can change them.')}</p>
    {problem && <p className="account-error" role="alert">{t(problem)} {!items && <button type="button" className="text-button" onClick={retry}>{t('Retry')}</button>}</p>}
    <ul className="why-notes">{items?.map(item => <li key={item.sessionId + item.messageId}>
      <div><strong>{t(verdictLabel(item.verdict))}</strong><span className="feedback-about">{item.text ? plainText(item.text) : t('This message is no longer available.')}</span>
        {item.note && <span>{item.note}</span>}<small>{new Date(item.at).toLocaleDateString(language, { dateStyle: 'medium' })}</small></div>
      <button type="button" className="text-button" onClick={() => void remove(item.sessionId, item.messageId)}>{t('Take back')}</button>
    </li>)}</ul>
  </section>
}
