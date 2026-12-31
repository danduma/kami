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
import { calendarAt, dayOf, pickUp, restOfDay, type CalendarEntry } from './day'
import { needText, needsTitle } from './needs'
import { useNeeds } from './useNeeds'
import type { Need } from './needs'
import { kept } from '../kept'
import { Bone } from '../layout/Skeleton'
import { useDelayed } from '../useDelayed'
import './day.css'

export type DayProps = {
  userId: string; mainChat: string; waiting: WaitingList; activity: ActivityManager; cache: TranscriptCache; chatTitle: (id: string) => string
  onChat: (chat: string, id?: string) => void; onSignIn: (item: WaitingItem) => void; onApp: (id: string) => void; onTasks: () => void
}
const shownRows = 7
/** What this device showed last. Of the calendars it only counts on the same day. */
type KeptDay = { day: number; entries: CalendarEntry[]; documents: KamiDocument[]; needs: Need[]; /** How many things waited. */ waits: number }
/** So long it waits for all of its parts. Then it shows those that are there. */
const patience = 6000

/** How a day begins in the main chat: what needs the owner, what is left of today, and what they may want to go on with. */
export function DayStart({ greeting, userId, mainChat, waiting, activity, cache, chatTitle, onChat, onSignIn, onApp, onTasks }: DayProps & { greeting: string }) {
  const { t, language } = useLocale(), agents = useAgents(), topics = useTopics(), apps = useKnownApps()
  const { items, read } = useSyncExternalStore(waiting.subscribe, waiting.get), list = useSyncExternalStore(activity.subscribe, activity.get), tasks = useTasks(), running = tasks.rows.filter(row => row.active).length
  const [copy] = useState(() => kept<KeptDay>(userId, 'day').read()), sameDay = copy?.day === dayOf(Date.now())
  const [now, setNow] = useState(Date.now), [entries, setEntries] = useState<CalendarEntry[] | undefined>(sameDay ? copy?.entries : undefined), [documents, setDocuments] = useState<KamiDocument[] | undefined>(copy?.documents), [counted, setCounted] = useState<Need[] | undefined>(copy?.needs)
  useEffect(() => activity.follow(cache, agents), [activity, cache, agents])
  // It is read again when the owner comes back to it, and what is over goes with the next minute.
  useEffect(() => {
    const abort = new AbortController(), look = () => {
      if (document.hidden) return
      setNow(Date.now())
      // An older Host has no such list, and an account without a calendar has nothing in it.
      void request<{ entries: CalendarEntry[] }>(calendarAt(Date.now()), { signal: abort.signal }, userId).then(answer => setEntries(answer.entries ?? []), () => { if (!abort.signal.aborted) setEntries(known => known ?? []) })
    }
    look()
    void request<DocumentsPage>(documentsAt(), { signal: abort.signal }, userId).then(page => setDocuments(page.documents ?? []), () => { if (!abort.signal.aborted) setDocuments(known => known ?? []) })
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => { abort.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [userId])

  const needs = useNeeds((path, init) => request(path, init, userId), apps, now, copy?.needs, setCounted)
  const today = useMemo(() => restOfDay(entries ?? [], list.schedules, now), [entries, list.schedules, now])
  const again = useMemo(() => pickUp([
    ...topics.rows.filter(row => row.sessionId !== mainChat && !row.isMain).map(row => ({ key: row.sessionId, kind: 'chat' as const, at: Date.parse(row.lastMessageAt ?? row.createdAt), title: chatTitle(row.sessionId), icon: row.topicChat ? <TopicIcon size={14} /> : <MessageSquare size={14} />, open: () => onChat(row.sessionId) })),
    ...(documents ?? []).filter(item => previewOf(item)).map(item => ({ key: item.id, kind: 'document' as const, at: item.updatedAt, title: documentTitle(item.name), icon: <FileText size={14} />, open: () => openDocument(item) })),
    ...apps.filter(app => app.published).map(app => ({ key: app.id, kind: 'app' as const, at: Date.parse(app.updatedAt), title: app.title, icon: <AppIcon app={app} size={14} />, open: () => onApp(app.id) })),
  ].filter(row => row.title)), [topics, topics.rows, documents, apps, mainChat, chatTitle, onChat, onApp])

  // All its parts come at once, and not one after the other. What was there the last time stands there from the start.
  const late = useDelayed(true, patience)
  const listed = Boolean(entries && documents && counted && topics.loaded && (list.planned || list.failed)), told = read > 0 && (tasks.loaded || Boolean(tasks.problem))
  const [whole, setWhole] = useState(listed && Boolean(copy))
  useEffect(() => { if (listed && told || late) setWhole(true) }, [listed, told, late])
  useEffect(() => { if (listed && told) kept<KeptDay>(userId, 'day').write({ day: dayOf(Date.now()), entries: entries!, documents: documents!.slice(0, 20), needs: counted!, waits: items.length }) }, [userId, listed, told, entries, documents, counted, items.length])
  // When nothing waits and nothing runs, the greeting stands alone.
  const news = [read && items.length ? deskText(language, items.length > 1 ? 'manyNeed' : 'oneNeeds', { count: items.length }) : '', told && running ? deskText(language, running > 1 ? 'manyRun' : 'oneRuns', { count: running }) : ''].filter(Boolean).join(' ')
  return <section className="day-start" aria-label={t('Today')}>
    <p className="day-date"><span>{new Date(now).toLocaleDateString(language, { weekday: 'long', day: 'numeric', month: 'long' })}</span></p>
    <header><HarnessAvatar className="day-face" size={56} /><div><h2>{greeting}</h2>{!whole || !told && !late ? copy?.waits !== 0 && <p><Bone w={210} /></p> : news && <p>{news}</p>}</div></header>
    {!whole ? <DayBones /> : <>
    {!read && !late && (copy?.waits ?? 0) > 0 && <div className="day-rows day-bones" aria-hidden="true">{Array.from({ length: Math.min(3, copy!.waits) }, (_, row) => <p key={row}><Bone w={16} h={16} /><Bone w={[52, 41, 60][row] + '%'} /></p>)}</div>}
    <WaitingRows list={waiting} userId={userId} chatTitle={chatTitle} onSignIn={onSignIn} onChat={onChat} />
    {needs.length > 0 && <><h3>{needsTitle(language)}</h3><div className="day-again day-needs">{needs.map(({ need, app }) => <button type="button" key={need.what} onClick={() => onApp(app.id)}><AppIcon app={app} size={14} /><span>{needText(language, need)}</span></button>)}</div></>}
    {today.length > 0 && <><h3>{t('Today')}</h3><ul className="day-rows">{today.slice(0, shownRows).map(row => {
      const inside = <>{row.kind === 'task' ? <CalendarClock size={15} aria-hidden="true" /> : <CalendarDays size={15} aria-hidden="true" />}<time>{row.at === undefined ? deskText(language, 'wholeDay') : row.at <= now ? deskText(language, 'now') : clock(row.at, language)}</time><span>{row.title || t('Scheduled task')}</span></>
      return <li key={row.key}>{row.kind === 'task' ? <button type="button" onClick={onTasks} title={t('Scheduled task')}>{inside}</button> : <div>{inside}</div>}</li>
    })}</ul>{today.length > shownRows && <p className="day-more">{deskText(language, 'moreToday', { count: today.length - shownRows })}</p>}</>}
    {again.length > 0 && <><h3>{deskText(language, 'pickUp')}</h3><div className="day-again">{again.map(row => <button type="button" key={row.kind + row.key} title={row.title} onClick={row.open}>{row.icon}<span>{row.title}</span></button>)}</div></>}
    </>}
  </section>
}

function DayBones() {
  const { t, language } = useLocale()
  return <div className="skeleton" role="status"><span className="sr-only">{t('Loading…')}</span><div aria-hidden="true">
    <h3>{t('Today')}</h3><div className="day-rows day-bones">{[44, 57, 38].map(width => <p key={width}><Bone w={16} h={16} /><Bone w={42} /><Bone w={width + '%'} /></p>)}</div>
    <h3>{deskText(language, 'pickUp')}</h3><div className="day-pills">{[132, 176, 108, 150].map(width => <Bone key={width} w={width} h={32} r={9} />)}</div>
  </div></div>
}
