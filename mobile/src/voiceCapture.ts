import { requireOptionalNativeModule } from 'expo-modules-core'
import { PCMChunks } from '../../frontend/src/chat/voiceStream'

type Capture = {
  start(): Promise<void>; stop(): Promise<void>
  addListener(name: 'samples', listener: (event: { samples: number[]; sampleRate: number }) => void): { remove(): void }
  addListener(name: 'problem', listener: (event: { message: string }) => void): { remove(): void }
}
const native = requireOptionalNativeModule<Capture>('KamiVoiceCapture')
export async function captureVoice(emit: (chunk: ArrayBuffer) => void, problem: () => void, seconds: number, heard: (samples: Float32Array, rate: number) => void) {
  if (!native) throw new Error('audio-capture')
  let chunks: PCMChunks | undefined
  const samples = native.addListener('samples', event => {
    chunks ??= new PCMChunks(event.sampleRate, emit, seconds)
    const samples = new Float32Array(event.samples)
    chunks.push(samples); heard(samples, event.sampleRate)
  })
  const errors = native.addListener('problem', problem)
  let ended = false
  const stop = async (flush: boolean) => {
    if (ended) return
    ended = true
    try { await native.stop() } finally { samples.remove(); errors.remove(); if (flush) chunks?.flush() }
  }
  try { await native.start() } catch (error) { await stop(false); throw error }
  return { stop: () => stop(true), cancel: () => stop(false) }
}
