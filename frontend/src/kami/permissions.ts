// What Kami, apps and people may do now. Each row is changed where it belongs, so this only names the call.
import { saveFetchPermission } from '../apps/fetchPermissions.ts'
import { saveAppGrants, type AppGrants } from '../apps/grants.ts'
import { messagesText, reviewText } from '../agents/review.ts'
import { eventText } from '../chat/cards/event.ts'
import { channelCalls, connectionCalls, type ConnectionAccess } from '../api/connectionCalls.ts'

export type Permission = {
  kind: 'account' | 'server' | 'app' | 'site' | 'person' | 'task'; id: string; title: string
  /** `free` changes something without asking. */
  reach: 'free' | 'asks' | 'reads'
  service?: string; account?: string; access?: ConnectionAccess; shell?: boolean
  grants?: AppGrants; address?: string; sentence?: string; until?: string
  /** What a scheduled task may do each time, or who gets its messages. */
  always?: string; message?: boolean
  /** Kami may do `always` in every chat, and not only one task. */
  anywhere?: string
}
export type Permissions = { permissions: Permission[]; typedYes: boolean }
type Request = <T>(path: string, init?: RequestInit) => Promise<T>
type T = (text: string, values?: Record<string, string | number>) => string

const body = (method: string, value: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
export type PermissionCalls = ReturnType<typeof permissionsApi>
export const permissionsApi = (request: Request) => ({
  list: () => request<Permissions>('/v1/permissions'),
  access: (id: string, access: ConnectionAccess) => connectionCalls(request).update(id, { access }),
  grants: (id: string, grants: AppGrants) => saveAppGrants(request, id, grants),
  site: (id: string, address: string, allowChanges: boolean) => saveFetchPermission(request, id, { address, allowChanges }),
  end: (id: string) => channelCalls(request).endRule(id),
  endTask: (id: string) => request<unknown>('/v1/approvals/standing/' + encodeURIComponent(id), { method: 'DELETE' }),
  typedYes: (typedYes: boolean) => request<unknown>('/v1/approvals/settings', body('PUT', { typedYes })),
})

export const permissionKey = ({ kind, id, address = '' }: Permission) => [kind, id, address].join('/')
const reaches: Record<Permission['reach'], string> = { free: 'Without asking', asks: 'Asks before what can’t be undone', reads: 'Changes nothing' }

/** What can be switched for an app. The accounts and addresses are chosen in the app's own menu. */
export const grantSwitches = (grants: AppGrants): { field: 'allowAsk' | 'allowJobs' | 'allowConnectionWrites'; label: string }[] => [
  { field: 'allowAsk', label: 'May ask the AI model' }, { field: 'allowJobs', label: 'May run by itself' },
  ...(grants.connections.length ? [{ field: 'allowConnectionWrites' as const, label: 'May change these accounts' }] : []),
]
/** What a row says below its name. `all` has the accounts that an app may use. */
export function permissionWords(row: Permission, all: Permission[], t: T, language: string): string[] {
  if (row.kind === 'account') return row.account && row.account !== row.title ? [row.account] : []
  if (row.kind === 'server') return [t('Asks before every change')]
  if (row.kind === 'site') return [row.address!]
  if (row.anywhere) return [...(row.account && row.account !== row.title ? [row.account] : []), row.anywhere === 'events' ? eventText(language, 'may') : reviewText(language, 'mayAct', row.always)]
  if (row.kind === 'task') return [row.message ? messagesText(language, 'mayMessage', row.always) : reviewText(language, 'mayAct', row.always)]
  if (row.kind === 'person') return [row.sentence ?? '', row.until ? t('Until {date}', { date: new Date(row.until).toLocaleDateString(language, { dateStyle: 'medium' }) }) : ''].filter(Boolean)
  const { connections = [], networkOrigins = [] } = row.grants ?? {}
  const accounts = connections.map(id => all.find(other => other.kind === 'account' && other.id === id)?.title ?? id)
  return [accounts.length && t('Uses {names}', { names: accounts.join(', ') }), networkOrigins.length && t('Reaches {names}', { names: networkOrigins.join(', ') })].filter(line => typeof line === 'string')
}
/** One line about what the owner's most far-reaching choice is. */
export function reachText(rows: Permission[], t: T) {
  const free = rows.filter(row => row.kind === 'account' && row.reach === 'free').length
  if (free === 1) return t('Never asks in one account')
  if (free) return t('Never asks in {count} accounts', { count: free })
  return t('Asks before what can’t be undone')
}

export type PermissionsView = Partial<Permissions> & { failed: boolean; /** The rows that are being changed. */ busy: readonly string[]; problem: string }
/** Reads the permissions, and makes one change after another. */
export class PermissionsManager {
  private view: PermissionsView = { failed: false, busy: [], problem: '' }
  private readonly listeners = new Set<() => void>()
  // What was turned off here stays in sight, so that it can be turned on again.
  private readonly touched = new Map<string, Permission>()
  // A row stays where it was found until the page is opened again, also when it is changed.
  private readonly places = new Map<string, Permission['reach']>()
  private reads = 0
  readonly calls: PermissionCalls
  /** `last` is what it was the last time. */
  constructor(calls: PermissionCalls, last?: Permissions) { this.calls = calls; if (Array.isArray(last?.permissions)) this.view = { ...this.view, permissions: last.permissions, typedYes: last.typedYes } }
  get = () => this.view
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private show(next: Partial<PermissionsView>) { this.view = { ...this.view, ...next }; this.listeners.forEach(listener => listener()) }

  refresh = async () => {
    const read = ++this.reads
    try {
      const { permissions, typedYes } = await this.calls.list()
      if (read !== this.reads) return
      const there = new Set(permissions.map(permissionKey))
      for (const row of permissions) if (!this.places.has(permissionKey(row))) this.places.set(permissionKey(row), row.reach)
      this.show({ permissions: [...permissions, ...[...this.touched].filter(([key]) => !there.has(key)).map(([, row]) => row)], typedYes, failed: false })
    } catch { if (read === this.reads) this.show({ failed: true }) }
  }
  /** Begins a new visit of the page. */
  open() { this.touched.clear(); this.places.clear(); this.show({ problem: '' }); void this.refresh() }

  /** The rows by how far they reach, the farthest first. */
  groups() {
    const rows = [...this.view.permissions ?? []].sort((a, b) => a.title.localeCompare(b.title))
    return (Object.keys(reaches) as Permission['reach'][])
      .map(reach => ({ reach, title: reaches[reach], rows: rows.filter(row => (this.places.get(permissionKey(row)) ?? row.reach) === reach) })).filter(group => group.rows.length)
  }
  private last: Promise<void> = Promise.resolve()
  private change(key: string, work: () => Promise<unknown>, off?: Permission) {
    if (this.view.busy.includes(key)) return this.last
    this.show({ busy: [...this.view.busy, key], problem: '' })
    return this.last = this.last.then(async () => {
      try { await work(); if (off) this.touched.set(key, off) }
      catch { this.show({ problem: key }) }
      await this.refresh()
      this.show({ busy: this.view.busy.filter(other => other !== key) })
    })
  }
  access = (row: Permission, access: ConnectionAccess) => this.change(permissionKey(row), () => this.calls.access(row.id, access))
  grant = (row: Permission, field: 'allowAsk' | 'allowJobs' | 'allowConnectionWrites', on: boolean) => {
    const grants = { ...row.grants!, [field]: on }
    return this.change(permissionKey(row), () => this.calls.grants(row.id, grants), { ...row, grants })
  }
  site = (row: Permission, on: boolean) => this.change(permissionKey(row), () => this.calls.site(row.id, row.address!, on), { ...row, reach: on ? 'free' : 'asks' })
  end = (row: Permission) => this.change(permissionKey(row), () => row.kind === 'task' ? this.calls.endTask(row.id) : this.calls.end(row.id))
  typedYes = (on: boolean) => this.change('typedYes', () => this.calls.typedYes(on))
}
