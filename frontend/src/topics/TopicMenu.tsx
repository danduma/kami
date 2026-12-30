import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, Goal as GoalIcon, MessageSquare } from 'lucide-react'
import { TopicIcon } from './TopicIcon'
import { HeaderMenu } from '../agents/HeaderMenus'
import { APIError, editSchedule, request } from '../api/controller'
import { AppIcon } from '../apps/AppIcon'
import { useKnownApps } from '../apps/placesContext'
import type { Goal } from '../board/board'
import { useLocale } from '../locale'
import { byNextRun, scheduleGroup, scheduleNext, scheduleProblem, scheduleRule, scheduleTime, type Schedule } from '../tasks/schedules'
import { byTopic } from './filter'
import type { Topic } from './topic'
import './topics.css'

type Go = { chat: (id: string) => void; goals: (topic: string) => void; tasks: (topic: string) => void; app: (id: string) => void }

/** Stands in the header of a topic's chats, and opens what belongs to the topic. */
export function TopicMenu({ userId, topic, chat, go }: { userId: string; topic: Topic; chat: string; go: Go }) {
  const { t } = useLocale()
  return <HeaderMenu icon={<><TopicIcon size={17} /><span className="topic-menu-name">{topic.title}</span></>} label={t('Topic: {name}', { name: topic.title })} title={topic.title} count={0}>{close =>
    <TopicPanel userId={userId} topic={topic} chat={chat} go={go} close={close} />}</HeaderMenu>
}

function TopicPanel({ userId, topic, chat, go, close }: { userId: string; topic: Topic; chat: string; go: Go; close: () => void }) {
  const { t } = useLocale(), apps = byTopic(useKnownApps(), topic.slug)
  const [goals, setGoals] = useState<number>(), [tasks, setTasks] = useState<Schedule[]>(), [failed, setFailed] = useState(false)
  const loadTasks = useCallback((signal?: AbortSignal) => request<{ tasks: Schedule[] }>('/v1/host/schedules', { signal }, userId)
    .then(page => { if (!signal?.aborted) setTasks(byTopic(page.tasks ?? [], topic.slug).filter(task => scheduleGroup(task) === 'upcoming').sort(byNextRun)) }), [userId, topic.slug])
  // The topic is read again when a task of it changed.
  useEffect(() => {
    const abort = new AbortController(), options = { signal: abort.signal }
    const problem = () => { if (!abort.signal.aborted) setFailed(true) }
    request<{ goals: Goal[] }>('/v1/board', options, userId).then(board => setGoals(byTopic(board.goals, topic.slug).filter(goal => !goal.done).length)).catch(problem)
    loadTasks(abort.signal).catch(problem)
    return () => abort.abort()
  }, [userId, topic, loadTasks])
  const leave = (action: () => void) => () => { close(); action() }
  return <div className="topic-panel">
    {failed && <p role="alert">{t('Some of this could not be loaded.')}</p>}
    <ul>
      {chat !== topic.sessionId && <li><button type="button" onClick={leave(() => go.chat(topic.sessionId))}><MessageSquare size={17} aria-hidden="true" /><span><strong>{t('Chat of the topic')}</strong></span></button></li>}
      <li><button type="button" onClick={leave(() => go.goals(topic.slug))}><GoalIcon size={17} aria-hidden="true" /><span><strong>{t('Goals')}{goals !== undefined && ' (' + goals + ')'}</strong></span></button></li>
      {apps.map(app => <li key={app.id}><button type="button" onClick={leave(() => go.app(app.id))}><AppIcon app={app} size={17} /><span><strong>{app.title}</strong>{app.tile && <small>{app.tile}</small>}</span></button></li>)}
      <li><button type="button" onClick={leave(() => go.tasks(topic.slug))}><CalendarClock size={17} aria-hidden="true" /><span><strong>{t('Scheduled tasks')}{tasks && ' (' + tasks.length + ')'}</strong></span></button></li>
    </ul>
    {tasks && (tasks.length ? <ul>{tasks.map(task => <TaskSwitch key={task.record.id} userId={userId} task={task} reload={loadTasks} />)}</ul> : <p>{t('No scheduled tasks yet. Tell Kami what to do here without being asked each time.')}</p>)}
  </div>
}

function TaskSwitch({ userId, task, reload }: { userId: string; task: Schedule; reload: () => Promise<void> }) {
  const { t, language } = useLocale(), last = task.lastResult
  // The switch shows what was chosen until the list from the Host says the same.
  const [chosen, setChosen] = useState<boolean>(), [problem, setProblem] = useState('')
  const active = chosen ?? task.status === 'active'
  async function change(active: boolean) {
    setChosen(active); setProblem('')
    try { await editSchedule(userId, task, { active }) }
    catch (error) { setProblem(scheduleProblem(error instanceof APIError ? error.message : undefined)) }
    await reload().catch(() => {}); setChosen(undefined)
  }
  return <li className="topic-task">
    <div><strong>{task.record.title}</strong>
      <small>{[scheduleRule(task, language, t), scheduleNext(task, language, t)].join(' · ')}</small>
      {task.problem && <small role="alert">{t('This task cannot run.')} {t(task.problem)}</small>}
      <small className="topic-task-result">{last ? <>{t('Last result')} · {t(last.outcome === 'failed' ? 'Failed' : 'Completed')} · {scheduleTime(last.at, language)}{(last.error || last.text) && ' · ' + (last.error || last.text)}</> : t('No result yet')}</small>
      {problem && <small role="alert">{t(problem)}</small>}</div>
    <label className="proactive-switch"><input type="checkbox" role="switch" aria-label={t('Run this task: {name}', { name: task.record.title })} checked={active} disabled={chosen !== undefined || Boolean(task.problem) || task.resting} onChange={event => void change(event.target.checked)} /><span aria-hidden="true" /></label>
  </li>
}
