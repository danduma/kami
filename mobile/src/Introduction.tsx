import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Animated, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native'
import { BriefcaseBusiness, Check, House, X } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { accountKindApi, type AccountKind } from '../../frontend/src/accounts/kind'
import { COLOURS } from '../../frontend/src/bots/bits'
import { calledName, surprise, tidyName } from '../../frontend/src/bots/looks'
import { PAINT, aiWords, asksForApp, goals, goalsFor, kinds, mannerOf, manners, mannerText, starterShapes, steps } from '../../frontend/src/onboarding/steps'
import { useAI } from '../../frontend/src/onboarding/useAI'
import type { ModelRequest } from '../../frontend/src/settings/modelOAuth'
import { signInNote } from './agents/signInNote'
import type { Controller } from './api'
import { Bit, Shapes, Swatches, useChief } from './Bit'
import { useLocale } from './locale'
import { Ai } from './onboarding/Ai'
import { Hint, IconButton, ink, muted, useReducedMotion, fieldLook } from './ui'

/** Bounces its content in after `delay` ms. */
function Pop({ delay = 0, style, children }: { delay?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReducedMotion(), motion = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (reduced) { motion.setValue(1); return }
    const spring = Animated.spring(motion, { toValue: 1, delay, friction: 6, tension: 90, useNativeDriver: true })
    spring.start(); return () => spring.stop()
  }, [reduced])
  return <Animated.View style={[style, { opacity: motion, transform: [{ translateY: motion.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }, { scale: motion.interpolate({ inputRange: [0, 1], outputRange: [.86, 1] }) }] }]}>{children}</Animated.View>
}

/** As many as fit beside each other. */
const rowShapes = 5
const kindIcons = { personal: House, business: BriefcaseBusiness }

/** The first meeting with Kami. `close` gets the first request, if the user picked one, and whether it is for an app.
 *  `first` tells that the account has not met Kami before. */
export function Introduction({ api, first, close }: { api: Controller; first: boolean; close: (prompt?: string, app?: boolean) => void }) {
  const { t } = useLocale()
  const { look, name, personality, save } = useChief()
  const inset = useSafeAreaInsets(), reduced = useReducedMotion(), { height } = useWindowDimensions()
  // Whoever left for a sign-in in the browser comes back to it, also when the system closed the app meanwhile.
  const [left] = useState(() => signInNote.fromSetup ? signInNote.read() : '')
  useEffect(() => { signInNote.inSetup = first; return () => { signInNote.inSetup = false } }, [first])
  const [index, setIndex] = useState(() => left ? steps.findIndex(step => step.id === 'ai') : 0), [goal, setGoal] = useState<typeof goals[number]>()
  const [draft, setDraft] = useState(name), called = calledName(tidyName(draft))
  const manner = mannerOf(personality, t), [own, setOwn] = useState('')
  const account = useMemo(() => accountKindApi((path, init) => api.request(path, init)), [api])
  // A new account is a personal one until its owner says so, so the first time nothing is chosen.
  const [kind, setKind] = useState<AccountKind>(), [picked, setPicked] = useState<AccountKind>(), [saving, setSaving] = useState(false), [kindError, setKindError] = useState(false)
  const chosen = picked ?? (first && index === 0 ? undefined : kind)
  useEffect(() => {
    const call = new AbortController()
    void account.read(call.signal).then(next => { if (!call.signal.aborted) setKind(next) }, () => {}) // Without it an account counts as personal.
    return () => call.abort()
  }, [account])
  const ai = useAI(useCallback<ModelRequest>((path, options) => api.request(path, options), [api]))
  const [allShapes, setAllShapes] = useState(() => starterShapes.indexOf(look.body) >= rowShapes)
  // What the user wrote in Settings stays one of the choices.
  useEffect(() => { if (!manner) setOwn(personality) }, [manner, personality])
  // While the user types a name, Kami and its words shrink so that the greeting stays above the keyboard.
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setTyping(true)), hidden = Keyboard.addListener('keyboardDidHide', () => setTyping(false))
    return () => { shown.remove(); hidden.remove() }
  }, [])
  const step = steps[index], last = index === steps.length - 1, small = step.id === 'ai' || step.id === 'yours', size = typing ? 72 : small ? 112 : height < 740 ? 150 : 200
  const words = step.id === 'ai' ? aiWords(ai.state, t) : step.id === 'yours' ? { title: t(step.title), text: manner ? t(manner.sample) : own } : undefined
  const title = words?.title ?? t(step.title, { name: called }), text = words?.text ?? t(step.text)
  const progress = useRef(new Animated.Value(1 / steps.length)).current
  useEffect(() => {
    const value = (index + 1) / steps.length
    if (reduced) progress.setValue(value)
    else Animated.spring(progress, { toValue: value, friction: 7, useNativeDriver: false }).start()
    if (index) AccessibilityInfo.announceForAccessibility(title + ' ' + text)
  }, [index, reduced])
  function go(to: number) { save({ name: draft }); setIndex(to) }
  function finish(prompt?: string) { save({ name: draft, introduced: true }); close(prompt, asksForApp(goal?.id)) }
  async function forward() {
    if (step.id === 'kind' && picked && picked !== kind) {
      setSaving(true); setKindError(false)
      try { setKind(await account.save(picked)) } catch { setKindError(true); return } finally { setSaving(false) }
    }
    if (last) finish(goal?.prompt ? t(goal.prompt) : undefined); else go(index + 1)
  }
  const body = (item: typeof goals[number]) => item.id === 'chat' ? look.body : item.body
  const shown = last && goal ? { ...look, body: body(goal) } : look
  const blocked = saving || step.id === 'kind' && !chosen || step.id === 'ai' && !ai.state.names.length && !ai.state.waiting || last && !goal
  const state = last && goal || step.id === 'ai' && ai.state.names.length ? 'done' : step.state
  return <Modal visible animationType="fade" onRequestClose={() => index ? go(index - 1) : finish()}>
    <KeyboardAvoidingView behavior="padding" testID="introduction" style={{ flex: 1, backgroundColor: '#fff', paddingTop: inset.top }}>
      <View style={styles.header}>
        <IconButton label={t('Skip')} onPress={() => finish()}><X size={24} color={muted} /></IconButton>
        <View accessible accessibilityRole="progressbar" accessibilityLabel={t('Progress')} accessibilityValue={{ min: 1, max: steps.length, now: index + 1 }} style={styles.track}>
          <Animated.View style={[styles.bar, { backgroundColor: PAINT.main, width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]}><View style={[styles.shine, { backgroundColor: PAINT.shine }]} /></Animated.View></View>
      </View>
      <ScrollView key={step.id} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={styles.scene}>
        <Pop key={step.id} style={{ alignItems: 'center' }}><View style={styles.bubble}><Text accessibilityRole="header" style={styles.title}>{title}</Text>{!typing && <Text style={styles.text}>{text}</Text>}</View><View style={styles.tail} /></Pop>
        <View style={{ alignItems: 'center' }}><View style={[styles.shadow, { backgroundColor: COLOURS[look.colour][0] + '30', width: size * .86, height: size * .86, borderRadius: size, bottom: 17 - size * .43 }]} /><Bit look={shown} state={state} size={size} /></View>
        <View key={step.id + '-props'} style={styles.props}>
          {step.id === 'kind' && <>{kinds.map((item, at) => {
            const Icon = kindIcons[item.id], selected = chosen === item.id
            return <Pop key={item.id} delay={at * 90}><Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={() => { setPicked(item.id); setKindError(false) }} style={({ pressed }) => [styles.choice, styles.side, selected && styles.chosen, pressed && styles.down]}>
              <Icon size={30} strokeWidth={1.7} color={PAINT.main} /><View style={{ flex: 1, gap: 2 }}><Text style={styles.sideTitle}>{t(item.title)}</Text><Text style={styles.sideText}>{t(item.text)}</Text></View>{selected && <Check size={20} strokeWidth={3} color={PAINT.main} />}</Pressable></Pop>
          })}<Text style={[styles.sideText, { textAlign: 'center' }]}>{t('Both? Pick one now. The other gets its own account, side by side.')}</Text>
            {kindError && <Hint error>{t('Could not save this. Try again.')}</Hint>}</>}
          {step.id === 'ai' && <Ai ai={ai} left={left} onNone={() => go(index + 1)} />}
          {step.id === 'yours' && <>
            <TextInput accessibilityLabel={t('Name')} value={draft} onChangeText={setDraft} placeholder="Kami" placeholderTextColor={muted} maxLength={40} autoCapitalize="words" autoCorrect={false} returnKeyType="done" style={styles.name} />
            <Swatches look={look} centered onChange={look => save({ look })} /><Shapes look={look} centered bodies={allShapes ? starterShapes : starterShapes.slice(0, rowShapes)} onChange={look => save({ look })} />
            <View style={styles.manners}><Pill label={t('Surprise me')} onPress={() => save({ look: surprise(look) })} />{!allShapes && <Pill label={t('More shapes')} onPress={() => setAllShapes(true)} />}</View>
            <View accessibilityLabel={t('Personality')} style={styles.manners}>{[...own ? [undefined] : [], ...manners].map(item => <Pill key={item?.id ?? 'own'} label={t(item?.label ?? 'My own words')} selected={manner === item} onPress={() => save({ personality: item ? mannerText(item, t) : own })} />)}</View>
          </>}
          {last && goalsFor(chosen === 'business').map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: goal === item }} onPress={() => setGoal(item)} style={({ pressed }) => [styles.choice, goal === item && styles.chosen, pressed && styles.down]}>
            <Bit look={{ ...look, body: body(item) }} size={36} still /><Text style={[styles.cardTitle, { flex: 1 }]}>{t(item.label)}</Text></Pressable>)}
        </View>
      </ScrollView>
      {/* A code or a key needs the room, and is sent with its own button. */}
      {!(typing && step.id === 'ai') && <View style={[styles.footer, { paddingBottom: typing ? 12 : Math.max(inset.bottom, 16) }]}>
        {index > 0 && <Pressable accessibilityRole="button" onPress={() => go(index - 1)} style={({ pressed }) => [styles.button, styles.back, pressed && styles.down]}><Text style={[styles.buttonText, { color: muted }]}>{t('Back')}</Text></Pressable>}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: blocked }} disabled={blocked} onPress={() => { void forward() }}
          style={({ pressed }) => [styles.button, { flex: 1 }, blocked ? styles.off : { backgroundColor: PAINT.main, borderColor: PAINT.edge }, pressed && styles.down]}><Text style={[styles.buttonText, { color: blocked ? muted : PAINT.on }]}>{t(last ? 'Let’s go' : 'Continue')}</Text></Pressable>
      </View>}
    </KeyboardAvoidingView>
  </Modal>
}

function Pill({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.choice, styles.pill, selected && styles.chosen, pressed && styles.down]}><Text style={styles.cardTitle}>{label}</Text></Pressable>
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 8, paddingRight: 20, paddingTop: 8 },
  track: { flex: 1, height: 16, borderRadius: 8, backgroundColor: '#e9eaec', overflow: 'hidden' },
  bar: { height: 16, borderRadius: 8, paddingHorizontal: 8, paddingTop: 4 },
  shine: { height: 4, borderRadius: 2 },
  scene: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 20 },
  bubble: { maxWidth: 420, paddingVertical: 16, paddingHorizontal: 22, borderWidth: 2, borderColor: '#dcdee1', borderRadius: 20, backgroundColor: '#fff' },
  tail: { width: 16, height: 16, marginTop: -9, borderColor: '#dcdee1', borderRightWidth: 2, borderBottomWidth: 2, backgroundColor: '#fff', transform: [{ rotate: '45deg' }] },
  title: { color: ink, fontSize: 23, fontWeight: '800', textAlign: 'center' },
  text: { color: muted, fontSize: 16, lineHeight: 23, textAlign: 'center', marginTop: 6 },
  shadow: { position: 'absolute', transform: [{ scaleY: .14 }] },
  props: { gap: 10, width: '100%', maxWidth: 420, minHeight: 84 },
  cardTitle: { color: ink, fontSize: 15, fontWeight: '600' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 14, borderWidth: 2, borderBottomWidth: 4, borderColor: '#dcdee1', borderRadius: 16, backgroundColor: '#fff' },
  name: { width: '100%', maxWidth: 340, alignSelf: 'center', minHeight: 56, paddingHorizontal: 18, ...fieldLook, borderWidth: 2, borderBottomWidth: 4, borderRadius: 16, color: ink, fontSize: 21, fontWeight: '600', textAlign: 'center' },
  chosen: { borderColor: PAINT.main, backgroundColor: PAINT.main + '1f' },
  pill: { minHeight: 46, paddingHorizontal: 16 },
  side: { minHeight: 76, gap: 14, paddingHorizontal: 16, paddingVertical: 12 },
  sideTitle: { color: ink, fontSize: 17, fontWeight: '700' },
  sideText: { color: muted, fontSize: 14, lineHeight: 20 },
  manners: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  footer: { flexDirection: 'row', gap: 12, paddingTop: 14, paddingHorizontal: 20, borderTopWidth: 2, borderColor: '#e9eaec' },
  button: { minHeight: 54, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22, borderRadius: 16, borderBottomWidth: 4 },
  back: { borderWidth: 2, borderColor: '#dcdee1', backgroundColor: '#fff' },
  off: { backgroundColor: '#e9eaec', borderColor: '#dcdee1' },
  down: { transform: [{ translateY: 2 }] },
  buttonText: { fontSize: 17, fontWeight: '700' },
})
