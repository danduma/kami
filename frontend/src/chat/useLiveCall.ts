import { useEffect, useRef, useState } from 'react'
import { LiveCall, type LiveState, type Peer } from './liveCall'
import { spokenText } from './plainText'

/** A reply can still grow for a moment after the chat stops being busy. */
const settle = 400

/** Puts what is said on a call into the open chat, and has the answers read aloud. */
export function useLiveCall({ request, open, name, language, reply, busy, send, unsent, unspoken }: {
  request: <T>(path: string, options?: RequestInit) => Promise<T>; open: (lost: () => void) => Promise<Peer>
  name: string; language: string; reply?: { id: string; text: string }; busy: boolean; send: (text: string) => Promise<boolean>
  /** What to say when a message could not be sent, and for an answer with nothing to read aloud. */
  unsent: string; unspoken: string
}) {
  const [state, setState] = useState<LiveState>({ phase: 'connecting', muted: false, working: false })
  const call = useRef<LiveCall | undefined>(undefined), current = useRef({ send, unsent }), answered = useRef(reply?.id)
  current.current = { send, unsent }
  function start() {
    call.current?.hangUp()
    const next: LiveCall = new LiveCall(request, state => { if (call.current === next) setState(state) }, text => {
      void current.current.send(text).then(accepted => { if (!accepted) void next.speak(current.current.unsent) })
    })
    call.current = next
    setState({ phase: 'connecting', muted: false, working: false })
    void next.start({ name, language, last: reply ? spokenText(reply.text) : '' }, open)
  }
  useEffect(() => { start(); return () => { const last = call.current; call.current = undefined; last?.hangUp() } }, [])
  useEffect(() => {
    if (busy || !reply || reply.id === answered.current || state.phase !== 'live') return
    const timer = setTimeout(() => { answered.current = reply.id; void call.current?.speak(spokenText(reply.text) || unspoken) }, settle)
    return () => clearTimeout(timer)
  }, [busy, reply?.id, reply?.text, state.phase])
  return { state, start, mute: (muted: boolean) => call.current?.mute(muted) }
}

export const liveLabel = (state: LiveState) => state.phase === 'connecting' ? 'Connecting…' : state.phase === 'ended' ? 'Call ended' : state.working ? 'Thinking…'
  : state.caption?.role === 'assistant' && !state.caption.final ? 'Speaking…' : state.muted ? 'Microphone off' : 'Listening…'
export const livePose = (state: LiveState) => state.phase === 'ended' ? 'idle' : state.phase === 'connecting' || state.working ? 'thinking'
  : state.caption?.role === 'assistant' && !state.caption.final ? 'working' : 'waiting'
