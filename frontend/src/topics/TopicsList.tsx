import { useEffect, useState, type ReactNode } from 'react'
import { MessageSquare, Plus } from 'lucide-react'
import { OpenTopicIcon, TopicIcon } from './TopicIcon'
import type { SessionRow } from '../api/controller'
import { useWide } from '../layout/wide'
import { useLocale } from '../locale'
import { platform } from '../platform'
import { savedAccount } from '../savedAccount'
import type { Topic } from './topic'
import { ChatRow, type Asks, type OpenMenu } from './ChatRow'
import { useTopics } from './useTopics'

const key = () => platform.storage + '-sidebar-topics/' + (savedAccount()?.userId ?? '')
function savedOpen(): string[] { try { const saved = JSON.parse(localStorage.getItem(key()) ?? '[]'); return Array.isArray(saved) ? saved : [] } catch { return [] } }

/** What is in a folder, which opens and closes in the list. What the list begins with is there at once. */
function Unfolds({ id, open, label, children }: { id: string; open: boolean; label: string; children: ReactNode }) {
  const [first] = useState(open), [moves, setMoves] = useState(false), [there, setThere] = useState(open)
  if (open !== first && !moves) setMoves(true)
  if (open && !there) setThere(true)
  // The chats stay until the folder has closed over them.
  useEffect(() => { if (open) return; const closed = setTimeout(() => setThere(false), 260); return () => clearTimeout(closed) }, [open])
  return <div id={id} className={moves ? 'topic-chats unfolds' : 'topic-chats'} role="group" aria-label={label} hidden={!open} inert={!open}>{there && children}</div>
}

/** The topics. One that holds more chats than its own is a folder: it only opens and closes, and every chat stands in it. */
export function TopicsList({ selected, landed, asks, working, creating, chatRow, topicMenu, onChoose, onNewTopic, onNewChat, onBringBack }: {
  selected?: string; /** The topic that a chat was dragged into. */ landed?: { topic: string }; asks: Asks; /** Whether Kami is answering in a chat. */ working: (chat: string) => boolean; creating: boolean; chatRow: (row: SessionRow) => ReactNode; topicMenu: (topic: Topic) => OpenMenu
  onChoose: (id: string) => void; onNewTopic: () => void; onNewChat: (topic: string) => void; onBringBack: (topic: Topic) => void
}) {
  const { t } = useLocale(), topics = useTopics(), wide = useWide()
  const lasting = <MessageSquare className="row-kind" size={16} strokeWidth={1.65} fill="currentColor" aria-hidden="true" />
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
      const unfolded = open.includes(topic.slug), Folder = unfolded ? OpenTopicIcon : TopicIcon
      // A folded topic speaks for the chats that cannot be seen.
      const hidden = unfolded ? { unread: 0 } : { asking: own.asking ?? chats.map(row => asks(row.sessionId)).find(Boolean), unread: chats.reduce((sum, row) => sum + topics.unread(row.sessionId), own.unread), working: own.working || chats.some(row => working(row.sessionId)) }
      return <div key={topic.slug} className="sidebar-topic">
        <ChatRow id={topic.sessionId} line={{ kind: 'topic', id: topic.slug }} title={topic.title} icon={<Folder size={16} strokeWidth={1.65} aria-hidden="true" />} selected={false} {...hidden} menu={menu} action={action}
          fold={{ open: unfolded, inside, count: chats.length + 1, here: current === topic.slug }} onChoose={() => setOpen(slugs => unfolded ? slugs.filter(slug => slug !== topic.slug) : [...slugs, topic.slug])} />
        <Unfolds id={inside} open={unfolded} label={t('Chats in {name}', { name: topic.title })}>
          <ChatRow id={topic.sessionId} line={{ kind: 'own', id: topic.slug }} title={t('{name} chat', { name: topic.title })} {...wide ? { mark: lasting } : { icon: lasting }} selected={topic.sessionId === selected} {...own} onChoose={onChoose} />
          {chats.map(chatRow)}
        </Unfolds>
      </div>
    })}
    {archived.length > 0 && <details className="archived-topics" data-line="other"><summary>{t('Archived topics')} ({archived.length})</summary>
      <ul>{archived.map(topic => <li key={topic.slug}><span>{topic.title}</span><button type="button" className="text-button" aria-label={t('Bring back {name}', { name: topic.title })} onClick={() => onBringBack(topic)}>{t('Bring back')}</button></li>)}</ul>
    </details>}
  </section>
}
