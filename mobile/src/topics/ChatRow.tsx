import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { rowTime } from '../../../frontend/src/topics/rowTime'
import { useLocale } from '../locale'
import { Chevron } from './Unfold'
import { accent } from '../ui'
import { useLift } from './dragging'

export type Asking = 'approval' | 'question' | null | undefined

/** How many messages are new. The row around it says it to a screen reader. */
export function UnreadMark({ count }: { count: number }) {
  return count > 0 ? <View testID="unread-mark" style={rowStyles.unread}><Text maxFontSizeMultiplier={1.2} style={rowStyles.count}>{count > 99 ? '99+' : count}</Text></View> : null
}

/** One line in the list of chats. It opens its chat, or with `fold` it only shows and hides the chats in it. A finger that is held on it drags it, or opens its menu when it lets go at once. */
export function ChatRow({ line, title, note, when, icon: Icon, face, selected, asking, unread, disabled, inside, lasting, topic, fold, after, menu, onPress }: {
  /** With it the row can be dragged. */ line?: { kind: 'topic' | 'chat'; id: string }; title: string; note?: string; /** The last message in it. */ when?: string; icon?: LucideIcon; /** A picture in the place of the icon. */ face?: ReactNode; selected: boolean; asking?: Asking; unread: number; disabled?: boolean
  /** Stands under its topic. */
  inside?: boolean; /** The lasting chat of its topic, set apart from the others there. */ lasting?: boolean; /** Has room for the arrow of a folder, so that the names of topics stand in line. */ topic?: boolean
  /** A folder: whether it is open, how many chats are in it, and whether the open chat is one of them. */ fold?: { open: boolean; count: number; here: boolean }; after?: ReactNode
  menu?: { label: string; open: () => void }; onPress: () => void
}) {
  const { t, language } = useLocale(), time = when && rowTime(when, language), drag = useLift(line?.kind ?? 'chat', line?.id ?? ''), moves = line && drag
  const count = fold && !fold.open && !unread && !asking ? fold.count : undefined
  const label = [title, count !== undefined && t('Chats: {count}', { count }), note, time, asking && t(asking === 'approval' ? 'Approval needed' : 'Answer needed'), unread > 0 && t('Unread messages: {count}', { count: unread })].filter(Boolean).join(', ')
  const row = <View style={[rowStyles.line, inside && rowStyles.inside, selected && rowStyles.selected, fold && !fold.open && fold.here && rowStyles.holds]}>
    {inside && <View style={rowStyles.guide} />}
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected, disabled, expanded: fold?.open }} disabled={disabled} onPress={onPress} onLongPress={moves ? moves.lift : menu?.open} delayLongPress={moves ? 300 : undefined}
      accessibilityActions={[...menu ? [{ name: 'longpress', label: menu.label }] : [], ...moves ? [{ name: 'up', label: t('Move up') }, { name: 'down', label: t('Move down') }] : []]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => { if (actionName === 'longpress') menu?.open(); else moves?.step(actionName === 'up' ? -1 : 1) }}
      style={({ pressed }) => [rowStyles.row, topic && rowStyles.topic, pressed && rowStyles.pressed]}>
      {fold && <View style={rowStyles.arrow}><Chevron open={fold.open} /></View>}
      {face ?? (Icon && <Icon size={inside ? 18 : 22} color={lasting ? accent : inside ? '#777' : '#202020'} fill={lasting ? accent : 'none'} strokeWidth={1.7} />)}
      <View style={rowStyles.copy}><Text numberOfLines={1} style={[rowStyles.label, inside && { fontSize: 16 }, (lasting || unread > 0) && { fontWeight: '600' }]}>{title}</Text>
        {!!note && <Text numberOfLines={1} style={rowStyles.note}>{note}</Text>}</View>
      {!!time && !unread && <Text testID="row-time" maxFontSizeMultiplier={1.3} style={rowStyles.time}>{time}</Text>}
      {count !== undefined && <Text maxFontSizeMultiplier={1.3} style={rowStyles.time}>{count}</Text>}
      <UnreadMark count={unread} />
      {!!asking && <View style={rowStyles.attention} />}
    </Pressable>
    {after}
  </View>
  return lasting ? <View>{row}<View style={rowStyles.apart}><View style={rowStyles.guide} /><View style={rowStyles.rule} /></View></View> : row
}

export const rowStyles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 44, borderRadius: 23, marginHorizontal: -9 },
  // Its icon begins where the name of the topic does, and a line comes down from the folder.
  inside: { marginLeft: 37 },
  guide: { position: 'absolute', left: -9.5, top: 0, bottom: 0, width: 1, backgroundColor: '#d4d4d8' },
  // Below the lasting chat of a topic. The line from the folder goes on beside it.
  apart: { height: 9, marginLeft: 37, marginHorizontal: -9, justifyContent: 'center' }, rule: { height: 1, marginHorizontal: 14, backgroundColor: '#e4e4e7' },
  selected: { backgroundColor: '#f0f0f2' },
  row: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, borderRadius: 23 },
  topic: { paddingLeft: 26 }, arrow: { position: 'absolute', left: 6, width: 16, alignItems: 'center' },
  // The open chat is in this closed folder.
  holds: { backgroundColor: '#f7f7f8' },
  pressed: { backgroundColor: '#e6e6e6' },
  copy: { flex: 1 },
  label: { color: '#181818', fontSize: 18, lineHeight: 24, letterSpacing: -.3 },
  note: { color: '#777', fontSize: 12, lineHeight: 16 },
  time: { color: '#777', fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  attention: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#bd8738' },
  unread: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: accent },
  count: { color: '#fff', fontSize: 11, lineHeight: 15, fontWeight: '700' },
})
