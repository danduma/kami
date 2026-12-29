import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Bell, CircleHelp, KeyRound, LoaderCircle, ShieldAlert, Workflow } from 'lucide-react'
import { Bit } from '../bots/Bit'
import { useLocale } from '../locale'
import { TaskStatus } from './TaskCard'
import { taskPose } from './text'
import { useTask, useTasks, useTeam } from './useAgents'
import { waitingTitle, type WaitingItem, type WaitingList } from './waiting'
import './agents.css'

export function HeaderMenu({ icon, label, title, count, quiet, children }: { /** Hides the button while its panel is closed. */ quiet?: boolean; icon: ReactNode; label: string; title: string; count: number; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useId()
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  if (quiet && !open) return null
  return <div className="header-menu" ref={root} onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus() } }}>
    <button ref={trigger} type="button" className="icon-button" aria-label={label} title={label} aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>{icon}{count > 0 && <span className="header-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}</button>
    <div id={panel} className="header-menu-panel" role="region" aria-label={title} hidden={!open}>{open && <><h2>{title}</h2>{children(() => setOpen(false))}</>}</div>
  </div>
}

/** Says how many tasks are at work, in every chat. They are in the sheet about Kami. */
export function WorkingButton({ onOpen, words }: { onOpen: () => void; /** With room for words, it says them. */ words?: boolean }) {
  const { t } = useLocale(), running = useTasks().rows.filter(row => row.active).length, label = t('Working now: {count}', { count: running })
  if (!running) return null
  if (words) return <button type="button" className="working-words" onClick={onOpen}><LoaderCircle className="spinner" size={13} aria-hidden="true" />{t('Active tasks: {count}', { count: running })}</button>
  return <div className="header-menu"><button type="button" className="icon-button" aria-haspopup="dialog" aria-label={label} title={label} onClick={onOpen}><Workflow size={18} /><span className="header-count" aria-hidden="true">{running > 99 ? '99+' : running}</span></button></div>
}
export function Running({ id, place, onOpen }: { id: string; place: string; onOpen?: () => void }) {
  const { t } = useLocale(), task = useTask(id), [look] = useTeam(task)
  if (!task) return null
  return <li><button type="button" disabled={!onOpen} onClick={onOpen}><Bit look={look} state={taskPose[task.state]} size={28} />
    <span><strong>{t(task.task.job)}</strong><span>{task.task.description}</span><small>{place && <>{place} · </>}<TaskStatus task={task} /></small></span></button></li>
}

const icons = { approval: ShieldAlert, question: CircleHelp, 'sign-in': KeyRound }
const kinds = { approval: 'Approval needed', question: 'Answer needed', 'sign-in': 'Sign-in needed' } as const
/** What waits for the owner, in every chat. */
export function WaitingMenu({ list, chatTitle, onOpen }: { list: WaitingList; chatTitle: (id: string) => string; onOpen: (item: WaitingItem) => void }) {
  const { t, language } = useLocale(), { items, error } = useSyncExternalStore(list.subscribe, list.get)
  // The bell comes when it has something to say, and stays while its list is read.
  return <HeaderMenu quiet={!items.length && !error} icon={<Bell size={18} />} label={items.length ? t('Waiting for you: {count}', { count: items.length }) : t('Waiting for you')} title={t('Waiting for you')} count={items.length}>{close => <>
    {error && <p role="alert">{t('This list could not be updated.')} <button type="button" className="text-button" onClick={() => { void list.refresh() }}>{t('Retry')}</button></p>}
    {!items.length && !error && <p>{t('Nothing is waiting for you.')}</p>}
    <ul>{items.map(item => {
      const Icon = icons[item.kind], place = item.chat ? chatTitle(item.chat) : item.signIn?.account
      return <li key={item.key}><button type="button" onClick={() => { close(); onOpen(item) }}><Icon size={18} aria-hidden="true" />
        <span><strong>{waitingTitle(item, language)}</strong><small>{t(kinds[item.kind])}{place && <> · {place}</>}</small></span></button></li>
    })}</ul>
  </>}</HeaderMenu>
}
