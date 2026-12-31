import { sendSpeech, sourceFor, type Recogniser, type SpeechSettings, type SpeechSource, type SpeechUpdate } from './voiceStream.ts'
import { back, passing, rest, type Connection } from './whenBack.ts'

/** What was said and is not text yet, and whether it goes out by itself once it is. */
export type Recording = { chunks: ArrayBuffer[]; send: boolean }
/** Where recordings wait, one for each chat. */
export type Recordings = { read(chat: string): Recording | undefined; write(chat: string, recording: Recording): void; remove(chat: string): void }
export function windowRecordings(): Recordings {
  const kept = new Map<string, Recording>()
  return { read: chat => kept.get(chat), write: (chat, recording) => { kept.set(chat, recording) }, remove: chat => { kept.delete(chat) } }
}

/** What this device last knew of the speech settings. */
export type SettingsMemory = { read(): SpeechSettings | undefined; write(settings: SpeechSettings): void }

/** The settings for a recording that begins now. It never waits long for the server: what this device last knew will do, and
 *  without that the recording begins all the same, and where it goes is asked later. */
export async function settingsNow(ask: () => Promise<SpeechSettings>, memory: SettingsMemory, connection: Connection, wait = { known: 500, unknown: 1500 }) {
  const known = memory.read(), asked = ask().then(settings => { memory.write(settings); return settings })
  const late = new Promise<undefined>(resolve => setTimeout(resolve, connection.connecting ? 0 : known ? wait.known : wait.unknown, undefined))
  return await Promise.race([asked.catch(() => undefined), late]) ?? known
}

const text = (error: unknown) => error instanceof Error ? error.message : ''
const statusOf = (error: unknown) => (error as { status?: unknown } | null)?.status
/** The server was not reached, or it broke off. */
const lost = (error: unknown) => ['no_answer', 'speech_stream_interrupted'].includes(text(error)) || typeof statusOf(error) === 'number' && passing(error)

/** Sends until it has arrived. While the server is away it waits, for as long as it takes. One that is there and still fails gets
 *  a few more tries. */
export async function patiently(send: () => Promise<void>, { life, connection, onWaiting, pause = 1000, tries = 4 }: { life: AbortSignal; connection: Connection; onWaiting: (waits: boolean) => void; pause?: number; tries?: number }) {
  const wait = (time: number) => connection.connecting ? back(connection, time, life) : rest(time, life)
  try {
    for (let failed = 0, turn = 0; ; turn++) {
      if (connection.connecting) { onWaiting(true); await wait(pause * 15) }
      if (life.aborted) throw new Error('aborted')
      try { return await send() } catch (error) {
        if (life.aborted || !lost(error) && text(error) !== 'network' || !connection.connecting && ++failed >= tries) throw error
      }
      onWaiting(true)
      await wait(Math.min(pause * 2 ** turn, pause * 15))
    }
  } finally { onWaiting(false) }
}

/** Turns the pieces of one recording into text. `source` is where they go. If it was not known when the recording began, it is asked now. */
export function transcriber({ source, recogniser, ask, post, ...waits }: {
  source?: SpeechSource; recogniser: Recogniser; ask: (signal: AbortSignal) => Promise<SpeechSettings>; post: (source: SpeechSource, chunk: ArrayBuffer, signal: AbortSignal) => Promise<Response>
  life: AbortSignal; connection: Connection; onWaiting: (waits: boolean) => void; pause?: number
}) {
  return (chunk: ArrayBuffer, emit: (update: SpeechUpdate) => void) => patiently(async () => {
    if (!source) {
      const limit = new AbortController(), timer = setTimeout(() => limit.abort(), 10_000)
      const settings = await ask(limit.signal).catch(error => { throw passing(error) ? new Error('no_answer') : error }).finally(() => clearTimeout(timer))
      const found = sourceFor(settings, recogniser)
      // The recogniser of a device hears only what is said to it, not a recording.
      if (!found || found === 'device') throw new Error('no_source')
      source = found
    }
    const to = source
    await sendSpeech(chunk, signal => post(to, chunk, signal), emit, waits.life)
  }, waits)
}

/** The sound of a kept recording, for its picture. */
export function soundOf({ chunks }: Recording, heard: (samples: Float32Array, rate: number) => void) {
  for (const chunk of chunks) {
    const view = new DataView(chunk), samples = new Float32Array(Math.max(0, (chunk.byteLength - 44) >> 1))
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768
    heard(samples, view.getUint32(24, true))
  }
}
