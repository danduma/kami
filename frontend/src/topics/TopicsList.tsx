import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { OpenTopicIcon, TopicIcon } from './TopicIcon'
import type { SessionRow } from '../api/controller'
import { useLocale } from '../locale'
import { platform } from '../platform'
import { savedAccount } from '../savedAccount'
import type { Topic } from './topic'
import { ChatRow, type Asks, type OpenMenu } from './ChatRow'
import { useTopics } from './useTopics'

const key = () => platform.storage + '-sidebar-topics/' + (savedAccount()?.userId ?? '')
function savedOpen(): string[] { try { const saved = JSON.parse(localStorage.getItem(key()) ?? '[]'); return Array.isArray(saved) ? saved : [] } catch { return [] } }

/** The topics, each with the chats about one thing within it. */
export function TopicsList({ selected, landed, asks, working, creating, chatRow, topicMenu, onChoose, onNewTopic, onNewChat, onBringBack }: {
  selected?: string; /** The topic that a chat was dragged into. */ landed?: { topic: string }; asks: Asks; /** Whether Kami is answering in a chat. */ working: (chat: string) => boolean; creating: boolean; chatRow: (row: SessionRow) => ReactNode; topicMenu: (topic: Topic) => OpenMenu
  onChoose: (id: string) => void; onNewTopic: () => void; onNewChat: (topic: string) => void; onBringBack: (topic: Topic) => void
}) {
  const { t } = useLocale(), topics = useTopics()
  const [open, setOpen] = useState(savedOpen)
  const active = topics.active(), archived = topics.topics.filter(topic => topic.archived)
  const current = selected && topics.topicOf(selected)
  // Going to a topic, or to a chat in it, shows the chats inside. It can be folded again while it is open.
  useEffect(() => { if (current) setOpen(slugs => slugs.includes(current) ? slugs : [...slugs, current]) }, [current, selected])
  useEffect(() => { if (landed?.topic) setOpen(slugs => slugs.includes(landed.topic) ? slugs : [...slugs, landed.topic]) }, [landed])
  useEffect(() => { try { localStorage.setItem(key(), JSON.stringify(open)) } catch { /* They fold again after a reload. */ } }, [open])
  return <section className="sidebar-topics" aria-labelledby="topics-heading">
    <div className="section-heading"><h3 id="topics-heading">{t('Topics')}</h3>
      <button type="button" className="icon-button" aria-label={t('New topic')} title={t('New topic')} onClick={onNewTopic}><Plus size={16} /></button></div>
    {active.map(topic => {
      const unfolded = open.includes(topic.slug), chats = topics.inside(topic.slug), inside = 'topic-chats-' + topic.slug, Folder = unfolded && chats.length ? OpenTopicIcon : TopicIcon
      const folder = <Folder size={16} strokeWidth={1.65} aria-hidden="true" />
      const own = asks(topic.sessionId), waiting = own ?? (unfolded ? undefined : chats.map(row => asks(row.sessionId)).find(Boolean))
      // A folded topic also speaks for the chats that cannot be seen.
      const unread = topics.unread(topic.sessionId) + (unfolded ? 0 : chats.reduce((sum, row) => sum + topics.unread(row.sessionId), 0))
      return <div key={topic.slug} className="sidebar-topic">
        <ChatRow id={topic.sessionId} line={{ kind: 'topic', id: topic.slug }} title={topic.title} icon={chats.length ? undefined : folder} selected={topic.sessionId === selected} asking={waiting} unread={unread} when={topics.lastMessageAt(topic.sessionId)} working={working(topic.sessionId) || !unfolded && chats.some(row => working(row.sessionId))} menu={topicMenu(topic)} onChoose={onChoose}
          action={<button type="button" className="icon-button row-actions topic-new-chat" disabled={creating} aria-label={t('New chat in {name}', { name: topic.title })} title={t('New chat in {name}', { name: topic.title })} onClick={() => onNewChat(topic.slug)}><Plus size={16} /></button>}
          before={chats.length > 0 && <button type="button" className="topic-fold" aria-expanded={unfolded} aria-controls={inside} aria-label={t('Chats in {name}', { name: topic.title })}
            onClick={() => setOpen(slugs => unfolded ? slugs.filter(slug => slug !== topic.slug) : [...slugs, topic.slug])}>{folder}<ChevronRight className="fold-arrow" size={14} aria-hidden="true" /></button>} />
        <div id={inside} className="topic-chats" role="group" aria-label={t('Chats in {name}', { name: topic.title })} hidden={!unfolded || !chats.length}>
          {unfolded && chats.map(chatRow)}
        </div>
      </div>
    })}
    {archived.length > 0 && <details className="archived-topics" data-line="other"><summary>{t('Archived topics')} ({archived.length})</summary>
      <ul>{archived.map(topic => <li key={topic.slug}><span>{topic.title}</span><button type="button" className="text-button" aria-label={t('Bring back {name}', { name: topic.title })} onClick={() => onBringBack(topic)}>{t('Bring back')}</button></li>)}</ul>
    </details>}
  </section>
}
