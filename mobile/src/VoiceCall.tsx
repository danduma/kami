import { useEffect, useRef, useState } from 'react'
import { requireOptionalNativeModule } from 'expo-modules-core'
import type { Controller } from './api'
import { useChief } from './Bit'
import { useLocale } from './locale'
import { MicrophoneDenied, usePeer } from './VoicePeer'
import type { Answer } from '../../frontend/src/chat/answerSpeech'
import { liveCaption } from '../../frontend/src/chat/liveCall'
import { liveLabel, livePose, useLiveCall } from '../../frontend/src/chat/useLiveCall'
import { useShownLine } from '../../frontend/src/chat/voiceLine'
import { callsLive, speechPath, type SpeechSettings } from '../../frontend/src/chat/voiceStream'
import { hush, say, spokenText, useListening, voiceDenied } from './voice'

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking'
const labels = { idle: 'Tap to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' } as const
const poses = { idle: 'idle', listening: 'waiting', thinking: 'thinking', speaking: 'working' } as const

type Call = {
  api: Controller; chat: string; /** What Kami says in the chat. */ answers: Answer[]; busy: boolean
  /** A question in the chat that only a tap can answer. */ question?: string
  send: (text: string) => Promise<boolean>; close: () => void
}

// It comes with Expo itself.
const screen = requireOptionalNativeModule<{ activate: (tag: string) => Promise<void>; deactivate: (tag: string) => Promise<void> }>('ExpoKeepAwake')

/** A spoken conversation in the open chat: live with ChatGPT's voice, or else in turns. The message box shows it, and the chat stays
 *  as it is. */
export function VoiceCall(call: Call) {
  const [way, setWay] = useState<'live' | 'turns'>(), [notice, setNotice] = useState('')
  useEffect(() => {
    const life = new AbortController()
    void call.api.request<SpeechSettings>(speechPath + '/settings', { signal: life.signal }).then(settings => setWay(callsLive(settings) ? 'live' : 'turns'), () => { if (!life.signal.aborted) setWay('turns') })
    // The phone would lock itself while two people only talk.
    void screen?.activate('kami-call').catch(() => {})
    return () => { life.abort(); void screen?.deactivate('kami-call').catch(() => {}) }
  }, [])
  return way === 'live' ? <Live {...call} fallBack={problem => { setNotice(problem); setWay('turns') }} />
    : way === 'turns' ? <Turns {...call} notice={notice} /> : <Connecting {...call} />
}

function Connecting({ chat, close }: Call) {
  useShownLine({ chat, label: 'Connecting…', pose: 'thinking', mic: 'wait', press: () => {}, end: close })
  return null
}

function Live({ api, chat, answers, busy, question, send, close, fallBack }: Call & { fallBack: (problem: string) => void }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const { open, view } = usePeer()
  const denied = useRef(false)
  const { state, start, mute } = useLiveCall({
    // The Host answers after up to twenty seconds without news, and needs time to call ChatGPT.
    request: (path, options) => api.request(path, options, 45000), name: called, language, answers, busy, question, send,
    open: lost => open(lost).catch(error => { denied.current = error instanceof MicrophoneDenied; throw error }),
    words: {
      unsent: t('That did not get through. Please look at the chat.'), unspoken: t('Done. The answer is in the chat.'),
      rest: t('The rest is in the chat.'), question: t('Please look at the chat. I need your answer there.'),
    },
  })
  useEffect(() => { if (state.neverUp && state.problem && !denied.current) fallBack(state.problem) }, [state])
  const over = state.phase === 'ended', problem = denied.current ? voiceDenied : state.problem
  useEffect(() => {
    if (!over || problem) return
    const timer = setTimeout(close, 2000)
    return () => clearTimeout(timer)
  }, [over, problem])
  useShownLine({
    chat, label: liveLabel(state), pose: livePose(state), caption: problem ? t(problem) : liveCaption(state), problem: Boolean(problem),
    mic: over ? 'talk' : state.phase === 'connecting' ? 'wait' : state.muted ? 'muted' : 'on',
    press: () => { if (over) { denied.current = false; start() } else mute(!state.muted) }, end: close,
  })
  return view
}

/** Listen, send, read the answer, repeat. */
function Turns({ api, chat, answers, busy, question, send, close, notice }: Call & { notice: string }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const reply = answers.at(-1)
  const [phase, setPhase] = useState<Phase>('idle'), [caption, setCaption] = useState(''), [problem, setProblem] = useState(notice)
  const heard = useRef(''), answered = useRef(reply?.key), sent = useRef(false), started = useRef(false), open = useRef(true)
  const listen = useListening(language, {
    onText: text => { heard.current = text; setCaption(text) },
    onProblem: message => { heard.current = ''; setProblem(message); setPhase('idle') },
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
    sent.current = false
    if (!reply || reply.key === answered.current) { setPhase('idle'); return }
    answered.current = reply.key
    const text = spokenText(reply.text)
    setCaption(''); setPhase('speaking')
    say(text, language, () => { if (open.current) talk() })
  }, [busy, reply?.key])
  useEffect(() => { if (question && sent.current) say(t('Please look at the chat. I need your answer there.'), language, () => {}) }, [question])
  useShownLine({
    chat, label: listen.working ? 'Transcribing…' : labels[phase], pose: listen.working ? 'thinking' : poses[phase],
    caption: problem ? t(problem) : caption, problem: Boolean(problem), levels: listen.levels,
    mic: phase === 'listening' && !listen.working ? 'listening' : phase === 'thinking' || listen.working ? 'wait' : 'talk',
    press: () => { if (phase === 'listening') listen.stop(); else talk() }, end: close,
  })
  return null
}
