import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { RowsSkeleton } from '../layout/Skeleton'
import { ArrowLeft, Brain, CalendarClock, ChevronRight, Clock3, Globe, Lightbulb, Pencil, ShieldCheck, Smile, X } from 'lucide-react'
import { Running } from '../agents/HeaderMenus'
import { useAgents, useTasks } from '../agents/useAgents'
import { useApps } from '../apps/cacheContext'
import { changeText } from '../apps/changeText'
import { useUndo } from '../apps/useChange'
import { useChief } from '../bots/chief'
import { Bit, ChiefBit } from '../bots/Bit'
import { teamLooks } from '../bots/looks'
import { Logo } from '../brands/Logo'
import { lessonText, undoProblem, type LessonKey } from '../chat/cards/lesson'
import { LivePage } from '../browser/BrowserCard'
import type { BrowserEvents, BrowserSession, SessionBrowserState } from '../browser/store'
import { browserShape, useBrowserWords } from '../browser/useBrowserView'
import type { TranscriptCache } from '../chat/transcriptCache'
import { useLocale } from '../locale'
import type { MemoryManager } from '../memory/MemoryManager'
import { mannerOf } from '../onboarding/steps'
import type { ProactiveStatus } from '../settings/proactiveState'
import { activityDays, comingUp, dayTitle, kamiStatus, newestOfApps, placeIn, rowText, unfolds, type Activity, type ActivityRow } from './activity'
import type { ActivityManager } from './ActivityManager'
import { reachText, type PermissionsManager } from './permissions'
import { PermissionsPage } from './PermissionsPage'
import './kami.css'

type Props = {
  activity: ActivityManager; permissions: PermissionsManager; memory: MemoryManager; cache: TranscriptCache; browser: BrowserEvents
  /** When Kami next looks after things by itself. */
  proactive: () => Promise<ProactiveStatus>
  chatTitle: (id: string) => string
  /** They lead away from the sheet, which closes. */
  onOpen: (chat: string, id?: string, seq?: number) => void; onPlans: () => void; onLook: () => void; onPersonality: () => void; onMemory: () => void
  close: () => void
}
type Page = 'home' | 'done' | 'permissions'
const titles: Record<Page, string> = { home: '', done: 'What {name} did', permissions: 'What {name} may do' }
const few = 6

/** What Kami is doing, what it did and what it may do. It stands over the page that it was opened from. */
export function KamiSheet(props: Props) {
  const { t } = useLocale(), { activity, permissions, memory, cache, close } = props, agents = useAgents()
  const dialog = useRef<HTMLDialogElement>(null), [page, setPage] = useState<Page>('home'), leaving = useRef<() => void>(undefined)
  const { called } = useChief(), title = page === 'home' ? called : t(titles[page], { name: called })
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => activity.follow(cache, agents), [activity, cache, agents])
  useEffect(() => { permissions.open(); void memory.refresh() }, [permissions, memory])
  const body = useRef<HTMLDivElement>(null), places = useRef<Partial<Record<Page, number>>>({}), heading = useRef<HTMLHeadingElement>(null)
  const turn = (next: Page) => { places.current[page] = body.current?.scrollTop; setPage(next); requestAnimationFrame(() => { body.current?.scrollTo(0, next === 'home' ? places.current.home ?? 0 : 0); heading.current?.focus() }) }
  // The browser gives the focus back when the dialog closes, and only then may the chat take it.
  const leave = (then: () => void) => { leaving.current = then; dialog.current?.close() }
  return <dialog ref={dialog} className="kami-sheet" aria-label={title}
    onCancel={event => { if (page !== 'home') { event.preventDefault(); turn('home') } }} onClose={() => { close(); leaving.current?.() }}
    onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
    <div className="kami-sheet-inside">
      <header className="kami-head">
        {page !== 'home' && <button type="button" className="icon-button" aria-label={t('Back')} title={t('Back')} onClick={() => turn('home')}><ArrowLeft size={18} /></button>}
        <h2 ref={heading} tabIndex={-1}>{page === 'home' ? '' : title}</h2>
        <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      <div ref={body} className="kami-body">
        {page === 'home' ? <Home {...props} leave={leave} turn={turn} /> : page === 'done' ? <Done {...props} leave={leave} /> : <PermissionsPage manager={permissions} />}
      </div>
    </div>
  </dialog>
}

type Inside = Props & { leave: (then: () => void) => void }
function Home(props: Inside & { turn: (page: Page) => void }) {
  const { t, language } = useLocale(), { activity, permissions, memory, cache, browser, leave, turn, chatTitle, onOpen } = props
  const chief = useChief(), running = useTasks().rows.filter(row => row.active), list = useSyncExternalStore(activity.subscribe, activity.get)
  const allowed = useSyncExternalStore(permissions.subscribe, permissions.get)
  const connecting = useSyncExternalStore(changed => cache.subscribe('@connection', changed), () => cache.connecting)
  const answering = useSyncExternalStore(changed => cache.subscribe('@summaries', changed), () => cache.running().length > 0)
  useSyncExternalStore(memory.list.subscribe, memory.list.snapshot)
  const [check, setCheck] = useState<number>(), { proactive } = props
  useEffect(() => { let shown = true; proactive().then(status => { if (shown) setCheck(status.enabled ? status.nextRunAt : undefined) }, () => {}); return () => { shown = false } }, [proactive, running.length])
  const status = kamiStatus({ connected: !connecting, tasks: running.length, answering, check }, t, language)
  const manner = mannerOf(chief.personality, t), changed = Math.max(0, ...memory.notes.map(note => note.changedAt ?? 0))
  const next = comingUp(list.schedules), plans = <Plans key="plans" {...props} next={next} />
  const live = browser.shown, sessions = useSyncExternalStore(live?.subscribe ?? never, () => live?.latest())
  return <>
    <section className="kami-self">
      <ChiefBit size={68} state={connecting ? 'blocked' : running.length || answering ? 'working' : 'idle'} />
      <div><h2>{chief.called} <button type="button" className="icon-button" aria-label={t('Name and look')} title={t('Name and look')} onClick={() => leave(props.onLook)}><Pencil size={15} /></button></h2>
        <p role="status">{status}</p></div>
    </section>
    {(running.length > 0 || sessions) && <Part title={t('Now')}>
      {running.length > 0 && <ul className="header-menu-panel kami-running">{running.map(row => <Running key={row.id} id={row.id} place={chatTitle(row.chats[0] ?? '')} onOpen={row.chats[0] ? () => leave(() => onOpen(row.chats[0], row.id)) : undefined} />)}</ul>}
      {live && sessions && <Browser store={live} session={sessions} onOpen={() => leave(() => onOpen(live.agentSessionId))} />}
    </Part>}
    {!list.entries.length && plans}
    <Part title={t('Done')}><Entries {...props} most={few} />
      {(list.entries.length > few || list.next) && <button type="button" className="kami-more" onClick={() => turn('done')}>{t('Show everything')}<ChevronRight size={15} aria-hidden="true" /></button>}
    </Part>
    {list.entries.length > 0 && plans}
    <section className="kami-links">
      <Link icon={<ShieldCheck size={19} />} title={t(titles.permissions, { name: chief.called })} text={allowed.permissions ? reachText(allowed.permissions, t) : allowed.failed ? t('Could not load this page.') : ''} onClick={() => turn('permissions')} />
      <Link icon={<Smile size={19} />} title={t('Personality')} text={manner ? t(manner.label) : t('In your own words')} onClick={() => leave(props.onPersonality)} />
      <Link icon={<Brain size={19} />} title={t('Memory')} text={changed ? t('Changed {time}', { time: new Date(changed).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) }) : ''} onClick={() => leave(props.onMemory)} />
    </section>
  </>
}
const never = () => () => {}
function Part({ title, children }: { title: string; children: ReactNode }) { return <section className="kami-part"><h3>{title}</h3>{children}</section> }
function Link({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick: () => void }) {
  return <button type="button" className="kami-row-main" onClick={onClick}><span className="kami-icon">{icon}</span><span className="kami-words"><strong>{title}</strong>{text && <small>{text}</small>}</span><ChevronRight size={16} aria-hidden="true" /></button>
}
function Browser({ store, session, onOpen }: { store: SessionBrowserState; session: BrowserSession; onOpen: () => void }) {
  const { t } = useLocale(), { site, sentence } = useBrowserWords(session), shape = browserShape(session)
  return <button type="button" className="kami-browser" onClick={onOpen} style={{ '--page': shape.page } as CSSProperties} data-chat={store.agentSessionId}>
    <span className="kami-browser-picture"><LivePage session={session} t={t} /></span>
    <span className="kami-words"><strong>{site || t('Browser')}</strong><small>{t(sentence.text, sentence.name === undefined ? undefined : { name: sentence.name })}</small></span></button>
}

function Plans({ next, leave, chatTitle, onPlans }: Inside & { next: ReturnType<typeof comingUp> }) {
  const { t, language } = useLocale()
  if (!next.length) return null
  return <Part title={t('Coming up')}>
    <ul className="kami-list">{next.map(({ record, sessionId, target }) => <li key={record.id}><button type="button" className="kami-row-main" onClick={() => leave(onPlans)}>
      <span className="kami-icon"><CalendarClock size={19} /></span><span className="kami-words"><strong>{record.title || t('Scheduled task')}</strong>
        <small>{[new Date(record.scheduledAt).toLocaleString(language, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), chatTitle(target?.sessionId ?? sessionId ?? '')].filter(Boolean).join(' · ')}</small></span></button></li>)}</ul>
    <button type="button" className="kami-more" onClick={() => leave(onPlans)}>{t('Plans')}<ChevronRight size={15} aria-hidden="true" /></button>
  </Part>
}

/** The whole list, which loads more as it is read. */
function Done(props: Inside) {
  const { t } = useLocale(), { activity } = props, { next, older } = useSyncExternalStore(activity.subscribe, activity.get), end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!next || older === 'failed' || !end.current) return
    const seen = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) void activity.more() }, { rootMargin: '400px' })
    seen.observe(end.current)
    return () => seen.disconnect()
  }, [activity, next, older])
  return <><Entries {...props} />
    {next && <div ref={end} className="kami-end">{older === 'failed' ? <p role="alert">{t('Could not load more.')} <button type="button" className="text-button" onClick={() => void activity.more()}>{t('Retry')}</button></p> : <button type="button" className="text-button" onClick={() => void activity.more()}>{t('Show more')}</button>}</div>}</>
}

function Entries({ activity, leave, onOpen, most }: Inside & { most?: number }) {
  const { t, language } = useLocale(), { called } = useChief(), { entries, loaded, failed, missing } = useSyncExternalStore(activity.subscribe, activity.get)
  const newest = useMemo(() => newestOfApps(entries), [entries]), days = useMemo(() => {
    let left = most ?? Infinity
    return activityDays(entries).flatMap(day => { const rows = day.rows.slice(0, left); left -= rows.length; return rows.length ? [{ ...day, rows }] : [] })
  }, [entries, most])
  return <>
    {(failed || missing.length > 0) && <p className="kami-note" role="alert">{t(failed ? 'This list could not be updated.' : 'Some of this could not be read just now.')} <button type="button" className="text-button" onClick={() => void activity.refresh()}>{t('Retry')}</button></p>}
    {!loaded && !failed && <RowsSkeleton />}
    {loaded && !entries.length && !missing.length && <p className="kami-note">{t('Nothing yet. What {name} finishes for you appears here.', { name: called })}</p>}
    {days.map(day => <section className="kami-day" key={day.key}><h4>{dayTitle(day.at, language, t)}</h4>
      <ul className="kami-list">{day.rows.map(row => <Row key={row.key} row={row} activity={activity} undo={newest.has(row.entries[0].id)} onOpen={entry => { const place = placeIn(entry); if (place) leave(() => onOpen(place.chat, place.id, place.seq)) }} />)}</ul></section>)}
  </>
}

function Row({ row, activity, undo, onOpen, inner }: { row: ActivityRow; activity: ActivityManager; undo?: boolean; onOpen: (entry: Activity) => void; inner?: boolean }) {
  const { t, language } = useLocale(), [open, setOpen] = useState(false), [entry] = row.entries, many = row.entries.length > 1
  const { title, state, text, place } = rowText(row, t, language), folds = many || unfolds(row) || !entry.chat
  return <li className={'kami-entry' + (open ? ' open' : '')}>
    <div className="kami-row"><button type="button" className="kami-row-main" aria-expanded={folds ? open : undefined} onClick={() => folds ? setOpen(!open) : onOpen(entry)}>
      {!inner && <span className="kami-icon"><Icon entry={entry} /></span>}
      <span className="kami-words"><strong>{title}</strong>{(state || text) && <span>{state && <em className={entry.state}>{state}</em>}{state && text && ' · '}{text}</span>}<small>{place}</small></span>
      <ChevronRight size={16} aria-hidden="true" /></button>
      {undo && entry.app && <Undo app={entry.app} />}
      {entry.lesson && !entry.undone && <Unlearn lesson={entry.lesson} title={entry.title} activity={activity} />}</div>
    {open && (many ? <ul className="kami-list kami-inner">{row.entries.map(item => <Row key={item.id} inner row={{ key: item.id, entries: [item] }} activity={activity} onOpen={onOpen} />)}</ul>
      : <div className="kami-detail">{unfolds(row) && <Detail id={entry.id} activity={activity} />}
        {entry.chat && <button type="button" className="kami-open" onClick={() => onOpen(entry)}>{t('Open chat')}</button>}</div>)}
  </li>
}
function Icon({ entry }: { entry: Activity }) {
  const { look } = useChief()
  if (entry.kind === 'task') return <Bit size={28} still state={entry.state === 'failed' ? 'blocked' : entry.state === 'stopped' ? 'idle' : 'done'} look={teamLooks([{ id: entry.task ?? entry.id, job: entry.job ?? '' }], look.colour)[0]} />
  if (entry.kind === 'site') return <Globe size={19} />
  if (entry.kind === 'scheduled') return <Clock3 size={19} />
  if (entry.lesson) return <Lightbulb size={19} />
  return entry.service || entry.kind === 'change' ? <Logo id={entry.service ?? ''} /> : <ShieldCheck size={19} />
}
function Detail({ id, activity }: { id: string; activity: ActivityManager }) {
  const { t } = useLocale(), [text, setText] = useState<string>(), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0)
  useEffect(() => { let shown = true; setFailed(false); activity.detail(id).then(text => { if (shown) setText(text) }, () => { if (shown) setFailed(true) }); return () => { shown = false } }, [id, activity, attempt])
  if (failed) return <p role="alert">{t('Could not load this.')} <button type="button" className="text-button" onClick={() => setAttempt(attempt + 1)}>{t('Retry')}</button></p>
  return text === undefined ? <p role="status">{t('Loading…')}</p> : text ? <pre tabIndex={0}>{text}</pre> : <p>{t('Nothing more is kept about this.')}</p>
}
function Unlearn({ lesson, title, activity }: { lesson: string; title: string; activity: ActivityManager }) {
  const { t, language } = useLocale(), [busy, setBusy] = useState(false), [problem, setProblem] = useState<LessonKey>()
  async function undo() {
    setBusy(true); setProblem(undefined)
    try { await activity.unlearn(lesson) } catch (cause) { setProblem(undoProblem(cause)) }
    setBusy(false)
  }
  return <>{problem && <span className="kami-undone" role="alert">{lessonText(language, problem)}</span>}
    {problem !== 'changed' && <button type="button" className="kami-undo" disabled={busy} aria-label={lessonText(language, 'undo', title)} onClick={() => void undo()}>{t('Undo')}</button>}</>
}
function Undo({ app: id }: { app: string }) {
  const { t, language } = useLocale(), app = useApps().rows?.find(app => app.id === id), { undo, note, busy } = useUndo()
  if (note) return <span className="kami-undone" role="status">{changeText(language, note)}</span>
  return app?.undo ? <button type="button" className="kami-undo" disabled={busy} aria-label={changeText(language, 'undo') + ': ' + app.title} onClick={() => void undo(app)}>{t('Undo')}</button> : null
}
