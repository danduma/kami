import { approvalTitle, type SavedApproval, type WaitingApprovals } from '../chat/cards/approval.ts'
import type { Kept } from '../kept.ts'
import { whenBack, type Connection } from '../chat/whenBack.ts'
import type { PendingQuestion } from '../chat/transcript.ts'

/** With `approval` a command asks for permission. */
export type WaitingQuestion = PendingQuestion & { sessionId: string }
/** `server` is a tool server of a plugin, and `model` a sign-in of the model settings. */
export type WaitingSignIn = { kind: 'connection' | 'server' | 'agent' | 'model'; id: string; name: string; service?: string; account?: string; error?: string }
export type WaitingPage = WaitingApprovals & { questions?: WaitingQuestion[]; signIns?: WaitingSignIn[] }
/** `request` finds the card or question in its chat. One of `approval` and `question` has all of it. */
export type WaitingItem = { key: string; title: string } & (
  | { kind: 'approval' | 'question'; chat: string; request: string; approval?: SavedApproval; question?: WaitingQuestion; signIn?: undefined }
  | { kind: 'sign-in'; chat?: undefined; request?: undefined; approval?: undefined; question?: undefined; signIn: WaitingSignIn })

/** What a list calls it, in the owner's language. */
export const waitingTitle = (item: WaitingItem, language: string) => item.approval ? approvalTitle(item.approval, language) : item.title

function itemsOf(page: WaitingPage): WaitingItem[] {
  return [
    ...(page.approvals ?? []).filter((request: SavedApproval) => request.state === 'waiting').map(approval => ({ key: 'approval/' + approval.id, kind: 'approval' as const, chat: approval.chat, request: approval.id, title: approval.title, approval })),
    ...(page.questions ?? []).map(question => ({
      key: 'question/' + question.sessionId + '/' + question.callId, kind: question.approval ? 'approval' as const : 'question' as const, chat: question.sessionId, request: question.callId, question,
      title: question.approval ? question.approval.reason || question.approval.tool : question.questions[0]?.question ?? '',
    })),
    ...(page.signIns ?? []).map(signIn => ({ key: 'sign-in/' + signIn.kind + '/' + signIn.id, kind: 'sign-in' as const, signIn, title: signIn.name })),
  ]
}

/** Everything that waits for the owner, in every chat. The Host decides what is on it. */
export class WaitingList {
  /** `read` counts the reads. It tells whether the list is newer than something else. */
  private snapshot: { items: WaitingItem[]; error: boolean; read: number } = { items: [], error: false, read: 0 }
  private read = 0
  private listeners = new Set<() => void>()
  private load: () => Promise<WaitingPage>
  private server?: Connection
  private reading?: AbortController
  /** Older answers no longer count. */
  private since = 0
  private readonly kept?: Kept<WaitingPage>
  /** With `kept` it begins with what waited the last time. */
  constructor(load: () => Promise<WaitingPage>, kept?: Kept<WaitingPage>) {
    this.load = load; this.kept = kept
    const page = kept?.read()
    if (page) this.snapshot = { ...this.snapshot, items: itemsOf(page) }
  }
  get = () => this.snapshot
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  asks(chat: string): 'approval' | 'question' | undefined {
    const kinds = this.snapshot.items.filter(item => item.chat === chat).map(item => item.kind)
    return kinds.includes('approval') ? 'approval' : kinds.length ? 'question' : undefined
  }
  refresh = async () => {
    const read = ++this.read
    let next = { ...this.snapshot, error: true, read }
    // The first answer is shown also when more happened meanwhile. A slow line would keep the list empty.
    if (this.snapshot.read) this.reading?.abort()
    const { signal } = this.reading = new AbortController()
    let failed = false, page: WaitingPage | undefined
    try { page = await (this.server ? whenBack(this.load, this.server, { signal }) : this.load()); next = { items: itemsOf(page), error: false, read } } catch { failed = true /* Keeps the list and says so. */ }
    if (failed || signal.aborted ? read !== this.read : read <= Math.max(this.since, this.snapshot.read)) return
    this.snapshot = next
    if (page) this.kept?.write(page)
    this.listeners.forEach(listener => listener())
  }
  /** Reads the list again, and gives the number of that read. */
  look() { void this.refresh(); return this.read }
  follow(events: Connection & { subscribe(key: string, listener: () => void): () => void }) {
    this.server = events
    const stop = events.subscribe('@waiting', () => { void this.refresh() })
    void this.refresh()
    return () => { stop(); this.since = ++this.read; this.reading?.abort() }
  }
}
