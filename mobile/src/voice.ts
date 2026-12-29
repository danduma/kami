import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import * as Speech from 'expo-speech'
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition'
import type { Controller } from './api'
import { captureVoice } from './voiceCapture'
import { occupiedWhile } from './self/phonePages'
import { VoiceLevels } from '../../frontend/src/chat/voiceLevels'
import { DeviceTranscript, DictationStream, pieceSeconds, sendSpeech, sourceFor, speechPath, speechProblem, voiceProblem, voiceSetup, type SpeechSettings } from '../../frontend/src/chat/voiceStream'
export { spokenText } from '../../frontend/src/chat/plainText'

export const voiceDenied = 'Allow microphone access to talk to Kami.'
/** The recogniser of Android phones makes too many mistakes to be the first choice. */
const recogniser = () => !ExpoSpeechRecognitionModule.isRecognitionAvailable() ? 'none' : Platform.OS === 'android' ? 'poor' : 'good'
export const allowMicrophone = async () => (await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync()).granted

type Listener = { onText: (text: string, final: boolean) => void; onEnd: () => void; onProblem: (message: string) => void }
export function useListening(language: string, listener: Listener, options?: { api?: Controller; hints?: string[] }) {
  const [listening, setListening] = useState(false)
  // The recording is over, or shows no text before it is.
  const [working, setWorking] = useState(false), [silent, setSilent] = useState(false)
  const owner = useRef(false), wanted = useRef(false), attempt = useRef(0), current = useRef(listener)
  // Of the recording that goes to the Host. The recogniser of the device keeps its sound to itself.
  const [levels, setLevels] = useState<VoiceLevels>()
  const active = useRef<{ stop(): void; cancel(): void } | undefined>(undefined)
  const transcript = useRef(new DeviceTranscript())
  current.current = listener
  function cancel() {
    attempt.current++; wanted.current = false; const old = active.current; active.current = undefined
    if (owner.current) { owner.current = false; ExpoSpeechRecognitionModule.abort() }
    old?.cancel(); setListening(false); setWorking(false); setSilent(false); setLevels(undefined)
  }
  function problem(message = voiceProblem) { cancel(); current.current.onProblem(message) }
  function end() { active.current = undefined; setListening(false); setWorking(false); setSilent(false); setLevels(undefined); current.current.onEnd() }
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
    else { owner.current = false; end() }
  })
  async function start() {
    if (active.current) return
    const own = ++attempt.current, life = new AbortController()
    const alive = () => attempt.current === own
    active.current = { stop: () => { cancel(); current.current.onEnd() }, cancel: () => life.abort() }
    try {
      const settings = options?.api ? await options.api.request<SpeechSettings>(speechPath + '/settings', { signal: life.signal }) : { source: 'device' as const, localUrl: '', hasApiKey: false }
      if (!alive()) return
      const source = sourceFor(settings, recogniser())
      if (!source) { problem(voiceSetup); return }
      if (source === 'device') {
        if (!(await ExpoSpeechRecognitionModule.requestPermissionsAsync()).granted) { if (alive()) problem(voiceDenied); return }
        if (!alive()) return
        transcript.current = new DeviceTranscript(); owner.current = true; wanted.current = true
        active.current = { stop: () => { wanted.current = false; ExpoSpeechRecognitionModule.stop() }, cancel: () => life.abort() }
        deviceStart(); setListening(true); return
      }
      if (!(await allowMicrophone())) { if (alive()) problem(voiceDenied); return }
      if (!alive()) return
      const query = new URLSearchParams({ source, language, hints: (options?.hints ?? []).join('\n') })
      const stream = new DictationStream((chunk, emit) => sendSpeech(chunk, signal => options!.api!.response(speechPath + '/transcribe?' + query, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: chunk, signal }) as Promise<Response>, emit, life.signal), text => { if (alive()) current.current.onText(text, false) })
      const sound = new VoiceLevels()
      const capture = await captureVoice(chunk => {
        stream.push(chunk); void stream.check().catch(error => { if (alive()) problem(speechProblem(error)) })
      }, () => { if (alive()) problem() }, pieceSeconds(source), (samples, rate) => sound.push(samples, rate))
      if (!alive()) { void capture.cancel(); stream.cancel(); return }
      let stopping = false
      active.current = {
        cancel: () => { life.abort(); stream.cancel(); void capture.cancel().catch(() => {}) },
        stop: () => {
          if (stopping) return
          stopping = true; setListening(false); setWorking(true)
          void capture.stop().then(() => stream.stop()).then(() => { if (alive()) end() }, error => { if (alive()) problem(speechProblem(error)) })
        },
      }
      setListening(true); setLevels(sound); setSilent(pieceSeconds(source) > 4)
      void options!.api!.response(speechPath + '/prepare?source=' + source, { method: 'POST' }).catch(() => {})
    } catch { if (alive()) problem() }
  }
  useEffect(() => cancel, [])
  useEffect(() => occupiedWhile(() => !!active.current), [])
  return { listening, working, silent, levels, start, stop: () => active.current?.stop(), cancel }
}

export function say(text: string, language: string, done: () => void) {
  void Speech.stop()
  if (!text) { done(); return }
  Speech.speak(text.slice(0, Speech.maxSpeechInputLength), { language, onDone: done, onStopped: () => {}, onError: done })
}
export const hush = () => { void Speech.stop() }
