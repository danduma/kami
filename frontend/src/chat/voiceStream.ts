export const speechSources = {
  auto: 'Automatic', chatgpt: 'ChatGPT', 'parakeet-v3': 'Parakeet v3', 'sense-voice': 'SenseVoice', 'whisper-turbo': 'Whisper large v3 turbo',
  device: 'Device recognition', local: 'Local whisper.cpp', outside: 'OpenAI transcription',
} as const
export type SpeechSource = keyof typeof speechSources
export const speechDestinations: Record<SpeechSource, string> = {
  auto: 'Uses your device’s own recogniser where it works well. Where it does not, as on Android, audio goes to ChatGPT if you are signed in, or else to a speech model you have downloaded.',
  chatgpt: 'Audio goes through the Host to ChatGPT, with the plan you are signed in to. ChatGPT can keep recordings for 30 days.',
  'parakeet-v3': 'For English and 24 other European languages. Audio stays on the computer that runs your Host.',
  'sense-voice': 'For Chinese, Cantonese, Japanese, Korean and English. Audio stays on the computer that runs your Host.',
  'whisper-turbo': 'For about 100 languages, but slower. Audio stays on the computer that runs your Host.',
  device: 'Audio goes to your device recogniser. Its privacy settings apply.',
  local: 'Audio goes to whisper.cpp on the computer that runs your Host. It is not sent to an outside service.',
  outside: 'Audio goes through the Host to OpenAI. Your key stays on the Host.',
}

export type SpeechModel = { id: SpeechSource; bytes: number; installed: boolean; downloaded?: number; failure?: string }
export type SpeechSettings = { source: SpeechSource; localUrl: string; hasApiKey: boolean; apiKey?: string; chatgpt?: boolean; models?: SpeechModel[] }
/** How well the device itself turns speech into text. */
export type Recogniser = 'good' | 'poor' | 'none'

/** Where this device sends its speech, or undefined if nothing can take it. */
export function sourceFor(settings: SpeechSettings, device: Recogniser): SpeechSource | undefined {
  if (settings.source !== 'auto') return settings.source === 'device' && device === 'none' ? undefined : settings.source
  if (device === 'good') return 'device'
  if (settings.chatgpt) return 'chatgpt'
  return settings.models?.find(model => model.installed)?.id ?? (device === 'poor' ? 'device' : undefined)
}
/** ChatGPT's live voice is for whoever did not choose another place for their speech. */
export const callsLive = (settings: SpeechSettings) => Boolean(settings.chatgpt) && (settings.source === 'auto' || settings.source === 'chatgpt')
/** These hear a recording as a whole, which keeps words from being cut. The others get it in short pieces. */
const heardWhole = (source: SpeechSource) => source === 'chatgpt' || source === 'parakeet-v3' || source === 'sense-voice' || source === 'whisper-turbo'
export const pieceSeconds = (source: SpeechSource) => heardWhole(source) ? 600 : 4

export type SpeechUpdate = { text: string; final: boolean; error?: string }
export const speechPath = '/v1/speech'
export const voiceProblem = 'Voice is not available on this device.'
export const voiceSetup = 'To talk to Kami on this device, sign in to ChatGPT or download a speech model in Settings, under Speech.'
const problems: Record<string, string> = {
  signed_out: 'ChatGPT needs you to sign in again. Open Settings, then Agents.',
  limit: 'Your ChatGPT plan has reached its limit for voice. Try again later.',
  network: 'Your Host could not reach the speech service. Check its connection and try again.',
  no_answer: 'No answer came back for your recording. Check your connection and try again.',
  no_source: voiceSetup,
  not_installed: 'The speech model is not downloaded. Open Settings, then Speech.',
  disk_full: 'The computer that runs your Host does not have enough free space.',
  corrupt: 'The download was damaged. Try again.',
}
/** The Host answers with a code, on its own or as an error's message. */
export function speechProblem(error: unknown, other = voiceProblem) {
  const code = typeof error === 'string' ? error : error instanceof Error ? (error as Error & { code?: string }).code || error.message : ''
  return problems[code.trim()] ?? other
}

export function wav(samples: Float32Array, rate: number): ArrayBuffer {
  const data = new ArrayBuffer(44 + samples.length * 2), view = new DataView(data)
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
  text(0, 'RIFF'); view.setUint32(4, data.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, i) => { const v = Math.max(-1, Math.min(1, sample)); view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true) })
  return data
}

/** Recording boundaries depend on samples, never on a pause or a wall clock. */
export class PCMChunks {
  private parts: Float32Array[] = []
  private count = 0
  private rate: number
  private limit: number
  private emit: (chunk: ArrayBuffer) => void
  constructor(rate: number, emit: (chunk: ArrayBuffer) => void, seconds = 4) { this.rate = rate; this.emit = emit; this.limit = rate * seconds }
  push(samples: Float32Array) {
    let at = 0
    while (at < samples.length) {
      const take = Math.min(samples.length - at, this.limit - this.count)
      this.parts.push(samples.slice(at, at + take)); this.count += take; at += take
      if (this.count === this.limit) this.flush()
    }
  }
  flush() {
    if (!this.count) return
    const input = new Float32Array(this.count)
    let at = 0; for (const part of this.parts) { input.set(part, at); at += part.length }
    // whisper.cpp accepts 16 kHz PCM. Both providers receive the same recording.
    const output = new Float32Array(Math.max(1, Math.round(input.length * 16000 / this.rate)))
    for (let i = 0; i < output.length; i++) {
      const from = i * this.rate / 16000, left = Math.floor(from), fraction = from - left
      output[i] = input[left] * (1 - fraction) + input[Math.min(left + 1, input.length - 1)] * fraction
    }
    this.parts = []; this.count = 0
    this.emit(wav(output, 16000))
  }
}

// Chinese and Japanese characters and their punctuation. Korean puts spaces between words.
const unspaced = '[\\u2e80-\\u312f\\u31f0-\\u31ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff01-\\uff9f\\u{20000}-\\u{3ffff}]'
const endsUnspaced = new RegExp(unspaced + '$', 'u'), startsUnspaced = new RegExp('^' + unspaced, 'u')
/** Join separately recognised pieces the way their language writes them. */
export function joinSpeech(before: string, after: string) {
  before = before.trim(); after = after.trim()
  if (!before || !after) return before || after
  return before + (endsUnspaced.test(before) || startsUnspaced.test(after) ? '' : ' ') + after
}

export class DictationStream {
  /** What is not text yet. A piece that failed stays the first one, so that it can be sent again. */
  private queue: ArrayBuffer[] = []
  private running?: Promise<void>
  private cancelled = false
  private finished = false
  private failure: unknown
  private text = ''
  private send: (chunk: ArrayBuffer, emit: (update: SpeechUpdate) => void) => Promise<void>
  private onText: (text: string) => void
  constructor(send: (chunk: ArrayBuffer, emit: (update: SpeechUpdate) => void) => Promise<void>, onText: (text: string) => void) { this.send = send; this.onText = onText }
  push(chunk: ArrayBuffer) {
    if (this.finished || this.cancelled) return
    this.queue.push(chunk)
    this.run()
  }
  private run() { this.running ??= this.work().finally(() => { this.running = undefined }) }
  private async work() {
    while (this.queue.length && !this.cancelled && !this.failure) {
      let current = ''
      try {
        await this.send(this.queue[0], update => {
          if (this.cancelled) return
          if (update.error) throw new Error(update.error)
          current = update.text
          this.onText(joinSpeech(this.text, current))
        })
        if (!this.cancelled) { this.text = joinSpeech(this.text, current); this.queue.shift() }
      } catch (error) { this.failure = error }
    }
  }
  get left() { return [...this.queue] }
  async check() { await this.running; if (this.failure && !this.cancelled) throw this.failure }
  async stop() { this.finished = true; await this.check() }
  /** Sends what is left once more. */
  async again() { await this.running; this.failure = undefined; this.run(); await this.stop() }
  cancel() { this.cancelled = true }
}

export class DeviceTranscript {
  private final = ''
  private interim = ''
  endPhrase() { this.final = joinSpeech(this.final, this.interim); this.interim = '' }
  update(text: string, final: boolean) {
    const result = joinSpeech(this.final, text)
    this.interim = final ? '' : text
    if (final) this.final = result
    return result
  }
}

/** The Host sends a line at least every five seconds while it works on a recording. */
const silence = 20_000
/** Until the Host has the whole recording it says nothing. This allows for 64 KB a second. */
const uploadTime = (bytes: number) => silence + bytes / 64

/** Sends a recording and reads its text. When nothing comes back, the connection is lost, and the
 *  recording goes out once more on another try, with twice the time. */
export async function sendSpeech(chunk: ArrayBuffer, post: (signal: AbortSignal) => Promise<Response>, emit: (update: SpeechUpdate) => void, life: AbortSignal, limits = { upload: uploadTime(chunk.byteLength), silence }) {
  for (let attempt = 1; ; attempt++) {
    const request = new AbortController()
    let over = false, timer: ReturnType<typeof setTimeout> | undefined, giveUp!: (error: Error) => void
    const lost = new Promise<never>((_, reject) => { giveUp = reject })
    const stop = (code: string) => { over = true; giveUp(new Error(code)); request.abort() }
    const wait = (time: number) => { clearTimeout(timer); timer = setTimeout(() => stop('no_answer'), time * attempt) }
    const leave = () => stop('aborted')
    life.addEventListener('abort', leave)
    if (life.aborted) leave()
    else wait(limits.upload)
    try {
      // The abort alone is not enough: it does not end every request that hangs.
      return await Promise.race([lost, (async () => {
        if (over) return
        let response: Response
        try { response = await post(request.signal) }
        catch (error) { throw (error as { status?: number }).status ? error : new Error('no_answer') }
        if (over) return
        wait(limits.silence)
        await readSpeech(response, update => { if (!over) emit(update) }, () => { if (!over) wait(limits.silence) })
      })()])
    } catch (error) {
      if (life.aborted || attempt > 1 || !['no_answer', 'speech_stream_interrupted'].includes((error as Error).message)) throw error
    } finally { over = true; clearTimeout(timer); life.removeEventListener('abort', leave) }
  }
}

/** Read updates as the Host flushes them, including the last line without a newline. */
export async function readSpeech(response: Response, emit: (update: SpeechUpdate) => void, onTraffic?: () => void) {
  if (!response.ok || !response.body) throw Object.assign(new Error(voiceProblem), { status: response.ok ? undefined : response.status })
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffered = '', final = false
  const line = (text: string) => {
    if (!text.trim()) return
    const update = JSON.parse(text) as SpeechUpdate
    if (update.error) throw new Error(update.error)
    final ||= update.final
    emit(update)
  }
  try {
    // The final text is all there is. The end of the response may never be reported.
    while (!final) {
      const next = await reader.read()
      onTraffic?.()
      buffered += decoder.decode(next.value, { stream: !next.done })
      let end: number
      while ((end = buffered.indexOf('\n')) >= 0) { line(buffered.slice(0, end)); buffered = buffered.slice(end + 1) }
      if (next.done) break
    }
    line(buffered)
    if (!final) throw new Error('speech_stream_interrupted')
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock() }
}
