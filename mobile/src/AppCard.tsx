import { chatCardSurface } from './chatAppearance'
import { useKamiGround } from './themes/look'
import { useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native'
import { appIcon } from './appIcons'
import type { AppPresentation } from '../../frontend/src/apps/bridge'
import { useCachedApp, useAppCache } from '../../frontend/src/apps/cacheContext'
import { useMaking } from '../../frontend/src/apps/useMaking'
import { WidgetContext } from '../../frontend/src/apps/widgetHost'
import { AppDocument } from './AppDocument'
import { AppWidget, widgetHeights } from './apps/AppWidget'
import { useVideoVisibility } from './VideoViewport'
import { useLocale } from './locale'
import { useReducedMotion } from './ui'
type Props = { app: AppPresentation; /** Names this card among all. */ place: string; onOpen: (id: string) => void }
/** An app in a chat: the page itself if the app says that it has a widget, and otherwise a picture that opens it. */
export function AppCard(props: Props) {
  const { app, place } = props, view = useCachedApp(app.id).view, host = useContext(WidgetContext)
  // Before the page is read, a height from last time tells that it was a widget.
  const widget = host && (view ? view.presentation?.widget : widgetHeights.get(place))
  return widget ? <AppWidget app={app.id} input={app.input} place={place} /> : <AppPicture {...props} />
}
/** A sketch of an app, whose parts take turns while an agent works on it. */
function AppSketch({ works }: { works: boolean }) {
  const time = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (!works) return
    const turns = Animated.loop(Animated.timing(time, { toValue: 1, duration: 2600, easing: Easing.linear, useNativeDriver: true }))
    turns.start()
    return () => { turns.stop(); time.setValue(0) }
  }, [works])
  const part = (index: number, style: object) => {
    const at = .02 + index * .085, input = [0, at, at + .16, at + .42, 1]
    return <Animated.View key={index} style={[styles.part, style, { opacity: time.interpolate({ inputRange: input, outputRange: [.13, .13, .5, .13, .13] }), transform: [{ translateY: time.interpolate({ inputRange: input, outputRange: [0, 0, -2, 0, 0] }) }] }]} />
  }
  return <View style={styles.sketch}>{part(0, { width: '46%' })}<View style={styles.tiles}>{part(1, styles.tile)}{part(2, styles.tile)}</View>{part(3, {})}{part(4, {})}{part(5, {})}</View>
}
/** The page of an app that was seen as it was made fades in. */
function Made({ moves, children }: { moves: boolean; children: ReactNode }) {
  const seen = useRef(new Animated.Value(moves ? 0 : 1)).current
  useEffect(() => { if (moves) Animated.timing(seen, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start() }, [])
  return <Animated.View style={[StyleSheet.absoluteFill, { opacity: seen }]}>{children}</Animated.View>
}
function AppPicture({ app, onOpen }: Props) {
  const { t } = useLocale(), reduced = useReducedMotion(), ground = useKamiGround()
  const cache = useAppCache(), entry = useCachedApp(app.id), view = entry.view
  const root = useRef<ComponentRef<typeof View>>(null), visibility = useVideoVisibility(root)
  const [width, setWidth] = useState(288)
  const Icon = appIcon(view?.app.type, view?.presentation?.icon), title = view?.app.title ?? t('App')
  const making = useMaking(view?.app), made = useRef(false), state = making && t(making === 'making' ? 'Being made' : 'Not ready yet')
  if (making) made.current = true
  return <Pressable ref={root} collapsable={false} accessibilityRole="button" accessibilityLabel={t('Open app: {title}', { title }) + (state ? '. ' + state : '')} onPress={() => onOpen(app.id)}
    style={({ pressed }) => [styles.card, ground, { opacity: pressed ? .94 : 1, transform: [{ scale: pressed && !reduced ? .985 : 1 }] }]}>
    <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={styles.preview} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {making ? <AppSketch works={making === 'making' && !reduced && visibility.near} /> : view?.html && visibility.near ? <Made moves={made.current && !reduced}><View style={[styles.document, { transform: [{ scale: width / 390 }] }]}>
        <AppDocument key={entry.generation} id={app.id} build={view.app.build} html={view.html} request={cache.previewRequest} look={view.presentation} readOnly />
      </View></Made> : <View style={styles.placeholder}><Icon size={32} color="#8a9391" strokeWidth={1.35} />{entry.error && <Text style={styles.note}>{t('Preview unavailable')}</Text>}</View>}
    </View>
    <View style={styles.info}><Icon size={29} color="#626e6b" strokeWidth={1.65} /><View style={styles.label}><Text numberOfLines={1} style={styles.title}>{title}</Text><Text style={styles.subtitle}>{state ?? t('App')}</Text></View></View>
    <View pointerEvents="box-only" style={StyleSheet.absoluteFill} importantForAccessibility="no" />
  </Pressable>
}
const styles = StyleSheet.create({
  card: { width: 304, maxWidth: '100%', padding: 8, alignSelf: 'flex-start', ...chatCardSurface },
  preview: { width: '100%', aspectRatio: 8 / 5, overflow: 'hidden', borderRadius: 14, backgroundColor: '#f3f4f4' },
  document: { position: 'absolute', top: 0, left: 0, width: 390, height: 844, transformOrigin: 'top left' },
  sketch: { flex: 1, width: '62%', alignSelf: 'center', justifyContent: 'center', gap: 9 },
  part: { height: 13, borderRadius: 6, backgroundColor: '#7863be' },
  tiles: { flexDirection: 'row', gap: 9 },
  tile: { flex: 1, height: 34, borderRadius: 9 },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  note: { color: '#8a9391', fontSize: 12 },
  info: { flexDirection: 'row', alignItems: 'center', minHeight: 64, gap: 12, paddingVertical: 10, paddingHorizontal: 8 },
  label: { flex: 1, gap: 1 },
  title: { fontSize: 15, fontWeight: '600', lineHeight: 20, color: '#272c2c' },
  subtitle: { fontSize: 13, lineHeight: 18, color: '#777e7b' },
})
