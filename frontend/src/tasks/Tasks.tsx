import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, CalendarClock, CalendarDays, CheckCheck, Clock3, FolderOpen, Inbox, MessageSquare, Pause, Pencil, Play, RefreshCw, Repeat2, Send, Trash2, type LucideIcon } from 'lucide-react'
import { TopicIcon } from '../topics/TopicIcon'
import { APIError, deleteSchedule, editSchedule, getTopics, request, runSchedule } from '../api/controller'
import { useLocale } from '../locale'
import type { TranscriptCache } from '../chat/transcriptCache'
import { byTopic } from '../topics/filter'
import type { Topic } from '../topics/topic'
import { TopicFilter } from '../topics/TopicFilter'
import { ScheduleEditor } from './ScheduleEditor'
import { byNextRun, scheduleGroup, scheduleProblem, scheduleRule, scheduleSession, scheduleTime, type Schedule } from './schedules'

function TaskFact({ Icon, label, value, note }: { Icon: LucideIcon; label: string; value: string; note?: string }) {
  return <div><Icon size={17} strokeWidth={1.6} /><dt>{label}</dt><dd>{value}{note && <small>{note}</small>}</dd></div>
}
const taskIcon = (task: Schedule) => task.when === 'news' ? Inbox : CalendarClock

/** The scheduled tasks: those with set times and those that wait for news. */
export function Tasks({ userId, cache, tabs, topic, onTopic, onChat }: { userId: string; cache: TranscriptCache; tabs: ReactNode; topic?: string; onTopic: (slug?: string) => void; onChat: (id: string) => void }) {
  const { t, language } = useLocale()
  const [allTasks, setTasks] = useState<Schedule[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [tab, setTab] = useState<'upcoming' | 'completed'>('upcoming')
  const [selected, select] = useState<string>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<Schedule>()
  const [changing, setChanging] = useState(false)
  const [notice, setNotice] = useState<{ id: string; text: string; failed?: boolean }>()
  const [clock, setClock] = useState(Date.now)
  const inFlight = useRef<AbortController | undefined>(undefined)
  const load = useCallback(async () => {
    inFlight.current?.abort()
    const controller = new AbortController()
    inFlight.current = controller
    setBusy(true)
    const [page, places] = await Promise.allSettled([
      request<{ tasks: Schedule[] }>('/v1/host/schedules', { signal: controller.signal }, userId), getTopics(userId, controller.signal),
    ])
    if (controller.signal.aborted) return
    // One list is still of use when the other cannot be read.
    if (page.status === 'fulfilled') setTasks(page.value.tasks ?? [])
    if (places.status === 'fulfilled') setTopics(places.value.topics)
    setError(page.status === 'rejected' ? 'Could not load tasks. Try again.' : places.status === 'rejected' ? 'Could not load topics. Try again.' : '')
    setBusy(false)
  }, [userId])
  useEffect(() => {
    void load()
    const off = ['@schedule', '@topics'].map(name => cache.subscribe(name, () => { void load() }))
    return () => { off.forEach(stop => stop()); inFlight.current?.abort() }
  }, [cache, load])
  const tasks = byTopic(allTasks, topic)
  const shown = tasks.filter(task => scheduleGroup(task) === tab).sort(byNextRun)
  const task = shown.find(task => task.record.id === selected) ?? shown[0]
  const topicTitle = (task: Schedule) => task.topic && (topics.find(topic => topic.slug === task.topic)?.title ?? task.topic)
  const news = task?.when === 'news', resting = Boolean(task?.resting), last = task?.lastResult
  const linked = task && scheduleSession(task)
  const held = Boolean(task?.executionActive), runAgainAt = task?.deliveryFloorEndsAt ? Date.parse(task.deliveryFloorEndsAt) : 0
  const limited = runAgainAt > clock
  useEffect(() => {
    if (!limited) return
    const timer = setTimeout(() => setClock(Date.now()), Math.min(2 ** 31 - 1, runAgainAt - Date.now() + 50))
    return () => clearTimeout(timer)
  }, [limited, runAgainAt, clock])
  async function change(id: string, action: () => Promise<unknown>, done = '') {
    setChanging(true)
    setNotice(undefined)
    try {
      await action()
      if (done) setNotice({ id, text: done })
    } catch (cause) { setNotice({ id, text: scheduleProblem(cause instanceof APIError ? cause.message : undefined), failed: true }) }
    await load()
    setClock(Date.now())
    setChanging(false)
  }
  const status = { active: 'Active', paused: 'Paused', ended: 'Completed' }
  return <section className={'tasks-page page-enter' + (selected ? ' task-detail-open' : '')}>
    <div className="page-intro"><div><h1>{t('Plans')}</h1></div><button className="icon-button" title={t('Refresh tasks')} aria-label={t('Refresh tasks')} disabled={busy} onClick={() => void load()}><RefreshCw size={18} className={busy ? 'spinner' : ''} /></button></div>
    {tabs}
    <TopicFilter topic={topic} onTopic={slug => { select(undefined); onTopic(slug) }} />
    <div className="task-tabs" role="tablist" aria-label={t('Tasks')}>{(['upcoming', 'completed'] as const).map(value => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => { setTab(value); select(undefined) }}>
      {value === 'upcoming' ? <CalendarClock size={16} /> : <CheckCheck size={16} />}{t(value === 'upcoming' ? 'Upcoming' : 'Completed')}<span>{tasks.filter(task => scheduleGroup(task) === value).length}</span>
    </button>)}</div>
    {error && <p className="feedback" role="alert">{t(error)}</p>}
    {!tasks.length && busy ? <div className="page-empty"><CalendarClock size={30} /><p>{t('Loading tasks…')}</p></div> : !shown.length ? <div className="page-empty"><CalendarDays size={32} strokeWidth={1.3} /><h2>{t(tab === 'upcoming' ? 'No upcoming tasks' : 'No completed tasks')}</h2><p>{t(topic ? 'Nothing is planned in this topic.' : 'Ask your agent to schedule something in a conversation.')}</p></div> : <div className="tasks-body">
      <div className="task-list" role="group" aria-label={t(tab === 'upcoming' ? 'Upcoming' : 'Completed')}>{shown.map(item => { const Icon = taskIcon(item); return <button type="button" key={item.record.id} className={'task-row' + (item === task ? ' selected' : '')} onClick={() => select(item.record.id)}>
        <span className="task-row-icon"><Icon size={18} strokeWidth={1.65} /></span><span className="task-row-copy"><strong>{item.record.title}</strong><span>{item.problem ? t('This task cannot run.') : scheduleRule(item, language, t)}</span><small>{[topicTitle(item), item.status === 'active' && item.record.scheduledAt ? scheduleTime(item.record.scheduledAt, language, item.record.timeZone) : t(status[item.status])].filter(Boolean).join(' · ')}</small></span><ArrowUpRight size={15} />
      </button> })}</div>
      {task && <article className="task-detail page-enter" key={task.record.id}>
        <button type="button" className="task-back text-button" onClick={() => select(undefined)}><ArrowLeft size={16} />{t('Tasks')}</button>
        <header className="task-detail-header"><span className="task-detail-icon">{news ? <Inbox size={25} strokeWidth={1.5} /> : <CalendarClock size={25} strokeWidth={1.5} />}</span><span className={'status-badge status-' + task.status}>{t(status[task.status])}</span><h2>{task.record.title}</h2></header>
        {editing?.record.id === task.record.id ? <ScheduleEditor userId={userId} task={editing} close={() => { setEditing(undefined); void load() }} /> : <>
        <dl className="task-facts">
          {news ? <TaskFact Icon={Inbox} label={t('When to run')} value={scheduleRule(task, language, t)} /> : <>
            <TaskFact Icon={Clock3} label={t('Next run')} value={task.status === 'active' ? scheduleTime(task.record.scheduledAt, language, task.record.timeZone) : '—'} note={task.record.timeZone} />
            <TaskFact Icon={Repeat2} label={t('Schedule')} value={scheduleRule(task, language, t)} note={task.record.expression || task.record.rrule} />
          </>}
          {task.topic ? <TaskFact Icon={TopicIcon} label={t('Topic')} value={topicTitle(task) ?? ''} /> : <TaskFact Icon={MessageSquare} label={t('Delivery target')} value={t(task.target?.kind === 'new' ? 'New conversation each time' : task.target?.kind === 'new_once' ? 'Create a conversation once' : 'Existing conversation')} />}
          {!news && <TaskFact Icon={Send} label={t('Last delivery')} value={scheduleTime(task.lastDelivery?.deliveredAt, language, task.record.timeZone)} />}
          {task.target?.create?.cwd && <TaskFact Icon={FolderOpen} label={t('Working directory')} value={task.target.create.cwd} />}
        </dl>
        <div className="task-prompt"><h3>{t('Instructions')}</h3><p>{task.record.prompt}</p></div>
        {last && <div className="task-prompt"><h3>{t('Last result')} · {t(last.outcome === 'failed' ? 'Failed' : 'Completed')} · {scheduleTime(last.at, language, task.record.timeZone)}</h3>{(last.error || last.text) && <p>{[last.error, last.text].filter(Boolean).join('\n\n')}</p>}</div>}
        {!resting && !task.problem && task.status !== 'ended' && <label className="task-ask"><span><strong>{t('Ask me first')}</strong><small>{t('Anything that cannot be undone waits for your button.')}</small></span>
          <span className="proactive-switch"><input type="checkbox" role="switch" aria-label={t('Ask me first')} checked={Boolean(task.askFirst)} disabled={changing} onChange={event => { const askFirst = event.target.checked; void change(task.record.id, () => editSchedule(userId, task, { askFirst })) }} /><span aria-hidden="true" /></span></label>}
        {task.problem && <p className="feedback" role="alert">{t('This task cannot run.')} {t(task.problem)}</p>}
        {resting && <p className="subtle-notice">{t('This topic is archived. Its scheduled tasks rest until you bring it back.')}</p>}
        {task.executionActive && <p className="subtle-notice">{t('The last delivery is queued or running.')}</p>}
        {limited && !held && <p className="subtle-notice">{t('Run now available from')} {scheduleTime(task.deliveryFloorEndsAt, language, task.record.timeZone)}</p>}
        {notice?.id === task.record.id && <p className={notice.failed ? 'feedback' : 'subtle-notice'} role={notice.failed ? 'alert' : 'status'}>{t(notice.text)}</p>}
        <div className="task-actions">
          {!resting && !news && !task.problem && <button type="button" className="primary-button" disabled={held || limited || changing} onClick={() => void change(task.record.id, () => runSchedule(userId, task.record.id), 'Instructions were delivered to the chat.')}><Send size={15} />{t('Run now')}</button>}
          {linked && !resting && <button type="button" className="model-secondary" onClick={() => onChat(linked)}>{t('Open conversation')}<ArrowUpRight size={15} /></button>}
          {task.status !== 'ended' && !resting && !task.problem && <button type="button" className="model-secondary" disabled={changing} onClick={() => void change(task.record.id, () => editSchedule(userId, task, { active: task.status !== 'active' }))}>
            {task.status === 'active' ? <Pause size={15} /> : <Play size={15} />}{t(task.status === 'active' ? 'Pause task' : 'Resume task')}</button>}
          {!resting && <button type="button" className="model-secondary" disabled={changing} onClick={() => { setNotice(undefined); select(task.record.id); setEditing(task) }}><Pencil size={15} />{t('Edit task')}</button>}
          <button type="button" className="model-secondary danger" disabled={changing} onClick={() => void change(task.record.id, async () => { await deleteSchedule(userId, task); select(undefined) })}><Trash2 size={15} />{t('Delete task')}</button>
        </div>
        </>}
      </article>}
    </div>}
  </section>
}
