import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { X } from 'lucide-react'
import { postCalls } from '../api/controller'
import { useChief } from '../bots/chief'
import { ApprovalBody } from '../chat/cards/ApprovalCard'
import { confirmsRule } from '../chat/cards/approval'
import { DraftBody, DraftNote } from '../chat/cards/DraftCard'
import { PostReview } from '../chat/cards/PostCard'
import { ApprovalPanel } from '../chat/PermissionControls'
import { QuestionPanel } from '../chat/QuestionPanel'
import { useLocale } from '../locale'
import { reviewText, toReview, type ReviewItem } from './review'
import type { WaitingList } from './waiting'
import './review.css'

/** Says above the message box what waits for the owner but is not in sight, and opens it over the chat. */
export function ReviewLine({ list, chat, panel, onOpen }: { list: WaitingList; chat: string; /** The part of the page that moves. */ panel: RefObject<HTMLElement | null>; onOpen: (item: ReviewItem) => void }) {
  const { t, language } = useLocale(), { items } = useSyncExternalStore(list.subscribe, list.get), [below, setBelow] = useState('')
  useLayoutEffect(() => {
    const scroller = panel.current
    if (!scroller) return
    const look = () => {
      // The message box lies over the end of the chat.
      const edge = (scroller.parentElement?.querySelector('.chat-input') ?? scroller).getBoundingClientRect().top - 24
      const cards = items.filter(item => item.chat === chat && item.approval).filter(item => {
        const card = scroller.querySelector('[data-request="' + CSS.escape(item.request!) + '"]')
        return card && card.getBoundingClientRect().top > edge
      })
      setBelow(cards.map(item => item.request).join(' '))
    }
    look()
    const watch = new ResizeObserver(look)
    if (scroller.firstElementChild) watch.observe(scroller.firstElementChild)
    scroller.addEventListener('scroll', look, { passive: true })
    return () => { watch.disconnect(); scroller.removeEventListener('scroll', look) }
  }, [items, chat, panel])
  const waiting = toReview(items, chat, below.split(' ')), [first] = waiting
  if (!first) return null
  return <button type="button" className="review-line" onClick={() => onOpen(first)}>
    <span>{first.title}</span>{waiting.length > 1 && <small aria-label={t('Waiting for you: {count}', { count: waiting.length })}>+{waiting.length - 1}</small>}<strong>{reviewText(language, 'review')}</strong>
  </button>
}

/** One request over the page that the owner is on. It closes when the request is answered, here or on another device. */
export function ReviewDialog({ list, id, userId, chatTitle, onChat, close }: { list: WaitingList; id: string; userId: string; chatTitle: (id: string) => string; onChat: (item: ReviewItem) => void; close: () => void }) {
  const { t, language } = useLocale(), { called } = useChief(), { items } = useSyncExternalStore(list.subscribe, list.get)
  const item = items.find((item): item is ReviewItem => item.key === id && item.kind !== 'sign-in')
  const dialog = useRef<HTMLDialogElement>(null), leaving = useRef<() => void>(undefined)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => { if (!item) close() }, [item, close])
  if (!item) return null
  const { approval, question } = item, draft = approval?.draft, post = approval?.post
  const title = draft ? reviewText(language, 'send') : post ? reviewText(language, 'post') : question?.approval ? reviewText(language, 'may', called) : approval ? confirmsRule(approval) ? t('Who may do what') : approval.title : t('Answer needed')
  return <dialog ref={dialog} className="review-dialog" aria-label={title} onClose={() => { close(); leaving.current?.() }} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
    <div className="review-inside">
      <header><h2>{title}</h2><button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={() => dialog.current?.close()}><X size={18} /></button></header>
      <p className="review-from">{[chatTitle(item.chat), draft && <DraftNote key="from" draft={draft} />, !draft && approval?.scheduled && reviewText(language, 'task', approval.scheduled)].filter(Boolean).map((part, index) => <span key={index}>{part}</span>)}
        <button type="button" className="text-button" onClick={() => { leaving.current = () => onChat(item); dialog.current?.close() }}>{t('Open chat')}</button></p>
      {approval && confirmsRule(approval) && <strong>{approval.title}</strong>}
      {draft ? <DraftBody key={draft.hash} draft={draft} userId={userId} /> : post ? <PostReview post={post} userId={userId} calls={postCalls(userId)} />
        : approval ? <ApprovalBody key={approval.hash} request={approval} userId={userId} refresh={list.refresh} />
        : question?.approval ? <ApprovalPanel bare item={question} userId={userId} sessionId={item.chat} /> : question && <QuestionPanel item={question} userId={userId} sessionId={item.chat} />}
    </div>
  </dialog>
}
