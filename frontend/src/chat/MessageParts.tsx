import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowUpRight, Check, Copy, Info, MessageSquareHeart, PencilLine, Reply, SmilePlus, X } from 'lucide-react'
import { TopicIcon } from '../topics/TopicIcon'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { copyMarkdown } from './MarkdownText'
import { copiedText, quickReactions, type ChatMark, type MessageLink as Link, type MessageQuote, type MessageUpdate, type OfferedReplies } from './marks'
import { plainText } from './plainText'
import { sparks } from './reaction'
import type { Message } from './transcript'
import { changeText } from '../apps/changeText'
import './messenger.css'
import '../apps/change.css'

/** What the chat does with a message. The object stays the same while the chat is open. */
export type MessageCalls = {
  react: (messageId: string, emoji: string) => void
  reply: (message: Message, messageId: string) => void
  /** Scrolls to a quoted message. */
  show: (messageId: string) => void
  /** `quote` is the message that the answer is for, if other ones came after it. */
  choose: (text: string, tapped: number, quote?: MessageQuote) => void
  /** Opens the chat that a message is about. */
  open: (link: Link) => void
  /** Shows the later message that corrects an answer. */
  update: (update: MessageUpdate) => void
  /** Shows the notes that entered a reply. */
  why: (message: Message, messageId: string) => void
  /** Asks what the owner thinks of a message. */
  rate: (messageId: string) => void
}

/** Names the chat with the whole result over the message, and leads there. The Host sets it, so it does not depend on Kami's words. */
export function MessageLink({ link, open }: { link: Link; open: MessageCalls['open'] }) {
  const { language } = useLocale()
  return <button type="button" className="message-topic" aria-label={changeText(language, 'link', link.title)} title={changeText(language, 'link', link.title)} onClick={() => open(link)}>{link.topic && <TopicIcon size={12} aria-hidden="true" />}<span>{link.title}</span><ArrowUpRight size={14} aria-hidden="true" /></button>
}

/** Says that an answer was corrected later, and leads there, so that nobody acts on the old text. */
export function UpdatedLink({ update, open }: { update: MessageUpdate; open: MessageCalls['update'] }) {
  const { t } = useLocale()
  return <button type="button" className="message-updated" title={t('Show what changed')} onClick={() => open(update)}><PencilLine size={14} aria-hidden="true" /><span>{t('Updated')}</span></button>
}

/** The earlier message that one answers. In the message box it can be removed. */
export function Quote({ quote, onShow, onRemove }: { quote: MessageQuote; onShow?: () => void; onRemove?: () => void }) {
  const { t } = useLocale()
  const { called } = useChief()
  const words = <><strong>{quote.role === 'user' ? t('You') : called}</strong><span>{plainText(quote.text) || t('Attachment')}</span></>
  return <div className="message-quote">
    {onShow ? <button type="button" onClick={onShow}>{words}</button> : <div>{words}</div>}
    {onRemove && <button type="button" className="quote-remove" aria-label={t('Remove quote')} title={t('Remove quote')} onClick={onRemove}><X size={15} /></button>}
  </div>
}

/** One-tap answers. After one was picked they stay, and show which. */
export function OfferButtons({ offer: { options, chosen }, busy, choose }: { offer: OfferedReplies; busy?: boolean; choose: (text: string, tapped: number) => void }) {
  return <div className="quick-replies">{options.map((option, index) =>
    <button key={index} type="button" aria-pressed={chosen === undefined ? undefined : option === chosen} disabled={busy || chosen !== undefined}
      onClick={event => choose(option, event.timeStamp)}><span>{option}</span>{option === chosen && <Check size={16} aria-hidden="true" />}</button>)}</div>
}

/** The emoji that Kami puts on a message. One that has just come springs in with a few sparks, and a phone gives a tiny tap. */
function KamiReaction({ emoji, lands }: { emoji: string; lands: boolean }) {
  useEffect(() => {
    if (lands && !document.hidden && matchMedia('(pointer: coarse)').matches && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(8)
  }, [emoji, lands])
  return <span className={'message-reaction' + (lands ? ' lands' : '')}><span>{emoji}</span>
    {lands && sparks.map(({ x, y, size }, index) => <i key={index} aria-hidden="true" style={{ '--x': x * 34 + 'px', '--y': y * 34 + 'px', '--size': size } as CSSProperties}>{emoji}</i>)}</span>
}

/** The reactions on a message, and what can be done with it. `lands` is set when Kami's has just come. */
export function MessageFooter({ message, place, mark, lands, calls }: { lands: boolean; message: Message; place: string; mark?: ChatMark; calls: MessageCalls }) {
  const { t } = useLocale()
  const [picking, setPicking] = useState(false)
  const [copy, setCopy] = useState<'' | 'Copied' | 'Copy failed. Try again.'>('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const assistant = message.role === 'assistant', text = copiedText(message)
  const react = (emoji: string) => { setPicking(false); calls.react(place, emoji) }
  return <div className="message-footer">
    {assistant && mark?.user && <button type="button" className="message-reaction" aria-pressed="true" title={t('Remove reaction')} onClick={() => react(mark.user!)}>{mark.user}</button>}
    {!assistant && mark?.kami && <KamiReaction key={mark.kami} emoji={mark.kami} lands={lands} />}
    <div className="message-actions" onKeyDown={event => { if (event.key === 'Escape') setPicking(false) }}>
      {assistant && <button type="button" aria-label={t('React')} title={t('React')} aria-expanded={picking} onClick={() => setPicking(open => !open)}><SmilePlus size={15} /></button>}
      {picking && <span className="reaction-picker" role="group" aria-label={t('React')}>{quickReactions.map(emoji =>
        <button key={emoji} type="button" aria-pressed={mark?.user === emoji} onClick={() => react(emoji)}>{emoji}</button>)}</span>}
      <button type="button" aria-label={t('Reply')} title={t('Reply')} onClick={() => calls.reply(message, place)}><Reply size={15} /></button>
      {text && <button type="button" aria-label={t(copy || 'Copy')} title={t(copy || 'Copy')} onClick={() => {
        clearTimeout(timer.current)
        void copyMarkdown(text).then(() => setCopy('Copied'), () => setCopy('Copy failed. Try again.')).then(() => { timer.current = setTimeout(() => setCopy(''), 2200) })
      }}>{copy === 'Copied' ? <Check size={15} /> : <Copy size={15} />}</button>}
      {assistant && message.turn !== undefined && <button type="button" aria-label={t('Why this?')} title={t('Why this?')} onClick={() => calls.why(message, place)}><Info size={15} /></button>}
      {assistant && <button type="button" aria-label={t('Give feedback')} title={t('Give feedback')} onClick={() => calls.rate(place)}><MessageSquareHeart size={15} /></button>}
      {copy && <span className="sr-only" role="status">{t(copy)}</span>}
    </div>
  </div>
}
