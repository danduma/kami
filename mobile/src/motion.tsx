import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native'
import { useReducedMotion } from './ui'

const out = Easing.out(Easing.cubic)
const starts = { rise: { translateY: 8, scale: 1 }, step: { translateY: 4, scale: 1 }, pop: { translateY: 0, scale: .7 } }

/** Brings in what is new: `rise` for a message, `step` for words that change in place, `pop` for a small control.
 *  `still` is read once, so that history is simply there. */
export function Appear({ as = 'rise', still = false, style, children }: { as?: keyof typeof starts; still?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion(), [moves] = useState(!still), time = useRef(new Animated.Value(moves ? 0 : 1)).current
  useEffect(() => {
    if (!moves) return
    if (reduced) { time.setValue(1); return }
    const animation = as === 'pop' ? Animated.spring(time, { toValue: 1, speed: 22, bounciness: 9, useNativeDriver: true })
      : Animated.timing(time, { toValue: 1, duration: as === 'rise' ? 240 : 180, easing: out, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [moves, reduced, time, as])
  const { translateY, scale } = starts[as], to = (from: number, end: number) => time.interpolate({ inputRange: [0, 1], outputRange: [from, end] })
  return <Animated.View style={[style, moves && { opacity: time.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }), transform: [{ translateY: to(translateY, 0) }, { scale: to(scale, 1) }] }]}>{children}</Animated.View>
}

/** A value that springs to 1 while `on`, and back to 0. It starts where it belongs. */
export function useSpring(on: boolean) {
  const reduced = useReducedMotion(), value = useRef(new Animated.Value(Number(on))).current
  useEffect(() => {
    if (reduced) { value.setValue(Number(on)); return }
    const animation = Animated.spring(value, { toValue: Number(on), speed: 14, bounciness: 10, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [on, reduced, value])
  return value
}

/** Closes over its content, with the `gap` below it, and then leaves the chat. What starts folded is never drawn. */
export function Fold({ folded, gap, style, children }: { folded: boolean; gap: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion(), [gone, setGone] = useState(folded), [height, setHeight] = useState<number>()
  const time = useRef(new Animated.Value(1)).current, natural = useRef(0)
  useEffect(() => {
    if (!folded) { time.setValue(1); setHeight(undefined); setGone(false); return }
    if (gone) return
    if (reduced || !natural.current) { setGone(true); return }
    setHeight(natural.current)
    // A height cannot move on the native side.
    const animation = Animated.timing(time, { toValue: 0, duration: 280, easing: out, useNativeDriver: false })
    animation.start(({ finished }) => { if (finished) setGone(true) })
    return () => animation.stop()
  }, [folded, reduced])
  if (gone) return null
  const folding = height !== undefined
  return <Animated.View onLayout={folding ? undefined : event => { natural.current = event.nativeEvent.layout.height }} accessibilityElementsHidden={folding} importantForAccessibility={folding ? 'no-hide-descendants' : 'auto'}
    style={[style, folding && { overflow: 'hidden', opacity: time, height: time.interpolate({ inputRange: [0, 1], outputRange: [0, height] }), marginBottom: time.interpolate({ inputRange: [0, 1], outputRange: [-gap, 0] }) }]}>{children}</Animated.View>
}
