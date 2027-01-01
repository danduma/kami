import { useEffect, useState, type ReactNode } from 'react'
import { MessageSquare, Plus } from 'lucide-react'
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

/** The topics. One that holds more chats than its own is a folder: it only opens and closes, and every chat stands in it. On a wide screen
 *  the list goes into it instead (TopicLevel). */
export function TopicsList({ selected, landed, asks, working, creating, chatRow, topicMenu, onEnter, onChoose, onNewTopic, onNewChat, onBringBack }: {
  selected?: string; /** The topic that a chat was dragged into. */ landed?: { topic: string }; asks: Asks; /** Whether Kami is answering in a chat. */ working: (chat: string) => boolean; creating: boolean; chatRow: (row: SessionRow) => ReactNode; topicMenu: (topic: Topic) => OpenMenu
  /** Goes into a topic, on a wide screen. */ onEnter?: (topic: Topic) => void; onChoose: (id: string) => void; onNewTopic: () => void; onNewChat: (topic: string) => void; onBringBack: (topic: Topic) => void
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
      const chats = topics.inside(topic.slug), inside = 'topic-chats-' + topic.slug, menu = topicMenu(topic)
      const own = { asking: asks(topic.sessionId), unread: topics.unread(topic.sessionId), working: working(topic.sessionId) }
      const action = <button type="button" className="icon-button row-actions topic-new-chat" disabled={creating} aria-label={t('New chat in {name}', { name: topic.title })} title={t('New chat in {name}', { name: topic.title })} onClick={() => onNewChat(topic.slug)}><Plus size={16} /></button>
      // With no other chat a topic is a chat like any other. With some it is a folder, and its own chat is the first one in it.
      if (!chats.length) return <div key={topic.slug} className="sidebar-topic">
        <ChatRow id={topic.sessionId} line={{ kind: 'topic', id: topic.slug }} title={topic.title} icon={<MessageSquare size={16} strokeWidth={1.65} />} selected={topic.sessionId === selected} {...own} menu={menu} onChoose={onChoose} action={action} />
      </div>
      const unfolded = !onEnter && open.includes(topic.slug), Folder = unfolded ? OpenTopicIcon : TopicIcon
      // A folded topic speaks for the chats that cannot be seen.
      const hidden = unfolded ? { unread: 0 } : { asking: own.asking ?? chats.map(row => asks(row.sessionId)).find(Boolean), unread: chats.reduce((sum, row) => sum + topics.unread(row.sessionId), own.unread), working: own.working || chats.some(row => working(row.sessionId)) }
      if (onEnter) return <div key={topic.slug} className="sidebar-topic">
        <ChatRow id={topic.sessionId} line={{ kind: 'topic', id: topic.slug }} title={topic.title} icon={<TopicIcon size={16} strokeWidth={1.65} aria-hidden="true" />} chats={chats.length + 1} selected={current === topic.slug} {...hidden} menu={menu} onChoose={() => onEnter(topic)} />
      </div>
      return <div key={topic.slug} className="sidebar-topic">
        <ChatRow id={topic.sessionId} line={{ kind: 'topic', id: topic.slug }} title={topic.title} icon={<Folder size={16} strokeWidth={1.65} aria-hidden="true" />} selected={false} {...hidden} menu={menu} action={action}
          fold={{ open: unfolded, inside, count: chats.length + 1, here: current === topic.slug }} onChoose={() => setOpen(slugs => unfolded ? slugs.filter(slug => slug !== topic.slug) : [...slugs, topic.slug])} />
        <div id={inside} className="topic-chats" role="group" aria-label={t('Chats in {name}', { name: topic.title })} hidden={!unfolded}>
          {unfolded && <>
            <ChatRow id={topic.sessionId} line={{ kind: 'own', id: topic.slug }} title={t('{name} chat', { name: topic.title })} icon={<MessageSquare size={16} strokeWidth={1.65} fill="currentColor" />} selected={topic.sessionId === selected} {...own} onChoose={onChoose} />
            {chats.map(chatRow)}
          </>}
        </div>
      </div>
    })}
    {archived.length > 0 && <details className="archived-topics" data-line="other"><summary>{t('Archived topics')} ({archived.length})</summary>
      <ul>{archived.map(topic => <li key={topic.slug}><span>{topic.title}</span><button type="button" className="text-button" aria-label={t('Bring back {name}', { name: topic.title })} onClick={() => onBringBack(topic)}>{t('Bring back')}</button></li>)}</ul>
    </details>}
  </section>
}
