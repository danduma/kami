import { memo, useEffect, useId, useRef, useState } from 'react'
import { BookOpenText, Bot, ChevronRight, LoaderCircle, Square, SquareTerminal } from 'lucide-react'
import { Bit } from '../bots/Bit'
import type { Character } from '../bots/bits'
import { MarkdownText } from '../chat/MarkdownText'
import { useLocale } from '../locale'
import { reason } from '../settings/reason'
import type { AgentTask, AgentWorker } from '../api/agentCalls'
import { activities, doing, taskReport } from './activity'
import { activityIcons } from './activityIcons'
import { taskActive } from './AgentsManager'
import { harnessIcons } from './harnessIcons'
import { recentSteps } from './outputText'
import { TaskOutput } from './TaskOutput'
import { elapsed, taskFailure, taskLine, taskMinutes, taskPose, taskState, workerText } from './text'
import { pieceId, useAgents, useNow, useTask, useTaskDetail, useTeam } from './useAgents'
import './agents.css'

/** What a task does now and for how long it has been at it. */
export function TaskStatus({ task }: { task: AgentTask }) {
  const { t } = useLocale(), active = taskActive(task), now = useNow(active)
  const time = active && task.since && <time>{elapsed(now - Date.parse(task.since))}</time>
  if (task.state === 'running') return <span className="agent-task-status running"><LoaderCircle size={12} className="spinner" role="img" aria-label={t('Working')} />{time}</span>
  return <span className="agent-task-status">{taskState(task, t)}{time && <> · {time}</>}</span>
}

/** The mark of the program that does the work. Its account and model are a detail for those who look for it. */
export function HarnessMark({ worker, size = 14 }: { worker: AgentWorker; size?: number }) {
  const mark = harnessIcons[worker.cli], name = workerText(worker)
  return mark ? <svg className="harness-mark" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" role="img" aria-label={name}><title>{name}</title>{mark.paths.map((path, index) => <path key={index} d={path} />)}</svg>
    : <Bot className="harness-mark" size={size} role="img" aria-label={name} />
}

/** One task of the coding agents: one line in the chat, and everything about it on request. The owner
 *  tells Kami what should change. */
export const TaskCard = memo(function TaskCard({ id }: { id: string }) {
  const { t, language } = useLocale(), manager = useAgents(), task = useTask(id), looks = useTeam(task)
  const [open, setOpen] = useState(false), [stopping, setStopping] = useState(false), [error, setError] = useState('')
  const alive = useRef(true), detail = useId(), active = !!task && taskActive(task), now = useNow(active)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  if (!task) return null
  const failure = taskFailure(task, t, language), job = t(task.task.job), line = taskLine(task, doing(task, t), t), minutes = taskMinutes(task, now, language)
  async function stop() {
    setStopping(true); setError('')
    try { await manager!.stopTask(task!.task.id) }
    catch (failure) { if (alive.current) setError(reason(failure, t('The task could not be stopped. Try again.'))) }
    finally { if (alive.current) setStopping(false) }
  }
  return <section className={active ? 'agent-task working' : 'agent-task'} data-request={task.past ? undefined : task.task.id} tabIndex={-1} aria-label={job}>
    <div className="agent-line">
      <button type="button" className="agent-line-main" aria-expanded={open} aria-controls={detail} title={t(open ? 'Hide the work' : task.state === 'completed' ? 'Show the result' : 'Show the work')} onClick={() => setOpen(!open)}>
        <span className="agent-line-bit"><Bit look={looks[0]} state={taskPose[task.state]} size={30} still={!active} /></span>
        {active && <span className="sr-only">{job}: </span>}
        <span key={line} className="agent-line-text">{line}</span>
        {task.agent && <HarnessMark worker={task.agent} />}
        {minutes && <time>{minutes}</time>}
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      {active && <button type="button" className="agent-line-stop" aria-label={t(stopping ? 'Stopping…' : 'Stop')} title={t(stopping ? 'Stopping…' : 'Stop')} disabled={stopping} onClick={() => { void stop() }}><Square size={11} fill="currentColor" aria-hidden="true" /></button>}
    </div>
    {task.questions?.map(question => <p key={question.id}>{question.title}</p>)}
    {failure && <p>{failure}</p>}
    {error && <p role="alert" className="feedback">{error}</p>}
    <div id={detail} hidden={!open}>{open && <div className="agent-detail">
      {task.task.description && <strong className="agent-about">{task.task.description}</strong>}
      {!!task.helpers?.length && <ul className="agent-helpers" aria-label={t('Helpers')}>
        {task.helpers.map((helper, index) => <Helper key={helper.task.id} task={helper} look={looks[index + 1]} />)}
      </ul>}
      <Work task={task} />
    </div>}</div>
  </section>
})

function Helper({ task, look }: { task: AgentTask; look: Character }) {
  const { t } = useLocale(), active = taskActive(task), [output, setOutput] = useState(false)
  return <li title={task.task.description}>
    <Bit look={look} state={taskPose[task.state]} size={28} still={!active} />
    <div><strong>{t(task.task.job)}{task.agent && <HarnessMark worker={task.agent} size={12} />}</strong>
      <span className="agent-task-step">{task.state === 'running' ? <><LoaderCircle size={11} className="spinner" aria-hidden="true" />{doing(task, t)}</> : taskState(task, t)}</span></div>
    <button type="button" className="agent-line-stop" aria-label={t('Full output') + ': ' + t(task.task.job)} title={t('Full output')} onClick={() => setOutput(true)}><SquareTerminal size={15} aria-hidden="true" /></button>
    {output && <TaskOutput task={task} close={() => setOutput(false)} />}
  </li>
}

/** What the agent did, a line for each kind of thing. What it is at now turns. */
function Work({ task }: { task: AgentTask }) {
  const { t } = useLocale(), detail = useTaskDetail(pieceId(task)), [open, setOpen] = useState(false), [output, setOutput] = useState(false), place = useId(), active = taskActive(task)
  const rows = activities(task, detail ?? {}, active, t), report = taskReport(detail?.result?.content), recent = active ? recentSteps(detail?.steps, t) : []
  return <>
    {detail?.said && !report && <div className="agent-said markdown"><MarkdownText text={detail.said} /></div>}
    {rows.length > 0 && <ul className="agent-did">{rows.map(({ key, icon, text, more, now }) => {
      const Icon = activityIcons[icon]
      return <li key={key} className={now ? 'now' : undefined}>{now ? <LoaderCircle size={15} className="spinner" aria-hidden="true" /> : <Icon size={15} aria-hidden="true" />}<span>{text}{more && <small> · {more}</small>}</span></li>
    })}</ul>}
    {recent.length > 0 && <ol className="agent-recent" aria-label={t('Latest steps')}>{recent.map(({ text, mono }, index) => <li key={index} className={mono ? 'mono' : undefined} title={text}>{text}</li>)}</ol>}
    {report && <div className="agent-report"><button type="button" aria-expanded={open} aria-controls={place} onClick={() => setOpen(!open)}><BookOpenText size={15} aria-hidden="true" />{t('Full report')}<ChevronRight size={13} aria-hidden="true" /></button>
      <div id={place} hidden={!open} className="markdown">{open && <MarkdownText text={report} />}</div></div>}
    <div className="agent-report"><button type="button" aria-haspopup="dialog" onClick={() => setOutput(true)}><SquareTerminal size={15} aria-hidden="true" />{t('Full output')}<ChevronRight size={13} aria-hidden="true" /></button></div>
    {output && <TaskOutput task={task} close={() => setOutput(false)} />}
  </>
}
