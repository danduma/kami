import { messageId } from './drafts.ts'
import { whenBack, passing } from './whenBack.ts'
import type { TranscriptCache } from './transcriptCache.ts'
import type { TranscriptPage } from '../api/controller.ts'
import type { TopicsManager } from '../topics/TopicsManager.ts'

/** Chats that are open here while the server still makes them. What is asked about one of them waits until it is there. */
export class NewChats {
  private readonly making = new Map<string, { create: () => Promise<unknown>; done?: Promise<unknown> }>()
  /** Whether the server has not confirmed this chat yet. */
  has = (id: string) => this.making.has(id)
  /** If it fails, the next question about the chat tries again, so nothing that was written in it is lost. */
  make(id: string, create: () => Promise<unknown>) { this.making.set(id, { create }); return this.wait(id) }
  forget(id: string) { this.making.delete(id) }
  /** Resolves when this path can be asked for. Undefined when there is nothing to wait for. */
  ready(path: string): Promise<unknown> | undefined {
    if (!this.making.size || path.startsWith('/v1/host/stream')) return
    const id = [...this.making.keys()].find(id => path.includes(id))
    return id ? this.wait(id) : undefined
  }
  private wait(id: string): Promise<unknown> {
    const chat = this.making.get(id)!
    return chat.done ??= chat.create().then(() => { this.making.delete(id) }, error => { chat.done = undefined; throw error })
  }
}

type Calls = { create: (id: string, topic?: string) => Promise<unknown>; read: (id: string, signal: AbortSignal) => Promise<TranscriptPage> }

/** Opens a new chat at once and has the server make it meanwhile. `refused` hears why there can be none; then it is gone again here. */
export function openNewChat(chats: NewChats, cache: TranscriptCache, topics: TopicsManager, calls: Calls, refused: (error: unknown, id: string) => void, topic?: string) {
  const id = messageId()
  topics.adding({ sessionId: id, createdAt: new Date().toISOString(), topic })
  cache.beginNew(id)
  chats.make(id, async () => {
    await calls.create(id, topic)
    topics.confirmed(id)
    whenBack(signal => calls.read(id, signal), cache).then(page => cache.finishLoad(id, page), () => cache.endNew(id))
  }).catch(error => {
    if (passing(error)) return // The server is away. The chat stays, and is made with the first message.
    chats.forget(id); topics.removed(id); cache.delete(id)
    refused(error, id)
  })
  return id
}
