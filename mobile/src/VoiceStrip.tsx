import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Mic, MicOff, X } from 'lucide-react-native'
import { micLabels, useVoiceLine, type VoiceLine } from '../../frontend/src/chat/voiceLine'
import { ChiefBit, useChief } from './Bit'
import { Waveform } from './DictationBar'
import { useLocale } from './locale'
import { Appear, Arrivals, LiveContext } from './motion'
import { edge, ink, muted, s } from './ui'

const always = () => true

function Controls({ line }: { line: VoiceLine }) {
  const { t } = useLocale(), on = line.mic === 'on' || line.mic === 'listening', wait = line.mic === 'wait'
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={t(line.problem && line.mic === 'talk' ? 'Try again' : micLabels[line.mic])} accessibilityState={{ selected: line.mic === 'muted', disabled: wait }} disabled={wait} onPress={line.press}
      style={({ pressed }) => [styles.button, on && styles.on, (pressed || wait) && s.pressed]}>{line.mic === 'muted' ? <MicOff size={20} color={ink} /> : <Mic size={20} color={on ? '#fff' : ink} />}</Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={t('End call')} onPress={line.end} style={({ pressed }) => [styles.button, styles.end, pressed && s.pressed]}><X size={20} color="#fff" /></Pressable>
  </>
}

/** The spoken conversation, as a part of the message box. The box opens for it and closes after it. */
export function VoiceStrip({ chat }: { chat: string }) {
  const { t } = useLocale(), line = useVoiceLine(chat)
  return <LiveContext value={always}><Arrivals items={line ? [{ key: 'voice', node: <View testID="voice-strip" style={styles.strip}>
    <ChiefBit state={line.pose} size={42} />
    <View style={{ flex: 1 }}>
      <Text accessibilityLiveRegion="polite" style={styles.status}>{t(line.label)}</Text>
      {/* The newest words stay in view. */}
      {!!line.caption && <View style={!line.problem && styles.caption}><Text style={[styles.words, line.problem && { color: '#a54343' }]}>{line.caption}</Text></View>}
    </View>
    {line.levels && <Waveform levels={line.levels} still={line.mic !== 'listening'} style={{ flex: 0, width: 64 }} />}
    <Controls line={line} />
  </View> }] : []} /></LiveContext>
}

/** The same while another page is open. A tap leads back to the chat. */
export function VoiceAway({ chat, bottom, onOpen }: { chat: string; bottom: number; onOpen: () => void }) {
  const { t } = useLocale(), { called } = useChief(), line = useVoiceLine(chat)
  return line && <View pointerEvents="box-none" style={[styles.place, { bottom }]}><Appear as="pop" style={styles.away}>
    <Pressable testID="voice-back" accessibilityRole="button" accessibilityLabel={t('Talk to {name}', { name: called })} onPress={onOpen} style={({ pressed }) => [styles.back, pressed && s.pressed]}><ChiefBit state={line.pose} size={38} /><Text style={styles.status}>{t(line.label)}</Text></Pressable>
    <Controls line={line} />
  </Appear></View>
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, paddingRight: 2, paddingTop: 4, paddingBottom: 6 },
  status: { color: muted, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  caption: { maxHeight: 66, overflow: 'hidden', justifyContent: 'flex-end' },
  words: { color: ink, fontSize: 15.5, lineHeight: 22 },
  button: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e9ebeb' },
  on: { backgroundColor: '#3e6a52' }, end: { backgroundColor: '#a54343' },
  place: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  away: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 6, paddingLeft: 10, borderRadius: 29, borderWidth: 1, borderColor: edge, backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: .14, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingRight: 6 },
})
