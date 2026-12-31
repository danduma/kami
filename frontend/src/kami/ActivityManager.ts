import type { Kept } from '../kept.ts'
import type { Schedule } from '../tasks/schedules.ts'
import type { Activity, ActivityCalls, ActivityKind, ActivityPage } from './activity.ts'

export type ActivityList = {
  entries: Activity[]; next?: string; missing: ActivityKind[]
  loaded: boolean; failed: boolean; /** Older entries are on their way, or could not be read. */ older: '' | 'loading' | 'failed'
  schedules: Schedule[]; /** The schedules were read, now or the last time. */ planned: boolean
}
export type KeptActivity = Pick<ActivityList, 'entries' | 'schedules'>
type Events = { subscribe(key: string, listener: () => void): () => void }
const newer = (a: Activity, b: Activity) => b.at - a.at || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0)

/** What Kami did, for as long as the account is open. It is read while its sheet is shown, and the
 *  last list stays until a newer one is here. */
export class ActivityManager {
  private list: ActivityList = { entries: [], missing: [], loaded: false, failed: false, older: '', schedules: [], planned: false }
  private readonly listeners = new Set<() => void>()
  private readonly details = new Map<string, string>()
  private reads = 0
  private planned = 0
  /** The reads that are shown. */
  private shown = { page: 0, plan: 0 }
  private calls: ActivityCalls
  private readonly kept?: Kept<KeptActivity>
  /** With `kept` it begins with what was there last. */
  constructor(calls: ActivityCalls, kept?: Kept<KeptActivity>) {
    this.calls = calls; this.kept = kept
    const copy = kept?.read()
    if (Array.isArray(copy?.entries) && Array.isArray(copy.schedules)) this.list = { ...this.list, ...copy, loaded: true, planned: true }
  }

  get = () => this.list
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private show(next: Partial<ActivityList>) { this.list = { ...this.list, ...next }; this.listeners.forEach(listener => listener()) }
  private keep() { if (this.list.loaded && this.list.planned) this.kept?.write({ entries: this.list.entries.slice(0, 30), schedules: this.list.schedules }) }

  /** Reads the newest page. An answer counts unless a newer one is here, so that a slow line shows something while more happens. */
  refresh = async () => {
    const read = ++this.reads
    try {
      const page = await this.calls.page()
      if (read > this.shown.page) { this.shown.page = read; this.show({ ...this.joined(page), missing: page.missing ?? [], loaded: true, failed: false }); this.keep() }
    } catch { if (read === this.reads) this.show({ failed: true }) }
  }
  /** Puts the newest page over the list. An entry that came again, such as a task that ran once more, is there once. */
  private joined({ entries: page, next, missing = [] }: ActivityPage): Pick<ActivityList, 'entries' | 'next'> {
    const { entries: known } = this.list, last = page.at(-1), ids = new Set(page.map(entry => entry.id))
    // A kind that could not be read stays as it was.
    const kept = known.filter(entry => !ids.has(entry.id) && missing.includes(entry.kind))
    const older = last && next ? known.filter(entry => !ids.has(entry.id) && newer(entry, last) > 0 && !missing.includes(entry.kind)) : []
    // More came than one page holds, so what is known does not follow on it.
    if (last && next && known.length && newer(known[0], last) > 0) return { entries: page, next }
    return { entries: [...page, ...older, ...kept].sort(newer), next: older.length ? this.list.next : next }
  }
  /** Reads what is older than the list. */
  more = async () => {
    const { next, older } = this.list
    if (!next || older === 'loading') return
    this.show({ older: 'loading' })
    try {
      const page = await this.calls.page(next)
      // A newer list has its own end by now.
      if (this.list.next !== next) { this.show({ older: '' }); return }
      const ids = new Set(this.list.entries.map(entry => entry.id))
      this.show({ entries: [...this.list.entries, ...page.entries.filter(entry => !ids.has(entry.id))], next: page.next, older: '' })
    } catch { this.show({ older: 'failed' }) }
  }
  private plan = async () => {
    const read = ++this.planned
    try { const schedules = await this.calls.schedules(); if (read > this.shown.plan) { this.shown.plan = read; this.show({ schedules, planned: true }); this.keep() } } catch { /* The page Plans says what is wrong. */ }
  }
  /** The text of a request or a change. It never changes once it is over. */
  detail = async (id: string) => {
    const known = this.details.get(id)
    if (known !== undefined) return known
    const text = await this.calls.detail(id)
    this.details.set(id, text)
    return text
  }
  /** Takes back what Kami learned. */
  unlearn = async (lesson: string) => { await this.calls.unlearn(lesson); await this.refresh() }
  /** Keeps the list up to date while its sheet is open. */
  follow(events: Events & { connecting: boolean }, tasks?: Events & { tasks: { rows: { id: string; active: boolean }[] } }) {
    const working = () => tasks?.tasks.rows.filter(row => row.active).map(row => row.id).join() ?? ''
    let before = working()
    const read = () => { void this.refresh() }, stops = [
      events.subscribe('@activity', read), events.subscribe('@waiting', read), events.subscribe('@schedule', () => { void this.plan() }),
      events.subscribe('@connection', () => { if (!events.connecting) { read(); void this.plan() } }),
      tasks?.subscribe('tasks', () => { const now = working(); if (now !== before) { before = now; read() } }),
    ]
    read(); void this.plan()
    return () => { stops.forEach(stop => stop?.()); this.shown = { page: ++this.reads, plan: ++this.planned } }
  }
}
