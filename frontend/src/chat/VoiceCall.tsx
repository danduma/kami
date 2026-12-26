import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, PhoneOff } from 'lucide-react'
import { request } from '../api/controller'
import { HarnessAvatar } from '../HarnessAvatar'
import { useChief } from '../bots/chief'
import { useLocale } from '../locale'
import { openPeer } from './peer'
import { liveLabel, livePose, useLiveCall } from './useLiveCall'
import { hush, say, spokenText, useListening, voiceDenied } from './voice'
import { callsLive, speechPath, type SpeechSettings } from './voiceStream'
import { Waveform } from './Waveform'

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking'
const labels = { idle: 'Tap to talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…' } as const

const poses = { idle: 'idle', listening: 'waiting', thinking: 'thinking', speaking: 'working' } as const

type Call = { reply?: { id: string; text: string }; busy: boolean; send: (text: string) => Promise<boolean>; close: () => void }

/** A spoken conversation in the open chat: live with ChatGPT's voice, or else in turns. */
export function VoiceCall(props: Call & { userId?: string }) {
  const { t } = useLocale()
  const { called } = useChief()
  const dialog = useRef<HTMLDialogElement>(null)
  const [way, setWay] = useState<'live' | 'turns'>(), [notice, setNotice] = useState('')
  useEffect(() => {
    dialog.current?.showModal()
    const life = new AbortController()
    void request<SpeechSettings>(speechPath + '/settings', { signal: life.signal }, props.userId).then(settings => setWay(callsLive(settings) && typeof RTCPeerConnection !== 'undefined' ? 'live' : 'turns'), () => { if (!life.signal.aborted) setWay('turns') })
    return () => life.abort()
  }, [])
  const end = () => dialog.current?.close()
  return <dialog ref={dialog} className="voice-call" aria-label={t('Talk to {name}', { name: called })} onClose={props.close}>
    {way === 'live' ? <Live {...props} close={end} fallBack={problem => { setNotice(problem); setWay('turns') }} />
      : way === 'turns' ? <Turns {...props} close={end} notice={notice} />
      : <><HarnessAvatar className="voice-avatar" size={200} state="thinking" /><p className="voice-status" role="status">{t('Connecting…')}</p><p className="voice-caption" />
        <div className="voice-buttons"><button type="button" className="end" aria-label={t('End call')} onClick={end}><PhoneOff size={25} /></button></div></>}
  </dialog>
}

function Live({ userId, reply, busy, send, close, fallBack }: Call & { userId?: string; fallBack: (problem: string) => void }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const denied = useRef(false)
  const { state, start, mute } = useLiveCall({
    request: (path, options) => request(path, options, userId), name: called, language, reply, busy, send,
    open: lost => openPeer(lost).catch(error => { denied.current = error instanceof DOMException && error.name === 'NotAllowedError'; throw error }),
    unsent: t('That did not get through. Please look at the chat.'), unspoken: t('Done. The answer is in the chat.'),
  })
  useEffect(() => { if (state.neverUp && state.problem && !denied.current) fallBack(state.problem) }, [state])
  const over = state.phase === 'ended'
  return <>
    <HarnessAvatar className="voice-avatar" size={200} state={livePose(state)} />
    <p className="voice-status" role="status">{t(liveLabel(state))}</p>
    <p className="voice-caption">{denied.current ? t(voiceDenied) : state.problem ? t(state.problem) : state.caption?.text}</p>
    <div className="voice-buttons">
      {over ? <button type="button" aria-label={t('Tap to talk')} onClick={() => { denied.current = false; start() }}><Mic size={26} /></button>
        : <button type="button" className={state.phase === 'live' && !state.muted ? 'live' : ''} disabled={state.phase !== 'live'} aria-pressed={state.muted} aria-label={t('Mute microphone')} title={t('Mute microphone')} onClick={() => mute(!state.muted)}>{state.muted ? <MicOff size={26} /> : <Mic size={26} />}</button>}
      <button type="button" className="end" aria-label={t('End call')} onClick={close}><PhoneOff size={25} /></button>
    </div>
  </>
}

/** Listen, send, read the answer, repeat. */
function Turns({ userId, reply, busy, send, close, notice }: Call & { userId?: string; notice: string }) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const [phase, setPhase] = useState<Phase>('idle'), [caption, setCaption] = useState(notice && t(notice))
  const heard = useRef(''), answered = useRef(reply?.id), sent = useRef(false), started = useRef(false), open = useRef(true)
  const listen = useListening(language, {
    onText: text => { heard.current = text; setCaption(text) },
    onProblem: message => { heard.current = ''; setCaption(t(message)); setPhase('idle') },
    onEnd: () => {
      const text = heard.current.trim()
      heard.current = ''
      if (!text || !open.current) { setPhase('idle'); return }
      setPhase('thinking'); sent.current = true; started.current = false
      void send(text).then(accepted => { if (!accepted && open.current) { sent.current = false; setPhase('idle') } })
    },
  }, { userId, hints: [called] })
  function talk() { hush(); setCaption(''); heard.current = ''; setPhase('listening'); listen.start() }
  useEffect(() => { open.current = true; if (!notice) talk(); return () => { open.current = false; hush() } }, [])
  useEffect(() => {
    if (!sent.current) return
    if (busy) { started.current = true; return }
    if (!started.current) return
    sent.current = false
    if (!reply || reply.id === answered.current) { setPhase('idle'); return }
    answered.current = reply.id
    const text = spokenText(reply.text)
    setCaption(text); setPhase('speaking')
    say(text, language, () => { if (open.current) talk() })
  }, [busy, reply?.id])
  const label = listen.working ? 'Transcribing…' : labels[phase]
  return <>
    <HarnessAvatar className="voice-avatar" size={200} state={listen.working ? 'thinking' : poses[phase]} />
    <p className="voice-status" role="status">{t(label)}</p>
    {listen.levels && <Waveform levels={listen.levels} still={listen.working} />}
    <p className="voice-caption">{caption}</p>
    <div className="voice-buttons">
      <button type="button" className={phase === 'listening' ? 'live' : ''} disabled={phase === 'thinking' || listen.working} aria-label={t(phase === 'listening' ? 'Listening…' : 'Tap to talk')} onClick={() => phase === 'listening' ? listen.stop() : talk()}><Mic size={26} /></button>
      <button type="button" className="end" aria-label={t('End call')} onClick={close}><PhoneOff size={25} /></button>
    </div>
  </>
}
