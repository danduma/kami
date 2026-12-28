import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CircleAlert, CircleSlash, Copy, LoaderCircle, X } from 'lucide-react'
import type { AgentLogEntry, AgentTask } from '../api/agentCalls'
import { MarkdownText } from '../chat/MarkdownText'
import { useLocale } from '../locale'
import { activityIcons } from './activityIcons'
import { taskActive } from './AgentsManager'
import type { TaskLog } from './TaskLog'
import { outputView, preview, type FileChange } from './outputText'
import { useTaskLog } from './useAgents'

/** Everything that an agent said and did, with what its commands printed. */
export function TaskOutput({ task, close }: { task: AgentTask; close: () => void }) {
  const { t } = useLocale(), active = taskActive(task), { log, view } = useTaskLog(task.task.id, active)
  const dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null)
  // It stays at the end while the reader is there, and in place when earlier entries come in above.
  const atEnd = useRef(true), height = useRef(0), first = view.entries[0]?.seq, before = useRef(first)
  useEffect(() => { dialog.current?.showModal() }, [])
  useLayoutEffect(() => {
    const box = body.current
    if (!box) return
    if (atEnd.current) box.scrollTop = box.scrollHeight
    else if (first !== undefined && before.current !== undefined && first < before.current) box.scrollTop += box.scrollHeight - height.current
    before.current = first; height.current = box.scrollHeight
  }, [view, first])
  // Outside the chat, whose answers give code and headings another look.
  return createPortal(<dialog ref={dialog} className="agent-output" aria-label={t('Full output')} onClose={close} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
    <div className="agent-output-inside">
      <header><h2>{t('Full output')}<small>{task.task.description}</small></h2>
        <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={() => dialog.current?.close()}><X size={18} /></button></header>
      <div ref={body} className="agent-output-body" tabIndex={0} onScroll={({ currentTarget: box }) => { atEnd.current = box.scrollTop + box.clientHeight > box.scrollHeight - 40; height.current = box.scrollHeight }}>
        {view.older !== 'none' && <button type="button" className="agent-output-more" disabled={view.older === 'loading'} onClick={() => { atEnd.current = false; void log.older() }}>{t(view.older === 'loading' ? 'Loading…' : view.older === 'failed' ? 'Try again' : 'Show earlier')}</button>}
        {view.entries.map(entry => entry.kind === 'said' ? <Said key={entry.seq} entry={entry} log={log} /> : <Tool key={entry.seq} entry={entry} active={active} log={log} />)}
        {!view.entries.length && !view.failed && <p className="agent-output-note">{t(view.loaded ? 'Nothing yet.' : 'Loading…')}</p>}
        {view.failed && <p role="alert" className="agent-output-note">{t('Could not load the output.')} <button type="button" onClick={() => void log.read()}>{t('Try again')}</button></p>}
        {active && view.entries.length > 0 && !view.failed && <p className="agent-output-note"><LoaderCircle size={13} className="spinner" aria-hidden="true" /> {t('Working')}</p>}
      </div>
    </div>
  </dialog>, document.body)
}

/** Shows a long entry whole, for which the Host has to send the rest of it. */
function useWhole(entry: AgentLogEntry, log: TaskLog) {
  const [open, setOpen] = useState(false), [state, setState] = useState<'' | 'loading' | 'failed'>('')
  async function show() {
    if (open) { setOpen(false); return }
    if (entry.cut) { setState('loading'); try { await log.getWhole(entry.seq) } catch { setState('failed'); return } }
    setState(''); setOpen(true)
  }
  return { open, state, show }
}
function More({ whole, hidden }: { whole: ReturnType<typeof useWhole>; hidden: boolean }) {
  const { t } = useLocale()
  return hidden || whole.open ? <button type="button" className="agent-output-more" aria-expanded={whole.open} disabled={whole.state === 'loading'} onClick={() => void whole.show()}>{t(whole.state === 'loading' ? 'Loading…' : whole.state === 'failed' ? 'Try again' : whole.open ? 'Show less' : 'Show all')}</button> : null
}

function Said({ entry, log }: { entry: AgentLogEntry; log: TaskLog }) {
  const whole = useWhole(entry, log)
  return <div className="agent-output-said markdown"><MarkdownText text={entry.text ?? ''} /><More whole={whole} hidden={!!entry.cut} /></div>
}

function Tool({ entry, active, log }: { entry: AgentLogEntry; active: boolean; log: TaskLog }) {
  const { t } = useLocale(), view = outputView(entry, active, t), Icon = activityIcons[view.icon], whole = useWhole(entry, log), failed = view.state === 'failed'
  const cut = <T,>(lines: T[], end = false) => whole.open ? { shown: lines, hidden: 0 } : preview(lines, end)
  const asked = cut((view.command ?? view.asked ?? '').split('\n')), output = cut(view.output ? view.output.split('\n') : [], failed), changes = view.changes.map(change => ({ change, ...cut(change.lines) }))
  const hidden = !!entry.cut || asked.hidden + output.hidden + changes.reduce((sum, change) => sum + change.hidden, 0) > 0
  return <section className={'agent-output-tool ' + view.state}>
    <header><Icon size={14} aria-hidden="true" /><strong>{view.title}</strong>
      {view.state === 'running' ? <LoaderCircle size={13} className="spinner" role="img" aria-label={t('Working')} /> : failed ? <span className="failed"><CircleAlert size={13} aria-hidden="true" />{t('Failed')}</span> : view.state === 'stopped' && <span><CircleSlash size={13} aria-hidden="true" />{t('Stopped')}</span>}
      <CopyOutput text={[view.command ?? view.asked, view.output].filter(Boolean).join('\n\n')} /></header>
    {(view.command ?? view.asked) && <pre className={view.command === undefined ? undefined : 'command'}>{asked.shown.join('\n')}</pre>}
    {changes.map(({ change, shown }, index) => <Change key={index} change={change} lines={shown} />)}
    {output.shown.length > 0 && <pre className="output">{output.shown.join('\n')}</pre>}
    <More whole={whole} hidden={hidden} />
  </section>
}

function Change({ change, lines }: { change: FileChange; lines: FileChange['lines'] }) {
  return <figure className="agent-output-change"><figcaption title={change.path}>{change.name}{change.added > 0 && <ins>+{change.added}</ins>}{change.removed > 0 && <del>−{change.removed}</del>}</figcaption>
    {lines.length > 0 && <pre>{lines.map(({ sign, text }, index) => <span key={index} className={sign === '+' ? 'added' : sign === '-' ? 'removed' : undefined}>{sign === '@' ? '⋯' : (sign === '-' ? '−' : sign) + ' ' + text}{'\n'}</span>)}</pre>}</figure>
}

function CopyOutput({ text }: { text: string }) {
  const { t } = useLocale(), [copied, setCopied] = useState(false)
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(timer) }, [copied])
  if (!text) return null
  return <button type="button" className="agent-output-copy" aria-label={t(copied ? 'Copied' : 'Copy')} title={t(copied ? 'Copied' : 'Copy')} onClick={() => { navigator.clipboard.writeText(text).then(() => setCopied(true), () => {}) }}>{copied ? <Check size={13} /> : <Copy size={13} />}</button>
}
