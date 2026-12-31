import { useContext, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { ArrowUpRight, Copy, Info, MessageSquareHeart, PencilLine, Reply, X } from 'lucide-react-native'
import { TopicIcon } from './topics/TopicIcon'
import Svg, { Path } from 'react-native-svg'
import { copiedText, quickReactions, type ChatMark, type MessageLink as Link, type MessageQuote } from '../../frontend/src/chat/marks'
import { CardContext } from '../../frontend/src/chat/cards/useCards'
import { sparks } from '../../frontend/src/chat/reaction'
import { plainText } from '../../frontend/src/chat/plainText'
import { changeText } from '../../frontend/src/apps/changeText'
import type { Message } from '../../frontend/src/chat/transcript'
import { useChief } from './Bit'
import { chatCardSurface } from './chatAppearance'
import { BubbleGlow, glowColour } from './motion'
import { useKamiGround, useWordGround } from './themes/look'
import { useLocale } from './locale'
import { updatedText } from './topics/updatedText'
import { Hint, IconButton, ink, muted, s, Sheet, SheetScroll, useReducedMotion, accentSoft } from './ui'
import { dark, surfaces } from './theme'
import { WordsContext } from './messageTheme'

/** The earlier message that one answers. In the message box it can be removed. */
export function Quote({ quote, onRemove }: { quote: MessageQuote; onRemove?: () => void }) {
  const { t } = useLocale()
  const { called } = useChief(), words = useContext(WordsContext), own = words ? { color: words } : undefined
  return <View style={[styles.quote, words && { borderLeftColor: words }]}>
    <View style={{ flexShrink: 1, flexGrow: onRemove ? 1 : 0 }}>
      <Text style={[styles.author, own]}>{quote.role === 'user' ? t('You') : called}</Text>
      <Text numberOfLines={2} style={[s.meta, own]}>{plainText(quote.text) || t('附件')}</Text>
    </View>
    {onRemove && <IconButton label={t('Remove quote')} onPress={onRemove}><X size={16} color={muted} /></IconButton>}
  </View>
}

// The inner curve between the tab and the upper edge of its bubble. It begins one point inside the tab, so that no seam shows.
const curve = 'M0 0V12H13A12 12 0 0 1 1 0Z'
const Curve = ({ colour }: { colour: string }) => <Svg width={13} height={12}><Path d={curve} fill={colour} /></Svg>

const LinkWords = ({ link }: { link: Link }) => <>{!!link.topic && <TopicIcon size={12} color={topicColour} strokeWidth={2.2} />}<Text numberOfLines={1} style={styles.linkText}>{link.title}</Text><ArrowUpRight size={14} color={topicColour} strokeWidth={2.2} /></>

/** Keeps a bubble wide enough for the tab on it, also when it says only a word. */
export const LinkRoom = ({ link }: { link: Link }) => <View style={[styles.linkWords, styles.linkRoom]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><LinkWords link={link} /></View>

/** Names the chat with the whole result, and leads there. The Host sets it, so it does not depend on Kami's words.
 *  It is a tab on the bubble below it, or stands alone above a card. */
export function MessageLink({ link, tab, open }: { link: Link; tab: boolean; open: (link: Link) => void }) {
  const { language } = useLocale(), ground = useKamiGround()
  return <Pressable testID="message-link" accessibilityRole="button" accessibilityLabel={changeText(language, 'link', link.title)} hitSlop={{ top: 14, bottom: 4, right: 20 }} onPress={() => open(link)}
    style={[styles.link, ground, tab ? styles.linkTab : styles.linkAlone]}>
    {({ pressed }) => <>
      <BubbleGlow shape={tab ? styles.linkTab : styles.linkAlone} />
      <View style={[styles.linkWords, pressed && s.pressed]}><LinkWords link={link} /></View>
      {tab && <View pointerEvents="none" style={styles.linkCurve}><Curve colour={ground?.backgroundColor ?? '#e9ebeb'} /><BubbleGlow><Curve colour={glowColour} /></BubbleGlow></View>}
    </>}
  </Pressable>
}

/** The later message in the same chat that corrects or adds to an answer. The Host sets it. */
export type MessageUpdate = { messageId: string; seq: number }
/** Stands under an answer that is no longer the last word, and leads to what was said after it. */
export function UpdatedLink({ update, open }: { update: MessageUpdate; open: (update: MessageUpdate) => void }) {
  const { language } = useLocale(), text = updatedText(language), ground = useWordGround()
  return <Pressable testID="message-updated" accessibilityRole="button" accessibilityLabel={text.updated} accessibilityHint={text.show} onPress={() => open(update)} style={({ pressed }) => [styles.updated, ground, pressed && s.pressed]}>
    <PencilLine size={14} color={muted} /><Text style={styles.updatedText}>{text.updated}</Text>
  </Pressable>
}

/** The reaction on a message. The owner's own one can be taken back with a tap. */
export function Reaction({ emoji, remove }: { emoji: string; remove?: () => void }) {
  const { t } = useLocale()
  return <Pressable disabled={!remove} accessibilityRole={remove ? 'button' : 'text'} accessibilityLabel={remove ? emoji + ' · ' + t('Remove reaction') : emoji} onPress={remove} hitSlop={9}
    style={({ pressed }) => [styles.reaction, pressed && s.pressed]}><Text style={styles.emoji}>{emoji}</Text></Pressable>
}

/** The emoji that Kami puts on a message of the owner. It sits on the lower edge of the bubble, so that nothing below it
 *  moves. One that has just come springs in with a few sparks and a light tap. */
export function KamiReaction({ emoji, lands }: { emoji: string; lands: boolean }) {
  const reduced = useReducedMotion(), seen = useContext(CardContext)?.active
  const [moves] = useState(lands), size = useRef(new Animated.Value(moves ? 0 : 1)).current, time = useRef(new Animated.Value(moves ? 0 : 1)).current
  useEffect(() => {
    if (!moves) return
    if (seen) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}) // Not every phone can.
    if (reduced) { size.setValue(1); time.setValue(1); return }
    const animation = Animated.parallel([
      Animated.spring(size, { toValue: 1, speed: 11, bounciness: 17, useNativeDriver: true }),
      Animated.timing(time, { toValue: 1, duration: 720, delay: 110, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ])
    animation.start()
    return () => animation.stop()
  }, [moves, reduced])
  const along = (outputRange: number[], inputRange = [0, 1]) => time.interpolate({ inputRange, outputRange })
  return <View pointerEvents="none" accessible accessibilityRole="text" accessibilityLabel={emoji} style={styles.landing}>
    <Animated.View style={[styles.reaction, { opacity: size.interpolate({ inputRange: [0, .3], outputRange: [0, 1], extrapolate: 'clamp' }),
      transform: [{ scale: size }, { rotate: size.interpolate({ inputRange: [0, 1], outputRange: ['-24deg', '0deg'] }) }] }]}><Text style={styles.emoji}>{emoji}</Text></Animated.View>
    {moves && !reduced && sparks.map((spark, index) => <Animated.Text key={index} style={[styles.spark, { opacity: along([0, .95, 0], [0, .25, 1]),
      transform: [{ translateX: along([0, spark.x * 38]) }, { translateY: along([0, spark.y * 38]) }, { scale: along([.2, spark.size]) }] }]}>{emoji}</Animated.Text>)}
  </View>
}

/** What a long press on a message offers. */
export function MessageActionsSheet({ message, mark, react, reply, why, rate, close }: { message: Message; mark?: ChatMark; react: (emoji: string) => void; reply: () => void; /** Shows the notes that entered this reply. */ why?: () => void; /** Asks what the owner thinks of the message. */ rate?: () => void; close: () => void }) {
  const { t } = useLocale()
  const [failed, setFailed] = useState(false)
  const text = copiedText(message)
  return <Sheet title={t('Message actions')} onClose={close}>{afterClose => <SheetScroll>
    {message.role === 'assistant' && <View style={styles.picker}>{quickReactions.map(emoji => <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={t('React') + ' ' + emoji}
      accessibilityState={{ selected: mark?.user === emoji }} onPress={() => afterClose(() => react(emoji))} style={({ pressed }) => [styles.pick, mark?.user === emoji && styles.picked, pressed && s.pressed]}>
      <Text style={{ fontSize: 26 }}>{emoji}</Text></Pressable>)}</View>}
    <Pressable accessibilityRole="button" onPress={() => afterClose(reply)} style={({ pressed }) => [s.row, styles.action, pressed && s.pressed]}><Reply size={20} color={ink} /><Text style={s.body}>{t('Reply')}</Text></Pressable>
    {!!text && <Pressable accessibilityRole="button" style={({ pressed }) => [s.row, styles.action, pressed && s.pressed]}
      onPress={() => { Clipboard.setStringAsync(text).then(() => afterClose(() => {}), () => setFailed(true)) }}><Copy size={20} color={ink} /><Text style={s.body}>{t('Copy')}</Text></Pressable>}
    {why && <Pressable accessibilityRole="button" onPress={() => afterClose(why)} style={({ pressed }) => [s.row, styles.action, pressed && s.pressed]}><Info size={20} color={ink} /><Text style={s.body}>{t('Why this?')}</Text></Pressable>}
    {rate && <Pressable accessibilityRole="button" onPress={() => afterClose(rate)} style={({ pressed }) => [s.row, styles.action, pressed && s.pressed]}><MessageSquareHeart size={20} color={ink} /><Text style={s.body}>{t('Give feedback')}</Text></Pressable>}
    {failed && <Hint error>{t('Copy failed. Try again.')}</Hint>}
  </SheetScroll>}</Sheet>
}

/** A long press cannot be found with a screen reader, so messages then have a button for it. */
export function useScreenReader() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setOn)
    const listener = AccessibilityInfo.addEventListener('screenReaderChanged', setOn)
    return () => listener.remove()
  }, [])
  return on
}

const topicColour = '#6b3fc9'
const styles = StyleSheet.create({
  quote: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: '#c3c7ce' },
  link: { alignSelf: 'flex-start', maxWidth: '75%', height: 27, justifyContent: 'center', paddingLeft: 14, paddingRight: 10, backgroundColor: chatCardSurface.backgroundColor },
  // The gap of the message is taken back, so that the tab and its bubble are one shape.
  linkTab: { borderTopLeftRadius: 15, borderTopRightRadius: 13, marginBottom: -8 },
  linkAlone: { borderRadius: 14 },
  linkCurve: { position: 'absolute', right: -12, bottom: 0, width: 13, height: 12 },
  linkWords: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  // The curve and the round corner stand to the right of the tab; the gap of the bubble is taken back.
  linkRoom: { height: 0, overflow: 'hidden', paddingRight: 26, marginBottom: -12 },
  linkText: { flexShrink: 1, color: topicColour, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  updated: { alignSelf: 'flex-start', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 12 },
  updatedText: { color: muted, fontSize: 14, textDecorationLine: 'underline' },
  author: { color: ink, fontSize: 13, fontWeight: '600' },
  // A small raised disc, with a shadow close to it and a soft one below.
  reaction: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: dark ? surfaces.wash : surfaces.card, boxShadow: dark ? 'inset 0 0.5px 0 rgba(255,255,255,0.18), 0 1px 2px rgba(0,0,0,0.5), 0 4px 12px rgba(0,0,0,0.5)' : '0 0 1px rgba(25,25,37,0.25), 0 1px 2px rgba(25,25,37,0.16), 0 4px 12px rgba(25,25,37,0.18)' },
  emoji: { fontSize: 17, lineHeight: 22, textAlign: 'center', includeFontPadding: false },
  landing: { position: 'absolute', right: 10, bottom: -18, alignItems: 'center', justifyContent: 'center' },
  spark: { position: 'absolute', fontSize: 17 },
  picker: { flexDirection: 'row', justifyContent: 'space-between' },
  pick: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: 25 },
  picked: { backgroundColor: accentSoft },
  action: { minHeight: 50 },
})
