import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import { keepLeaving, type Arrival, type Kept } from '../../frontend/src/chat/arrivals'
import { brisk, calm, Glide, Pop, shownTo, solid, Spring, Unveiling, unveils } from '../../frontend/src/chat/glide'
import { LinesContext, TextLines } from './textLines'
import type { Play } from '../../frontend/src/chat/transcript'
import { useRequestPlace } from './cards/requests'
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

// One whole wave, which ends where it begins, also in its speed.
const wave = Array.from({ length: 33 }, (_, at) => at / 32), sway = { inputRange: wave, outputRange: wave.map(at => -Math.sin(at * 2 * Math.PI)) }
/** A distance for something that floats up and down by `reach` while `on`. It swings in from rest, and comes to rest without a jump. */
export function useFloat(on: boolean, reach: number) {
  const reduced = useReducedMotion(), floats = on && !reduced
  const float = useRef<{ time: Animated.Value; size: Animated.Value; offset: ReturnType<typeof Animated.multiply>; round?: Animated.CompositeAnimation }>(undefined)
  if (!float.current) { const time = new Animated.Value(0), size = new Animated.Value(0); float.current = { time, size, offset: Animated.multiply(time.interpolate(sway), size) } }
  const now = float.current
  useEffect(() => {
    if (floats && !now.round) {
      now.time.setValue(0)
      // A loop starts each round at its first value again, so only a whole wave may be in it.
      now.round = Animated.loop(Animated.timing(now.time, { toValue: 1, duration: 2900, easing: Easing.linear, useNativeDriver: true })); now.round.start()
    }
    const settle = Animated.timing(now.size, { toValue: floats ? reach : 0, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true })
    settle.start(({ finished }) => { if (finished && !floats) { now.round?.stop(); now.round = undefined } })
    return () => settle.stop()
  }, [floats, reach, now])
  useEffect(() => () => { now.round?.stop(); now.round = undefined }, [now])
  return now.offset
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
    const animation = Animated.timing(time, { toValue: 0, duration: 420, easing: Easing.inOut(Easing.cubic), useNativeDriver: false })
    animation.start(({ finished }) => { if (finished) setGone(true) })
    return () => animation.stop()
  }, [folded, reduced])
  if (gone) return gap ? <View style={{ marginBottom: -gap }} /> : null // What follows keeps its distance to nothing.
  const folding = height !== undefined
  return <Animated.View onLayout={folding ? undefined : event => { natural.current = event.nativeEvent.layout.height }} accessibilityElementsHidden={folding} importantForAccessibility={folding ? 'no-hide-descendants' : 'auto'}
    style={[style, folding && { overflow: 'hidden', opacity: time, height: time.interpolate({ inputRange: [0, 1], outputRange: [0, height] }), marginBottom: time.interpolate({ inputRange: [0, 1], outputRange: [-gap, 0] }) }]}>{children}</Animated.View>
}

/** Says whether what comes into the chat now is new. What is there when a chat opens does not move. */
export const LiveContext = createContext<() => boolean>(() => false)

/** The look of something that comes: `at` is its size, which goes from 0 a little beyond 1 and back, and `before` the distance above it, which opens with it. */
const popped = (at: Animated.Value, side: 'left' | 'right', before: number) => ({
  opacity: at.interpolate({ inputRange: [0, .2, .8667, 1], outputRange: [0, .2, .8667, 1].map(solid), extrapolate: 'clamp' }), transformOrigin: side + ' top',
  transform: [{ translateY: at.interpolate({ inputRange: [0, 1], outputRange: [-before, 0] }) }, { scale: at.interpolate({ inputRange: [0, 1], outputRange: [.01, 1] }) }],
})

/** Makes room for something in the chat in one gentle movement: when it comes, when its size changes and when it goes.
 *  What is new grows from its corner on this `side` while the chat opens for it, like a message in WhatsApp. `before` and `after`
 *  are the distances around it. They open with it, and something without a height has none.
 *  With a `place`, and the `inner` ones in it, it must stand directly in the chat, which can then be moved to it. */
export function Grow({ gone = false, onGone, before = 0, after = 0, place, inner, side = 'left', children }: { side?: 'left' | 'right'; gone?: boolean; onGone?: () => void; before?: number; after?: number; place?: string; inner?: string; children: ReactNode }) {
  const live = useContext(LiveContext), placed = useRequestPlace(place, inner), [arrives] = useState(live)
  // From its first size on, the height is always given. Otherwise a new size would show before it can glide there.
  const [held, setHeld] = useState(arrives), [moving, setMoving] = useState(arrives), [arriving, setArriving] = useState(arrives)
  const height = useRef(new Animated.Value(0)).current, seen = useRef(new Animated.Value(arrives ? 0 : 1)).current
  const grow = useRef({ glide: new Glide(0, brisk), /** Its height while it comes. A card can get taller then, and must not jump. */ full: new Glide(0, brisk), size: 0, width: 0, frame: 0, last: 0, gone, onGone, pop: arrives ? new Pop() : undefined }).current
  grow.gone = gone; grow.onGone = onGone
  const goal = () => grow.gone ? 0 : grow.size
  const end = () => {
    cancelAnimationFrame(grow.frame); grow.frame = 0
    if (grow.pop && grow.size) { grow.pop = undefined; if (!grow.gone) seen.setValue(1) }
    grow.glide.jump(goal()); height.setValue(grow.glide.at); setMoving(false); if (grow.size) setArriving(false)
    if (grow.gone) grow.onGone?.()
  }
  const run = () => {
    if (grow.frame) return
    if (!live() || Math.abs(goal() - grow.glide.at) < .5) { end(); return }
    setMoving(true); grow.last = performance.now(); if (grow.pop) grow.full.jump(goal())
    const tick = (now: number) => {
      if (grow.gone) grow.pop = undefined
      if (grow.pop) grow.full.step(grow.size, Math.max(0, now - grow.last) / 1000)
      if (grow.pop?.step(grow.size, Math.max(0, now - grow.last) / 1000)) {
        grow.last = now; grow.glide.jump(grow.full.at * grow.pop.at)
        height.setValue(grow.glide.at); seen.setValue(grow.pop.at); grow.frame = requestAnimationFrame(tick); return
      }
      if (grow.pop) { grow.pop = undefined; seen.setValue(1); grow.glide.jump(grow.full.at) }
      grow.glide.pull = goal() < grow.glide.at ? calm : brisk // On Android a chat that shrinks fast trembles.
      const more = grow.glide.step(goal(), Math.max(0, now - grow.last) / 1000)
      grow.last = now
      if (!more) { end(); return }
      height.setValue(grow.glide.at); grow.frame = requestAnimationFrame(tick)
    }
    grow.frame = requestAnimationFrame(tick)
  }
  useEffect(() => { if (gone) { Animated.timing(seen, { toValue: 0, duration: 160, easing: out, useNativeDriver: false }).start(); run() } }, [gone])
  useEffect(() => () => { cancelAnimationFrame(grow.frame); grow.frame = 0 }, [grow])
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const turned = grow.width > 0 && layout.width !== grow.width
    grow.width = layout.width; grow.size = layout.height > 0 ? before + layout.height + after : 0
    if (!held) { grow.glide.jump(grow.size); height.setValue(grow.size); setHeld(true) }
    else if (turned) end()
    else run()
  }
  return <Animated.View onLayout={placed} pointerEvents={gone ? 'none' : 'auto'} accessibilityElementsHidden={gone} importantForAccessibility={gone ? 'no-hide-descendants' : 'auto'} style={held ? [{ height }, moving && (gone || !arriving) && { overflow: 'hidden' }] : { paddingTop: before, paddingBottom: after }}>
    <Animated.View onLayout={measure} style={[arrives && !gone ? popped(seen, side, before) : { opacity: seen }, held && { position: 'absolute', left: 0, right: 0, top: before }]}>{children}</Animated.View>
  </Animated.View>
}

/** A list in the chat. What leaves it closes first. The first one stands without the distance `before` it. */
export function Arrivals({ items, before = 0, after }: { items: readonly Arrival<ReactNode>[]; before?: number; after?: number }) {
  const kept = useRef<Kept<ReactNode>[]>([]), closed = useRef(new Set<string>()), [, again] = useReducer((count: number) => count + 1, 0)
  const list = keepLeaving(kept.current, items).filter(item => !item.gone || !closed.current.has(item.key))
  useLayoutEffect(() => { kept.current = list; for (const { key } of items) closed.current.delete(key) })
  return <>{list.map(({ key, node, bare, gone, place }, index) => bare ? node : <Grow key={key} gone={gone} before={index ? before : 0} after={after} place={place} onGone={() => { closed.current.add(key); again() }}>{node}</Grow>)}</>
}

/** Fades in and out in a place of its own, so that nothing else moves. */
export function Fade({ on, style, children }: { on: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion(), [there, setThere] = useState(on), seen = useRef(new Animated.Value(0)).current
  if (on && !there) setThere(true)
  useEffect(() => {
    if (reduced) { seen.setValue(Number(on)); setThere(on); return }
    const animation = Animated.timing(seen, { toValue: Number(on), duration: on ? 240 : 180, easing: out, useNativeDriver: true })
    animation.start(({ finished }) => { if (finished && !on) setThere(false) })
    return () => animation.stop()
  }, [on, reduced, seen])
  return there ? <Animated.View pointerEvents="none" style={[style, { opacity: seen, transform: [{ translateY: seen.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }]}>{children}</Animated.View> : null
}

type Veil = Unveiling['lines'][number] & { hides: Animated.Value }

/** A bubble of Kami. It grows from its corner while the chat opens for it, like a message in WhatsApp. While more is written it
 *  opens line by line, on a spring. It always ends below a whole line, with its round corners and the room around its words, so
 *  that it is a whole bubble at any moment. Its words are laid out at once, so that no word moves while it is read. A bubble
 *  that was there before the chat was opened is as large as its words and does not move.
 *  When other words take the place of those that stand there, `take` changes: they come in softly while the bubble goes from its old
 *  size to the new one.
 *  `before` is the distance above it, which opens with it. `surface` is the look of the bubble, `ground` its colour, `inside`
 *  the look of the room around the words, and `below` how much of that is under them. */
export function Roll({ play, take, before = 0, wide, surface, ground, inside, below, back, children }: { play?: Play; take?: number; before?: number; wide: boolean; surface: StyleProp<ViewStyle>; ground: string; inside: StyleProp<ViewStyle>; below: number; /** Lies behind the words. */ back?: ReactNode; children: ReactNode }) {
  const moves = useRef(false), [space, setSpace] = useState(0), [veils, setVeils] = useState<Veil[]>([])
  if (play) moves.current = true
  const value = (at: number) => useRef(new Animated.Value(at)).current
  const room = value(0), height = value(0), width = value(0), drawn = value(0), seen = value(play ? 0 : 1)
  // `tall` and `broad` are how large the bubble is once it is there.
  const [roll] = useState(() => ({ tall: new Spring(0), broad: new Spring(0), words: new Unveiling(0), veils: [] as Veil[], pop: undefined as Pop | undefined, size: { width: 0, height: 0 }, here: !play, stale: false, play, /** Other words stand there, and it is not known yet where their lines end. */ swapped: false, frame: 0, last: 0, again: () => {} }))
  const [lines] = useState(() => new TextLines(() => { roll.swapped = false; roll.again() }))
  roll.play = play
  const draw = () => {
    room.setValue(roll.here ? (before + roll.tall.at) * (roll.pop?.at ?? 1) : 0); seen.setValue(roll.here ? roll.pop?.at ?? 1 : 0); height.setValue(roll.tall.at); width.setValue(roll.broad.at)
    drawn.setValue(roll.words.drawn)
  }
  /** Lets in the lines that are whole. The first ones come together with their bubble. */
  const look = () => {
    roll.stale = false
    const { words, size } = roll, found = lines.ends(), to = shownTo(found, size.height - below, roll.play !== 'part', words.shown, roll.here), shown = words.shown
    if (!roll.here) { if (to <= 0) return; roll.here = true; words.jump(to); roll.tall.jump(to + below); roll.broad.jump(size.width); roll.pop = new Pop() }
    else {
      // What has gone stood above the rest, which stays where it is.
      if (to < words.shown) { roll.tall.jump(to + below); if (size.width < roll.broad.at) roll.broad.jump(size.width) }
      words.open(to, found)
    }
    if (words.shown === shown) return
    roll.veils = words.lines.map(line => roll.veils.find(veil => veil.top === line.top && veil.bottom === line.bottom) ?? { ...line, hides: new Animated.Value(1) })
    setVeils(roll.veils)
  }
  const run = () => {
    roll.stale = true
    if (roll.frame || !moves.current || !roll.size.height || roll.swapped) return
    roll.last = performance.now()
    const tick = (now: number) => {
      const seconds = Math.max(0, now - roll.last) / 1000
      roll.last = now
      if (roll.swapped) { roll.frame = 0; return }
      if (roll.stale) look()
      // One movement at a time: it opens for more once it is there.
      const { words, tall, broad } = roll, comes = roll.pop?.step(before + tall.at, seconds), waiting = words.lines.filter(line => !line.seen)
      const grows = roll.here && !comes && tall.step(words.shown + below, seconds), widens = roll.here && broad.step(roll.size.width, seconds), unveiling = words.step(tall.at - below, seconds)
      for (const line of waiting) if (line.seen) {
        const veil = roll.veils.find(veil => veil.top === line.top)
        if (veil) Animated.timing(veil.hides, { toValue: 0, duration: unveils * 1000, easing: Easing.linear, useNativeDriver: true }).start()
      }
      if (!comes) roll.pop = undefined
      draw()
      roll.frame = comes || grows || widens || unveiling ? requestAnimationFrame(tick) : 0
    }
    roll.frame = requestAnimationFrame(tick)
  }
  roll.again = run
  const taken = useRef(take)
  useLayoutEffect(() => {
    if (taken.current === take) return
    taken.current = take
    if (!moves.current || !roll.here) return
    roll.swapped = true; roll.words.jump(0); roll.veils = []; setVeils(roll.veils); draw()
    const timer = setTimeout(() => { roll.swapped = false; roll.again() }, 120) // Should the lines not be told.
    return () => clearTimeout(timer)
  }, [take])
  useEffect(run, [play])
  useEffect(() => () => { cancelAnimationFrame(roll.frame); roll.frame = 0 }, [roll])
  /** All of it is simply there. */
  const settle = () => {
    const { size } = roll
    roll.here = true; roll.tall.jump(size.height); roll.broad.jump(size.width); roll.words.jump(size.height - below); roll.veils = []
    if (moves.current) setVeils(roll.veils)
  }
  // It starts from where the bubble is, in the render that lets it move.
  const began = useRef(false)
  if (moves.current && !began.current) { began.current = true; draw() }
  const rolling = moves.current, most = wide ? { width: '90%' as const } : { maxWidth: '90%' as const }
  return <Animated.View style={[{ alignSelf: 'stretch' }, rolling ? { height: room } : { paddingTop: before }]} onLayout={({ nativeEvent }) => { const next = nativeEvent.layout.width; if (next !== space) setSpace(next) }}>
    <Animated.View style={[rolling && { position: 'absolute', left: 0, right: 0, top: before }, rolling && popped(seen, 'left', before)]}>
      <Animated.View style={[surface, rolling ? { width, height } : [{ alignSelf: 'flex-start' }, most]]}>
        {back}
        {/* Without a width the words would be measured one below the other, and the bubble would shoot up. */}
        {/* What has not come yet is not drawn at all. Under a cover, its edges would show along the edge of the bubble. */}
        {(!rolling || space > 0) && <Animated.View style={rolling && { position: 'absolute', left: 0, top: 0, width: space, height: drawn, overflow: 'hidden' }}><View style={rolling && { position: 'absolute', left: 0, top: 0, width: space }}>
          <View ref={lines.box} collapsable={false} style={[inside, rolling && [{ alignSelf: 'flex-start' }, most]]} onLayout={({ nativeEvent: { layout } }) => {
            const turned = roll.size.width > 0 && layout.width < roll.size.width && !roll.frame && !roll.swapped && roll.play !== 'part'
            roll.size = { width: layout.width, height: layout.height }
            if (!rolling || turned) { settle(); if (rolling) draw() }
            else run()
          }}><LinesContext.Provider value={lines}>{children}</LinesContext.Provider></View>
        </View></Animated.View>}
        {/* A line comes out of the colour of the bubble. */}
        {rolling && veils.map(veil => <Animated.View key={veil.top} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: veil.top, height: veil.bottom - veil.top, backgroundColor: ground, opacity: veil.hides }} />)}
      </Animated.View>
    </Animated.View>
  </Animated.View>
}
