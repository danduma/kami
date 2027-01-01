import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { request } from '../api/controller'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import type { Answer } from './answerSpeech'
import { openPeer } from './peer'
import { liveCaption } from './liveCall'
import { liveLabel, livePose, useLiveCall } from './useLiveCall'
import { hush, say, spokenText, useListening, voiceDenied } from './voice'
import { useShownLine } from './voiceLine'
import { callsLive, speechPath, type SpeechSettings } from './voiceStream'
import { VoiceAway } from './VoiceStrip'

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking'
const labels = { idle: 'Tap to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' } as const
const poses = { idle: 'idle', listening: 'waiting', thinking: 'thinking', speaking: 'working' } as const

type Call = {
  userId?: string; chat: string; /** What Kami says in the chat. */ answers: Answer[]; busy: boolean
  /** A question in the chat that only a tap can answer. */ question?: string
  send: (text: string) => Promise<boolean>; close: () => void
}

/** A spoken conversation in the open chat: live with ChatGPT's voice, or else in turns. The message box shows it, and the chat stays
 *  as it is. While another page is open it is in a corner there. */
export function VoiceCall({ away, onOpen, ...call }: Call & { away: boolean; onOpen: () => void }) {
  const [way, setWay] = useState<'live' | 'turns'>(), [notice, setNotice] = useState('')
  useEffect(() => {
    const life = new AbortController()
    void request<SpeechSettings>(speechPath + '/settings', { signal: life.signal }, call.userId).then(settings => setWay(callsLive(settings) && typeof RTCPeerConnection !== 'undefined' ? 'live' : 'turns'), () => { if (!life.signal.aborted) setWay('turns') })
    return () => life.abort()
  }, [])
  return <>
    {way === 'live' ? <Live {...call} fallBack={problem => { setNotice(problem); setWay('turns') }} />
      : way === 'turns' ? <Turns {...call} notice={notice} /> : <Connecting {...call} />}
    {away && createPortal(<VoiceAway chat={call.chat} onOpen={onOpen} />, document.body)}
  </>
}

function Connecting({ chat, close }: Call) {
  useShownLine({ chat, label: 'Connecting…', pose: 'thinking', mic: 'wait', press: () => {}, end: close })
  return null
}

function Live({ userId, chat, answers, busy, question, send, close, fallBack }: Call & { fallBack: (problem: string) => void }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const denied = useRef(false)
  const { state, start, mute } = useLiveCall({
    request: (path, options) => request(path, options, userId), name: called, language, answers, busy, question, send,
    open: lost => openPeer(lost).catch(error => { denied.current = error instanceof DOMException && error.name === 'NotAllowedError'; throw error }),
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
  return null
}

/** Listen, send, read the answer, repeat. */
function Turns({ userId, chat, answers, busy, question, send, close, notice }: Call & { notice: string }) {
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
  }, { userId, hints: [called] })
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
