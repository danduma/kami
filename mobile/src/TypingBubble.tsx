import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native'
import { chatCardSurface } from './chatAppearance'
import { muted } from './messageTheme'
import { useKamiGround } from './themes/look'
import { useReducedMotion } from './ui'

const beat = 1200, emojiRoom = 31

/** Shows that Kami is writing: three dots, and before them an emoji for what it is thinking about. Screen
 *  readers hear only the label, so a new emoji is not read out. */
export function TypingBubble({ label, emoji, active }: { label: string; emoji?: string; active: boolean }) {
  const reduced = useReducedMotion(), ground = useKamiGround()
  const time = useRef(new Animated.Value(0)).current
  useEffect(() => {
    time.setValue(0)
    if (!active || reduced) return
    const animation = Animated.loop(Animated.timing(time, { toValue: 1, duration: beat, easing: Easing.linear, useNativeDriver: true }))
    animation.start()
    return () => animation.stop()
  }, [active, reduced, time])
  // The emoji pushes the dots aside. One that was there from the start has its room at once.
  const [room] = useState(() => new Animated.Value(emoji ? 1 : 0)), shown = !!emoji
  useEffect(() => { Animated.timing(room, { toValue: shown ? 1 : 0, duration: reduced ? 0 : 240, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start() }, [reduced, room, shown])
  // Live regions exist only on Android.
  useEffect(() => { if (active && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(label) }, [active, label])
  return <View accessible accessibilityLabel={label} accessibilityLiveRegion="polite" style={[styles.bubble, ground]}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.inside}>
      {!!emoji && <Animated.View style={{ width: room.interpolate({ inputRange: [0, 1], outputRange: [0, emojiRoom] }), opacity: room }}>
        <Animated.View style={[styles.pulse, { transform: [{ scale: time.interpolate({ inputRange: [0, .5, 1], outputRange: [1, 1.14, 1] }) }] }]}>
          <Text allowFontScaling={false} style={styles.emoji}>{emoji}</Text>
        </Animated.View>
      </Animated.View>}
      {[0, 1, 2].map(dot => <Animated.View key={dot} style={[styles.dot, !reduced && {
        opacity: time.interpolate({ inputRange: [0, .15 + dot * .15, .35 + dot * .15, .55 + dot * .15, 1], outputRange: [.35, .35, 1, .35, .35] }),
      }]} />)}
    </View>
  </View>
}

const styles = StyleSheet.create({
  bubble: { ...chatCardSurface, alignSelf: 'flex-start', minWidth: 58, paddingHorizontal: 14, height: 36, borderRadius: 18, justifyContent: 'center' },
  inside: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  dot: { marginHorizontal: 2.5, width: 6, height: 6, borderRadius: 3, backgroundColor: muted },
  pulse: { width: 26 },
  emoji: { fontSize: 19, lineHeight: 25 },
})
