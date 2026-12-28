// What Kami did, as the web and the phone show it. The Host decides what is on the list.
import type { Schedule } from '../tasks/schedules.ts'
import { lessonText } from '../chat/cards/lesson.ts'

export type ActivityKind = 'task' | 'approval' | 'scheduled' | 'change' | 'site'
export type Activity = {
  id: string; kind: ActivityKind; at: number; title: string; text?: string
  state: 'done' | 'failed' | 'unclear' | 'refused' | 'stopped'
  /** Absent if the chat is gone. */
  chat?: string; chatTitle?: string
  task?: string; job?: string; app?: string; message?: string; seq?: number
  /** The account that it was done in. */
  connection?: string; service?: string; name?: string
  /** Somebody else who allowed it. */
  person?: string
  /** What Kami learned, by the name that undoes it. */
  lesson?: string; undone?: boolean
  detail?: string
}
export type ActivityPage = { entries: Activity[]; next?: string; missing?: ActivityKind[] }
type Request = <T>(path: string, init?: RequestInit) => Promise<T>
type T = (text: string, values?: Record<string, string | number>) => string

export type ActivityCalls = ReturnType<typeof activityApi>
export const activityApi = (request: Request) => ({
  page: (before?: string) => request<ActivityPage>('/v1/activity' + (before ? '?' + new URLSearchParams({ before }) : '')),
  detail: async (id: string) => (await request<Activity>('/v1/activity/' + encodeURIComponent(id))).detail ?? '',
  unlearn: (lesson: string) => request<void>('/v1/memory/lessons/' + encodeURIComponent(lesson), { method: 'DELETE' }),
  schedules: async () => (await request<{ tasks: Schedule[] | null }>('/v1/host/schedules')).tasks ?? [],
})

/** One line of the list. Changes that were made one after another in the same account and chat are one. */
export type ActivityRow = { key: string; entries: Activity[] }
export type ActivityDay = { key: string; at: number; rows: ActivityRow[] }

const dayOf = (at: number) => { const date = new Date(at); return [date.getFullYear(), date.getMonth(), date.getDate()].join('-') }
const together = (a: Activity, b: Activity) => a.kind === 'change' && b.kind === 'change' && a.connection === b.connection && a.chat === b.chat && a.chatTitle === b.chatTitle

/** The list by days, in the time zone of the device. The entries come newest first. */
export function activityDays(entries: Activity[]): ActivityDay[] {
  const days: ActivityDay[] = []
  for (const entry of entries) {
    const key = dayOf(entry.at)
    let day = days.at(-1)
    if (day?.key !== key) days.push(day = { key, at: entry.at, rows: [] })
    const last = day.rows.at(-1)
    if (last && together(last.entries[0], entry)) last.entries.push(entry)
    else day.rows.push({ key: '', entries: [entry] })
  }
  // A fold is named after its oldest entry, so that it stays open while newer ones come.
  for (const day of days) for (const row of day.rows) row.key = row.entries.at(-1)!.id
  return days
}
export function dayTitle(at: number, language: string, t: T, now = new Date()) {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (dayOf(at) === dayOf(now.getTime())) return t('Today')
  if (dayOf(at) === dayOf(yesterday.getTime())) return t('Yesterday')
  const date = new Date(at)
  return date.toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}
export const clock = (at: number, language: string) => new Date(at).toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' })

const states = { failed: 'Failed', unclear: 'It is not clear if this happened', refused: 'You refused this', stopped: 'Stopped' } as const
/** What stands in a row besides its icon. `state` is said in words unless all went well. */
export function rowText({ entries }: ActivityRow, t: T, language: string) {
  const [entry] = entries, many = entries.length > 1
  const state = entry.undone ? lessonText(language, 'undone') : entry.state === 'done' ? '' : entry.state === 'refused' && entry.person ? t('{name} refused this', { name: entry.person }) : t(states[entry.state])
  return {
    title: many ? t('{count} changes in {name}', { count: entries.length, name: entry.name ?? '' }) : entry.kind === 'scheduled' && entry.title === 'Scheduled task' ? t(entry.title) : entry.title,
    state: many ? '' : state,
    text: many ? [...new Set(entries.map(item => item.title))].slice(0, 3).join(' · ') : entry.kind === 'site' ? t('Filled something in on this site') : entry.text ?? '',
    place: [clock(entry.at, language), !many && entry.name, entry.chatTitle, entry.state === 'done' && entry.person && t('Allowed by {name}', { name: entry.person })].filter(Boolean).join(' · '),
  }
}
/** A request, or a change that nobody was asked about, shows first what it was. */
export const unfolds = ({ entries: [entry] }: ActivityRow) => entry.kind === 'approval' || entry.kind === 'change'
/** Where an entry is in its chat, as the chat finds it. */
export const placeIn = (entry: Activity): { chat: string; id?: string; seq?: number } | undefined => entry.chat ? {
  chat: entry.chat, seq: entry.seq,
  id: entry.kind === 'approval' ? entry.id.slice('approval:'.length) : entry.kind === 'task' ? entry.task : entry.message,
} : undefined
/** The newest task on each app. Only that one can be undone. */
export function newestOfApps(entries: Activity[]) {
  const seen = new Set<string>(), newest = new Set<string>()
  for (const { id, app } of entries) if (app && !seen.has(app)) { seen.add(app); newest.add(id) }
  return newest
}

/** The scheduled tasks that come next. */
export const comingUp = (tasks: Schedule[], count = 3) => tasks
  .filter(task => task.status === 'active' && Date.parse(task.record.scheduledAt) > 0)
  .sort((a, b) => Date.parse(a.record.scheduledAt) - Date.parse(b.record.scheduledAt)).slice(0, count)

/** One true line about Kami. `check` is when it next looks after things by itself. */
export function kamiStatus({ connected, tasks, answering, check }: { connected: boolean; tasks: number; answering: boolean; check?: number }, t: T, language: string, now = Date.now()) {
  if (!connected) return t('Not connected')
  if (tasks) return tasks === 1 ? t('Working on one thing') : t('Working on {count} things', { count: tasks })
  if (answering) return t('Writing an answer')
  if (check && check > now) {
    const today = dayOf(check) === dayOf(now)
    return t('Next check at {time}', { time: today ? clock(check, language) : new Date(check).toLocaleString(language, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) })
  }
  return t('Ready')
}
