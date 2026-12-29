import { chatCardSurface } from './chatAppearance'
import { useKamiGround } from './themes/look'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Animated, AppState, Easing, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Globe, X, ZoomIn, ZoomOut } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { browserTitle, siteOf, type BrowserSession, type SessionBrowserState } from '../../frontend/src/browser/store'
import { useTakeOver } from '../../frontend/src/browser/hands'
import { browserText } from '../../frontend/src/browser/words'
import { useChief } from '../../frontend/src/bots/chief'
import { browserShape, useBrowserFrames, useBrowserWords, type BrowserFrame } from '../../frontend/src/browser/useBrowserView'
import { useLocale } from './locale'
import { Appear } from './motion'
import { TakenKeys, TakenPage } from './BrowserControl'
import { ink, line, muted, useReducedMotion } from './ui'
import { useImagePreviewGesture } from './useImagePreviewGesture'
import { useBlockWorkspaceGestures } from './WorkspaceGestures'

/** The page as the Agent sees it. A new page fades in, and every other picture takes the place of the last one unseen. */
export function LivePage({ session }: { session: BrowserSession }) {
  const { t } = useLocale(), { frames, settled } = useBrowserFrames(session)
  return <View accessible accessibilityRole="image" accessibilityLabel={t('Live browser page')} style={StyleSheet.absoluteFill}>
    {!frames.length && <View style={styles.placeholder}><Globe size={28} color={muted} strokeWidth={1.5} /><Text style={{ color: muted, fontSize: 12 }}>{t('Waiting for page…')}</Text></View>}
    {frames.map(frame => <Frame key={frame.id} frame={frame} settled={settled} />)}
  </View>
}
function Frame({ frame, settled }: { frame: BrowserFrame; settled: (id: number, ok?: boolean) => void }) {
  const reduced = useReducedMotion(), seen = useRef(new Animated.Value(0)).current
  const show = () => Animated.timing(seen, { toValue: 1, duration: frame.fresh && !reduced ? 300 : 0, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(({ finished }) => { if (finished) settled(frame.id) })
  return <Animated.Image source={{ uri: frame.src }} fadeDuration={0} resizeMode="cover" onLoad={show} onError={() => settled(frame.id, false)} style={[StyleSheet.absoluteFill, { opacity: seen }]} />
}
/** What the Agent does on the page. New words come in from below. */
function Sentence({ session }: { session: BrowserSession }) {
  const { t } = useLocale(), { sentence } = useBrowserWords(session), first = useRef(true)
  useEffect(() => { first.current = false }, [])
  const text = t(sentence.text, sentence.name === undefined ? undefined : { name: sentence.name })
  return <Appear key={text} as="step" still={first.current}><Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.subtitle}>{text}</Text></Appear>
}
type Hold = ReturnType<typeof useTakeOver>
function BrowserPage({ session, close, hold }: { session: BrowserSession; close: () => void; hold: Hold }) {
  const { t } = useLocale(), reduced = useReducedMotion(), mine = hold.state === 'using'
  const [viewport, setViewport] = useState({ width: 1, height: 1 }), [scale, setScale] = useState(1)
  const fit = Math.min(viewport.width / session.width, viewport.height / session.height)
  const size = { width: session.width * fit, height: session.height * fit }
  const gesture = useImagePreviewGesture({ close, disabled: false, reduced, image: size, viewport, onlyTwo: mine })
  const zoom = (next: number) => { next = Math.max(1, Math.min(4, next)); setScale(next); gesture.setScale(next) }
  return <View style={{ flex: 1 }}>
    <View style={styles.viewport} onLayout={({ nativeEvent: { layout } }) => setViewport({ width: layout.width, height: layout.height })} {...gesture.panHandlers}>
      <Animated.View style={[size, { transform: [{ translateX: gesture.pan.x }, { translateY: gesture.pan.y }, { scale: gesture.zoom }] }]}><LivePage session={session} />{mine && <TakenPage session={session} act={hold.act} size={size} />}</Animated.View>
    </View>
    {mine ? <TakenKeys act={hold.act} /> : <View style={styles.footer}><View style={{ flex: 1 }}><Sentence session={session} /></View><Pressable onPress={() => zoom(scale - 1)} accessibilityRole="button" accessibilityLabel={t('Zoom out')} style={styles.icon}><ZoomOut size={20} color={ink}/></Pressable><Pressable onPress={() => zoom(scale + 1)} accessibilityRole="button" accessibilityLabel={t('Zoom in')} style={styles.icon}><ZoomIn size={20} color={ink}/></Pressable></View>}
  </View>
}
function BrowserDetail({ session, store, close }: { session: BrowserSession; store: SessionBrowserState; close: () => void }) {
  const inset = useSafeAreaInsets(), { t, language } = useLocale(), { called } = useChief()
  const hold = useTakeOver(store, session, () => AppState.currentState === 'active'), mine = hold.state === 'using'
  const [switching, setSwitching] = useState(false), [failed, setFailed] = useState(false)
  useBlockWorkspaceGestures()
  const select = async (tabId: string) => { setSwitching(true); setFailed(false); try { await store.selectTab(session.key, tabId) } catch { setFailed(true) } finally { setSwitching(false) } }
  return <Modal visible animationType="slide" onRequestClose={close} supportedOrientations={['portrait', 'landscape']}><KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingTop: inset.top, paddingBottom: inset.bottom, backgroundColor: '#fff' }}>
    <View style={styles.header}><Globe size={20} color={ink}/><Text style={[styles.title, { flex: 1 }]} numberOfLines={1}>{browserTitle(session, t('Browser'))}</Text><Pressable onPress={close} style={styles.icon} accessibilityRole="button" accessibilityLabel={t('Collapse browser')}><X size={22} color={ink}/></Pressable></View>
    <View><ScrollView horizontal contentContainerStyle={styles.tabs}>{session.tabs.map(tab => <Pressable key={tab.tabId} disabled={switching} onPress={() => void select(tab.tabId)} accessibilityRole="tab" accessibilityState={{ selected: tab.active, disabled: switching }} accessibilityLabel={tab.title || tab.label || tab.url || tab.tabId} style={[styles.tab, tab.active && styles.activeTab]}><Text style={{ fontSize: 12, color: tab.active ? ink : muted }} numberOfLines={1}>{tab.label || tab.title || tab.url || tab.tabId}</Text></Pressable>)}</ScrollView></View>
    <Text style={styles.address} numberOfLines={1}>{session.url || t('Waiting for page…')}</Text>
    <View style={[styles.hold, mine && styles.mine]}><Text accessibilityLiveRegion="polite" style={[styles.holdText, mine && { color: '#ffffff' }]}>{mine ? browserText(language, 'using', called) : hold.problem ? browserText(language, hold.problem, called) : ''}</Text>
      <Pressable testID="browser-hold" accessibilityRole="button" disabled={!mine && (!session.connected || !session.frame || hold.state === 'asking')} onPress={mine ? hold.giveBack : () => void hold.take()} style={({ pressed }) => [styles.holdButton, mine && { backgroundColor: '#ffffff' }, (pressed || !mine && (!session.connected || !session.frame || hold.state === 'asking')) && { opacity: .6 }]}><Text style={[styles.openText, mine && { color: '#174ea6' }]}>{browserText(language, mine ? 'back' : 'take')}</Text></Pressable></View>
    {failed && <Text style={styles.error}>{t('Could not switch browser tab. Try again.')}</Text>}
    <BrowserPage key={session.tabs.find(tab => tab.active)?.tabId ?? 'page'} session={session} close={close} hold={hold}/>
    {mine && <View pointerEvents="none" style={styles.edge} />}
  </KeyboardAvoidingView></Modal>
}
export function BrowserCard({ store, browserKey, onClose }: { store: SessionBrowserState; browserKey: string; onClose: () => void }) {
  const session = useSyncExternalStore(store.subscribe, () => store.get(browserKey))
  const [expanded, setExpanded] = useState(false), { t } = useLocale(), reduced = useReducedMotion(), ground = useKamiGround()
  if (!session) return null
  const shape = browserShape(session), open = () => setExpanded(true)
  return <View style={[styles.card, ground, { width: shape.wide ? 360 : 272 }]}>
    <View style={styles.head}>
      <View style={styles.tile}><Globe size={20} color="#2f7cf6" strokeWidth={1.7} /></View>
      <View style={{ flex: 1 }}><Text numberOfLines={1} style={styles.cardTitle}>{siteOf(session.url) || t('Browser')}</Text><Sentence session={session} /></View>
      <Pressable onPress={onClose} hitSlop={10} style={styles.dismiss} accessibilityRole="button" accessibilityLabel={t('Close browser preview')}><X size={16} color={muted} /></Pressable>
    </View>
    <Pressable onPress={open} accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={({ pressed }) => [styles.preview, { aspectRatio: shape.shown }, pressed && { opacity: .94, transform: [{ scale: reduced ? 1 : .985 }] }]}><View style={{ width: '100%', aspectRatio: shape.page }}><LivePage session={session} /></View></Pressable>
    <Pressable onPress={open} accessibilityRole="button" style={({ pressed }) => [styles.open, pressed && { opacity: .7 }]}><Text style={styles.openText}>{t('Open browser')}</Text></Pressable>
    {expanded && <BrowserDetail session={session} store={store} close={() => setExpanded(false)} />}
  </View>
}
const styles = StyleSheet.create({
  card: { maxWidth: '100%', padding: 12, gap: 10, alignSelf: 'flex-start', ...chatCardSurface, marginVertical: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 }, tile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(47,124,246,0.13)' },
  cardTitle: { fontSize: 15, fontWeight: '600', lineHeight: 20, color: ink }, subtitle: { color: muted, fontSize: 13, lineHeight: 18 },
  dismiss: { alignSelf: 'flex-start', padding: 4 },
  preview: { width: '100%', overflow: 'hidden', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: '#f3f4f4' },
  open: { height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: '#dcdfdf' }, openText: { color: ink, fontSize: 14, fontWeight: '600' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, gap: 10 }, title: { color: ink, fontSize: 15, fontWeight: '600' },
  tabs: { paddingHorizontal: 12, gap: 5 }, tab: { minWidth: 80, maxWidth: 220, padding: 10, borderTopLeftRadius: 8, borderTopRightRadius: 8, backgroundColor: '#f8f8fa' }, activeTab: { backgroundColor: '#e9ebeb' },
  address: { paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#e9ebeb', color: muted, fontSize: 12 }, error: { color: '#a54343', padding: 12 },
  hold: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 7 }, mine: { backgroundColor: '#2f7cf6' }, holdText: { flex: 1, color: ink, fontSize: 14, fontWeight: '500' }, holdButton: { minHeight: 38, paddingHorizontal: 18, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#dcdfdf' },
  edge: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderWidth: 3, borderColor: '#2f7cf6' },
  viewport: { flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f4' }, placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  footer: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 5, gap: 12, backgroundColor: '#fff' }, icon: { padding: 9 },
})
