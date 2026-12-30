import type { WaitingItem } from '../../frontend/src/agents/waiting'
import { chatNotice } from './agents/notices.ts'
import type { SessionSummary } from '../../frontend/src/chat/transcriptCache'

export type TurnNotifier = {
  working(title: string, text: string): boolean
  show(key: string, title: string, text: string): void
  /** The chats where the owner waits for an answer. Only theirs are announced, once each. */
  expect?(server: string, account: string, chats: string[]): void
  /** Announces what the server has, and waits so many seconds for it. */
  look?(server: string, account: string, seconds: number): Promise<void>
  clear(): void
  takeOpened(): string | null
  /** The account of the tapped notification, as `accountId` gives it. */
  openedAccount?(): string | null
  /** Looks up the messages of this account too while the app is closed. It is the one on the screen now. */
  watch?(server: string, account: string, token: string): void
  noticed?(server: string, account: string, seq: number): void
  stopWatching?(server: string, account: string): void
}
type Chats = {
  running(): string[]
  summary(id: string): SessionSummary | undefined
  subscribe(key: string, listener: () => void): () => void
}
type Options = {
  notifier?: TurnNotifier
  chats: Chats
  connection: { start(): void; stop(): void }
  /** What waits for the owner in any chat. */
  waiting?: { get(): { items: WaitingItem[] }; subscribe(listener: () => void): () => void }
  /** The server writes what a notification says, with the answers that it offers. */
  notices: { expect(chats: string[]): void; look(): Promise<void> }
  /** What the user calls the assistant. */
  name(): string
  working: string
}

// A turn starts soon after the server accepts its message.
const startLimit = 60_000

// Keeps the live connection open in the background only while something the
// user started is still running, then has the result announced once.
export class BackgroundWork {
  private away = false
  // Work can finish before Android has started the service that waits for it.
  private working = false
  private chats = new Set<string>()
  // Messages on their way whose turn has not been seen to start.
  private sent = new Map<string, { timer?: ReturnType<typeof setTimeout> }>()
  // The server is asked for news. The service must not end before they are shown.
  private looking = 0
  // What was already waiting when the app was left, or has been announced since.
  private told = new Set<string>()
  private release?: () => void
  private unsubscribe: (() => void)[]
  private readonly options: Options
  constructor(options: Options) {
    this.options = options
    this.unsubscribe = [options.chats.subscribe('@summaries', () => this.checkChats()), options.waiting?.subscribe(() => this.checkWaiting()) ?? (() => {})]
  }

  /** Resolves when the Android service may end. */
  finished() { return this.working ? new Promise<void>(resolve => { const previous = this.release; this.release = () => { previous?.(); resolve() } }) : Promise.resolve() }

  /** Follows a message until its turn starts. Call the result when the send ends. */
  sending(id: string) {
    if (this.options.chats.running().includes(id)) return () => {}
    this.forget(id)
    const item: { timer?: ReturnType<typeof setTimeout> } = {}
    this.sent.set(id, item)
    // A send that failed or never started a turn has no reply to announce.
    const drop = () => { if (this.sent.get(id) === item) { this.sent.delete(id); this.chats.delete(id); this.settle() } }
    return (accepted: boolean) => {
      if (this.sent.get(id) !== item) return
      if (accepted) item.timer = setTimeout(drop, startLimit)
      else drop()
    }
  }
  private forget(id: string) { clearTimeout(this.sent.get(id)?.timer); this.sent.delete(id) }

  leave() {
    if (this.away) return
    this.away = true
    this.chats = new Set([...this.options.chats.running(), ...this.sent.keys()])
    this.told = new Set(this.options.waiting?.get().items.map(item => item.key))
    const { notifier, notices, working } = this.options
    if (this.chats.size) notices.expect([...this.chats])
    if (!this.chats.size || !notifier?.working(this.options.name(), working)) { this.rest(); return }
    this.working = true
  }

  enter() {
    this.away = false
    this.options.notifier?.clear()
    this.options.notices.expect([])
    this.end()
    this.options.connection.start()
  }

  dispose() {
    this.away = false
    for (const id of this.sent.keys()) this.forget(id)
    this.unsubscribe.forEach(stop => stop())
    this.end()
    this.options.connection.stop()
  }

  private checkChats() {
    const running = new Set(this.options.chats.running())
    for (const id of running) this.forget(id)
    if (!this.away) return
    const ended = [...this.chats].filter(id => !running.has(id) && !this.sent.has(id))
    for (const id of ended) this.chats.delete(id)
    if (ended.length) void this.look()
  }

  private checkWaiting() {
    if (!this.away) return
    const { waiting, notifier, name } = this.options
    let news = false
    for (const item of waiting?.get().items ?? []) {
      if (this.told.has(item.key)) continue
      this.told.add(item.key)
      // A command waits for permission only while an app follows the chat, so the server announces the others alone.
      if (item.question?.approval) notifier?.show(chatNotice(item.chat), name(), item.title)
      else news = true
    }
    if (news) void this.look()
  }

  private async look() {
    this.looking++
    try { await this.options.notices.look() } catch { /* The regular check finds it later. */ }
    this.looking--
    this.settle()
  }

  private settle() { if (this.away && !this.chats.size && !this.looking) this.rest() }
  private rest() { this.options.connection.stop(); this.end() }
  private end() { this.working = false; const release = this.release; this.release = undefined; release?.() }
}
