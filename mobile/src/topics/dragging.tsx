import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ComponentRef, type ReactNode, type RefObject } from 'react'
import { Animated, Easing, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView } from 'react-native'
import * as Haptics from 'expo-haptics'
import { dragTo, landing, restOf, wayFor, type Line as Place } from '../../../frontend/src/topics/order'
import { useBlockWorkspaceGestures } from '../WorkspaceGestures'
import { useReducedMotion } from '../ui'
import { useUnfolding } from './Unfold'

type Kind = Place['kind']
type Entry = { kind: Kind; id: string; top: number; height: number; content: ReactNode; menu?: () => void }
type Drop = { topic: (slug: string, after?: string) => void; chat: (id: string, topic: string, after?: string) => void }
/** What is dragged now: the rows in it, how far the others make way, and the title of another topic that it would go to. */
type Drag = { held: Entry[]; top: number; by: Animated.Value; aside: Animated.Value; ways: Map<string, Animated.Value>; goal?: string }

const edge = 56, indent = 34
const nameOf = (kind: Kind, id: string) => kind + '/' + id

/** Knows the rows of the list, and moves them while one is dragged. */
class Dragging {
  drag?: Drag
  still = false
  drop: Drop = { topic: () => {}, chat: () => {} }
  readonly rows = new Map<string, Entry>()
  offset = 0
  private readonly scroll: RefObject<ComponentRef<typeof ScrollView> | null>
  private listeners = new Set<() => void>()
  private lines: Place[] = []
  private blocks: Entry[][] = []
  private from = 0
  private to = 0
  private start = { x: 0, y: 0, offset: 0 }
  private y = 0
  private moved = false
  private letGo = true
  private frame = 0
  private box = { top: 0, height: 0 }
  private content = 0
  constructor(scroll: RefObject<ComponentRef<typeof ScrollView> | null>) { this.scroll = scroll }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  get = () => this.drag
  private show(drag?: Drag) { this.drag = drag; for (const listener of this.listeners) listener() }

  /** The rows from above to below. A topic takes its chats along. */
  private measure(kind: Kind, id: string) {
    const rows = [...this.rows.values()].filter(row => row.height > 0).sort((a, b) => a.top - b.top)
    const blocks: Entry[][] = []
    for (const row of rows) {
      if (kind === 'chat') blocks.push([row])
      else if (row.kind === 'topic') blocks.push([row])
      else if ((row.kind === 'chat' || row.kind === 'own') && blocks.length && !rows.some(other => other.kind === 'side' && other.top < row.top)) blocks.at(-1)!.push(row)
    }
    const lines = blocks.map((block): Place => ({ kind: block[0].kind, id: block[0].id, top: block[0].top, height: block.at(-1)!.top + block.at(-1)!.height - block[0].top }))
    return { blocks, lines, from: lines.findIndex(line => line.kind === kind && line.id === id) }
  }
  /** Moves a row by one within its list, for a screen reader. */
  step(kind: 'topic' | 'chat', id: string, by: number) {
    const { lines, from } = this.measure(kind, id), next = lines[from + by]
    if (from < 0 || next?.kind !== kind || kind === 'chat' && landing(lines, from, from + by).topic !== landing(lines, from, from).topic) return
    this.finish(lines, from, from + by)
  }
  private finish(lines: Place[], from: number, to: number) {
    const { kind, id } = lines[from]
    if (kind === 'topic') this.drop.topic(id, lines.filter((_, at) => at !== from)[to - 1]?.id)
    else { const { topic, after } = landing(lines, from, to); this.drop.chat(id, topic, after) }
  }

  /** A finger was held on a row. */
  lift(kind: 'topic' | 'chat', id: string, { nativeEvent: { pageX, pageY } }: GestureResponderEvent) {
    if (this.drag) return
    const { blocks, lines, from } = this.measure(kind, id)
    if (from < 0) return
    this.blocks = blocks; this.lines = lines; this.from = this.to = from
    this.start = { x: pageX, y: pageY, offset: this.offset }; this.y = pageY; this.moved = this.letGo = false
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {})
    this.scroll.current?.measureInWindow((_x, top, _width, height) => { this.box = { top, height } })
    this.show({ held: blocks[from], top: lines[from].top, by: new Animated.Value(0), aside: new Animated.Value(0), ways: new Map(blocks.flat().map(row => [nameOf(row.kind, row.id), new Animated.Value(0)])) })
    this.frame = requestAnimationFrame(this.follow)
  }
  size = (_width: number, height: number) => { this.content = height }
  scrolled = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => { this.offset = nativeEvent.contentOffset.y }
  move = ({ nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
    if (!this.drag || this.letGo) return
    this.y = pageY
    if (Math.hypot(pageX - this.start.x, pageY - this.start.y) > 6) this.moved = true
  }
  private glide(value: Animated.Value, to: number, then?: () => void) {
    Animated.timing(value, { toValue: to, duration: this.still ? 0 : 170, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(then)
  }
  private follow = () => {
    const drag = this.drag
    if (!drag || this.letGo) return
    const { top, height } = this.box, most = Math.max(0, this.content - height)
    const past = !height || !this.moved ? 0 : this.y < top + edge ? this.y - top - edge : this.y > top + height - edge ? this.y - top - height + edge : 0
    if (past) {
      const next = Math.max(0, Math.min(most, this.offset + Math.max(-edge, Math.min(edge, past)) / 5))
      if (next !== this.offset) { this.offset = next; this.scroll.current?.scrollTo({ y: next, animated: false }) }
    }
    this.place()
    this.frame = requestAnimationFrame(this.follow)
  }
  private place() {
    const drag = this.drag!, { lines, from } = this, by = this.moved ? this.y - this.start.y + this.offset - this.start.offset : 0
    drag.by.setValue(by)
    const to = dragTo(lines, from, by)
    if (to === this.to) return
    this.to = to
    this.blocks.forEach((block, at) => { if (at !== from) for (const row of block) this.glide(drag.ways.get(nameOf(row.kind, row.id))!, wayFor(lines, from, to, at)) })
    void Haptics.selectionAsync().catch(() => {})
    if (lines[from].kind !== 'chat') return
    // Another topic than its own is marked, since the chat then uses the notes of that one. The chat moves in under it.
    const own = landing(lines, from, from).topic, topic = landing(lines, from, to).topic, goal = topic === own ? undefined : topic ? nameOf('topic', topic) : nameOf('side', '')
    this.glide(drag.aside, topic && !own ? indent : own && !topic ? -indent : 0)
    if (goal !== drag.goal) this.show({ ...drag, goal })
  }
  end = () => {
    if (!this.drag || this.letGo) return
    cancelAnimationFrame(this.frame)
    if (this.moved) this.place()
    this.letGo = true
    const { lines, from, to } = this, menu = this.drag.held[0].menu
    if (!this.moved) { this.show(); menu?.(); return }
    this.glide(this.drag.by, to === from ? 0 : restOf(lines, from, to), () => {
      if (!this.drag) return
      // Both in one go, so that no row is seen at two places.
      this.show()
      if (to !== from) this.finish(lines, from, to)
    })
  }
  cancel = () => { cancelAnimationFrame(this.frame); this.letGo = true; if (this.drag) this.show() }
}

const DraggingContext = createContext<Dragging | undefined>(undefined)

/** Lets the owner drag the topics and chats of a list: a finger is held on a row until it lifts. Without moving it, the menu of the row opens. */
export function useDragging(scroll: RefObject<ComponentRef<typeof ScrollView> | null>, active: boolean, drop: Drop) {
  const dragging = useRef<Dragging>(undefined)
  dragging.current ??= new Dragging(scroll)
  const list = dragging.current, drag = useSyncExternalStore(list.subscribe, list.get)
  list.drop = drop; list.still = useReducedMotion()
  useBlockWorkspaceGestures(!!drag)
  useEffect(() => { if (!active) list.cancel() }, [active, list])
  useEffect(() => list.cancel, [list])
  return { list, dragged: !!drag, handlers: { scrollEnabled: !drag, onTouchMove: list.move, onTouchEnd: list.end, onTouchCancel: list.cancel, onContentSizeChange: list.size } }
}

/** The rows of the list, and the dragged one above them. */
export function DragList({ list, children }: { list: Dragging; children: ReactNode }) {
  const drag = useSyncExternalStore(list.subscribe, list.get)
  return <DraggingContext.Provider value={list}>
    {children}
    {drag && <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.held, { top: drag.top, transform: [{ translateY: drag.by }, { translateX: drag.aside }] }]}>
      {drag.held.map(row => <View key={nameOf(row.kind, row.id)} style={{ height: row.height }}>{row.content}</View>)}
    </Animated.View>}
  </DraggingContext.Provider>
}

/** A row that can be dragged, or one that makes way. It must stand directly in the list. */
export function DragLine({ kind, id = '', menu, onLayout, children }: { kind: Kind; id?: string; menu?: () => void; onLayout?: (event: LayoutChangeEvent) => void; children: ReactNode }) {
  const list = useContext(DraggingContext)!, drag = useSyncExternalStore(list.subscribe, list.get), name = nameOf(kind, id), unfolding = useUnfolding()
  const entry = useRef<Entry>({ kind, id, top: 0, height: 0, content: children, menu })
  entry.current.content = children; entry.current.menu = menu
  useEffect(() => { const own = entry.current; list.rows.set(name, own); return () => { if (list.rows.get(name) === own) list.rows.delete(name) } }, [list, name])
  const way = drag?.ways.get(name), held = drag?.held.includes(entry.current)
  return <Animated.View pointerEvents={unfolding?.hidden ? 'none' : 'auto'} accessibilityElementsHidden={unfolding?.hidden} importantForAccessibility={unfolding?.hidden ? 'no-hide-descendants' : 'auto'}
    onLayout={event => { const { y, height } = event.nativeEvent.layout; entry.current.top = y; entry.current.height = height; onLayout?.(event) }}
    style={[drag?.goal === name && styles.goal, held ? { opacity: 0 } : way && { transform: [{ translateY: way }] }, unfolding?.room]}>
    {unfolding ? <Animated.View onLayout={event => unfolding.measure(event.nativeEvent.layout.height)} style={[styles.whole, unfolding.look]}>{children}</Animated.View> : children}
  </Animated.View>
}

/** Starts the drag of a row when a finger is held on it, and moves it by one for a screen reader. */
export function useLift(kind: 'topic' | 'chat', id: string) {
  const list = useContext(DraggingContext)
  return list && { lift: (event: GestureResponderEvent) => list.lift(kind, id, event), step: (by: number) => list.step(kind, id, by) }
}

const styles = StyleSheet.create({
  whole: { flexShrink: 0 },
  held: { position: 'absolute', left: 9, right: 9, borderRadius: 23, backgroundColor: '#fff', boxShadow: '0 6px 22px rgba(0, 0, 0, .16)' },
  goal: { borderRadius: 23, marginHorizontal: -9, paddingHorizontal: 9, backgroundColor: '#e8e4fb' },
})
