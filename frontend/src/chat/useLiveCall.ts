import { useEffect, useRef, useState } from 'react'
import type { Answer } from './answerSpeech'
import { LiveCall, type LiveState, type Peer } from './liveCall'
import { spokenText } from './plainText'

/** An answer can still grow for a moment after the chat stops being busy. */
const settle = 400
const connecting: LiveState = { phase: 'connecting', muted: false, working: false }

/** Puts what is said on a call into the open chat, and has the answers read aloud while they are written. */
export function useLiveCall({ request, open, name, language, answers, busy, question, send, words }: {
  request: <T>(path: string, options?: RequestInit) => Promise<T>; open: (lost: () => void) => Promise<Peer>
  name: string; language: string; answers: Answer[]; busy: boolean; send: (text: string) => Promise<boolean>
  /** A question that only a tap can answer. */ question?: string
  words: {
    /** When a message could not be sent. */ unsent: string; /** For an answer with nothing to read aloud. */ unspoken: string
    /** Where a long answer is cut. */ rest: string; /** When a question waits in the chat. */ question: string
  }
}) {
  const [state, setState] = useState(connecting)
  const call = useRef<LiveCall | undefined>(undefined), current = useRef({ send, words }), sending = useRef(Promise.resolve())
  current.current = { send, words }
  function start() {
    call.current?.hangUp()
    const next: LiveCall = new LiveCall(request, state => { if (call.current === next) setState(state) }, text => {
      // One after the other: the chat takes no message while another is on its way.
      sending.current = sending.current.then(async () => { if (!await current.current.send(text)) await next.speak(current.current.words.unsent) })
    }, () => current.current.words.rest)
    call.current = next
    setState(connecting)
    next.begin(answers)
    void next.start({ name, language, last: spokenText(answers.at(-1)?.text ?? '') }, open)
  }
  useEffect(() => { start(); return () => { const last = call.current; call.current = undefined; last?.hangUp() } }, [])
  useEffect(() => { call.current?.answers(answers) }, [answers, state.phase])
  // The chat becomes busy only after the request, and what it did before then is no answer to it.
  const began = useRef(false)
  useEffect(() => {
    if (!state.working) { began.current = false; return }
    if (busy) { began.current = true; return }
    if (!began.current) return
    const timer = setTimeout(() => call.current?.finished(current.current.words.unspoken), settle)
    return () => clearTimeout(timer)
  }, [busy, state.working, answers])
  useEffect(() => { if (question && state.phase === 'live') void call.current?.speak(current.current.words.question) }, [question])
  return { state, start, mute: (muted: boolean) => call.current?.mute(muted) }
}

const speaks = (state: LiveState) => state.caption?.role === 'assistant' && !state.caption.final
export const liveLabel = (state: LiveState) => state.phase === 'connecting' ? 'Connecting…' : state.phase === 'ended' ? 'Call ended' : speaks(state) ? 'Speaking…'
  : state.working ? 'Thinking…' : state.muted ? 'Microphone off' : 'Listening…'
export const livePose = (state: LiveState) => state.phase === 'ended' ? 'idle' : state.phase === 'live' && speaks(state) ? 'working'
  : state.phase === 'connecting' || state.working ? 'thinking' : 'waiting'
