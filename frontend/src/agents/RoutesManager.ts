import type { ChatQuestion, ChatRoute, Route, RouteCalls, RouteChoices, RoutesView } from '../api/routeCalls.ts'
import { questionsAfter } from './routes.ts'

/** Something about the harnesses that the owner should know, until the Host says it is over. */
export type RouteNotice =
  | { key: string; kind: 'warning'; level: 'low' | 'out'; text: string; window?: string; resetsAt?: string }
  | { key: string; kind: 'rolledback'; cli: string; version?: string; previous?: string; failure?: string }
/** No harness can take a chat's turn now. */
export type RouteWaiting = { reasons: string[]; resetsAt?: string }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const retry = 5000

/** Owns the choices of harness: the account's (chat '') and those of the chats that are shown.
 *  A component subscribes to routes/<chat> (routes/ for the account) or notices. */
export class RoutesManager {
  notices: RouteNotice[] = []
  private views = new Map<string, RoutesView>()
  private problems = new Map<string, string>()
  private waits = new Map<string, RouteWaiting>()
  private watched = new Map<string, number>()
  /** One read at a time per chat; a read asked for meanwhile happens once afterwards. */
  private reading = new Map<string, { again: boolean; call: AbortController }>()
  /** A save makes reads that began before it worthless. */
  private generations = new Map<string, number>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private listeners = new Map<string, Set<() => void>>()
  private calls: RouteCalls
  private visible: () => boolean
  private started = false
  private connected = false
  private lost = false

  private last?: (chat: string) => RoutesView | undefined
  /** `last` gives what a view was the last time, to begin with. */
  constructor(calls: RouteCalls, visible: () => boolean = () => true, last?: (chat: string) => RoutesView | undefined) { this.calls = calls; this.visible = visible; this.last = last }

  subscribe(key: string, listener: () => void) {
    let listeners = this.listeners.get(key)
    if (!listeners) this.listeners.set(key, listeners = new Set())
    listeners.add(listener)
    return () => { listeners.delete(listener); if (!listeners.size && this.listeners.get(key) === listeners) this.listeners.delete(key) }
  }
  private notify(key: string) { this.listeners.get(key)?.forEach(listener => listener()) }

  view(chat = '') {
    const copy = this.views.has(chat) ? undefined : this.last?.(chat)
    // Only the Host knows whether a question still waits.
    if (copy?.options) this.views.set(chat, copy.chat?.questions?.length ? { ...copy, chat: { ...copy.chat, questions: [] } } : copy)
    return this.views.get(chat)
  }
  problem(chat = '') { return this.problems.get(chat) ?? '' }
  waiting(chat: string) { return this.waits.get(chat) }

  start() {
    this.started = true
    for (const chat of this.watched.keys()) void this.read(chat)
    return () => {
      this.started = false
      for (const timer of this.timers.values()) clearTimeout(timer)
      for (const { call } of this.reading.values()) call.abort()
      this.timers.clear(); this.reading.clear()
    }
  }
  /** Keeps a chat's view (or the account's) current until the returned function is called. */
  watch(chat = '') {
    this.watched.set(chat, (this.watched.get(chat) ?? 0) + 1)
    void this.read(chat)
    let closed = false
    return () => {
      if (closed) return
      closed = true
      const count = (this.watched.get(chat) ?? 1) - 1
      if (count) this.watched.set(chat, count)
      else { this.watched.delete(chat); clearTimeout(this.timers.get(chat)); this.timers.delete(chat) }
    }
  }

  /** The Host's stream has opened or was lost. What changed meanwhile is unknown, so all is read again. */
  connection(live: boolean) {
    if (!live) this.lost ||= this.connected
    this.connected = live
    if (!live || !this.started) return
    // A read that began on the lost connection may never end.
    const { lost } = this
    this.lost = false
    for (const chat of this.watched.keys()) { if (lost) { this.reading.get(chat)?.call.abort(); this.reading.delete(chat) } void this.read(chat) }
  }

  /** An event of the Host about routes, chat questions or agents. */
  received(type: string, data: unknown) {
    const event = (data ?? {}) as Record<string, unknown>
    const chat = typeof event.chat === 'string' ? event.chat : ''
    if (type === 'chat.route.changed' && chat) {
      this.waits.delete(chat)
      this.patch(chat, patchRoute(event))
      return this.reread(chat)
    }
    if (type === 'chat.route.waiting' && chat) {
      this.waits.set(chat, { reasons: Array.isArray(event.reasons) ? event.reasons as string[] : [], ...typeof event.resetsAt === 'string' && { resetsAt: event.resetsAt } })
      this.notify('routes/' + chat)
      return
    }
    if (type.startsWith('chat.question.') && chat) {
      const question = data as ChatQuestion
      this.patch(chat, current => ({ questions: questionsAfter(current.questions ?? [], type, question) }))
      return this.reread(chat)
    }
    if (type === 'route.warning' && typeof event.key === 'string') {
      const { key, level, text, window, resetsAt } = event as Record<string, string>
      this.setNotice({ key, kind: 'warning', level: level === 'out' ? 'out' : 'low', text: text ?? '', window, resetsAt })
    } else if (type === 'route.warning.cleared' && typeof event.key === 'string') {
      this.dropNotice(event.key)
    } else if (type === 'agent.update.rolledback' && typeof event.cli === 'string') {
      const { cli, version, previous, failure } = event as Record<string, string>
      this.setNotice({ key: 'update:' + cli, kind: 'rolledback', cli, version, previous, failure })
    } else if (type === 'agent.update.completed' && typeof event.cli === 'string') {
      this.dropNotice('update:' + event.cli)
    } else if (!type.startsWith('agent.') && !type.startsWith('route.')) return
    // Health, quota, sign-ins and versions are in every view.
    for (const watched of this.watched.keys()) void this.read(watched)
  }
  dismiss(key: string) { this.dropNotice(key) }

  async save(choices: RouteChoices) {
    const generation = this.bump('')
    const view = await this.calls.save(choices)
    this.take('', view, generation)
    return view
  }
  /** `{ engine: 'native' }` returns the chat to Kami. A running turn finishes first. */
  async saveChat(chat: string, route: Route) {
    const generation = this.bump(chat)
    const view = await this.calls.saveChat(chat, route)
    this.take(chat, view, generation)
    return view
  }
  async answer(chat: string, question: string, answer: string) {
    const generation = this.bump(chat)
    // The card goes at once. Another device may have answered it already.
    this.patch(chat, current => ({ questions: (current.questions ?? []).filter(item => item.id !== question) }))
    try { this.take(chat, await this.calls.answer(chat, question, answer), generation) }
    catch (error) { void this.read(chat); throw error }
  }

  private bump(chat: string) {
    const generation = (this.generations.get(chat) ?? 0) + 1
    this.generations.set(chat, generation)
    return generation
  }
  private reread(chat: string) { if (this.watched.has(chat)) void this.read(chat) }
  private async read(chat: string): Promise<void> {
    if (!this.started) return
    const running = this.reading.get(chat)
    if (running) { running.again = true; return }
    clearTimeout(this.timers.get(chat))
    const state = { again: false, call: new AbortController() }, { signal } = state.call
    this.reading.set(chat, state)
    try {
      do {
        state.again = false
        const generation = this.generations.get(chat) ?? 0
        try {
          const view = await this.calls.view(chat, signal)
          if (signal.aborted) return
          if (generation === (this.generations.get(chat) ?? 0)) this.take(chat, view, generation)
          else state.again = true
        } catch (error) {
          if (signal.aborted) return
          const problem = (error as { message?: string } | null)?.message === 'agents_unavailable' ? 'unavailable' : 'failed'
          if (this.problems.get(chat) !== problem) { this.problems.set(chat, problem); this.notify('routes/' + chat) }
          this.timers.set(chat, setTimeout(() => { if (this.watched.has(chat) && this.visible()) void this.read(chat) }, retry))
          return
        }
      } while (state.again && this.watched.has(chat))
    } finally { if (this.reading.get(chat) === state) this.reading.delete(chat) }
  }
  private take(chat: string, view: RoutesView, generation: number) {
    if (generation < (this.generations.get(chat) ?? 0)) return
    const problem = this.problems.delete(chat)
    // A save for one chat also tells what the account's options are.
    if (chat && this.views.has('')) {
      const account = this.views.get('')!, { chat: _, ...shared } = view
      if (!same(account, shared)) { this.views.set('', shared); this.notify('routes/') }
    }
    if (!problem && same(this.views.get(chat), view)) return
    this.views.set(chat, view)
    this.notify('routes/' + chat)
  }
  private patch(chat: string, change: (current: ChatRoute) => Partial<ChatRoute>) {
    const view = this.views.get(chat)
    if (!view?.chat) return
    this.views.set(chat, { ...view, chat: { ...view.chat, ...change(view.chat) } })
    this.notify('routes/' + chat)
  }
  private setNotice(notice: RouteNotice) {
    const at = this.notices.findIndex(item => item.key === notice.key)
    if (at >= 0 && same(this.notices[at], notice)) return
    this.notices = at >= 0 ? this.notices.map((item, index) => index === at ? notice : item) : [...this.notices, notice]
    this.notify('notices')
  }
  private dropNotice(key: string) {
    if (!this.notices.some(item => item.key === key)) return
    this.notices = this.notices.filter(item => item.key !== key)
    this.notify('notices')
  }
}

/** What a chat.route.changed event says at once, before the view is read again. */
function patchRoute(event: Record<string, unknown>) {
  return (): Partial<ChatRoute> => {
    if (typeof event.active === 'string') return { active: event.active, reason: typeof event.reason === 'string' ? event.reason : '', pending: '' }
    const pending = typeof event.pending === 'string' ? event.pending : ''
    return event.preferred && typeof event.preferred === 'object' ? { preferred: event.preferred as Route, pending } : { pending }
  }
}
