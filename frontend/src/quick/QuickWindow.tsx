import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { HarnessAvatar } from '../HarnessAvatar'
import { AgentsManager } from '../agents/AgentsManager'
import { AgentsContext } from '../agents/useAgents'
import { noStream, whenBack } from '../chat/whenBack'
import { accountStartError, APIError, createSession, openAccount, followServer, readHostStream, request, requestNow } from '../api/controller'
import { agentsAPI } from '../api/agents'
import { routesAPI } from '../api/routes'
import { BrowserAppMedia } from '../apps/browserMedia'
import { browserAppStorage } from '../apps/browserStorage'
import { AppCache } from '../apps/cache'
import { AppCacheContext } from '../apps/cacheContext'
import { PlacesContext } from '../apps/placesContext'
import { boardClient } from '../board/client'
import { useChiefAccount } from '../bots/chief'
import { onPageShown } from '../bots/ChiefContext'
import { BrowserEvents } from '../browser/store'
import type { About } from '../chat/about'
import { Chat } from '../chat/Chat'
import { HostConnection } from '../chat/hostConnection'
import { TranscriptCache } from '../chat/transcriptCache'
import { drafts } from '../chat/Composer'
import { deskText } from '../layout/deskText'
import { useLocale } from '../locale'
import { platform } from '../platform'
import { savedAccount } from '../savedAccount'
import { SelfStore, selfCalls } from '../self/changes'
import { SelfContext } from '../self/useSelf'
import { TopicsManager } from '../topics/TopicsManager'
import { TopicsContext } from '../topics/useTopics'
import { useStable } from '../useStable'
import { startsAnew, type Seen } from './session'
import './quick.css'

type Desktop = NonNullable<Window['desktop']>
type Shell = NonNullable<Desktop['quick']>
/** The window over other apps: something to say to Kami, and its answer. The rest is in Kami itself. */
export function QuickWindow({ desktop, shell }: { desktop: Desktop; shell: Shell }) {
  const [account, setAccount] = useState(savedAccount)
  const [call, setCall] = useState<{ call: number; app?: string; title?: string }>(), [shown, setShown] = useState(false)
  useEffect(() => desktop.onCommand(command => {
    if (command.type === 'quick') { setAccount(savedAccount()); setShown(true); setCall({ call: command.call ?? 0, app: command.app, title: command.title }) }
    if (command.type === 'quick-gone') setShown(false)
  }), [desktop])
  // The window is as high as what is in it.
  const box = useRef<HTMLDivElement>(null), talking = useRef(false)
  const fit = useStable((starts?: boolean) => {
    const written = [...box.current?.querySelectorAll('textarea') ?? []].some(field => field.value.trim())
    if (box.current) void shell.fit({ height: Math.ceil(box.current.scrollHeight), busy: written || talking.current || document.querySelector('dialog[open]') !== null, ...(starts && { starts }) }).catch(() => {})
  })
  useEffect(() => {
    const later = () => requestAnimationFrame(() => fit()), watch = new ResizeObserver(() => fit())
    fit(true); watch.observe(box.current!); document.addEventListener('input', later)
    return () => { watch.disconnect(); document.removeEventListener('input', later) }
  }, [fit])
  useEffect(() => {
    const keys = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], .mention-list, .composer.recording')) { event.preventDefault(); void shell.hide() } }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [shell])
  return <div className="quick"><div className="quick-inside" ref={box}>{account && !account.paused
    ? <QuickChat key={account.userId} userId={account.userId} appAccess={account.appAccess} shell={shell} call={call} shown={shown} onTalk={value => { talking.current = value; fit() }} />
    : <SignedOut shell={shell} />}</div></div>
}
function SignedOut({ shell }: { shell: Shell }) {
  const { t, language } = useLocale()
  return <div className="quick-note"><HarnessAvatar className="quick-face" size={40} /><p>{deskText(language, 'signInFirst')}</p><button type="button" className="waiting-open" onClick={() => void shell.open({ path: '/' })}>{t('Open Kami')}</button></div>
}

function QuickChat({ userId, appAccess, shell, call, shown, onTalk }: { userId: string; appAccess: string; shell: Shell; call?: { call: number; app?: string; title?: string }; shown: boolean; onTalk: (talking: boolean) => void }) {
  const { t, language } = useLocale()
  const ask = useCallback(<T,>(path: string, options?: RequestInit) => request<T>(path, options, userId), [userId])
  const [apps] = useState(() => new AppCache((path, options) => requestNow(path, options, userId), browserAppStorage(platform.origin() + '/' + userId), new BrowserAppMedia(platform.origin() + '/' + userId, userId, appAccess, ask)))
  if (apps.media) apps.media.translate = t
  const [topics] = useState(() => new TopicsManager(ask)), [agents] = useState(() => new AgentsManager(agentsAPI(userId), () => !document.hidden, routesAPI(userId)))
  const [self] = useState(() => new SelfStore(selfCalls((path, init) => ask(path, init && { ...init, headers: { 'Content-Type': 'application/json' } }))))
  const [browser] = useState(() => new BrowserEvents(input => ask('/v1/host/plugins/streams/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })))
  // The window of Kami itself tells about news.
  const [cache] = useState(() => new TranscriptCache((id, chat, seq, replay, time) => { void apps.shown(id, chat, seq, replay, time).catch(() => {}) }))
  const board = useMemo(() => boardClient(userId), [userId])
  const [main, setMain] = useState(''), [problem, setProblem] = useState(''), [attempt, setAttempt] = useState(0)
  useChiefAccount(userId, board.calls, Boolean(main), onPageShown)
  useEffect(() => {
    if (main) return
    let active = true
    setProblem('')
    void whenBack(() => openAccount(userId, language), noStream, { tries: 20 }).then(({ mainSessionId }) => { if (active) setMain(mainSessionId) }, error => { if (active) setProblem(accountStartError(error)) })
    return () => { active = false }
  }, [userId, main, attempt])
  useEffect(() => {
    if (!main) return
    const connection = new HostConnection(cache, (cursors, signal, opened, receive, traffic) => readHostStream(userId, cursors, signal, opened, receive, traffic), event => browser.receive(event), apps, agents)
    const stops = [followServer(userId, cache), agents.start(), topics.start(cache), self.follow(cache)], resume = () => connection.restart()
    connection.start()
    window.addEventListener('desktop:resume', resume); window.addEventListener('online', resume)
    return () => { window.removeEventListener('desktop:resume', resume); window.removeEventListener('online', resume); connection.stop(); stops.forEach(stop => stop?.()) }
  }, [main, userId, cache, browser, apps, agents, topics, self])

  const [chat, setChat] = useState(''), id = chat || main
  const [begun, setBegun] = useState<{ opening: number; reads: boolean }>({ opening: 0, reads: false }), seen = useRef<Seen>({ talked: false })
  useSyncExternalStore(topics.subscribe, topics.snapshot)
  /** Nothing older is marked as read here, because it is not shown. */
  const begin = useStable((next: string) => { setChat(next); setBegun(({ opening }) => ({ opening: opening + 1, reads: topics.loaded && topics.unread(next || main) === 0 })) })
  useEffect(() => {
    if (!shown) { seen.current.hidden = Date.now(); return }
    if (startsAnew(seen.current, Date.now())) begin('')
  }, [shown, call?.call, begin])
  const about = useMemo((): About | undefined => call?.app ? { kind: 'window', app: call.app, ...(call.title && { title: call.title }) } : undefined, [call?.call, call?.app, call?.title])

  const [creating, setCreating] = useState(false)
  const create = useStable(async () => {
    if (creating || !main) return
    setCreating(true); setProblem('')
    try {
      const { sessionId } = await createSession(userId)
      topics.added({ sessionId, createdAt: new Date().toISOString() })
      // What was written goes along.
      drafts.keep(userId + '/quick/' + sessionId, drafts.get(userId + '/quick/' + id)); drafts.keep(userId + '/quick/' + id, undefined)
      begin(sessionId)
    } catch (error) { setProblem(error instanceof APIError && error.message === 'model_default_required' ? 'Set up an endpoint and a default model before creating a chat.' : 'Could not confirm a new chat. Check the list before trying again.') } finally { setCreating(false) }
  })
  const open = useStable((path: string = id && id !== main ? '/chat/' + id : '/') => {
    const key = userId + '/quick/' + id, text = drafts.get(key)?.text
    drafts.sent(key, text ?? '')
    seen.current.talked = false
    void shell.open({ path, account: userId, ...(text && { text }) })
  })
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      if (event.code === 'KeyO') { event.preventDefault(); open() } else if (event.code === 'KeyN') { event.preventDefault(); void create() }
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [open, create])
  const mac = window.desktop?.platform === 'darwin', key = (letter: string) => mac ? '⌘' + letter : 'Ctrl+' + letter, none = () => {}
  return <AppCacheContext.Provider value={apps}><TopicsContext.Provider value={topics}><PlacesContext.Provider value={topics}><AgentsContext.Provider value={agents}><SelfContext.Provider value={self}>
    <div className="quick-chat"><HarnessAvatar className="quick-face" size={40} />
      {main ? <Chat key={id} quick={{ ...begun, about, onTalk: talked => { seen.current.talked = talked; onTalk(talked) } }} userId={userId} cache={cache} id={id} isMain={id === main} hidden={!shown} drawerOpen={false} filesOverlay={false} settingsVersion={0} browserEvents={browser} outgoingTaken={none}
        onShow={(chat, _id) => open('/chat/' + chat)} onKami={() => open()} onOpenApp={app => open('/apps/' + app)} onGoals={() => open('/goals')} onTasks={() => open('/tasks')} onNote={() => open('/memory')} onSettings={() => open('/settings/models')} onConnections={() => open('/settings/connections')} onMail={() => open('/settings/connections')} onApp={none}
        onAccepted={none} onUnavailable={() => begin('')} onTitleRefresh={topics.refresh} />
        : <div className="quick-waits">{problem ? <p role="alert">{t(problem)} <button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>{t('Retry')}</button></p> : <p role="status">{t('Loading…')}</p>}</div>}
    </div>
    {main && problem && <p className="feedback quick-problem" role="alert">{t(problem)}</p>}
    <footer className="quick-foot">
      <button type="button" onClick={() => open()}>{deskText(language, 'openInKami')}<kbd>{key('O')}</kbd></button>
      <button type="button" disabled={creating || !main} onClick={() => void create()}>{deskText(language, 'newSide')}<kbd>{key('N')}</kbd></button>
      <button type="button" onClick={() => void shell.hide()}>{t('Close')}<kbd>esc</kbd></button>
    </footer>
  </SelfContext.Provider></AgentsContext.Provider></PlacesContext.Provider></TopicsContext.Provider></AppCacheContext.Provider>
}
