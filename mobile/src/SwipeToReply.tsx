import { useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, PanResponder, StyleSheet, TextInput, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native'
import { Reply } from 'lucide-react-native'
import { ink } from './messageTheme'
import { useReducedMotion } from './ui'
import { KeepSwipeContext, WorkspaceGestureBlockContext } from './WorkspaceGestures'
import { captureReplyGesture, repliesAt, replyOffset, replyPull } from './workspaceDrawerGesture'

/** A swipe to the left answers the message in it. Without `reply` it stays where it is. */
export function SwipeToReply({ reply, onLayout, children }: { reply?: () => void; /** Where it stands in the chat. */ onLayout?: (event: LayoutChangeEvent) => void; children: ReactNode }) {
  const reduced = useReducedMotion(), [pulled, setPulled] = useState(false)
  const offset = useRef(new Animated.Value(0)).current
  const latest = useRef({ reply, reduced }), intent = useRef({ blocked: true }), covers = useRef(0)
  latest.current = { reply, reduced }
  const keepSwipe = useContext(KeepSwipeContext), block = useContext(WorkspaceGestureBlockContext)
  // A table or a sheet inside the message keeps its swipes from here as well as from the list of chats.
  const keep = useMemo(() => (event: GestureResponderEvent) => { intent.current.blocked = true; keepSwipe(event) }, [keepSwipe])
  const cover = useMemo(() => (change: number) => { covers.current += change; block(change) }, [block])
  const pan = useMemo(() => {
    // Not by the native driver: React Native would go on measuring the message where it was let go, and its buttons would miss every tap.
    const back = () => Animated.timing(offset, { toValue: 0, duration: latest.current.reduced ? 0 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: false })
      .start(({ finished }) => { if (finished) setPulled(false) })
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: event => {
        const field = TextInput.State.currentlyFocusedInput()
        intent.current = { blocked: !latest.current.reply || covers.current > 0 || event.nativeEvent.touches.length !== 1 || !!field && (event.target as unknown) === field }
        return false
      },
      onMoveShouldSetPanResponderCapture: (_event, gesture) => captureReplyGesture(intent.current, gesture),
      onPanResponderGrant: () => { offset.stopAnimation(); setPulled(true) },
      onPanResponderMove: (_event, gesture) => offset.setValue(replyOffset(gesture.dx)),
      onPanResponderRelease: (_event, gesture) => { back(); if (repliesAt(gesture.dx)) latest.current.reply?.() },
      onPanResponderTerminate: back,
      onPanResponderTerminationRequest: () => false,
    })
  }, [offset])
  return <KeepSwipeContext.Provider value={keep}><WorkspaceGestureBlockContext.Provider value={cover}>
    <Animated.View {...pan.panHandlers} onLayout={onLayout} style={{ transform: [{ translateX: offset }] }}>
      {children}
      {pulled && <Animated.View pointerEvents="none" style={[styles.sign, {
        opacity: offset.interpolate({ inputRange: [-replyPull, -replyPull + 1, -16, 0], outputRange: [1, .45, 0, 0], extrapolate: 'clamp' }),
      }]}><Reply size={20} color={ink} /></Animated.View>}
    </Animated.View>
  </WorkspaceGestureBlockContext.Provider></KeepSwipeContext.Provider>
}

const styles = StyleSheet.create({
  // Off the screen until the message moves away from its edge.
  sign: { position: 'absolute', right: -44, top: 0, bottom: 0, width: 36, alignItems: 'center', justifyContent: 'center' },
})
