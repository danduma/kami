import { PCMChunks } from './voiceStream.ts'

/** Browsers resample better than PCMChunks, but not all of them accept a rate that is not the microphone's. */
function openAudio(media: MediaStream) {
  try {
    const context = new AudioContext({ sampleRate: 16000 })
    try { return { context, source: context.createMediaStreamSource(media) } } catch { void context.close() }
  } catch { /* The usual rate works everywhere. */ }
  const context = new AudioContext()
  return { context, source: context.createMediaStreamSource(media) }
}

/** No speech endpointer: the owner decides when the microphone stops. */
export async function captureVoice(emit: (chunk: ArrayBuffer) => void, seconds: number, heard: (samples: Float32Array, rate: number) => void) {
  const media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
  let context: AudioContext | undefined
  try {
    const opened = openAudio(media), source = opened.source
    context = opened.context
    await context.resume()
    // ScriptProcessor also works in the desktop's custom secure origin. Processing is
    // bounded to copying PCM; provider requests run outside the audio callback.
    const processor = context.createScriptProcessor(2048, 1, 1)
    const chunks = new PCMChunks(context.sampleRate, emit, seconds)
    processor.onaudioprocess = event => {
      const samples = event.inputBuffer.getChannelData(0)
      chunks.push(samples); heard(samples, context!.sampleRate)
    }
    source.connect(processor); processor.connect(context.destination)
    let ended = false
    const stop = (flush: boolean) => {
      if (ended) return
      ended = true; processor.onaudioprocess = null
      source.disconnect(); processor.disconnect(); media.getTracks().forEach(track => track.stop())
      void context?.close()
      if (flush) chunks.flush()
    }
    return { stop: () => stop(true), cancel: () => stop(false) }
  } catch (error) { media.getTracks().forEach(track => track.stop()); void context?.close(); throw error }
}
