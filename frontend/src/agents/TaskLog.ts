import type { AgentCalls, AgentLog, AgentLogEntry } from '../api/agentCalls.ts'

export type TaskLogView = { entries: readonly AgentLogEntry[]; loaded: boolean; failed: boolean; older: 'none' | 'more' | 'loading' | 'failed' }
type Calls = Pick<AgentCalls, 'log' | 'logEntry'>
const page = 40, every = 2500, longest = 30_000
/** Of tools that go on in the background, only the last are looked at again. */
const watched = 3

/** All that an agent said and did, for as long as somebody looks at it. It starts at the end, goes on as
 *  the agent works, and goes back on request. */
export class TaskLog {
  private view: TaskLogView = { entries: [], loaded: false, failed: false, older: 'none' }
  private listeners = new Set<() => void>()
  private edition = ''
  private whole = new Set<number>()
  private call?: AbortController
  private timer?: ReturnType<typeof setTimeout>
  private wait = every
  private calls: Calls
  private id: string
  private active: () => boolean
  private visible: () => boolean
  constructor(calls: Calls, id: string, active: () => boolean, visible: () => boolean) { this.calls = calls; this.id = id; this.active = active; this.visible = visible }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  get = () => this.view
  private set(next: Partial<TaskLogView>) { this.view = { ...this.view, ...next }; this.listeners.forEach(listener => listener()) }

  /** Reads until the returned function is called. */
  open = () => {
    void this.read()
    return () => { clearTimeout(this.timer); this.call?.abort(); this.call = undefined }
  }
  /** Reads again now, such as when the task has ended or after a failure. */
  read = async () => {
    clearTimeout(this.timer); this.call?.abort()
    const call = this.call = new AbortController(), active = this.active()
    try {
      await this.update(call.signal)
      if (call.signal.aborted) return
      this.wait = every
      if (!this.view.loaded || this.view.failed) this.set({ loaded: true, failed: false })
    } catch {
      if (call.signal.aborted) return
      this.set({ failed: true })
      this.wait = Math.min(this.wait * 2, longest)
    }
    if (active || this.view.failed) this.later()
  }
  private later() { this.timer = setTimeout(() => { if (this.visible()) void this.read(); else this.later() }, this.wait) }

  private async update(signal: AbortSignal) {
    const known = this.view.entries
    if (!known.length) { this.begin(await this.calls.log(this.id, undefined, undefined, signal), signal); return }
    const open = known.filter(entry => entry.kind === 'tool' && !entry.outcome).slice(-watched)
    const next = known.at(-1)!.seq + 1
    const [fresh, ...again] = await Promise.all([this.calls.log(this.id, next, page, signal), ...open.map(entry => this.calls.log(this.id, entry.seq, 1, signal))])
    if (signal.aborted) return
    if ([fresh, ...again].some(answer => editionOf(answer) !== this.edition) || fresh.total > next + page) {
      // The places are others now, or so much is new that it starts at the end again.
      this.begin(await this.calls.log(this.id, undefined, undefined, signal), signal)
      return
    }
    this.take([...again.flatMap(answer => answer.entries), ...fresh.entries])
  }
  private begin(answer: AgentLog, signal: AbortSignal) {
    if (signal.aborted) return
    this.edition = editionOf(answer); this.whole.clear()
    this.set({ entries: answer.entries, older: answer.entries[0]?.seq ? 'more' : 'none' })
  }
  private take(entries: AgentLogEntry[]) {
    const all = new Map(this.view.entries.map(entry => [entry.seq, entry]))
    let changed = false
    for (const entry of entries) {
      const known = all.get(entry.seq)
      if (known && (this.whole.has(entry.seq) && known.outcome === entry.outcome || JSON.stringify(known) === JSON.stringify(entry))) continue
      this.whole.delete(entry.seq)
      all.set(entry.seq, entry); changed = true
    }
    if (changed) this.set({ entries: [...all.values()].sort((a, b) => a.seq - b.seq) })
  }

  older = async () => {
    const first = this.view.entries[0]?.seq, { edition } = this
    if (!first || this.view.older === 'loading') return
    this.set({ older: 'loading' })
    try {
      const from = Math.max(0, first - page), answer = await this.calls.log(this.id, from, first - from)
      if (edition !== this.edition) return
      if (editionOf(answer) !== edition) { this.set({ older: 'more' }); void this.read(); return }
      this.take(answer.entries)
      this.set({ older: from ? 'more' : 'none' })
    } catch { if (edition === this.edition) this.set({ older: 'failed' }) }
  }
  /** Gets the texts of an entry that are shortened in the list. */
  async getWhole(seq: number) {
    const { edition } = this, entry = await this.calls.logEntry(this.id, seq)
    if (edition !== this.edition) return
    this.take([entry]); this.whole.add(seq)
  }
}
const editionOf = ({ bootId, edition }: AgentLog) => bootId + '/' + edition
