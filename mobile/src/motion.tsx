import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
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

const Glow = createContext<Animated.Value | undefined>(undefined)

/** Points at a message once: it swells a little from its own side, and its bubbles take a tint for a moment. */
export function Nudge({ on, side, children }: { on: boolean; side: 'left' | 'right'; children: ReactNode }) {
  const reduced = useReducedMotion(), size = useRef(new Animated.Value(1)).current, glow = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (!on) return
    const tint = Animated.sequence([
      Animated.timing(glow, { toValue: 1, duration: 160, easing: out, useNativeDriver: true }),
      Animated.timing(glow, { toValue: 0, duration: 900, delay: 220, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ])
    const swell = Animated.sequence([
      Animated.timing(size, { toValue: 1.03, duration: 150, easing: out, useNativeDriver: true }),
      Animated.spring(size, { toValue: 1, speed: 12, bounciness: 13, useNativeDriver: true }),
    ])
    // The chat has just jumped here, so the eye needs a moment.
    const animation = Animated.sequence([Animated.delay(180), reduced ? tint : Animated.parallel([tint, swell])])
    animation.start()
    return () => { animation.stop(); size.setValue(1); glow.setValue(0) }
  }, [on, reduced, size, glow])
  return <Glow.Provider value={on ? glow : undefined}><Animated.View style={{ transform: [{ scale: size }], transformOrigin: side + ' center' }}>{children}</Animated.View></Glow.Provider>
}

export const glowColour = 'rgba(139,92,246,0.24)'
/** The tint of a bubble. It is the first thing in the bubble, so that it lies behind the words. A shape that is no box is drawn by its `children`. */
export function BubbleGlow({ shape, children }: { shape?: ViewStyle; children?: ReactNode }) {
  const glow = useContext(Glow)
  return glow ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, shape && { borderRadius: shape.borderRadius, borderTopLeftRadius: shape.borderTopLeftRadius, borderTopRightRadius: shape.borderTopRightRadius, borderBottomRightRadius: shape.borderBottomRightRadius, borderBottomLeftRadius: shape.borderBottomLeftRadius, backgroundColor: glowColour }, { opacity: glow }]}>{children}</Animated.View> : null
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
