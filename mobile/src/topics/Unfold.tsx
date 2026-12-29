import { Children, createContext, isValidElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing } from 'react-native'
import { ChevronRight } from 'lucide-react-native'
import { useReducedMotion } from '../ui'

type Row = { at: Animated.Value; index: number; count: number; open: boolean; moves: boolean }
const RowContext = createContext<Row | undefined>(undefined)

/** The rows of something that is unfolded in the list. They open one below the other, hop into place, and close the same way.
 *  Each stands directly in the list, so that it can be dragged and scrolled to. */
export function Unfold({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion(), at = useRef(new Animated.Value(Number(open))).current
  const [there, setThere] = useState(open), [moves, setMoves] = useState(false), before = useRef(open)
  if (open && !there) { setThere(true); setMoves(!reduced) }
  useEffect(() => {
    if (before.current === open) return
    before.current = open
    if (reduced) { at.setValue(Number(open)); setMoves(false); setThere(open); return }
    setMoves(true)
    // A height cannot move on the native side.
    const animation = Animated.timing(at, { toValue: Number(open), duration: open ? 240 : 170, easing: Easing.out(Easing.quad), useNativeDriver: false })
    animation.start(({ finished }) => { if (finished) { setMoves(false); setThere(open) } })
    return () => animation.stop()
  }, [open, reduced, at])
  if (!there) return null
  const rows = Children.toArray(children)
  return <>{rows.map((row, index) => <RowContext.Provider key={isValidElement(row) ? row.key : index} value={{ at, index, count: rows.length, open, moves }}>{row}</RowContext.Provider>)}</>
}

/** How a row of the list stands while it unfolds: the room it has, and the look of what is in it. */
export function useUnfolding() {
  const row = useContext(RowContext), [natural, setNatural] = useState(44)
  if (!row) return undefined
  const { at, index, count, open, moves } = row
  const measure = (height: number) => { if (height > 0) setNatural(height) }
  if (!moves) return { measure, hidden: false, room: undefined, look: undefined }
  // A row hops once it can be seen, and all have come to rest at the end.
  const from = Math.min(.6, (index + .4) / count * .7), clamp = { extrapolate: 'clamp' as const }
  return {
    measure, hidden: !open,
    room: { overflow: 'hidden' as const, height: at.interpolate({ inputRange: [index / count, (index + 1) / count], outputRange: [0, natural], ...clamp }) },
    look: {
      opacity: at.interpolate({ inputRange: [from, from + .3], outputRange: [0, 1], ...clamp }),
      transform: [{ translateX: at.interpolate({ inputRange: [from, from + .28, from + .4], outputRange: [-18, 4, 0], ...clamp }) }],
    },
  }
}

/** The mark before what can be unfolded. It swings down. */
export function Chevron({ open }: { open: boolean }) {
  const reduced = useReducedMotion(), turn = useRef(new Animated.Value(Number(open))).current
  useEffect(() => {
    if (reduced) { turn.setValue(Number(open)); return }
    const animation = Animated.spring(turn, { toValue: Number(open), speed: 28, bounciness: 12, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [open, reduced, turn])
  return <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) }] }}><ChevronRight size={16} color="#777" /></Animated.View>
}
