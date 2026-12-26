import type { SessionRow } from '../api/controller.ts'
import type { WaitingPage } from '../agents/waiting.ts'
import type { Topic } from '../tasks/duties.ts'

export type Mark = 'waiting' | 'unread'
export type News = { account: string; chat: string; kind: 'approval' | 'question' | 'completed' }
export type AccountCalls = {
  waiting(account: string): Promise<WaitingPage>
  chats(account: string): Promise<{ sessions: SessionRow[] }>
  topics(account: string): Promise<{ topics: (Topic & { unread?: number })[] }>
}
/** What is known of one account: requests by chat and kind, and how much is unread in each chat. */
type Known = { asks: Map<string, News>; unread: Map<string, number> }

/** Follows the accounts that are signed in but not on the screen. It only reads, so it never starts a stopped Host. */
export class OtherAccounts {
  private accounts: string[] = []
  private known = new Map<string, Known>()
  private marks: Readonly<Record<string, Mark | undefined>> = {}
  private timer?: ReturnType<typeof setInterval>
  private readonly listeners = new Set<() => void>()
  private readonly calls: AccountCalls
  private readonly tell: (news: News) => void
  private readonly every: number
  constructor(calls: AccountCalls, tell: (news: News) => void = () => {}, every = 60_000) { this.calls = calls; this.tell = tell; this.every = every }

  snapshot = () => this.marks
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  /** Follows these accounts until the returned function is called. */
  follow(accounts: string[]) {
    this.accounts = accounts
    for (const account of this.known.keys()) if (!accounts.includes(account)) this.known.delete(account)
    this.show()
    if (accounts.length) {
      void this.look()
      this.timer = setInterval(() => void this.look(), this.every)
    }
    return () => { clearInterval(this.timer); this.accounts = [] }
  }
  look = async () => { await Promise.all(this.accounts.map(account => this.read(account))) }

  private async read(account: string) {
    let known: Known
    try {
      const [waiting, chats, topics] = await Promise.all([this.calls.waiting(account), this.calls.chats(account), this.calls.topics(account)])
      const asks = new Map<string, News>()
      for (const { id, chat, state } of waiting.approvals ?? []) if (state === 'waiting') asks.set('approval/' + id, { account, chat, kind: 'approval' })
      for (const { sessionId, callId, approval } of waiting.questions ?? []) asks.set('question/' + sessionId + '/' + callId, { account, chat: sessionId, kind: approval ? 'approval' : 'question' })
      const unread = new Map<string, number>()
      for (const { sessionId, unread: count } of [...chats.sessions, ...topics.topics]) if (count) unread.set(sessionId, count)
      known = { asks, unread }
    } catch { return } // Its Host is stopped or out of reach. What was known stays.
    if (!this.accounts.includes(account)) return
    const before = this.known.get(account)
    this.known.set(account, known)
    this.show()
    if (!before) return // What was there already is no news.
    const asking = [...known.asks].filter(([key]) => !before.asks.has(key)).map(([, news]) => news)
    const chats = new Set(asking.map(({ chat }) => chat))
    asking.forEach(this.tell)
    for (const [chat, count] of known.unread) if (count > (before.unread.get(chat) ?? 0) && !chats.has(chat)) this.tell({ account, chat, kind: 'completed' })
  }
  private show() {
    const marks = Object.fromEntries([...this.known].map(([account, { asks, unread }]) => [account, asks.size ? 'waiting' as const : unread.size ? 'unread' as const : undefined]))
    const names = new Set([...Object.keys(marks), ...Object.keys(this.marks)])
    if ([...names].every(name => marks[name] === this.marks[name])) return
    this.marks = marks
    this.listeners.forEach(listener => listener())
  }
}
