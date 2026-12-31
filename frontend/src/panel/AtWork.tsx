import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { CalendarClock, CircleCheck, CircleX, LoaderCircle } from 'lucide-react'
import { doing } from '../agents/activity'
import { taskMinutes, taskPose, taskState } from '../agents/text'
import { useAgents, useNow, useTask, useTasks, useTeam } from '../agents/useAgents'
import type { WaitingItem, WaitingList } from '../agents/waiting'
import { Bit } from '../bots/Bit'
import type { TranscriptCache } from '../chat/transcriptCache'
import { comingUp, placeIn, rowText, activityDays, dayTitle } from '../kami/activity'
import type { ActivityManager } from '../kami/ActivityManager'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { WaitingRows } from './WaitingRows'
import { RowsSkeleton } from '../layout/Skeleton'
import { ServerLoad } from './ServerLoad'

type Props = {
  waiting: WaitingList; activity: ActivityManager; cache: TranscriptCache; userId: string; chatTitle: (id: string) => string; /** Whether it can be seen, and should be kept up to date. */ shown: boolean
  onChat: (chat: string, id?: string, seq?: number) => void; onSignIn: (item: WaitingItem) => void; onPlans: () => void; onAll: () => void
}
/** What waits for the owner, what the agents do now, what they have just done and what comes next. */
export function AtWork({ waiting, activity, cache, userId, chatTitle, shown, onChat, onSignIn, onPlans, onAll }: Props) {
  const { t, language } = useLocale(), agents = useAgents()
  const { items, error, read } = useSyncExternalStore(waiting.subscribe, waiting.get), tasks = useTasks(), running = tasks.rows.filter(row => row.active), list = useSyncExternalStore(activity.subscribe, activity.get)
  useEffect(() => shown ? activity.follow(cache, agents) : undefined, [shown, activity, cache, agents])
  const next = comingUp(list.schedules, 4), [today] = activityDays(list.entries)
  return <div className="at-work">
    <Part title={t('Waiting for you')} count={items.length}>
      <WaitingRows list={waiting} userId={userId} chatTitle={chatTitle} onSignIn={onSignIn} onChat={onChat} />
      {!items.length && !error && read > 0 && <p className="waiting-note">{t('Nothing is waiting for you.')}</p>}
    </Part>
    <Part title={deskText(language, 'activeTasks')} count={running.length}>
      {running.length ? <ul className="work-rows">{running.map(row => <Working key={row.id} id={row.id} place={chatTitle(row.chats[0] ?? '')} onOpen={row.chats[0] ? () => onChat(row.chats[0], row.id) : undefined} />)}</ul> : !tasks.loaded && !tasks.problem ? <RowsSkeleton rows={2} /> : tasks.loaded && <p className="waiting-note">{deskText(language, 'nothingRuns')}</p>}
    </Part>
    {today && <Part title={dayTitle(today.at, language, t) === t('Today') ? deskText(language, 'justDone') : dayTitle(today.at, language, t)} more={{ label: t('Show everything'), open: onAll }}>
      <ul className="work-rows">{today.rows.slice(0, 4).map(row => {
        const { title, state, place } = rowText(row, t, language), at = placeIn(row.entries[0]), Icon = ['failed', 'refused', 'stopped'].includes(row.entries[0].state) ? CircleX : CircleCheck
        return <li key={row.key}><button type="button" disabled={!at} onClick={() => at && onChat(at.chat, at.id, at.seq)}><Icon size={16} aria-hidden="true" /><span><strong>{title}</strong><small>{[state, place].filter(Boolean).join(' · ')}</small></span></button></li>
      })}</ul></Part>}
    <Part title={t('Coming up')} more={{ label: t('Plans'), open: onPlans }}>
      {next.length ? <ul className="work-rows">{next.map(({ record, sessionId, target }) => <li key={record.id}><button type="button" onClick={onPlans}><CalendarClock size={16} aria-hidden="true" /><span><strong>{record.title || t('Scheduled task')}</strong>
        <small>{[new Date(record.scheduledAt).toLocaleString(language, { weekday: 'short', hour: 'numeric', minute: '2-digit' }), chatTitle(target?.sessionId ?? sessionId ?? '')].filter(Boolean).join(' · ')}</small></span></button></li>)}</ul> : list.planned ? <p className="waiting-note">{deskText(language, 'nothingPlanned')}</p> : !list.failed && <RowsSkeleton rows={2} />}
    </Part>
    <ServerLoad userId={userId} shown={shown} />
  </div>
}
function Part({ title, count, more, children }: { title: string; count?: number; more?: { label: string; open: () => void }; children: ReactNode }) {
  return <section><header><h3>{title}{!!count && <small>{count}</small>}</h3>{more && <button type="button" className="text-button" onClick={more.open}>{more.label}</button>}</header>{children}</section>
}
function Working({ id, place, onOpen }: { id: string; place: string; onOpen?: () => void }) {
  const { t, language } = useLocale(), task = useTask(id), [look] = useTeam(task), now = useNow(true)
  if (!task) return null
  const minutes = taskMinutes(task, now, language), step = task.state === 'running' ? doing(task, t) : taskState(task, t)
  return <li><button type="button" disabled={!onOpen} onClick={onOpen} title={place}><Bit look={look} state={taskPose[task.state]} size={26} />
    <span><strong>{task.task.description}</strong><small>{task.state === 'running' && <LoaderCircle size={11} className="spinner" aria-hidden="true" />}{step}{minutes && <> · {minutes}</>}</small></span></button></li>
}
