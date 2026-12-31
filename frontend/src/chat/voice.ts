import { platform } from '../platform'
import { request } from '../api/controller'
import { useEffect, useRef, useState } from 'react'
import { captureVoice } from './voiceCapture'
import { VoiceLevels } from './voiceLevels'
import { DictationStream, joinSpeech, pieceSeconds, sendSpeech, sourceFor, speechPath, speechProblem, voiceProblem, voiceSetup, type Recogniser, type SpeechSettings, type SpeechSource } from './voiceStream'
import { settingsNow, soundOf, transcriber, windowRecordings, type Recording, type SettingsMemory } from './recording'
import { noStream, type Connection } from './whenBack'
export { spokenText } from './plainText'

type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null
}
const Engine = typeof window === 'undefined' ? undefined
  : (window as unknown as Record<string, (new () => Recognition) | undefined>).SpeechRecognition ?? (window as unknown as Record<string, (new () => Recognition) | undefined>).webkitSpeechRecognition
export const voiceAvailable = typeof window !== 'undefined' && window.isSecureContext && (Boolean(Engine) || Boolean(navigator.mediaDevices?.getUserMedia))
// Chrome on Android has the recogniser of the phone, which is not good enough. Electron has only the name of one.
const recogniser: Recogniser = !Engine || platform.desktop ? 'none' : /Android/.test(navigator.userAgent) ? 'poor' : 'good'
export const voiceDenied = 'Allow microphone access to talk to Kami.'
type Listener = { onText: (text: string) => void; /** `send` when the words go out by themselves. */ onEnd: (send: boolean) => void; onProblem: (message: string) => void; /** A kept recording goes on. */ onResume?: () => void }

const recordings = windowRecordings()
const memoryOf = (userId = ''): SettingsMemory => {
  const key = platform.storage + '-speech/' + userId
  return {
    read() { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as SpeechSettings ?? undefined } catch { return undefined } },
    write({ source, localUrl, hasApiKey, chatgpt, models }) { try { localStorage.setItem(key, JSON.stringify({ source, localUrl, hasApiKey, chatgpt, models })) } catch { /* Then it is asked each time. */ } },
  }
}

/** With `keep`, what was said to a chat is never lost: it waits there until the server has it, or the owner throws it away. */
export function useListening(language: string, listener: Listener, options?: { userId?: string; hints?: string[]; keep?: { chat: string; connection?: Connection } }) {
  const [listening, setListening] = useState(false)
  // The recording is over, or shows no text before it is.
  const [working, setWorking] = useState(false), [silent, setSilent] = useState(false)
  // The recording waits for the server, or it could not become text and can be sent again.
  const [waiting, setWaiting] = useState(false), [failed, setFailed] = useState(false), [sends, setSends] = useState(false)
  // Of the recording that goes to the Host. The recogniser of the device keeps its sound to itself.
  const [levels, setLevels] = useState<VoiceLevels>()
  const active = useRef<{ stop(send: boolean): void; cancel(): void; leave?(): void } | undefined>(undefined)
  const current = useRef(listener), attempt = useRef(0)
  current.current = listener
  const { chat, connection = noStream } = options?.keep ?? {}
  function rest() { active.current = undefined; setListening(false); setWorking(false); setSilent(false); setWaiting(false); setFailed(false); setSends(false); setLevels(undefined) }
  function cancel() { attempt.current++; const old = active.current; rest(); old?.cancel() }
  const ask = (signal: AbortSignal) => request<SpeechSettings>(speechPath + '/settings', { signal }, options?.userId)

  /** What becomes of a recording for the Host. `capture` is missing for one that is over. */
  function transcribe(own: number, life: AbortController, source: SpeechSource | undefined) {
    const alive = () => attempt.current === own
    const post = (source: SpeechSource, chunk: ArrayBuffer, signal: AbortSignal) => fetch(speechPath + '/transcribe?' + new URLSearchParams({ source, language, hints: (options?.hints ?? []).join('\n') }), {
      method: 'POST', body: chunk, signal,
      headers: { 'Content-Type': 'audio/wav', ...(options?.userId && { 'X-User-ID': options.userId }), 'X-Kami-Controller-Origin': platform.origin() },
    })
    const stream = new DictationStream(chat === undefined ? (chunk, emit) => sendSpeech(chunk, signal => post(source!, chunk, signal), emit, life.signal)
      : transcriber({ source, recogniser, ask, post, life: life.signal, connection, onWaiting: waits => { if (alive()) setWaiting(waits) } }), text => { if (alive()) current.current.onText(text) })
    let over = false, busy = false, send = false
    const keep = () => { if (chat !== undefined && stream.left.length) recordings.write(chat, { chunks: stream.left, send }) }
    const settle = (work: Promise<void>) => {
      busy = true; setWorking(true); setFailed(false)
      void work.then(() => { if (!alive()) return; if (chat !== undefined) recordings.remove(chat); rest(); current.current.onEnd(send) }, error => {
        if (!alive()) return
        busy = false
        if (chat === undefined) cancel()
        else { setWorking(false); setFailed(true) }
        current.current.onProblem(speechProblem(error))
      })
    }
    return { stream, begin(capture?: { stop(): void; cancel(): void }) {
      active.current = {
        cancel: () => { life.abort(); stream.cancel(); capture?.cancel(); if (chat !== undefined) recordings.remove(chat) },
        leave: () => { if (!over) capture?.stop(); keep(); life.abort(); stream.cancel() },
        stop: more => {
          if (more) { send = true; setSends(true) }
          if (!over) { over = true; setListening(false); capture?.stop(); settle(stream.stop()) }
          else if (!busy) settle(stream.again())
          keep()
        },
      }
    } }
  }

  async function start() {
    if (active.current) return
    const own = ++attempt.current, life = new AbortController()
    const alive = () => attempt.current === own
    active.current = { stop: () => { cancel(); current.current.onEnd(false) }, cancel: () => life.abort() }
    const problem = (message = voiceProblem) => { if (alive()) { cancel(); current.current.onProblem(message) } }
    try {
      const settings = chat === undefined ? await ask(life.signal) : await settingsNow(() => ask(life.signal), memoryOf(options?.userId), connection)
      if (!alive()) return
      const source = settings && sourceFor(settings, recogniser)
      if (settings && !source) { problem(voiceSetup); return }
      if (source === 'device') {
        if (!Engine) { problem(); return }
        let wanted = true, committed = '', phrase = '', send = false
        const recognition = new Engine()
        recognition.lang = language; recognition.interimResults = true; recognition.continuous = true
        recognition.onresult = event => {
          if (!alive()) return
          // The browser puts any spaces its results need into the results.
          phrase = Array.from(event.results, result => result[0].transcript).join('')
          current.current.onText(joinSpeech(committed, phrase))
        }
        recognition.onerror = event => {
          if (alive() && !['aborted', 'no-speech'].includes(event.error)) problem(event.error === 'not-allowed' ? voiceDenied : voiceProblem)
        }
        recognition.onend = () => {
          if (!alive()) return
          committed = joinSpeech(committed, phrase); phrase = ''
          if (wanted) { try { recognition.start() } catch { problem() } } else { rest(); current.current.onEnd(send) }
        }
        active.current = { stop: more => { send ||= more; wanted = false; recognition.stop() }, cancel: () => { wanted = false; life.abort(); recognition.abort() } }
        recognition.start(); setListening(true)
        return
      }
      const { stream, begin } = transcribe(own, life, source), sound = new VoiceLevels(), seconds = source ? pieceSeconds(source) : 600
      const capture = await captureVoice(chunk => {
        stream.push(chunk)
        // Observe provider failures while the microphone is still open. A recording that is kept goes on, and can be sent again.
        if (chat === undefined) void stream.check().catch(error => problem(speechProblem(error)))
      }, seconds, (samples, rate) => sound.push(samples, rate))
      if (!alive()) { capture.cancel(); stream.cancel(); return }
      begin(capture)
      setListening(true); setLevels(sound); setSilent(seconds > 4)
      if (source) void request(speechPath + '/prepare?source=' + source, { method: 'POST' }, options?.userId).catch(() => {})
    } catch (error) { if (alive()) problem(error instanceof DOMException && error.name === 'NotAllowedError' ? voiceDenied : voiceProblem) }
  }
  function resume({ chunks, send }: Recording) {
    const own = ++attempt.current, { stream, begin } = transcribe(own, new AbortController(), undefined), sound = new VoiceLevels()
    soundOf({ chunks, send }, (samples, rate) => sound.push(samples, rate)); setLevels(sound)
    current.current.onResume?.()
    chunks.forEach(chunk => stream.push(chunk)); begin(); active.current!.stop(send)
  }
  useEffect(() => {
    const kept = chat === undefined ? undefined : recordings.read(chat)
    if (kept) resume(kept)
    return () => { attempt.current++; const old = active.current; rest(); if (old?.leave) old.leave(); else old?.cancel() }
  }, [chat])
  return { listening, working, silent, waiting, failed, sends, levels, start, stop: (send = false) => active.current?.stop(send), cancel }
}

export function say(text: string, language: string, done: () => void) {
  speechSynthesis.cancel()
  const speech = new SpeechSynthesisUtterance(text)
  speech.lang = language; speech.onend = done
  speech.onerror = event => { if (event.error !== 'canceled' && event.error !== 'interrupted') done() }
  speechSynthesis.speak(speech)
}
export const hush = () => speechSynthesis.cancel()
