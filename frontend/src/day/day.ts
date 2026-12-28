import type { Schedule } from '../tasks/schedules.ts'

/** An entry of the owner's calendars. Of a whole day only the date counts, and `ends` is the day after the last. */
export type CalendarEntry = { id: string; title: string; starts: string; ends?: string; wholeDay?: boolean; free?: boolean }
export type DayRow = { key: string; title: string; /** Nothing for a whole day. */ at?: number; kind: 'entry' | 'task' }

/** The day of the owner begins when most people sleep, so an evening that goes on past midnight stays one. */
const begins = 5 * 3_600_000
export const dayOf = (at: number) => { const date = new Date(at - begins); return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate() }
/** The day has not begun in the main chat as long as the owner wrote nothing there since the morning. */
export const beginsHere = (ownerAt: number | undefined, now: number) => ownerAt === undefined || dayOf(ownerAt) < dayOf(now)

const midnight = (now: number, days = 0) => { const date = new Date(now); return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime() }
/** Where to look in the calendars for what is left of today. */
export function calendarAt(now: number) {
  return '/v1/connectors/calendar?' + new URLSearchParams({ from: new Date(now).toISOString(), to: new Date(midnight(now, 1)).toISOString() })
}
/** What is left of today: whole days first, then what the calendars and the scheduled tasks have, by the clock. */
export function restOfDay(entries: readonly CalendarEntry[], schedules: readonly Schedule[], now: number): DayRow[] {
  const end = midnight(now, 1), rows: DayRow[] = []
  for (const { id, title, starts, ends, wholeDay } of entries) {
    if (wholeDay) { rows.push({ key: 'entry/' + id, title, kind: 'entry' }); continue }
    const at = Date.parse(starts)
    if (at < end && Date.parse(ends ?? starts) >= now) rows.push({ key: 'entry/' + id + '/' + starts, title, at, kind: 'entry' })
  }
  for (const { record, status } of schedules) {
    const at = Date.parse(record.scheduledAt)
    if (status === 'active' && at >= now && at < end) rows.push({ key: 'task/' + record.id, title: record.title, at, kind: 'task' })
  }
  return rows.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
}
/** What the owner may want to go on with, the newest first. Documents and apps do not push out the chats. */
export function pickUp<Row extends { kind: 'chat' | 'document' | 'app'; at: number }>(rows: readonly Row[], most = 5): Row[] {
  const newest = rows.filter(row => row.at > 0).sort((a, b) => b.at - a.at), kinds = { chat: 3, document: 2, app: 1 }
  return newest.filter(row => kinds[row.kind]-- > 0).slice(0, most)
}
