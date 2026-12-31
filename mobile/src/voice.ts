import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import * as Speech from 'expo-speech'
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition'
import type { Controller } from './api'
import { captureVoice } from './voiceCapture'
import { occupiedWhile } from './self/phonePages'
import { VoiceLevels } from '../../frontend/src/chat/voiceLevels'
import { DeviceTranscript, DictationStream, pieceSeconds, sendSpeech, sourceFor, speechPath, speechProblem, voiceProblem, voiceSetup, type SpeechSettings, type SpeechSource } from '../../frontend/src/chat/voiceStream'
import { settingsNow, soundOf, transcriber, type Recording } from '../../frontend/src/chat/recording'
import { noStream, type Connection } from '../../frontend/src/chat/whenBack'
import { phoneRecordings, speechMemory } from './recordings'
export { spokenText } from '../../frontend/src/chat/plainText'

export const voiceDenied = 'Allow microphone access to talk to Kami.'
/** The recogniser of Android phones makes too many mistakes to be the first choice. */
const recogniser = () => !ExpoSpeechRecognitionModule.isRecognitionAvailable() ? 'none' : Platform.OS === 'android' ? 'poor' : 'good'
export const allowMicrophone = async () => (await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync()).granted

type Listener = { onText: (text: string, final: boolean) => void; /** `send` when the words go out by themselves. */ onEnd: (send: boolean) => void; onProblem: (message: string) => void; /** A kept recording goes on. */ onResume?: () => void }
/** With `keep`, what was said to a chat is never lost: it waits on this phone until the server has it, or the owner throws it away. */
export function useListening(language: string, listener: Listener, options?: { api?: Controller; hints?: string[]; keep?: { chat: string; connection?: Connection } }) {
  const [listening, setListening] = useState(false)
  // The recording is over, or shows no text before it is.
  const [working, setWorking] = useState(false), [silent, setSilent] = useState(false)
  // The recording waits for the server, or it could not become text and can be sent again.
  const [waiting, setWaiting] = useState(false), [failed, setFailed] = useState(false), [sends, setSends] = useState(false)
  const owner = useRef(false), wanted = useRef(false), attempt = useRef(0), current = useRef(listener)
  // Of the recording that goes to the Host. The recogniser of the device keeps its sound to itself.
  const [levels, setLevels] = useState<VoiceLevels>()
  const active = useRef<{ stop(send: boolean): void; cancel(): void; leave?(): void } | undefined>(undefined)
  const transcript = useRef(new DeviceTranscript())
  current.current = listener
  const { chat, connection = noStream } = options?.keep ?? {}, deviceSends = useRef(false)
  function rest() { active.current = undefined; setListening(false); setWorking(false); setSilent(false); setWaiting(false); setFailed(false); setSends(false); setLevels(undefined) }
  function cancel() {
    attempt.current++; wanted.current = false; const old = active.current
    if (owner.current) { owner.current = false; ExpoSpeechRecognitionModule.abort() }
    rest(); old?.cancel()
  }
  function problem(message = voiceProblem) { cancel(); current.current.onProblem(message) }
  const deviceStart = () => ExpoSpeechRecognitionModule.start({ lang: language, interimResults: true, continuous: true, addsPunctuation: true, contextualStrings: options?.hints })
  useSpeechRecognitionEvent('result', event => {
    if (owner.current) current.current.onText(transcript.current.update(event.results[0]?.transcript ?? '', event.isFinal), event.isFinal)
  })
  useSpeechRecognitionEvent('error', event => {
    if (!owner.current || ['aborted', 'no-speech', 'speech-timeout'].includes(event.error)) return
    problem(event.error === 'not-allowed' ? voiceDenied : voiceProblem)
  })
  useSpeechRecognitionEvent('end', () => {
    if (!owner.current) return
    transcript.current.endPhrase()
    if (wanted.current) { try { deviceStart() } catch { problem() } }
    else { owner.current = false; rest(); current.current.onEnd(deviceSends.current) }
  })
  const ask = (signal: AbortSignal) => options!.api!.request<SpeechSettings>(speechPath + '/settings', { signal })

  /** What becomes of a recording for the Host. `capture` is missing for one that is over. */
  function transcribe(own: number, life: AbortController, source: SpeechSource | undefined) {
    const alive = () => attempt.current === own, api = options!.api!
    const post = (source: SpeechSource, chunk: ArrayBuffer, signal: AbortSignal) => api.response(speechPath + '/transcribe?' + new URLSearchParams({ source, language, hints: (options?.hints ?? []).join('\n') }),
      { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: chunk, signal }) as Promise<Response>
    const stream = new DictationStream(chat === undefined ? (chunk, emit) => sendSpeech(chunk, signal => post(source!, chunk, signal), emit, life.signal)
      : transcriber({ source, recogniser: recogniser(), ask, post, life: life.signal, connection, onWaiting: waits => { if (alive()) setWaiting(waits) } }), text => { if (alive()) current.current.onText(text, false) })
    let over: Promise<void> | undefined, busy = false, send = false, gone = false
    const keep = () => { if (chat !== undefined && !gone && stream.left.length) phoneRecordings.write(chat, { chunks: stream.left, send }) }
    const settle = (work: Promise<void>) => {
      busy = true; setWorking(true); setFailed(false)
      void work.then(() => { if (!alive()) return; if (chat !== undefined) phoneRecordings.remove(chat); rest(); current.current.onEnd(send) }, error => {
        if (!alive()) return
        busy = false
        if (chat === undefined) cancel()
        else { setWorking(false); setFailed(true) }
        current.current.onProblem(speechProblem(error))
      })
    }
    return { stream, begin(capture?: { stop(): Promise<void>; cancel(): Promise<void> }) {
      active.current = {
        cancel: () => { gone = true; life.abort(); stream.cancel(); void capture?.cancel().catch(() => {}); if (chat !== undefined) phoneRecordings.remove(chat) },
        // The last words come only when the microphone has stopped.
        leave: () => { void (over ?? capture?.stop() ?? Promise.resolve()).catch(() => {}).then(() => { keep(); life.abort(); stream.cancel() }) },
        stop: more => {
          if (more) { send = true; setSends(true) }
          if (!over) { over = capture?.stop() ?? Promise.resolve(); setListening(false); settle(over.then(() => { keep(); return stream.stop() })) }
          else { keep(); if (!busy) settle(stream.again()) }
        },
      }
    } }
  }

  async function start() {
    if (active.current) return
    const own = ++attempt.current, life = new AbortController()
    const alive = () => attempt.current === own
    active.current = { stop: () => { cancel(); current.current.onEnd(false) }, cancel: () => life.abort() }
    try {
      const settings = !options?.api ? { source: 'device' as const, localUrl: '', hasApiKey: false } : chat === undefined ? await ask(life.signal)
        : await settingsNow(() => ask(life.signal), speechMemory(options.api.profile), connection)
      if (!alive()) return
      const source = settings && sourceFor(settings, recogniser())
      if (settings && !source) { problem(voiceSetup); return }
      if (source === 'device') {
        if (!(await ExpoSpeechRecognitionModule.requestPermissionsAsync()).granted) { if (alive()) problem(voiceDenied); return }
        if (!alive()) return
        transcript.current = new DeviceTranscript(); owner.current = true; wanted.current = true; deviceSends.current = false
        active.current = { stop: send => { deviceSends.current ||= send; wanted.current = false; ExpoSpeechRecognitionModule.stop() }, cancel: () => life.abort() }
        deviceStart(); setListening(true); return
      }
      if (!(await allowMicrophone())) { if (alive()) problem(voiceDenied); return }
      if (!alive()) return
      const { stream, begin } = transcribe(own, life, source), sound = new VoiceLevels(), seconds = source ? pieceSeconds(source) : 600
      const capture = await captureVoice(chunk => {
        stream.push(chunk)
        // A recording that is kept goes on, and can be sent again.
        if (chat === undefined) void stream.check().catch(error => { if (alive()) problem(speechProblem(error)) })
      }, () => { if (!alive()) return; if (chat === undefined) problem(); else active.current?.stop(false) }, seconds, (samples, rate) => sound.push(samples, rate))
      if (!alive()) { void capture.cancel(); stream.cancel(); return }
      begin(capture)
      setListening(true); setLevels(sound); setSilent(seconds > 4)
      if (source) void options!.api!.response(speechPath + '/prepare?source=' + source, { method: 'POST' }).catch(() => {})
    } catch { if (alive()) problem() }
  }
  function resume({ chunks, send }: Recording) {
    const own = ++attempt.current, { stream, begin } = transcribe(own, new AbortController(), undefined), sound = new VoiceLevels()
    soundOf({ chunks, send }, (samples, rate) => sound.push(samples, rate)); setLevels(sound)
    current.current.onResume?.()
    chunks.forEach(chunk => stream.push(chunk)); begin(); active.current!.stop(send)
  }
  useEffect(() => {
    const kept = chat === undefined ? undefined : phoneRecordings.read(chat)
    if (kept) resume(kept)
    return () => {
      const old = active.current
      if (!old?.leave) { cancel(); return }
      attempt.current++; rest(); old.leave()
    }
  }, [chat])
  useEffect(() => occupiedWhile(() => !!active.current), [])
  return { listening, working, silent, waiting, failed, sends, levels, start, stop: (send = false) => active.current?.stop(send), cancel }
}

export function say(text: string, language: string, done: () => void) {
  void Speech.stop()
  if (!text) { done(); return }
  Speech.speak(text.slice(0, Speech.maxSpeechInputLength), { language, onDone: done, onStopped: () => {}, onError: done })
}
export const hush = () => { void Speech.stop() }
