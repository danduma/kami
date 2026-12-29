import type { AppRequest } from './bridge.ts'
import { compare, isRefusal, matches, recordErrorCode, type AppRecord, type RecordMutation, type RecordStatus } from './records.ts'

/** What an app keeps of data that is not its own: the last answers and the changes that wait. */
export type SourceSnapshot = {
  answers: { path: string; value: unknown }[]
  queue: { path: string; changes: RecordMutation[]; refusal?: string }[]
}
export type SourceStorage = { read(id: string): Promise<SourceSnapshot | undefined>; write(id: string, value: SourceSnapshot): Promise<void>; remove(id: string): Promise<void> }

const kept = { answers: 80, bytes: 3_000_000 }
/** After this long, a page gets its last answer and hears of the new one when it is there. */
const patience = 2500

/** `linked/travel` of `/linked/travel/records/trips?limit=5` */
const sourceOf = (path: string) => path.split(/[/?]/).slice(1, 3).join('/')

/**
 * Data of another app or a shared database, for one app. Unlike the app's own records it is
 * never copied as a whole: the Host answers, and only the last answers stay for offline use.
 */
export class AppSources {
  private state: SourceSnapshot = { answers: [], queue: [] }
  private loaded: Promise<void>
  private saving: Promise<unknown> = Promise.resolve()
  private listeners = new Set<(source?: string) => void>()
  /** The app behind each link, from the Host's answers. */
  private owners = new Map<string, string>()
  private flight?: Promise<void>
  private stopped = false
  private id: string
  private base: string
  private network: AppRequest
  private storage?: SourceStorage
  constructor(id: string, base: string, network: AppRequest, storage?: SourceStorage) {
    this.id = id; this.base = base; this.network = network; this.storage = storage
    this.loaded = Promise.resolve(storage?.read(id)).then(saved => {
      if (!saved) return
      this.state = saved
      for (const { path, value } of saved.answers) this.learn(path, value)
    }).catch(() => {})
  }
  /** Tells which source is to be read again; without one, all of them. */
  watch(tell: (source?: string) => void) { this.listeners.add(tell); return () => { this.listeners.delete(tell) } }
  private notify(source?: string) { for (const tell of this.listeners) tell(source) }
  /** Another app saved something, or it is gone. */
  appChanged(app: string) { for (const [source, owner] of this.owners) if (owner === app) this.notify(source) }
  sharedChanged(name: string) { this.notify('shared/' + encodeURIComponent(name)) }
  /** Permissions changed, or announcements may have been missed. */
  anythingChanged() { this.notify() }
  async remove() { this.stopped = true; this.listeners.clear(); await this.saving.catch(() => {}); await this.storage?.remove(this.id) }

  private learn(path: string, value: unknown) {
    const owner = (value as { source?: unknown } | null)?.source
    if (typeof owner === 'string') this.owners.set(sourceOf(path), owner)
  }
  private save() {
    let bytes = 0
    this.state.answers = this.state.answers.slice(0, kept.answers).filter((answer, n) => (bytes += JSON.stringify(answer.value).length) <= kept.bytes || !n)
    const next = this.saving.catch(() => {}).then(() => this.stopped ? undefined : this.storage?.write(this.id, structuredClone(this.state)))
    this.saving = next
    return next
  }

  async status(): Promise<RecordStatus> {
    await this.loaded
    const count = (batches: SourceSnapshot['queue']) => batches.reduce((n, batch) => n + batch.changes.length, 0)
    const refused = this.state.queue.filter(batch => batch.refusal)
    return { pending: count(this.state.queue), ...(refused.length ? { refused: count(refused), error: refused[0].refusal } : {}) }
  }
  async discardRefused() {
    await this.loaded
    const sources = new Set(this.state.queue.filter(batch => batch.refusal).map(batch => sourceOf(batch.path)))
    this.state.queue = this.state.queue.filter(batch => !batch.refusal)
    await this.save()
    sources.forEach(source => this.notify(source))
  }

  /** `path` is below the app, such as `/shared/company/records/parties?limit=50`. */
  async request<T>(path: string, options?: RequestInit): Promise<T> {
    await this.loaded
    if ((options?.method ?? 'GET') === 'GET') return this.read<T>(path)
    if (/^\/[^/]+\/[^/]+\/records$/.test(path)) return { results: await this.mutate(path, JSON.parse(String(options?.body)).changes) } as T
    return this.network<T>(this.base + path, options)
  }

  private async read<T>(path: string): Promise<T> {
    const last = this.state.answers.find(answer => answer.path === path)
    const fresh = this.network<T>(this.base + path).then(value => {
      this.learn(path, value)
      const changed = JSON.stringify(last?.value) !== JSON.stringify(value)
      this.state.answers = [{ path, value }, ...this.state.answers.filter(answer => answer.path !== path)]
      if (changed) void this.save()?.catch(() => {})
      return { value, changed }
    })
    const answer = (value: unknown) => this.overlay(path, structuredClone(value)) as T
    if (!last) return answer((await fresh).value)
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>(resolve => { timer = setTimeout(() => resolve('late'), patience) })
    try {
      const first = await Promise.race([fresh, late])
      if (first !== 'late') return answer(first.value)
      void fresh.then(({ changed }) => { if (changed) this.notify(sourceOf(path)) }, error => { if (isRefusal(error)) this.forget(path) })
      return answer(last.value)
    } catch (error) {
      // The Host said no, so what was read before must not be shown either.
      if (isRefusal(error)) { this.forget(path); throw error }
      return answer(last.value)
    } finally { clearTimeout(timer) }
  }
  private forget(path: string) {
    this.state.answers = this.state.answers.filter(answer => answer.path !== path)
    void this.save()?.catch(() => {})
  }

  /** Shows changes that wait for a connection in the answers that they belong to. */
  private overlay(path: string, value: unknown) {
    const [where, search = ''] = path.split('?'), [, kind, name, what, collection, id] = where.split('/')
    if (what !== 'records' || !this.state.queue.length) return value
    const changes = this.state.queue.filter(batch => batch.path === `/${kind}/${name}/records`).flatMap(batch => batch.changes)
      .filter(change => change.collection === decodeURIComponent(collection))
    if (!changes.length) return value
    const merge = (row: AppRecord, change: RecordMutation) => ({ ...row, value: { ...row.value, ...change.value } })
    if (id !== undefined) return changes.filter(change => change.id === decodeURIComponent(id)).reduce(merge, value as AppRecord)
    const query = new URLSearchParams(search), answer = value as { records: AppRecord[] }
    const filter = JSON.parse(query.get('where') ?? '{}') as Record<string, unknown>
    let added = false
    for (const change of changes) {
      const at = answer.records.findIndex(row => row.id === change.id)
      if (change.operation === 'delete') { if (at >= 0) answer.records.splice(at, 1); continue }
      if (at >= 0) answer.records[at] = merge(answer.records[at], change)
      else if (change.operation === 'put' && !query.get('q') && !Number(query.get('offset')) && fits(change.value ?? {}, filter)) {
        answer.records.push(waiting(change)); added = true
      }
    }
    const field = query.get('orderBy')?.replace(/^-/, ''), direction = query.get('orderBy')?.startsWith('-') ? -1 : 1
    if (added && field) answer.records.sort((a, b) => compare(a.value[field], b.value[field]) * direction || compare(a.id, b.id))
    return answer
  }

  private async mutate(path: string, given: RecordMutation[]): Promise<{ record: AppRecord }[]> {
    const changes = structuredClone(given)
    if (!Array.isArray(changes) || changes.some(c => !c.changeId || !c.id || !c.collection || !['put', 'patch', 'delete'].includes(c.operation))) throw Error('invalid_mutation')
    const batch: SourceSnapshot['queue'][number] = { path, changes }
    // Kept before it is sent, so that closing the app loses nothing.
    this.state.queue.push(batch)
    try { await this.save() } catch (error) { this.state.queue = this.state.queue.filter(b => b !== batch); throw error }
    if (this.state.queue.some(b => b !== batch && !b.refusal)) await this.sync().catch(() => {})
    if (!this.state.queue.includes(batch)) return changes.map(change => ({ record: this.shown(path, change) }))
    try {
      const sent = await this.send(batch)
      return sent.results
    } catch (error) {
      if (!isRefusal(error)) { this.notify(sourceOf(path)); return changes.map(change => ({ record: this.shown(path, change) })) }
      // The page is still there to hear of it, so nothing has to wait for the owner.
      this.state.queue = this.state.queue.filter(b => b !== batch)
      void this.save()?.catch(() => {})
      this.notify(sourceOf(path))
      throw error
    }
  }
  private shown(path: string, change: RecordMutation): AppRecord {
    const [, kind, name] = path.split('/'), at = `/${kind}/${name}/records/${encodeURIComponent(change.collection)}`
    for (const answer of this.state.answers) {
      if (answer.path === at + '/' + encodeURIComponent(change.id)) return this.overlay(answer.path, structuredClone(answer.value)) as AppRecord
      const row = answer.path.split('?')[0] === at ? (answer.value as { records: AppRecord[] }).records.find(r => r.id === change.id) : undefined
      if (row) return { ...row, value: { ...row.value, ...change.value } }
    }
    return waiting(change)
  }
  private async send(batch: SourceSnapshot['queue'][number]) {
    const sent = await this.network<{ results: { record: AppRecord }[] }>(this.base + batch.path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes: batch.changes }) })
    this.state.queue = this.state.queue.filter(b => b !== batch)
    await this.save()
    this.notify(sourceOf(batch.path))
    return sent
  }
  /** Sends what waits, in order. A refusal is kept for the owner and does not hold up the rest. */
  sync(): Promise<void> {
    return this.flight ??= (async () => {
      await this.loaded
      for (;;) {
        const batch = this.state.queue.find(b => !b.refusal)
        if (!batch || this.stopped) return
        try { await this.send(batch) } catch (error) {
          if (!isRefusal(error)) throw error
          batch.refusal = recordErrorCode(error)
          await this.save()
          this.notify(sourceOf(batch.path))
        }
      }
    })().finally(() => { this.flight = undefined })
  }
}

const waiting = (change: RecordMutation): AppRecord => ({ collection: change.collection, id: change.id, value: { ...change.value }, deleted: false, position: 0, updatedAt: '' })
const fits = (value: Record<string, unknown>, filter: Record<string, unknown>) => { try { return matches(value, filter) } catch { return false } }
