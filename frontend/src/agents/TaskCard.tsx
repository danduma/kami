import { memo, useEffect, useId, useRef, useState } from 'react'
import { AppWindow, Bot, Brain, CalendarDays, ChevronRight, FileText, Globe, Image as Picture, ListChecks, Mail, Plug, Square, Terminal, type LucideIcon } from 'lucide-react'
import { Bit } from '../bots/Bit'
import { useChief } from '../bots/chief'
import type { Character } from '../bots/bits'
import { MarkdownText } from '../chat/MarkdownText'
import { useLocale } from '../locale'
import { reason } from '../settings/reason'
import type { AgentTask, AgentTaskDetail } from '../api/agentCalls'
import { taskActive } from './AgentsManager'
import { elapsed, taskFailure, taskLine, taskMinutes, taskPose, taskState, workerText } from './text'
import { taskLog, taskResult } from './taskLog'
import { currentStep, worded, type StepGroup, type StepIcon } from './toolSteps'
import { useAgents, useNow, useTask, useTaskDetail, useTeam } from './useAgents'
import './agents.css'

/** What a task does now and for how long it has been at it. */
export function TaskStatus({ task }: { task: AgentTask }) {
  const { t } = useLocale(), active = taskActive(task), now = useNow(active)
  return <span className="agent-task-status">{taskState(task, t)}{active && task.since && <> · <time>{elapsed(now - Date.parse(task.since))}</time></>}</span>
}

/** One task of the coding agents: one line in the chat, and everything about it on request. The owner
 *  tells Kami what should change. `said` are the words that announced it, once the answer has taken their place. */
export const TaskCard = memo(function TaskCard({ id, said }: { id: string; said?: string }) {
  const { t, language } = useLocale(), manager = useAgents(), task = useTask(id), looks = useTeam(task)
  const [open, setOpen] = useState(false), [stopping, setStopping] = useState(false), [error, setError] = useState('')
  const alive = useRef(true), detail = useId(), active = !!task && taskActive(task), now = useNow(active)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  if (!task) return null
  const failure = taskFailure(task, t, language), job = t(task.task.job), line = taskLine(task, task.step ? currentStep(task.step, t) : '', t), minutes = taskMinutes(task, now, language)
  async function stop() {
    setStopping(true); setError('')
    try { await manager!.stopTask(id) }
    catch (failure) { if (alive.current) setError(reason(failure, t('The task could not be stopped. Try again.'))) }
    finally { if (alive.current) setStopping(false) }
  }
  return <section className={active ? 'agent-task working' : 'agent-task'} data-request={id} tabIndex={-1} aria-label={job}>
    <div className="agent-line">
      <button type="button" className="agent-line-main" aria-expanded={open} aria-controls={detail} title={t(open ? 'Hide the work' : task.state === 'completed' ? 'Show the result' : 'Show the work')} onClick={() => setOpen(!open)}>
        <span className="agent-line-bit"><Bit look={looks[0]} state={taskPose[task.state]} size={30} still={!active} /></span>
        {active && <span className="sr-only">{job}: </span>}
        <span key={line} className="agent-line-text">{line}</span>
        {minutes && <time>{minutes}</time>}
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      {active && <button type="button" className="agent-line-stop" aria-label={t(stopping ? 'Stopping…' : 'Stop')} title={t(stopping ? 'Stopping…' : 'Stop')} disabled={stopping} onClick={() => { void stop() }}><Square size={11} fill="currentColor" aria-hidden="true" /></button>}
    </div>
    {task.questions?.map(question => <p key={question.id}>{question.title}</p>)}
    {failure && <p>{failure}</p>}
    {error && <p role="alert" className="feedback">{error}</p>}
    <div id={detail} hidden={!open}>{open && <div className="agent-detail">
      <div className="agent-about"><strong>{task.task.description}</strong><small><TaskStatus task={task} />{task.agent && <> · {workerText(task.agent)}</>}</small></div>
      {said && <p>{said}</p>}
      {!!task.helpers?.length && <ul className="agent-helpers" aria-label={t('Helpers')}>
        {task.helpers.map((helper, index) => <Helper key={helper.task.id} task={helper} look={looks[index + 1]} />)}
      </ul>}
      <TaskLog id={id} />
    </div>}</div>
  </section>
})

function Helper({ task, look }: { task: AgentTask; look: Character }) {
  const { t } = useLocale(), active = taskActive(task)
  return <li title={task.task.description}>
    <Bit look={look} state={taskPose[task.state]} size={28} still={!active} />
    <div><strong>{t(task.task.job)}</strong><TaskStatus task={task} />{active && task.step && <span className="agent-task-step">{currentStep(task.step, t)}</span>}{task.agent && <small>{workerText(task.agent)}</small>}</div>
  </li>
}

function TaskLog({ id }: { id: string }) {
  const { t } = useLocale(), { called } = useChief(), detail = useTaskDetail(id)
  if (!detail) return <p role="status" className="agent-log-empty">{t('Loading…')}</p>
  const result = taskResult(detail.result?.content), log = worded(taskLog(detail.messages ?? [], result), t)
  return <div className="agent-log">
    {result && <section aria-label={t('Result')}><h4>{t('Result')}</h4><div className="markdown"><MarkdownText text={result} /></div></section>}
    {!!detail.talk?.length && <Talk talk={detail.talk} />}
    {log.length > 0 && <section aria-label={t('Log')}><h4>{t('Log')}</h4>{log.map((entry, index) => entry.by === 'tool' ? <Did key={index} step={entry} />
      : <div key={index} className="markdown agent-said">{entry.by === 'kami' && <small>{called}</small>}<MarkdownText text={entry.text} /></div>)}</section>}
    {!!detail.changed?.length && <section aria-label={t('Changed files')}><h4>{t('Changed files')}</h4><ul className="agent-files">{detail.changed.map(file => <li key={file}>{file}</li>)}</ul></section>}
    {detail.changedError && <p className="feedback">{detail.changedError}</p>}
    {!result && !detail.talk?.length && !log.length && <p className="agent-log-empty">{t('Nothing to show yet.')}</p>}
  </div>
}

const stepIcons: Record<StepIcon, LucideIcon> = { agents: Bot, app: AppWindow, calendar: CalendarDays, command: Terminal, files: FileText, image: Picture, mail: Mail, memory: Brain, plan: ListChecks, service: Plug, web: Globe }
function Did({ step: { icon, title, details, code, count } }: { step: StepGroup }) {
  const Icon = stepIcons[icon]
  return <div className="agent-did"><Icon size={14} aria-hidden="true" /><div>
    <span>{title}{count && ' · ' + count}</span>
    {details.map(detail => code ? <code key={detail}>{detail}</code> : <small key={detail}>{detail}</small>)}
  </div></div>
}

function Talk({ talk }: { talk: NonNullable<AgentTaskDetail['talk']> }) {
  const { t, language } = useLocale()
  return <section aria-label={t('Messages between agents')}><h4>{t('Messages between agents')}</h4><ol className="agent-talk">
    {talk.map((item, index) => <li key={index}>
      <small>{t('{from} to {to}', { from: t(item.fromName), to: t(item.toName) })} · <time dateTime={item.at}>{new Date(item.at).toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' })}</time>{item.state === 'failed' && <> · {t('Not delivered')}</>}</small>
      <div>{item.text}</div>
    </li>)}
  </ol></section>
}
