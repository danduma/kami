import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Goal as GoalIcon } from 'lucide-react'
import { request } from '../api/controller'
import { AppIcon } from '../apps/AppIcon'
import { useKnownApps } from '../apps/placesContext'
import type { Goal } from '../board/board'
import { documentsAt, previewOf, type DocumentsPage, type KamiDocument } from '../documents/documents'
import { openDocument } from '../documents/open'
import { documentTitle } from '../documents/text'
import { FileIcon } from '../files/FileIcon'
import { kept } from '../kept'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { byNextRun, scheduleRule, type Schedule } from '../tasks/schedules'
import { byTopic } from './filter'
import type { Topic } from './topic'
import '../day/day.css'
import './topicStart.css'

type Inside = { documents: KamiDocument[]; tasks: Schedule[]; goals: Goal[] }
const most = { made: 6, tasks: 4, goals: 3 }

/** How the day begins in the lasting chat of a topic: what was made there, and what comes next. It stands in the chat like the day in
 *  the main chat, and a topic that has nothing yet begins without it. */
export function TopicStart({ topic, userId, onApp, onTasks, onGoals }: { topic: Topic; userId: string; onApp: (id: string) => void; onTasks: (topic: string) => void; onGoals: (topic: string) => void }) {
  const { t, language } = useLocale(), known = useKnownApps(), { slug, title } = topic
  const [inside, setInside] = useState(() => kept<Inside>(userId, 'topic/' + slug).read())
  useEffect(() => {
    const abort = new AbortController(), options = { signal: abort.signal }
    const look = () => {
      if (document.hidden) return
      // One that cannot be read leaves the others as they are.
      void Promise.allSettled([request<DocumentsPage>(documentsAt(), options, userId), request<{ tasks: Schedule[] }>('/v1/host/schedules', options, userId), request<{ goals: Goal[] }>('/v1/board', options, userId)]).then(([documents, tasks, board]) => {
        if (abort.signal.aborted) return
        setInside(before => {
          const next: Inside = {
            documents: documents.status === 'fulfilled' ? byTopic(documents.value.documents ?? [], slug).filter(item => previewOf(item)).slice(0, most.made) : before?.documents ?? [],
            tasks: tasks.status === 'fulfilled' ? byTopic(tasks.value.tasks ?? [], slug).filter(task => task.status === 'active').sort(byNextRun).slice(0, most.tasks) : before?.tasks ?? [],
            goals: board.status === 'fulfilled' ? byTopic(board.value.goals ?? [], slug).filter(goal => !goal.done).sort((a, b) => (a.due ?? '~').localeCompare(b.due ?? '~')).slice(0, most.goals) : before?.goals ?? [],
          }
          kept<Inside>(userId, 'topic/' + slug).write(next)
          return next
        })
      })
    }
    look(); document.addEventListener('visibilitychange', look)
    return () => { abort.abort(); document.removeEventListener('visibilitychange', look) }
  }, [userId, slug])
  // A pinned app stands above the chat already.
  const made = useMemo(() => [
    ...byTopic(known, slug).filter(app => app.published && !app.pinned).map(app => ({ key: 'app/' + app.id, at: Date.parse(app.updatedAt), title: app.title, note: app.tile || t('App'), icon: <AppIcon app={app} size={20} />, open: () => onApp(app.id) })),
    ...(inside?.documents ?? []).map(item => ({ key: 'document/' + item.id, at: item.updatedAt, title: documentTitle(item.name), note: item.description || t('Saved in Documents'), icon: <FileIcon name={item.name} />, open: () => openDocument(item) })),
  ].sort((a, b) => b.at - a.at).slice(0, most.made), [known, slug, inside, t, onApp])
  const day = (value: string, time: boolean) => new Date(time ? value : value + 'T12:00').toLocaleString(language, { weekday: 'short', day: 'numeric', month: 'short', ...(time && { hour: 'numeric', minute: '2-digit' }) })
  const coming = [
    ...(inside?.tasks ?? []).map(task => ({ key: task.record.id, icon: <CalendarClock size={16} aria-hidden="true" />, when: task.record.scheduledAt ? day(task.record.scheduledAt, true) : scheduleRule(task, language, t), title: task.record.title, label: t('Scheduled task'), open: () => onTasks(slug) })),
    ...(inside?.goals ?? []).map(goal => ({ key: goal.id, icon: <GoalIcon size={16} aria-hidden="true" />, when: goal.due ? day(goal.due, false) : t('Goal'), title: goal.title, label: t('Goal'), open: () => onGoals(slug) })),
  ]
  if (!made.length && !coming.length) return null
  return <section className="day-start topic-start" aria-label={title}>
    {made.length > 0 && <><h3>{deskText(language, 'madeIn', { name: title })}</h3><div className="topic-made">{made.map(({ key, title, note, icon, open }) =>
      <button type="button" key={key} title={title} onClick={open}>{icon}<span><strong>{title}</strong><small>{note}</small></span></button>)}</div></>}
    {coming.length > 0 && <><h3>{deskText(language, 'comingUp')}</h3><ul className="day-rows">{coming.map(row =>
      <li key={row.key}><button type="button" title={row.label} onClick={row.open}>{row.icon}<time>{row.when}</time><span>{row.title}</span></button></li>)}</ul></>}
  </section>
}
