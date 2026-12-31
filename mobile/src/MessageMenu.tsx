import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import { Copy, Info, MessageSquareHeart, Plus, Reply, TextSelect } from 'lucide-react-native'
import { copiedText, type ChatMark } from '../../frontend/src/chat/marks'
import type { Message } from '../../frontend/src/chat/transcript'
import { useLocale } from './locale'
import { menuPlace } from './messageMenuPlace'
import { Appear } from './motion'
import { dark, surfaces } from './theme'
import { Hint, ink, muted, s, useReducedMotion, accentSoft } from './ui'
import { useBlockWorkspaceGestures } from './WorkspaceGestures'

const first = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉']
const more = [...first, '😀', '😅', '😊', '😍', '🥰', '😎', '🤔', '🤨', '😐', '🙄', '😴', '🤯', '😱', '😡', '😭', '🥳', '🤗', '🤝', '👏', '🙌', '💪', '👌', '👎', '👀', '🧡', '💚', '💙', '💜', '💔', '💯', '⭐', '✨', '⚡', '🚀', '🎯', '💡', '✅', '❌', '❓', '❗', '☕', '🍀', '🌈', '🐛']
const columns = 8, row = 56, cell = 46, side = 12

/** Where a held message stands on the screen. */
export type Held = { x: number; y: number; width: number; height: number }

/** What holding a message offers: the reactions over it, and what else can be done with it under it. */
export function MessageMenu({ message, held, top, mark, react, reply, select, why, rate, close }: {
  message: Message; held: Held; /** The lower edge of the header. */ top: number; mark?: ChatMark; react: (emoji: string) => void; reply: () => void
  /** Selects the text where it was held. */ select?: () => void
  /** Shows the notes that entered this reply. */ why?: () => void; /** Asks what the owner thinks of the message. */ rate?: () => void; close: () => void
}) {
  const { t } = useLocale(), inset = useSafeAreaInsets(), { width, height } = useWindowDimensions(), reduced = useReducedMotion()
  useBlockWorkspaceGestures()
  const kami = message.role === 'assistant', text = copiedText(message)
  const [visible, setVisible] = useState(true), [failed, setFailed] = useState(false), [actions, setActions] = useState(0), [all, setAll] = useState(false)
  const time = useRef(new Animated.Value(0)).current, open = useRef(new Animated.Value(0)).current, after = useRef<(() => void) | undefined>(undefined), closing = useRef(false)
  const free = { from: top + 4, to: height - Math.max(inset.bottom, 12) - 60 }
  const place = menuPlace({ top: held.y, bottom: held.y + held.height, ...free, reactions: kami ? row : 0, actions })
  const grid = Math.ceil(more.length / columns) * cell + 16, gridTop = Math.max(free.from, Math.min(place.reactions, free.to - grid))

  useEffect(() => {
    if (!actions || closing.current) return
    if (reduced) { time.setValue(1); return }
    const animation = Animated.spring(time, { toValue: 1, speed: 20, bounciness: 7, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [Boolean(actions), reduced, time])
  function finish() { const next = after.current; after.current = undefined; close(); if (next) requestAnimationFrame(next) }
  function leave(next?: () => void) {
    if (closing.current) return
    closing.current = true; after.current = next
    Animated.timing(time, { toValue: 0, duration: reduced ? 0 : 130, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => { if (Platform.OS === 'ios') setVisible(false); else finish() })
  }
  function showAll() {
    setAll(true)
    if (reduced) open.setValue(1)
    else Animated.spring(open, { toValue: 1, speed: 16, bounciness: 5, useNativeDriver: false }).start()
  }
  const between = (from: number, to: number) => time.interpolate({ inputRange: [0, 1], outputRange: [from, to] }), shown = time.interpolate({ inputRange: [0, .6], outputRange: [0, 1], extrapolate: 'clamp' })
  const grows = (from: number, to: number) => open.interpolate({ inputRange: [0, 1], outputRange: [from, to] })
  // The last one shown is cut in half, so that it is plain that there are more.
  const room = width - 2 * side - 58, wide = Math.max(cell, room / (Math.floor(room / cell - .5) + .5))
  const emoji = (value: string, size: number, at: number) => <Pressable key={value} accessibilityRole="button" accessibilityLabel={t('React') + ' ' + value} accessibilityState={{ selected: mark?.user === value }}
    onPress={() => leave(() => react(value))} style={({ pressed }) => [styles.pick, { width: size, height: cell }, mark?.user === value && styles.picked, pressed && styles.pressed]}>
    <Animated.Text style={[styles.emoji, at < columns && { transform: [{ scale: time.interpolate({ inputRange: [0, at * .07, 1], outputRange: [.3, .3, 1] }) }] }]}>{value}</Animated.Text></Pressable>
  const action = (label: string, icon: ReactNode, press: () => void) => <Pressable accessibilityRole="button" onPress={press} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>{icon}<Text style={styles.label}>{t(label)}</Text></Pressable>

  return <Modal visible={visible} transparent statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={() => leave()} onDismiss={finish} supportedOrientations={['portrait', 'landscape']}>
    <Pressable accessibilityRole="button" accessibilityLabel={t('收起') + ' ' + t('Message actions')} style={StyleSheet.absoluteFill} onPress={() => leave()} />
    {kami && <Animated.View style={{ position: 'absolute', left: side, right: side, top: grows(place.reactions, gridTop), height: grows(row, grid) }}>
      <Animated.View testID="message-reactions" style={[styles.part, styles.reactions, { opacity: shown, transform: [{ translateY: between(10, 0) }, { scale: between(.86, 1) }] }]}>
        {all ? <Appear style={styles.grid}>{more.map(value => emoji(value, (width - 2 * side - 16) / columns, columns))}</Appear> : <View style={styles.row}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quick}>{(mark?.user && !first.includes(mark.user) ? [mark.user, ...first] : first).map((value, at) => emoji(value, wide, at))}</ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel={t('More reactions')} onPress={showAll} style={({ pressed }) => [styles.pick, { width: 48, height: cell }, pressed && styles.pressed]}><Plus size={24} color={muted} /></Pressable>
        </View>}
      </Animated.View>
    </Animated.View>}
    <Animated.View pointerEvents={all ? 'none' : 'auto'} style={{ position: 'absolute', top: place.actions, ...kami ? { left: Math.max(16, held.x + 12) } : { right: 16 }, opacity: grows(1, 0) }}>
      <Animated.View testID="message-actions" accessibilityViewIsModal onLayout={({ nativeEvent }) => setActions(nativeEvent.layout.height)}
        style={[styles.part, styles.actions, { transformOrigin: kami ? 'left top' : 'right top', opacity: shown, transform: [{ translateY: between(-8, 0) }, { scale: between(.8, 1) }] }]}>
        {action('Reply', <Reply size={21} color={ink} />, () => leave(reply))}
        {!!text && action('Copy', <Copy size={20} color={ink} />, () => { Clipboard.setStringAsync(text).then(() => leave(), () => setFailed(true)) })}
        {select && action('Select', <TextSelect size={20} color={ink} />, () => leave(select))}
        {(why || rate) && <View style={styles.line} />}
        {why && action('Why this?', <Info size={20} color={ink} />, () => leave(why))}
        {rate && action('Give feedback', <MessageSquareHeart size={20} color={ink} />, () => leave(rate))}
        {failed && <View style={{ paddingHorizontal: 20, paddingBottom: 8, maxWidth: 240 }}><Hint error>{t('Copy failed. Try again.')}</Hint></View>}
      </Animated.View>
    </Animated.View>
  </Modal>
}

const styles = StyleSheet.create({
  part: { backgroundColor: dark ? surfaces.wash : surfaces.card, borderWidth: StyleSheet.hairlineWidth, borderColor: surfaces.line, boxShadow: dark ? '0 6px 24px rgba(0,0,0,0.5)' : '0 1px 3px rgba(25,25,37,0.12), 0 8px 28px rgba(25,25,37,0.2)' },
  reactions: { flex: 1, borderRadius: 28, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 4 },
  quick: { alignItems: 'center', paddingLeft: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 7 },
  pick: { alignItems: 'center', justifyContent: 'center', borderRadius: 23 },
  picked: { backgroundColor: accentSoft },
  pressed: { opacity: .5 },
  emoji: { fontSize: 26, lineHeight: 42, paddingHorizontal: 3, textAlign: 'center' },
  actions: { minWidth: 168, borderRadius: 26, paddingVertical: 8 },
  action: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 18, paddingLeft: 22, paddingRight: 26 },
  label: { color: ink, fontSize: 17, lineHeight: 23 },
  line: { height: StyleSheet.hairlineWidth, marginVertical: 6, marginHorizontal: 22, backgroundColor: surfaces.line },
})
