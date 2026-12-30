import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { CalendarClock, CalendarDays, FileText, MessageSquare } from 'lucide-react'
import { TopicIcon } from '../topics/TopicIcon'
import { HarnessAvatar } from '../HarnessAvatar'
import { useAgents, useTasks } from '../agents/useAgents'
import type { WaitingItem, WaitingList } from '../agents/waiting'
import { request } from '../api/controller'
import { AppIcon } from '../apps/AppIcon'
import { useKnownApps } from '../apps/placesContext'
import type { TranscriptCache } from '../chat/transcriptCache'
import { documentsAt, previewOf, type DocumentsPage, type KamiDocument } from '../documents/documents'
import { openDocument } from '../documents/open'
import { documentTitle } from '../documents/text'
import { clock } from '../kami/activity'
import type { ActivityManager } from '../kami/ActivityManager'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { WaitingRows } from '../panel/WaitingRows'
import { useTopics } from '../topics/useTopics'
import { calendarAt, pickUp, restOfDay, type CalendarEntry } from './day'
import { needText, needsTitle } from './needs'
import { useNeeds } from './useNeeds'
import './day.css'

export type DayProps = {
  userId: string; mainChat: string; waiting: WaitingList; activity: ActivityManager; cache: TranscriptCache; chatTitle: (id: string) => string
  onChat: (chat: string, id?: string) => void; onSignIn: (item: WaitingItem) => void; onApp: (id: string) => void; onTasks: () => void
}
const shownRows = 7

/** How a day begins in the main chat: what needs the owner, what is left of today, and what they may want to go on with. */
export function DayStart({ greeting, userId, mainChat, waiting, activity, cache, chatTitle, onChat, onSignIn, onApp, onTasks }: DayProps & { greeting: string }) {
  const { t, language } = useLocale(), agents = useAgents(), topics = useTopics(), apps = useKnownApps()
  const { items, read } = useSyncExternalStore(waiting.subscribe, waiting.get), list = useSyncExternalStore(activity.subscribe, activity.get), running = useTasks().rows.filter(row => row.active).length
  const [now, setNow] = useState(Date.now), [entries, setEntries] = useState<CalendarEntry[]>([]), [documents, setDocuments] = useState<KamiDocument[]>([])
  useEffect(() => activity.follow(cache, agents), [activity, cache, agents])
  // It is read again when the owner comes back to it, and what is over goes with the next minute.
  useEffect(() => {
    const abort = new AbortController(), look = () => {
      if (document.hidden) return
      setNow(Date.now())
      // An older Host has no such list, and an account without a calendar has nothing in it.
      void request<{ entries: CalendarEntry[] }>(calendarAt(Date.now()), { signal: abort.signal }, userId).then(answer => setEntries(answer.entries ?? []), () => {})
    }
    look()
    void request<DocumentsPage>(documentsAt(), { signal: abort.signal }, userId).then(page => setDocuments(page.documents ?? []), () => {})
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => { abort.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [userId])

  const needs = useNeeds((path, init) => request(path, init, userId), apps, now)
  const today = useMemo(() => restOfDay(entries, list.schedules, now), [entries, list.schedules, now])
  const again = useMemo(() => pickUp([
    ...topics.rows.filter(row => row.sessionId !== mainChat && !row.isMain).map(row => ({ key: row.sessionId, kind: 'chat' as const, at: Date.parse(row.lastMessageAt ?? row.createdAt), title: chatTitle(row.sessionId), icon: row.topicChat ? <TopicIcon size={14} /> : <MessageSquare size={14} />, open: () => onChat(row.sessionId) })),
    ...documents.filter(item => previewOf(item)).map(item => ({ key: item.id, kind: 'document' as const, at: item.updatedAt, title: documentTitle(item.name), icon: <FileText size={14} />, open: () => openDocument(item) })),
    ...apps.filter(app => app.published).map(app => ({ key: app.id, kind: 'app' as const, at: Date.parse(app.updatedAt), title: app.title, icon: <AppIcon app={app} size={14} />, open: () => onApp(app.id) })),
  ].filter(row => row.title)), [topics, topics.rows, documents, apps, mainChat, chatTitle, onChat, onApp])

  const waits = !read ? '' : items.length > 1 ? deskText(language, 'manyNeed', { count: items.length }) : deskText(language, items.length ? 'oneNeeds' : 'noneNeeds')
  return <section className="day-start" aria-label={t('Today')}>
    <p className="day-date"><span>{new Date(now).toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long' })}</span></p>
    <header><HarnessAvatar className="day-face" size={56} /><div><h2>{greeting}</h2><p>{waits}{running > 0 && ' ' + deskText(language, running > 1 ? 'manyRun' : 'oneRuns', { count: running })}</p></div></header>
    <WaitingRows list={waiting} userId={userId} chatTitle={chatTitle} onSignIn={onSignIn} onChat={onChat} />
    {needs.length > 0 && <><h3>{needsTitle(language)}</h3><div className="day-again day-needs">{needs.map(({ need, app }) => <button type="button" key={need.what} onClick={() => onApp(app.id)}><AppIcon app={app} size={14} /><span>{needText(language, need)}</span></button>)}</div></>}
    {today.length > 0 && <><h3>{t('Today')}</h3><ul className="day-rows">{today.slice(0, shownRows).map(row => {
      const inside = <>{row.kind === 'task' ? <CalendarClock size={15} aria-hidden="true" /> : <CalendarDays size={15} aria-hidden="true" />}<time>{row.at === undefined ? deskText(language, 'wholeDay') : row.at <= now ? deskText(language, 'now') : clock(row.at, language)}</time><span>{row.title || t('Scheduled task')}</span></>
      return <li key={row.key}>{row.kind === 'task' ? <button type="button" onClick={onTasks} title={t('Scheduled task')}>{inside}</button> : <div>{inside}</div>}</li>
    })}</ul>{today.length > shownRows && <p className="day-more">{deskText(language, 'moreToday', { count: today.length - shownRows })}</p>}</>}
    {again.length > 0 && <><h3>{deskText(language, 'pickUp')}</h3><div className="day-again">{again.map(row => <button type="button" key={row.kind + row.key} title={row.title} onClick={row.open}>{row.icon}<span>{row.title}</span></button>)}</div></>}
  </section>
}
