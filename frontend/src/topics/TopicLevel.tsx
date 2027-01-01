import type { ReactNode } from 'react'
import { ArrowLeft, Ellipsis, MessageSquare, Plus } from 'lucide-react'
import type { SessionRow } from '../api/controller'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { ChatRow, UnreadMark, type Asks, type OpenMenu } from './ChatRow'
import { TopicIcon } from './TopicIcon'
import type { Topic } from './topic'
import { useTopics } from './useTopics'

/** The way out of a topic. It says what is new or waits in the other chats, which cannot be seen from here. */
export function LevelBack({ topic, mainChat, asks, onBack }: { topic: string; mainChat: string; asks: Asks; onBack: () => void }) {
  const { t, language } = useLocale(), topics = useTopics()
  const others = [mainChat, ...topics.side().map(row => row.sessionId), ...topics.active().filter(other => other.slug !== topic).flatMap(other => [other.sessionId, ...topics.inside(other.slug).map(row => row.sessionId)])].filter((id, at, all) => id && all.indexOf(id) === at)
  const waits = others.some(id => asks(id)), unread = others.reduce((sum, id) => sum + topics.unread(id), 0)
  return <button type="button" className="level-back" onClick={onBack}><span className="level-round"><ArrowLeft size={18} aria-hidden="true" /></span><span>{deskText(language, 'allChats')}</span>
    {waits ? <i className="row-dot waiting" role="img" aria-label={t('Waiting for you')} title={t('Waiting for you')} /> : <UnreadMark count={unread} />}</button>
}

/** The list inside a topic: its name, its lasting chat, and the others. The name is also what a dragged chat belongs to. */
export function TopicLevel({ topic, selected, asks, working, creating, chatRow, menu, onChoose, onNewChat }: {
  topic: Topic; selected?: string; asks: Asks; working: (chat: string) => boolean; creating: boolean; chatRow: (row: SessionRow) => ReactNode
  menu: OpenMenu; onChoose: (id: string) => void; onNewChat: (topic: string) => void
}) {
  const { t } = useLocale(), topics = useTopics(), id = topic.sessionId
  return <>
    <div className="topic-head" onContextMenu={event => { event.preventDefault(); menu(event.currentTarget.querySelector<HTMLElement>('.row-actions')!, event.clientX, event.clientY) }}>
      <span className="topic-badge"><TopicIcon size={21} aria-hidden="true" /></span>
      <h2 data-line="topic" data-line-id={topic.slug} title={topic.title}>{topic.title}</h2>
      <button type="button" className="icon-button row-actions" aria-label={t('Actions for {name}', { name: topic.title })} aria-haspopup="menu" onClick={event => { const box = event.currentTarget.getBoundingClientRect(); menu(event.currentTarget, box.right - 190, box.bottom) }}><Ellipsis size={18} /></button>
    </div>
    <div className="topic-chats" role="group" aria-label={t('Chats in {name}', { name: topic.title })}>
      <ChatRow id={id} line={{ kind: 'own', id: topic.slug }} title={t('{name} chat', { name: topic.title })} icon={<MessageSquare size={16} strokeWidth={1.65} fill="currentColor" />} selected={id === selected} asking={asks(id)} unread={topics.unread(id)} working={working(id)} onChoose={onChoose} />
      {topics.inside(topic.slug).map(chatRow)}
    </div>
    <button type="button" className="level-new" disabled={creating} onClick={() => onNewChat(topic.slug)}><span className="level-round"><Plus size={18} aria-hidden="true" /></span>{t('New chat')}</button>
  </>
}
