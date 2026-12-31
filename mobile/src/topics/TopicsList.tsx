import { useEffect, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native'
import { MessageCircle, Plus } from 'lucide-react-native'
import { OpenTopicIcon, TopicIcon } from './TopicIcon'
import type { Topic } from '../../../frontend/src/topics/topic'
import { useTopics } from '../../../frontend/src/topics/useTopics'
import type { SessionRow } from '../api'
import { useLocale } from '../locale'
import { ChatRow, rowStyles, type Asking } from './ChatRow'
import { DragLine } from './dragging'
import { useOpenTopics } from './openTopics'
import { Chevron, Unfold } from './Unfold'

/** The topics. One that holds more chats than its own is a folder: it only opens and closes, and every chat stands in it. Every row stands directly in the list, which scrolls to the open one. */
export function TopicsList({ account, selected, open: openChat, landed, asks, disabled, chatRow, placed, onChoose, onMenu, onNewTopic, onNewChat, onBringBack }: {
  account: string; /** The highlighted chat, and the one that is open under the list. */
  selected?: string; open?: string; /** The topic that a chat was dragged into. */ landed?: { topic: string }; asks: (chat: string) => Asking; disabled: boolean
  chatRow: (row: SessionRow, inside?: boolean) => ReactNode; placed: (chat: string) => (event: LayoutChangeEvent) => void
  onChoose: (chat: string) => void; onMenu: (topic: Topic) => void; onNewTopic: () => void; onNewChat: (topic: string) => void; onBringBack: (topic: Topic) => void
}) {
  const { t } = useLocale(), topics = useTopics()
  const open = useOpenTopics(account)
  const archived = topics.topics.filter(topic => topic.archived), current = openChat && topics.topicOf(openChat)
  // Going to a topic, or to a chat in it, shows the chats inside. Folded again, it stays so until another chat was open.
  const shown = openChat && openChat + ' ' + (current ?? '')
  useEffect(() => { if (shown && shown !== open.shown) open.unfold(current, shown) }, [shown])
  useEffect(() => { if (landed?.topic) open.unfold(landed.topic) }, [landed])
  return <>
    <View style={listStyles.head}>
      <Text accessibilityRole="header" style={listStyles.caption}>{t('Topics')}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('New topic')} onPress={onNewTopic} hitSlop={8} style={({ pressed }) => [listStyles.add, pressed && rowStyles.pressed]}><Plus size={19} color="#4b4b4b" strokeWidth={1.7} /></Pressable>
    </View>
    {topics.active().flatMap(topic => {
      const unfolded = open.topics.includes(topic.slug), chats = topics.inside(topic.slug), menu = { label: t('Topic actions'), open: () => onMenu(topic) }
      const own = { asking: asks(topic.sessionId), unread: topics.unread(topic.sessionId), when: topics.lastMessageAt(topic.sessionId), selected: topic.sessionId === selected, icon: MessageCircle, onPress: () => onChoose(topic.sessionId) }
      const line = { kind: 'topic' as const, id: topic.slug }, after = unfolded && <Pressable accessibilityRole="button" accessibilityLabel={t('New chat in {name}', { name: topic.title })} disabled={disabled} onPress={() => onNewChat(topic.slug)}
        style={({ pressed }) => [listStyles.newChat, pressed && rowStyles.pressed]}><Plus size={19} color="#4b4b4b" strokeWidth={1.7} /></Pressable>
      // With no other chat a topic is a chat like any other. With some it is a folder, and its own chat is the first one in it.
      if (!chats.length) return [<DragLine key={topic.slug} kind="topic" id={topic.slug} menu={menu.open} onLayout={placed(topic.sessionId)}><ChatRow topic line={line} title={topic.title} {...own} disabled={disabled} menu={menu} after={after} /></DragLine>]
      // A folded topic speaks for the chats that cannot be seen.
      const hidden = unfolded ? { unread: 0 } : { asking: own.asking ?? chats.map(row => asks(row.sessionId)).find(Boolean), unread: chats.reduce((sum, row) => sum + topics.unread(row.sessionId), own.unread) }
      return [
        <DragLine key={topic.slug} kind="topic" id={topic.slug} menu={menu.open} onLayout={placed(topic.sessionId)}><ChatRow topic line={line} title={topic.title} icon={unfolded ? OpenTopicIcon : TopicIcon} selected={false} {...hidden} menu={menu} after={after}
          fold={{ open: unfolded, count: chats.length + 1, here: current === topic.slug }} onPress={() => open.toggle(topic.slug)} /></DragLine>,
        <Unfold key={topic.slug + '/chats'} open={unfolded}>
          <DragLine key="own" kind="own" id={topic.slug}><ChatRow inside title={t('{name} chat', { name: topic.title })} {...own} lasting disabled={disabled} /></DragLine>
          {chats.map(row => chatRow(row, true))}
        </Unfold>,
      ]
    })}
    {archived.length > 0 && <DragLine kind="other" id="archived"><Pressable accessibilityRole="button" accessibilityState={{ expanded: open.archived }} onPress={open.toggleArchived} style={listStyles.archived}>
      <View style={listStyles.archivedMark}><Chevron open={open.archived} /></View><Text style={[rowStyles.note, { fontSize: 14, lineHeight: 20 }]}>{t('Archived topics')} ({archived.length})</Text></Pressable></DragLine>}
    <Unfold open={open.archived}>{archived.map(topic => <DragLine key={topic.slug} kind="other" id={topic.slug}><View style={listStyles.back}>
      <Text numberOfLines={1} style={[rowStyles.label, { flex: 1, fontSize: 16, color: '#777' }]}>{topic.title}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Bring back {name}', { name: topic.title })} onPress={() => onBringBack(topic)} style={listStyles.bring}><Text style={listStyles.bringLabel}>{t('Bring back')}</Text></Pressable>
    </View></DragLine>)}</Unfold>
  </>
}

export const listStyles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28, marginTop: 22, marginBottom: 4 },
  caption: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: '#777', marginLeft: 5 },
  add: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  newChat: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  archived: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 }, archivedMark: { width: 22, marginLeft: 5, alignItems: 'center' },
  back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 39 },
  bring: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }, bringLabel: { color: '#181818', fontSize: 14, fontWeight: '600' },
})
