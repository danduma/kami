import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Mic, MicOff, PhoneOff } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { BotState } from '../../frontend/src/bots/bits'
import { ChiefBit, useChief } from './Bit'
import type { Controller } from './api'
import { useLocale } from './locale'
import { ink, muted, s } from './ui'
import { useBlockWorkspaceGestures } from './WorkspaceGestures'
import { MicrophoneDenied, usePeer } from './VoicePeer'
import { liveLabel, livePose, useLiveCall } from '../../frontend/src/chat/useLiveCall'
import { callsLive, speechPath, type SpeechSettings } from '../../frontend/src/chat/voiceStream'
import { Waveform } from './DictationBar'
import { hush, say, spokenText, useListening, voiceDenied } from './voice'

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking'
const labels = { idle: 'Tap to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' } as const
const poses: Record<Phase, BotState> = { idle: 'idle', listening: 'waiting', thinking: 'thinking', speaking: 'working' }

type Call = {
  api: Controller; /** In the main chat, where it takes other shapes. */ main: boolean; reply: { id: string; text: string } | undefined; busy: boolean; send: (text: string) => Promise<boolean>; close: () => void
}

/** A spoken conversation in the open chat: live with ChatGPT's voice, or else in turns. */
export function VoiceCall(props: Call) {
  const { t } = useLocale()
  const inset = useSafeAreaInsets()
  useBlockWorkspaceGestures()
  const [way, setWay] = useState<'live' | 'turns'>(), [notice, setNotice] = useState('')
  useEffect(() => {
    const life = new AbortController()
    void props.api.request<SpeechSettings>(speechPath + '/settings', { signal: life.signal }).then(settings => setWay(callsLive(settings) ? 'live' : 'turns'), () => { if (!life.signal.aborted) setWay('turns') })
    return () => life.abort()
  }, [])
  return <Modal visible animationType="fade" onRequestClose={props.close}>
    <View style={[styles.page, { paddingTop: inset.top + 40, paddingBottom: inset.bottom + 28 }]}>
      {way === 'live' ? <Live {...props} fallBack={problem => { setNotice(problem); setWay('turns') }} />
        : way === 'turns' ? <Turns {...props} notice={notice} />
        : <><View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator accessibilityLabel={t('Connecting…')} /></View><End close={props.close} /></>}
    </View>
  </Modal>
}

function End({ close }: { close: () => void }) {
  const { t } = useLocale()
  return <Pressable accessibilityRole="button" accessibilityLabel={t('End call')} onPress={close} style={({ pressed }) => [styles.button, { backgroundColor: '#a54343' }, pressed && s.pressed]}><PhoneOff size={28} color="#fff" /></Pressable>
}

function Live({ api, main, reply, busy, send, close, fallBack }: Call & { fallBack: (problem: string) => void }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const { open, view } = usePeer()
  const denied = useRef(false)
  const { state, start, mute } = useLiveCall({
    // The Host answers after up to twenty seconds without news, and needs time to call ChatGPT.
    request: (path, options) => api.request(path, options, 45000), name: called, language, reply, busy, send,
    open: lost => open(lost).catch(error => { denied.current = error instanceof MicrophoneDenied; throw error }),
    unsent: t('That did not get through. Please look at the chat.'), unspoken: t('Done. The answer is in the chat.'),
  })
  useEffect(() => { if (state.neverUp && state.problem && !denied.current) fallBack(state.problem) }, [state])
  const over = state.phase === 'ended', on = state.phase === 'live' && !state.muted
  return <>
    <ChiefBit state={livePose(state)} shifts={main} size={220} />
    <Text accessibilityLiveRegion="polite" style={styles.status}>{t(liveLabel(state))}</Text>
    <ScrollView style={{ flex: 1, alignSelf: 'stretch' }} contentContainerStyle={{ paddingHorizontal: 28 }}><Text style={styles.caption}>{denied.current ? t(voiceDenied) : state.problem ? t(state.problem) : state.caption?.text}</Text></ScrollView>
    {view}
    <View style={{ flexDirection: 'row', gap: 32 }}>
      {over ? <Pressable accessibilityRole="button" accessibilityLabel={t('Tap to talk')} onPress={() => { denied.current = false; start() }} style={({ pressed }) => [styles.button, pressed && s.pressed]}><Mic size={30} color={ink} /></Pressable>
        : <Pressable accessibilityRole="button" accessibilityLabel={t('Mute microphone')} accessibilityState={{ selected: state.muted }} disabled={state.phase !== 'live'} onPress={() => mute(!state.muted)} style={({ pressed }) => [styles.button, on && styles.live, (pressed || state.phase !== 'live') && s.pressed]}>{state.muted ? <MicOff size={30} color={ink} /> : <Mic size={30} color={on ? '#fff' : ink} />}</Pressable>}
      <End close={close} />
    </View>
  </>
}

/** Listen, send, read the answer, repeat. */
function Turns({ api, main, reply, busy, send, close, notice }: Call & { notice: string }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const [phase, setPhase] = useState<Phase>('idle'), [caption, setCaption] = useState(''), [problem, setProblem] = useState(notice)
  const heard = useRef(''), answered = useRef(reply?.id), sent = useRef(false), started = useRef(false), open = useRef(true)
  const listen = useListening(language, {
    onText: text => { heard.current = text; setCaption(text) },
    onProblem: message => { setProblem(message); setPhase('idle') },
    onEnd: () => {
      const text = heard.current.trim()
      heard.current = ''
      if (!text || !open.current) { setPhase('idle'); return }
      setPhase('thinking'); sent.current = true; started.current = false
      void send(text).then(accepted => { if (!accepted && open.current) { sent.current = false; setPhase('idle') } })
    },
  }, { api, hints: [called] })
  function talk() { hush(); setProblem(''); setCaption(''); heard.current = ''; setPhase('listening'); void listen.start() }
  useEffect(() => { open.current = true; if (!notice) talk(); return () => { open.current = false; hush() } }, [])
  useEffect(() => {
    if (!sent.current) return
    if (busy) { started.current = true; return }
    if (!started.current) return
    if (!reply || reply.id === answered.current) { sent.current = false; setPhase('idle'); return }
    sent.current = false; answered.current = reply.id
    const text = spokenText(reply.text)
    setCaption(text); setPhase('speaking')
    say(text, language, () => { if (open.current) talk() })
  }, [busy, reply])
  function press() { if (phase === 'listening') listen.stop(); else if (phase !== 'thinking') talk() }
  const waiting = phase === 'thinking' || listen.working
  return <>
    <ChiefBit state={listen.working ? 'thinking' : poses[phase]} shifts={main} size={220} />
    <Text accessibilityLiveRegion="polite" style={styles.status}>{t(listen.working ? 'Transcribing…' : labels[phase])}</Text>
    {listen.levels && <Waveform levels={listen.levels} still={listen.working} style={{ flex: 0, width: 260, height: 48 }} />}
    <ScrollView style={{ flex: 1, alignSelf: 'stretch' }} contentContainerStyle={{ paddingHorizontal: 28 }}><Text style={styles.caption}>{problem ? t(problem) : caption}</Text></ScrollView>
    <View style={{ flexDirection: 'row', gap: 32 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t(phase === 'listening' ? 'Listening…' : 'Tap to talk')} disabled={waiting} onPress={press} style={({ pressed }) => [styles.button, phase === 'listening' && styles.live, (pressed || waiting) && s.pressed]}><Mic size={30} color={phase === 'listening' ? '#fff' : ink} /></Pressable>
      <End close={close} />
    </View>
  </>
}
const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', gap: 20, backgroundColor: '#fff' },
  status: { color: muted, fontSize: 17, fontWeight: '600' },
  caption: { color: ink, fontSize: 21, lineHeight: 31, textAlign: 'center' },
  button: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e9ebeb' },
  live: { backgroundColor: '#3e6a52' },
})
