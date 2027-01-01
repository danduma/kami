import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { File, Paths } from 'expo-file-system'
import { sha256 } from 'js-sha256'
import { Actor, COLOURS, FRAME, STATES, VIEW, encode, tipColour, type BotState, type Character } from '../../frontend/src/bots/bits'
import { CHIEF, bodyIds, bodyNames, colourIds, colourNames, stateNames, surprise, tipIds, tipNames, verbIds, verbNames } from '../../frontend/src/bots/looks'
import { ChiefStoreContext, useChief } from '../../frontend/src/bots/chief'
import { ChiefStore } from '../../frontend/src/bots/chiefStore'
import { followLook } from './appIcon'
import { useLocale } from './locale'
import { accentText, strengthSlider, strengthStop, type Accent } from '../../frontend/src/bots/accent'
import { EffortSlider } from './EffortSlider'
import { applyAccent, dark, ownBubble } from './theme'
import { fieldLook, ink, line, muted, standardBubble as standard } from './palette'
import { Hint, s, useReducedMotion, Switch } from './ui'

// The bot that was shown last, and a copy for each account.
const preference = new File(Paths.document, 'chief.txt'), copyFile = (account: string) => new File(Paths.document, 'chief-' + sha256(account) + '.txt')
export function chiefCopy(account: string) { try { return copyFile(account).textSync() } catch { return null } }
export function forgetChief(account: string) { try { copyFile(account).delete() } catch { /* Nothing was kept. */ } }
function keep(text: string, account: string) {
  try {
    for (const file of account ? [preference, copyFile(account)] : [preference]) {
      if (!file.exists) file.create()
      file.write(text)
    }
  } catch { /* Keep the choice in memory if local storage is unavailable. */ }
}
export function ChiefProvider({ children }: { children: ReactNode }) {
  // Read at once: the first picture of the app waits for nothing.
  const [store] = useState(() => { let saved: string | null = null; try { saved = preference.textSync() } catch { /* A new phone. */ } return new ChiefStore(saved, keep, chiefCopy) })
  useEffect(() => followLook(store), [store])
  // The account that was opened may have another colour, chosen on another device.
  useEffect(() => {
    let before = store.snapshot().account
    return store.subscribe(() => {
      const { account } = store.snapshot(), opened = before === 'loading' && account === 'ready'
      before = account
      // The copy is written after the store tells its listeners.
      if (opened) setTimeout(applyAccent)
    })
  }, [store])
  return <ChiefStoreContext.Provider value={store}>{children}</ChiefStoreContext.Provider>
}
/** Reports each time the app comes back to the front. */
export function onAppShown(listener: () => void) {
  const shown = AppState.addEventListener('change', state => { if (state === 'active') listener() })
  return () => shown.remove()
}
export { useChief }

const now = () => performance.now() / 1000
type BitProps = { look: Character; state?: BotState; size?: number; still?: boolean; shifts?: boolean; accessibilityLabel?: string; testID?: string; style?: StyleProp<ViewStyle> }
/** One bot. A new look morphs into place; `still` draws a resting pose, for lists and history. */
export function Bit({ look, state = 'idle', size = 36, still = false, shifts = false, accessibilityLabel, testID, style }: BitProps) {
  const reduced = useReducedMotion(), resting = still || reduced
  const [, draw] = useState(0)
  const actor = useRef<Actor>(undefined)
  if (!actor.current) { actor.current = new Actor(look, state, shifts); actor.current.begin(now()) }
  const t = now()
  actor.current.bot = look; actor.current.shifts = shifts; actor.current.set(state, t)
  useEffect(() => {
    if (resting) return
    let last = 0, frame = requestAnimationFrame(function tick() {
      const at = now()
      if (at - last >= FRAME) { last = at; draw(at) }
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [resting])
  const { layers, bit, body } = actor.current.frame(t, { compact: size <= 30, still: resting })
  const paint = (value = 'none') => value === 'bit' ? tipColour(bit, body, dark) : value
  return <View accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel} accessibilityRole={accessibilityLabel ? 'image' : undefined} testID={testID} style={[{ width: size, height: size }, style]}>
    <Svg width={size} height={size} viewBox={VIEW} style={{ overflow: 'visible' }}>
      {layers.map((layer, i) => <Path key={i} d={layer.d || 'M0 0'} transform={layer.transform} fill={paint(layer.fill)} stroke={paint(layer.stroke)} strokeWidth={layer.width ?? 0} strokeLinecap="round" opacity={layer.d ? layer.opacity ?? 1 : 0} />)}
    </Svg>
  </View>
}

/** The main bot, as the user set it up. It rests unless it is given something to do.
 *  Only where `shifts` is given, in the main chat, may it take other shapes, if the user allows it. */
export function ChiefBit({ state, still, shifts = false, ...props }: Omit<BitProps, 'look'>) {
  const chief = useChief()
  return <Bit {...props} look={chief.look} shifts={shifts && chief.shifts} state={state} still={still ?? !state} />
}
type Choose = { look: Character; onChange: (look: Character) => void; centered?: boolean }
const middle = { justifyContent: 'center' } as const
export function Swatches({ look, onChange, centered }: Choose) {
  const { t } = useLocale()
  return <View style={[styles.colours, centered && middle]}>
    {colourIds.map(colour => <Pressable key={colour} accessibilityRole="button" accessibilityLabel={t(colourNames[colour])} accessibilityState={{ selected: look.colour === colour }} onPress={() => onChange({ ...look, colour })}
      style={[styles.ring, look.colour === colour && { borderColor: ink }]}><View style={[styles.swatch, { backgroundColor: COLOURS[colour][0] }]} /></Pressable>)}
  </View>
}
/** The colour of the owner's own messages, links and marks. The sample changes at once, and the app when it starts again. */
export function AccentChoice() {
  const { t, language } = useLocale(), { accent, accentStrength, save } = useChief(), title = accentText(language, 'title'), slider = strengthSlider(language)
  const [moving, setMoving] = useState<string>(), { bubble, words } = ownBubble(accent, moving === undefined ? accentStrength : Number(moving))
  const swatch = (id: Accent, name: string, colour: string) => <Pressable key={id} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked: accent === id }} onPress={() => save({ accent: id })}
    style={[styles.ring, accent === id && { borderColor: ink }]}><View style={[styles.swatch, { backgroundColor: colour }]} /></Pressable>
  return <View style={{ gap: 10 }}><Text style={s.caption}>{title}</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel={title} style={styles.colours}>
      {swatch('', accentText(language, 'standard'), standard)}
      {colourIds.map(id => swatch(id, t(colourNames[id]), COLOURS[id][0]))}
    </View>
    <EffortSlider label={slider.label} options={slider.options} value={strengthStop(accentStrength)} onMove={setMoving} onChange={value => save({ accentStrength: Number(value) })} />
    <View style={[styles.sample, { backgroundColor: bubble }]}><Text style={[s.body, { color: words }]}>{accentText(language, 'sample')}</Text></View>
    <Hint>{accentText(language, 'covers')}</Hint>
  </View>
}
export function Shapes({ look, onChange, centered, bodies = bodyIds }: Choose & { bodies?: typeof bodyIds }) {
  const { t } = useLocale()
  return <View style={[styles.shapes, centered && middle]}>
    {bodies.map(body => <Pressable key={body} accessibilityRole="button" accessibilityLabel={t(bodyNames[body])} accessibilityState={{ selected: look.body === body }} onPress={() => onChange({ ...look, body })}
      style={[styles.shape, look.body === body && { borderColor: ink }]}><Bit look={{ ...look, body }} size={46} still /></Pressable>)}
  </View>
}
function Chips<Id extends string>({ ids, names, value, onChange, centered }: { ids: readonly Id[]; names: Record<Id, string>; value: Id; onChange: (id: Id) => void; centered?: boolean }) {
  const { t } = useLocale()
  return <View style={[styles.states, centered && middle]}>{ids.map(id => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: value === id }} onPress={() => onChange(id)}
    style={[styles.state, value === id && { borderColor: ink }]}><Text style={{ fontSize: 13, color: value === id ? ink : muted }}>{t(names[id])}</Text></Pressable>)}</View>
}

/** Everything about a look, for any bot. `initial` is the look that Reset returns to. */
export function LookPicker({ look, initial, onChange, onMove }: { look: Character; initial: Character; onChange: (look: Character | undefined) => void; onMove?: () => void }) {
  const { t } = useLocale()
  return <View style={{ gap: 10 }}>
    <View style={styles.heading}><Pressable accessibilityRole="button" style={styles.state} onPress={() => onChange(surprise(look))}><Text style={{ color: ink, fontSize: 13 }}>{t('Surprise me')}</Text></Pressable>
      {encode(look) !== encode(initial) && <Pressable accessibilityRole="button" hitSlop={10} onPress={() => onChange(undefined)}><Text style={styles.reset}>{t('Reset to default')}</Text></Pressable>}</View>
    <Text style={styles.label}>{t('Color')}</Text><Swatches look={look} onChange={onChange} />
    <Text style={styles.label}>{t('Shape')}</Text><Shapes look={look} onChange={onChange} />
    <Text style={styles.label}>{t('Antenna')}</Text><Chips ids={tipIds} names={tipNames} value={look.bit} onChange={bit => onChange({ ...look, bit })} />
    <Text style={styles.label}>{t('Signature move')}</Text><Chips ids={verbIds} names={verbNames} value={look.verb} onChange={verb => { onChange({ ...look, verb }); onMove?.() }} />
  </View>
}

function NameField() {
  const { t } = useLocale()
  const { name, save } = useChief()
  const [draft, setDraft] = useState<string>(), typed = useRef<string>(undefined)
  typed.current = draft
  useEffect(() => () => { if (typed.current !== undefined) save({ name: typed.current }) }, [save])
  return <View style={{ gap: 10 }}><Text style={styles.label}>{t('Name')}</Text>
    <TextInput accessibilityLabel={t('Name')} value={draft ?? name} placeholder="Kami" placeholderTextColor={muted} maxLength={40} autoCapitalize="words" autoCorrect={false} returnKeyType="done"
      onChangeText={setDraft} onBlur={() => { if (typed.current !== undefined) save({ name: typed.current }); setDraft(undefined) }} style={styles.name} /></View>
}

/** The studio for the main bot. The stage stays in view above the choices. */
export function DesignKami({ onIntroduction }: { onIntroduction: () => void }) {
  const { t } = useLocale()
  const { look, shifts, called, save } = useChief()
  const [state, setState] = useState<BotState>('idle')
  return <View style={{ flexShrink: 1 }}>
    <View style={[styles.stage, { backgroundColor: COLOURS[look.colour][0] + '24' }]}>
      <Bit look={look} state={state} shifts={shifts && state === 'working'} size={150} />
      <Chips ids={STATES} names={stateNames} value={state} onChange={setState} centered />
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 18, paddingTop: 20, paddingBottom: 32 }}>
      <Text style={styles.hint}>{t('The main bot. It runs your chats and gets your work done.')} {t('Its name and look are the same on all your devices.')}</Text>
      <NameField />
      <LookPicker look={look} initial={CHIEF} onMove={() => setState('working')} onChange={next => save({ look: next ?? CHIEF })} />
      <View style={styles.heading}><Text style={{ color: ink, fontSize: 15, flex: 1 }}>{t('Morph into other shapes while working')}</Text>
        <Switch accessibilityLabel={t('Morph into other shapes while working')} value={shifts} onValueChange={next => save({ shifts: next })} /></View>
      <Pressable accessibilityRole="button" hitSlop={10} onPress={onIntroduction}><Text style={styles.reset}>{t('Meet {name} again', { name: called })}</Text></Pressable>
    </ScrollView>
  </View>
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28, gap: 12 },
  label: { fontSize: 13, color: muted },
  reset: { fontSize: 13, color: ink, textDecorationLine: 'underline' },
  name: { minHeight: 46, paddingHorizontal: 14, ...fieldLook, borderRadius: 12, color: ink, fontSize: 16 },
  hint: { color: muted, fontSize: 13, lineHeight: 20 },
  stage: { alignItems: 'center', padding: 14, borderRadius: 24, gap: 12 },
  states: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  state: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 10, borderWidth: 1, borderColor: line, backgroundColor: '#fff' },
  colours: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sample: { alignSelf: 'flex-end', maxWidth: '83%', borderRadius: 20, paddingHorizontal: 15, paddingVertical: 10 },
  ring: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 34, height: 34, borderRadius: 17 },
  shapes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shape: { width: 60, height: 60, borderRadius: 14, borderWidth: 2, borderColor: 'transparent', backgroundColor: '#f6f6f8', alignItems: 'center', justifyContent: 'center' },
})
