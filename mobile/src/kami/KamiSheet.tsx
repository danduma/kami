import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { ArrowLeft, Brain, CalendarClock, ChevronDown, ChevronRight, Clock3, Globe, Lightbulb, Pencil, ShieldCheck, Smile } from 'lucide-react-native'
import { useAgents, useTasks } from '../../../frontend/src/agents/useAgents'
import { useApps } from '../../../frontend/src/apps/cacheContext'
import { changeText } from '../../../frontend/src/apps/changeText'
import { useUndo } from '../../../frontend/src/apps/useChange'
import { lessonText, undoProblem, type LessonKey } from '../../../frontend/src/chat/cards/lesson'
import { teamLooks } from '../../../frontend/src/bots/looks'
import type { BrowserEvents, BrowserSession } from '../../../frontend/src/browser/store'
import { browserShape, useBrowserWords } from '../../../frontend/src/browser/useBrowserView'
import type { TranscriptCache } from '../../../frontend/src/chat/transcriptCache'
import { activityDays, comingUp, dayTitle, kamiStatus, newestOfApps, placeIn, rowText, unfolds, type Activity, type ActivityRow } from '../../../frontend/src/kami/activity'
import type { ActivityManager } from '../../../frontend/src/kami/ActivityManager'
import { reachText, type PermissionsManager } from '../../../frontend/src/kami/permissions'
import type { MemoryManager } from '../../../frontend/src/memory/MemoryManager'
import { mannerOf } from '../../../frontend/src/onboarding/steps'
import type { ProactiveStatus } from '../../../frontend/src/settings/proactiveState'
import type { Controller } from '../api'
import { Running } from '../agents/Bell'
import { Bit, ChiefBit, useChief } from '../Bit'
import { LivePage } from '../BrowserCard'
import { TextAction, x } from '../extensions/shared'
import { useLocale } from '../locale'
import { Logo } from '../Logo'
import { Button, danger, Hint, IconButton, ink, muted, s, Sheet } from '../ui'
import { PermissionsPage } from './Permissions'
import { Server } from './Server'

type Props = {
  api: Controller; activity: ActivityManager; permissions: PermissionsManager; memory: MemoryManager; cache: TranscriptCache; browser: BrowserEvents
  chatTitle: (id: string) => string
  /** They lead away from the sheet, which closes first. */
  onOpen: (chat: string, id?: string, seq?: number) => void; onPlans: () => void; onLook: () => void; onPersonality: () => void; onMemory: () => void
  close: () => void
}
type Page = 'home' | 'done' | 'permissions'
const titles: Record<Exclude<Page, 'home'>, string> = { done: 'What {name} did', permissions: 'What {name} may do' }
const few = 6

/** What Kami is doing, what it did and what it may do, over the page that it was opened from. */
export function KamiSheet(props: Props) {
  const { t } = useLocale(), { activity, permissions, memory, cache, close } = props, agents = useAgents(), { called } = useChief()
  const [page, setPage] = useState<Page>('home'), scroll = useRef<ComponentRef<typeof ScrollView>>(null), at = useRef(0), home = useRef(0)
  useEffect(() => activity.follow(cache, agents), [activity, cache, agents])
  useEffect(() => { permissions.open(); void memory.refresh() }, [permissions, memory])
  const turn = (next: Page) => { if (page === 'home') home.current = at.current; setPage(next); requestAnimationFrame(() => scroll.current?.scrollTo({ y: next === 'home' ? home.current : 0, animated: false })) }
  const back = () => turn('home')
  const moved = useCallback(({ nativeEvent: { contentOffset, layoutMeasurement, contentSize } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    at.current = contentOffset.y
    // A page that failed is only read again when it is asked for.
    if (page === 'done' && activity.get().older !== 'failed' && contentOffset.y + layoutMeasurement.height > contentSize.height - 600) void activity.more()
  }, [page, activity])
  return <Sheet title={page === 'home' ? called : t(titles[page], { name: called })} hideTitle={page === 'home'} onClose={close} onBack={page === 'home' ? undefined : back}
    headerAction={page !== 'home' && <IconButton label={t('Back')} onPress={back}><ArrowLeft size={21} color={muted} /></IconButton>}>{afterClose => {
      const inside = { ...props, leave: afterClose }
      return <ScrollView ref={scroll} bounces={false} style={{ flexGrow: 0 }} contentContainerStyle={[styles.body, page === 'done' && { gap: 0 }]} scrollEventThrottle={100} onScroll={moved}
        maintainVisibleContentPosition={page === 'done' ? { minIndexForVisible: 0 } : undefined}>
        {page === 'home' ? <Home {...inside} turn={turn} /> : page === 'done' ? <Done {...inside} /> : <PermissionsPage manager={permissions} />}
      </ScrollView>
    }}</Sheet>
}

type Inside = Props & { leave: (then: () => void) => void }
function Home(props: Inside & { turn: (page: Page) => void }) {
  const { t, language } = useLocale(), { api, activity, permissions, memory, cache, browser, leave, turn, chatTitle, onOpen } = props
  const chief = useChief(), running = useTasks().rows.filter(row => row.active), list = useSyncExternalStore(activity.subscribe, activity.get)
  const allowed = useSyncExternalStore(permissions.subscribe, permissions.get)
  const connecting = useSyncExternalStore(useCallback(changed => cache.subscribe('@connection', changed), [cache]), () => cache.connecting)
  const answering = useSyncExternalStore(useCallback(changed => cache.subscribe('@summaries', changed), [cache]), () => cache.running().length > 0)
  useSyncExternalStore(memory.list.subscribe, memory.list.snapshot)
  const [check, setCheck] = useState(() => { const before = api.last<ProactiveStatus>('/v1/settings/proactive'); return before?.enabled ? before.nextRunAt : undefined })
  useEffect(() => { let shown = true; api.proactiveSettings().then(status => { if (shown) setCheck(status.enabled ? status.nextRunAt : undefined) }, () => {}); return () => { shown = false } }, [api, running.length])
  const manner = mannerOf(chief.personality, t), changed = Math.max(0, ...memory.notes.map(note => note.changedAt ?? 0))
  const live = browser.shown, session = useSyncExternalStore(live?.subscribe ?? never, () => live?.latest())
  const plans = <Plans {...props} next={comingUp(list.schedules)} />
  return <>
    <View style={styles.self}><ChiefBit size={64} state={connecting ? 'blocked' : running.length || answering ? 'working' : 'idle'} />
      <View style={{ flex: 1 }}><View style={s.row}><Text accessibilityRole="header" style={[styles.name, { flexShrink: 1 }]}>{chief.called}</Text>
        <IconButton label={t('Name and look')} onPress={() => leave(props.onLook)}><Pencil size={17} color={muted} /></IconButton></View>
        <Text accessibilityLiveRegion="polite" style={[s.meta, { marginTop: -6 }]}>{kamiStatus({ connected: !connecting, tasks: running.length, answering, check }, t, language)}</Text></View></View>
    {(running.length > 0 || !!session) && <View><Heading>{t('Now')}</Heading>
      {running.map(row => <Running key={row.id} id={row.id} place={chatTitle(row.chats[0] ?? '')} onPress={row.chats[0] ? () => leave(() => onOpen(row.chats[0], row.id)) : undefined} />)}
      {live && session && <Browser session={session} onPress={() => leave(() => onOpen(live.agentSessionId))} />}</View>}
    {!list.entries.length && plans}
    <View><Heading>{t('Done')}</Heading><Entries {...props} most={few} />
      {(list.entries.length > few || !!list.next) && <TextAction label="Show everything" onPress={() => turn('done')} />}</View>
    {list.entries.length > 0 && plans}
    <View style={styles.links}>
      <Line icon={<ShieldCheck size={21} color={muted} />} title={t(titles.permissions, { name: chief.called })} text={allowed.permissions ? reachText(allowed.permissions, t) : allowed.failed ? t('Could not load this page.') : ''} onPress={() => turn('permissions')} />
      <Line icon={<Smile size={21} color={muted} />} title={t('Personality')} text={manner ? t(manner.label) : t('In your own words')} onPress={() => leave(props.onPersonality)} />
      <Line icon={<Brain size={21} color={muted} />} title={t('Memory')} text={changed ? t('Changed {time}', { time: new Date(changed).toLocaleString(language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : ''} onPress={() => leave(props.onMemory)} />
    </View>
    <Server api={api} />
  </>
}
const never = () => () => {}
export function Heading({ children }: { children: ReactNode }) { return <Text accessibilityRole="header" style={styles.heading}>{children}</Text> }
function Line({ icon, title, text, onPress }: { icon: ReactNode; title: string; text: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.row, styles.row, pressed && s.pressed]}><View style={styles.icon}>{icon}</View>
    <View style={styles.words}><Text style={x.title}>{title}</Text>{!!text && <Text style={s.meta}>{text}</Text>}</View><ChevronRight size={18} color={muted} /></Pressable>
}
function Browser({ session, onPress }: { session: BrowserSession; onPress: () => void }) {
  const { t } = useLocale(), { site, sentence } = useBrowserWords(session), shape = browserShape(session)
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.row, styles.browser, pressed && s.pressed]}>
    <View style={styles.picture}><View style={{ width: '100%', aspectRatio: shape.page }}><LivePage session={session} /></View></View>
    <View style={styles.words}><Text style={x.title}>{site || t('Browser')}</Text><Text style={s.meta}>{t(sentence.text, sentence.name === undefined ? undefined : { name: sentence.name })}</Text></View></Pressable>
}
function Plans({ next, leave, chatTitle, onPlans }: Inside & { next: ReturnType<typeof comingUp> }) {
  const { t, language } = useLocale()
  if (!next.length) return null
  return <View><Heading>{t('Coming up')}</Heading>
    {next.map(({ record, sessionId, target }) => <Pressable key={record.id} accessibilityRole="button" onPress={() => leave(onPlans)} style={({ pressed }) => [s.row, styles.row, pressed && s.pressed]}><View style={styles.icon}><CalendarClock size={21} color={muted} /></View>
      <View style={styles.words}><Text style={x.title}>{record.title || t('Scheduled task')}</Text>
        <Text style={s.meta}>{[new Date(record.scheduledAt).toLocaleString(language, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), chatTitle(target?.sessionId ?? sessionId ?? '')].filter(Boolean).join(' · ')}</Text></View></Pressable>)}
    <TextAction label="Plans" onPress={() => leave(onPlans)} /></View>
}

/** The whole list. The sheet loads more when its end is near. */
function Done(props: Inside) {
  const { t } = useLocale(), { activity } = props, { next, older } = useSyncExternalStore(activity.subscribe, activity.get)
  return <><Entries {...props} />
    {older === 'failed' && <Hint error>{t('Could not load more.')}</Hint>}
    {!!next && <Button label={t(older === 'failed' ? 'Retry' : 'Show more')} busy={older === 'loading'} onPress={() => void activity.more()} />}</>
}
function Entries({ activity, leave, onOpen, most }: Inside & { most?: number }) {
  const { t, language } = useLocale(), { called } = useChief(), { entries, loaded, failed, missing } = useSyncExternalStore(activity.subscribe, activity.get)
  const newest = useMemo(() => newestOfApps(entries), [entries]), days = useMemo(() => {
    let left = most ?? Infinity
    return activityDays(entries).flatMap(day => { const rows = day.rows.slice(0, left); left -= rows.length; return rows.length ? [{ ...day, rows }] : [] })
  }, [entries, most])
  return <>
    {(failed || missing.length > 0) && <><Hint error>{t(failed ? 'This list could not be updated.' : 'Some of this could not be read just now.')}</Hint><TextAction label="Retry" onPress={() => void activity.refresh()} /></>}
    {!loaded && !failed && <Hint>{t('Loading…')}</Hint>}
    {loaded && !entries.length && !missing.length && <Hint>{t('Nothing yet. What {name} finishes for you appears here.', { name: called })}</Hint>}
    {/* Without a box for each day, so that the list can stay where it is read while newer rows come. */}
    {days.flatMap(day => [<Text key={day.key} accessibilityRole="header" style={styles.day}>{dayTitle(day.at, language, t)}</Text>,
      ...day.rows.map(row => <Row key={row.key} row={row} activity={activity} undo={newest.has(row.entries[0].id)} onOpen={entry => { const place = placeIn(entry); if (place) leave(() => onOpen(place.chat, place.id, place.seq)) }} />)])}
  </>
}
function Row({ row, activity, undo, onOpen, inner }: { row: ActivityRow; activity: ActivityManager; undo?: boolean; onOpen: (entry: Activity) => void; inner?: boolean }) {
  const { t, language } = useLocale(), [open, setOpen] = useState(false), [entry] = row.entries, many = row.entries.length > 1
  const { title, state, text, place } = rowText(row, t, language), folds = many || unfolds(row) || !entry.chat, Chevron = open ? ChevronDown : ChevronRight
  return <View>
    <View style={s.row}><Pressable accessibilityRole="button" accessibilityState={folds ? { expanded: open } : undefined} onPress={() => folds ? setOpen(!open) : onOpen(entry)} style={({ pressed }) => [s.row, styles.row, { flex: 1 }, pressed && s.pressed]}>
      {!inner && <View style={styles.icon}><Icon entry={entry} /></View>}
      <View style={styles.words}><Text numberOfLines={open ? undefined : 2} style={x.title}>{title}</Text>
        {!!(state || text) && <Text numberOfLines={open ? undefined : 2} style={s.meta}>{!!state && <Text style={{ fontWeight: '600', color: entry.state === 'failed' || entry.state === 'unclear' ? danger : ink }}>{state}</Text>}{state && text ? ' · ' : ''}{text}</Text>}
        <Text style={styles.place}>{place}</Text></View><Chevron size={18} color={muted} /></Pressable>
      {undo && !!entry.app && <Undo app={entry.app} />}
      {!!entry.lesson && !entry.undone && <Unlearn lesson={entry.lesson} title={entry.title} activity={activity} />}</View>
    {open && (many ? <View style={styles.inner}>{row.entries.map(item => <Row key={item.id} inner row={{ key: item.id, entries: [item] }} activity={activity} onOpen={onOpen} />)}</View>
      : <View style={[styles.detail, inner && { marginLeft: 0 }]}>{unfolds(row) && <Detail id={entry.id} activity={activity} />}
        {!!entry.chat && <Button label={t('Open chat')} onPress={() => onOpen(entry)} />}</View>)}
  </View>
}
function Icon({ entry }: { entry: Activity }) {
  const { look } = useChief()
  if (entry.kind === 'task') return <Bit size={30} still state={entry.state === 'failed' ? 'blocked' : entry.state === 'stopped' ? 'idle' : 'done'} look={teamLooks([{ id: entry.task ?? entry.id, job: entry.job ?? '' }], look.colour)[0]} />
  if (entry.kind === 'site') return <Globe size={21} color={muted} />
  if (entry.kind === 'scheduled') return <Clock3 size={21} color={muted} />
  if (entry.lesson) return <Lightbulb size={21} color={muted} />
  return entry.service || entry.kind === 'change' ? <Logo id={entry.service ?? ''} /> : <ShieldCheck size={21} color={muted} />
}
function Detail({ id, activity }: { id: string; activity: ActivityManager }) {
  const { t } = useLocale(), [text, setText] = useState<string>(), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0)
  useEffect(() => { let shown = true; setFailed(false); activity.detail(id).then(text => { if (shown) setText(text) }, () => { if (shown) setFailed(true) }); return () => { shown = false } }, [id, activity, attempt])
  if (failed) return <><Hint error>{t('Could not load this.')}</Hint><TextAction label="Retry" onPress={() => setAttempt(attempt + 1)} /></>
  return text === undefined ? <Hint>{t('Loading…')}</Hint> : text ? <View style={styles.text}><Text selectable style={[s.meta, { color: ink }]}>{text}</Text></View> : <Hint>{t('Nothing more is kept about this.')}</Hint>
}
function Unlearn({ lesson, title, activity }: { lesson: string; title: string; activity: ActivityManager }) {
  const { t, language } = useLocale(), [busy, setBusy] = useState(false), [problem, setProblem] = useState<LessonKey>()
  async function undo() {
    setBusy(true); setProblem(undefined)
    try { await activity.unlearn(lesson) } catch (cause) { setProblem(undoProblem(cause)) }
    setBusy(false)
  }
  return <>{!!problem && <Text accessibilityLiveRegion="polite" style={[s.meta, { maxWidth: 120 }]}>{lessonText(language, problem)}</Text>}
    {problem !== 'changed' && <Button label={t('Undo')} accessibilityLabel={lessonText(language, 'undo', title)} disabled={busy} onPress={() => void undo()} />}</>
}
function Undo({ app: id }: { app: string }) {
  const { t, language } = useLocale(), app = useApps().rows?.find(app => app.id === id), { undo, note, busy } = useUndo()
  if (note) return <Text accessibilityLiveRegion="polite" style={[s.meta, { maxWidth: 120 }]}>{changeText(language, note)}</Text>
  return app?.undo ? <Button label={t('Undo')} accessibilityLabel={changeText(language, 'undo') + ': ' + app.title} disabled={busy} onPress={() => void undo(app)} /> : null
}

const styles = StyleSheet.create({
  body: { gap: 20, paddingBottom: 12, paddingHorizontal: 4 }, self: { flexDirection: 'row', alignItems: 'center', gap: 14 }, name: { color: ink, fontSize: 23, fontWeight: '700', letterSpacing: -.5 },
  heading: { color: ink, fontSize: 17, fontWeight: '600' }, day: { ...s.caption, marginTop: 10 },
  row: { minHeight: 56, gap: 12, paddingVertical: 8, alignItems: 'flex-start' }, icon: { width: 32, minHeight: 24, alignItems: 'center', justifyContent: 'center' }, words: { flex: 1, minWidth: 0, gap: 1 }, place: { color: muted, fontSize: 12, lineHeight: 17 },
  inner: { marginLeft: 44, paddingLeft: 10, borderLeftWidth: 1, borderLeftColor: '#e2e4e7' }, detail: { gap: 8, marginLeft: 44, marginBottom: 12, alignItems: 'flex-start' }, text: { alignSelf: 'stretch', padding: 12, borderRadius: 14, backgroundColor: '#eceef0' },
  links: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#dfe2e6', paddingTop: 8 },
  browser: { padding: 8, marginTop: 6, borderRadius: 18, backgroundColor: '#eceef0' }, picture: { width: 96, maxHeight: 96, overflow: 'hidden', borderRadius: 12, backgroundColor: '#fff' },
})
