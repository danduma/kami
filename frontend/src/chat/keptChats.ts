import { messageResults, type Transcript } from './transcript.ts'
import type { TranscriptCache } from './transcriptCache.ts'

/** Read at once, so that a chat is there when the app draws for the first time. */
export type ChatDisk = { read(id: string): string | null; write(id: string, text: string): void; remove(id: string): void }

const lastMessages = 20, most = 1_000_000

/** The end of a chat as text. Questions and what goes on right now are left out: only the server knows whether they still do. Drafts and posts
 *  stay in sight, since the server refuses an answer to one that is settled. */
export function keptText(transcript: Transcript, largest = most): string | undefined {
  for (let count = lastMessages; count; count >>= 1) {
    const messages = transcript.messages.slice(-count)
    const toolResults = Object.assign({}, ...messages.map(message => messageResults(message, transcript.toolResults))) as Transcript['toolResults']
    const { marks = {}, ownerAt, waitingDrafts, openPosts } = transcript, shown = new Set(messages.map(message => message.id))
    const text = JSON.stringify({ version: 1, messages, toolResults, ownerAt, waitingDrafts, openPosts, marks: Object.fromEntries(Object.entries(marks).filter(([id]) => shown.has(id))) })
    if (text.length <= largest) return messages.length ? text : undefined
  }
}

export function keptTranscript(text: string | null): Transcript | undefined {
  try {
    const kept = JSON.parse(text ?? 'null')
    if (kept?.version !== 1 || !Array.isArray(kept.messages) || !kept.messages.length) return undefined
    return { messages: kept.messages, toolResults: kept.toolResults ?? {}, marks: kept.marks ?? {}, ownerAt: kept.ownerAt, ...(Array.isArray(kept.waitingDrafts) && { waitingDrafts: kept.waitingDrafts }), ...(Array.isArray(kept.openPosts) && { openPosts: kept.openPosts }), seenThrough: -1, activeTurn: null, draft: null, queue: [], questions: [] }
  } catch { return undefined }
}

/** The last state of each chat on this device. It is shown until the server has answered, also while the server cannot be reached. */
export class KeptChats {
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly written = new Map<string, Transcript>()
  private readonly disk: ChatDisk
  private readonly pause: number
  private cache?: TranscriptCache
  private readonly largest: number
  constructor(disk: ChatDisk, pause = 1500, largest = most) { this.disk = disk; this.pause = pause; this.largest = largest }

  read(id: string) { try { return keptTranscript(this.disk.read(id)) } catch { return undefined } }
  follow(cache: TranscriptCache) {
    this.cache = cache
    cache.onChange = id => {
      const now = cache.get(id)?.transcript, before = this.written.get(id)
      if (this.waiting.has(id) || now && before && (['messages', 'waitingDrafts', 'openPosts'] as const).every(part => now[part] === before[part])) return
      this.waiting.set(id, setTimeout(() => this.save(id), this.pause))
    }
    cache.onDelete = id => { this.leave(id); this.written.delete(id); try { this.disk.remove(id) } catch { /* It goes with the account. */ } }
  }
  /** Saves what is not saved yet, for when the app may end. */
  flush() { for (const id of [...this.waiting.keys()]) this.save(id) }
  /** The account is left. Nothing may be written after it was forgotten. */
  stop() {
    for (const id of [...this.waiting.keys()]) this.leave(id)
    if (this.cache) this.cache.onChange = this.cache.onDelete = undefined
  }
  private leave(id: string) { clearTimeout(this.waiting.get(id)); this.waiting.delete(id) }
  private save(id: string) {
    this.leave(id)
    const transcript = this.cache?.get(id)?.transcript
    if (!transcript) return
    try {
      const text = keptText(transcript, this.largest)
      if (text) this.disk.write(id, text); else this.disk.remove(id)
      this.written.set(id, transcript)
    } catch { /* The device is full. The chat then comes from the server. */ }
  }
}
