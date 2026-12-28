import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Hammer, Lightbulb, ShieldAlert } from 'lucide-react'
import { answerApproval, readWaiting } from '../../api/controller'
import { useLocale } from '../../locale'
import type { TranscriptCache } from '../transcriptCache'
import { reviewText } from '../../agents/review'
import { ChatApprovals, confirmsRule, foldedDetail, visibleApprovals, type SavedApproval } from './approval'
import { Arrivals } from '../Grow'
import { CardFrame } from './CardView'
import { LessonBody } from './LessonCard'
import { lessonText } from './lesson'
import { ChangeFacts } from '../../self/ChangeCard'
import { changesKami } from '../../self/changes'
import { selfText } from '../../self/words'

export function WaitingApprovalCards({ chat, userId, cache, drafts, onChange }: { onChange: () => void; chat: string; userId: string; cache: TranscriptCache; drafts?: readonly { id: string }[] }) {
  const { t } = useLocale()
  const list = useMemo(() => new ChatApprovals(chat, () => readWaiting(userId)), [chat, userId])
  const state = useSyncExternalStore(list.subscribe, list.get)
  useEffect(() => list.follow(cache), [list, cache])
  useLayoutEffect(onChange, [onChange, state])
  return <>
    {state.error && <div role="alert" className="feedback">{t('Could not load approvals.')} <button type="button" onClick={() => void list.refresh()}>{t('Retry')}</button></div>}
    <Arrivals items={visibleApprovals(state.requests, drafts).map(request => ({ key: request.id, node: <ApprovalCard key={request.hash} request={request} userId={userId} refresh={list.refresh} /> }))} />
  </>
}

function ApprovalCard({ request, userId, refresh }: { request: SavedApproval; userId: string; refresh: () => Promise<void> }) {
  const { t, language } = useLocale(), rule = confirmsRule(request)
  return <div className="message" data-request={request.id} tabIndex={-1}><CardFrame icon={request.lesson ? <Lightbulb size={17} /> : changesKami(request) ? <Hammer size={17} /> : <ShieldAlert size={17} />} title={rule ? t('Who may do what') : request.lesson ? lessonText(language, 'ask') : request.title} note={request.scheduled && reviewText(language, 'task', request.scheduled)}>
    {(rule || request.lesson) && <strong>{request.title}</strong>}
    <ApprovalBody request={request} userId={userId} refresh={refresh} />
  </CardFrame></div>
}

/** What will be done, and the buttons. The title above it asks the question. */
export function ApprovalBody(props: { request: SavedApproval; userId: string; refresh: () => Promise<void> }) {
  return props.request.lesson ? <LessonBody {...props} lesson={props.request.lesson} /> : <ChangeBody {...props} />
}
function ChangeBody({ request, userId, refresh }: Parameters<typeof ApprovalBody>[0]) {
  const { t, language } = useLocale()
  const held = useRef(false), rule = confirmsRule(request), kami = changesKami(request), plain = rule || !!kami
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [whole, setWhole] = useState(false)
  const detail = kami === 'install' && request.change ? request.change.said || request.change.plan || '' : request.detail ?? '', shown = whole || rule ? detail : foldedDetail(detail)
  async function decide(allow: boolean, always?: boolean) {
    if (held.current) return
    held.current = true; setBusy(true); setError('')
    try { await answerApproval(userId, request, allow, always); await refresh() }
    catch { setError('The decision could not be sent. Try again.'); await refresh(); held.current = false; setBusy(false) }
  }
  return <>
    {request.reason && <p>{request.reason}</p>}
    {shown && (plain ? <p className="approval-words">{shown}</p> : <pre className="approval-words approval-detail">{shown}</pre>)}
    {shown !== detail && <button type="button" className="text-button approval-more" onClick={() => setWhole(true)}>{t('Show everything')}</button>}
    {kami === 'install' && request.change && <ChangeFacts change={request.change} />}
    <small>{kami ? selfText(language, kami === 'make' ? 'makeHint' : 'installHint') : rule ? t('To change it, tell Kami in this chat.') : request.always ? reviewText(language, 'covers', request.always) : t('Allow once applies to this operation only.')}</small>
    {error && <div role="alert" className="feedback">{t(error)}</div>}
    <div className="chat-card-actions approval-actions">
      <button type="button" className="primary-button" disabled={busy} onClick={() => void decide(true)}>{kami ? selfText(language, kami) : t(rule ? 'Confirm' : 'Allow once')}</button>
      {request.always && <button type="button" className="model-secondary" disabled={busy} onClick={() => void decide(true, true)}>{reviewText(language, 'always')}</button>}
      <button type="button" className="model-secondary" disabled={busy} onClick={() => void decide(false)}>{kami ? selfText(language, kami === 'make' ? 'no' : 'later') : t('Don’t allow')}</button>
    </div>
  </>
}
