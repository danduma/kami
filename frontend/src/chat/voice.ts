import { platform } from '../platform'
import { request } from '../api/controller'
import { useEffect, useRef, useState } from 'react'
import { captureVoice } from './voiceCapture'
import { VoiceLevels } from './voiceLevels'
import { DictationStream, joinSpeech, pieceSeconds, readSpeech, sourceFor, speechPath, speechProblem, voiceProblem, voiceSetup, type Recogniser, type SpeechSettings } from './voiceStream'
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
type Listener = { onText: (text: string) => void; onEnd: () => void; onProblem: (message: string) => void }

export function useListening(language: string, listener: Listener, options?: { userId?: string; hints?: string[] }) {
  const [listening, setListening] = useState(false)
  // The recording is over, or shows no text before it is.
  const [working, setWorking] = useState(false), [silent, setSilent] = useState(false)
  // Of the recording that goes to the Host. The recogniser of the device keeps its sound to itself.
  const [levels, setLevels] = useState<VoiceLevels>()
  const active = useRef<{ stop(): void; cancel(): void } | undefined>(undefined)
  const current = useRef(listener), attempt = useRef(0)
  current.current = listener
  function cancel() { attempt.current++; const old = active.current; active.current = undefined; old?.cancel(); setListening(false); setWorking(false); setSilent(false); setLevels(undefined) }
  async function start() {
    if (active.current) return
    const own = ++attempt.current, life = new AbortController()
    const alive = () => attempt.current === own
    active.current = { stop: () => { cancel(); current.current.onEnd() }, cancel: () => life.abort() }
    const problem = (message = voiceProblem) => { if (alive()) { cancel(); current.current.onProblem(message) } }
    const end = () => { if (alive()) { active.current = undefined; setListening(false); setWorking(false); setSilent(false); setLevels(undefined); current.current.onEnd() } }
    try {
      const settings = await request<SpeechSettings>(speechPath + '/settings', { signal: life.signal }, options?.userId)
      if (!alive()) return
      const source = sourceFor(settings, recogniser)
      if (!source) { problem(voiceSetup); return }
      if (source === 'device') {
        if (!Engine) { problem(); return }
        let wanted = true, committed = '', phrase = ''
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
          if (wanted) { try { recognition.start() } catch { problem() } } else end()
        }
        active.current = { stop: () => { wanted = false; recognition.stop() }, cancel: () => { wanted = false; life.abort(); recognition.abort() } }
        recognition.start(); setListening(true)
        return
      }
      const query = new URLSearchParams({ source, language, hints: (options?.hints ?? []).join('\n') })
      const stream = new DictationStream(async (chunk, emit) => {
        const response = await fetch(speechPath + '/transcribe?' + query, {
          method: 'POST', body: chunk, signal: life.signal,
          headers: { 'Content-Type': 'audio/wav', ...(options?.userId && { 'X-User-ID': options.userId }), 'X-Kami-Controller-Origin': platform.origin() },
        })
        await readSpeech(response, emit)
      }, text => { if (alive()) current.current.onText(text) })
      const sound = new VoiceLevels()
      const capture = await captureVoice(chunk => {
        stream.push(chunk)
        // Observe provider failures while the microphone is still open.
        void stream.check().catch(error => problem(speechProblem(error)))
      }, pieceSeconds(source), (samples, rate) => sound.push(samples, rate))
      if (!alive()) { capture.cancel(); stream.cancel(); return }
      let stopping = false
      active.current = {
        cancel: () => { life.abort(); stream.cancel(); capture.cancel() },
        stop: () => {
          if (stopping) return
          stopping = true; setListening(false); setWorking(true); capture.stop()
          void stream.stop().then(end, error => problem(speechProblem(error)))
        },
      }
      setListening(true); setLevels(sound); setSilent(pieceSeconds(source) > 4)
      void request(speechPath + '/prepare?source=' + source, { method: 'POST' }, options?.userId).catch(() => {})
    } catch (error) { if (alive()) problem(error instanceof DOMException && error.name === 'NotAllowedError' ? voiceDenied : voiceProblem) }
  }
  useEffect(() => cancel, [])
  return { listening, working, silent, levels, start, stop: () => active.current?.stop(), cancel }
}

export function say(text: string, language: string, done: () => void) {
  speechSynthesis.cancel()
  const speech = new SpeechSynthesisUtterance(text)
  speech.lang = language; speech.onend = done
  speech.onerror = event => { if (event.error !== 'canceled' && event.error !== 'interrupted') done() }
  speechSynthesis.speak(speech)
}
export const hush = () => speechSynthesis.cancel()
