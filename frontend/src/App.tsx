import { NoticeReader } from './desktop/notices'
import { platform } from './platform'
import { parseRoute, routePath, type AppRoute, type SettingsTab } from './navigation/routes'
import { boardTitles } from './board/board'
import { boardClient } from './board/client'
import type { BoardPage } from './board/board'
import { BrowserEvents } from './browser/store'
import { BrowserAppMedia } from './apps/browserMedia'
import { DesignKami } from './bots/LookPicker'
import { useChief, useChiefAccount } from './bots/chief'
import { onPageShown } from './bots/ChiefContext'
import { Introduction } from './onboarding/Introduction'
import { appPrompt } from './onboarding/steps'
import type { AppFrom } from './apps/widgetHost'
import { placeText } from './apps/placeText'
import { AppCache } from './apps/cache'
import type { AppRow } from './apps/bridge'
import { browserAppStorage } from './apps/browserStorage'
import { AppCacheContext } from './apps/cacheContext'
import { PlacesContext } from './apps/placesContext'
import { TopicsManager } from './topics/TopicsManager'
import { TopicsContext } from './topics/useTopics'
import type { Topic } from './topics/topic'
import { ThemesStore } from './themes/store'
import { ThemesContext } from './themes/useChatThemes'
import { forgetThemes, webThemes } from './themes/webKept'
import { useCallback, useMemo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocale } from './locale'
import { ArrowLeft, PanelRight, X } from 'lucide-react'
import { request, requestNow, followServer, APIError, archiveSession, renameSession, createSession, openAccount, readWaiting, accountStartError, readHostStream, getProactiveSettings, stopHost, onSignedOut, signOut, type SessionRow } from './api/controller'
import { AccountEntry } from './AccountEntry'
import { forgetAccount, onAccountsChanged, saveAccount, savedAccount, savedAccounts, type SavedAccount } from './savedAccount'
import { OtherAccounts } from './accounts/others'
import { accountKindApi, type AccountKind } from './accounts/kind'
import type { AccountSwitch } from './accounts/AccountList'
import { forgetChief } from './bots/chiefCopies'
import { Chat, Connecting, type Outgoing, type Reveal } from './chat/Chat'
import { drafts } from './chat/Composer'
import { TranscriptCache } from './chat/transcriptCache'
import { HostConnection } from './chat/hostConnection'
import { Sidebar } from './sessions/Sidebar'
import { DocumentHost } from './documents/DocumentViewer'
import { HostFiles } from './files/HostFiles'
import { ExtensionDialogs } from './extensions/Dialogs'
import { ModelRequiredDialog } from './chat/ModelRequiredDialog'
import { preparePlugins } from './api/extensions'
import { noStream, whenBack } from './chat/whenBack'
import { imageGenerationSettingsEnabled } from './features'
import { SelfStore, selfCalls } from './self/changes'
import { SelfContext } from './self/useSelf'
import { KeepBar } from './self/KeepBar'
import { AgentsManager } from './agents/AgentsManager'
import { AgentsContext } from './agents/useAgents'
import { WaitingMenu, WorkingButton } from './agents/HeaderMenus'
import { WaitingList, type WaitingItem } from './agents/waiting'
import { ReviewDialog } from './agents/ReviewPanel'
import { agentsAPI } from './api/agents'
import { routesAPI } from './api/routes'
import { memoryApi } from './memory/memory'
import { MemoryManager } from './memory/MemoryManager'
import { fetchPagesWhenIdle, Page, separate } from './layout/Page'
import { NavigationRail } from './layout/NavigationRail'
import type { RailPage } from './layout/places'
import type { AccountProps } from './layout/AccountDock'
import { remember, remembered, shortcutOf } from './layout/shortcuts'
import { useAtLeast, useWide } from './layout/wide'
import { shortcutLabel } from './layout/shortcuts'
import { deskText } from './layout/deskText'
import { DayStart } from './day/DayStart'
import { TopicStart } from './topics/TopicStart'
import { SidePanel } from './panel/SidePanel'
import { PanelTabs } from './panel/tabs'
import { openDocument, useOpenedDocument } from './documents/open'
import { readAbout, type About } from './chat/about'
import { PlansTabs } from './layout/PlansTabs'
import { SettingsNav } from './settings/SettingsNav'
import { settingsPage, type SettingsPage } from './settings/groups'
import { WorkspaceHeader } from './layout/WorkspaceHeader'
import { activityApi } from './kami/activity'
import { ActivityManager } from './kami/ActivityManager'
import { PermissionsManager, permissionsApi } from './kami/permissions'
import { useStable } from './useStable'
import { flushKept, forgetKept, kept, keptChatDisk } from './kept'
import { KeptChats } from './chat/keptChats'
import { RowsSkeleton } from './layout/Skeleton'
import { lookAt } from './api/controller'

const BoardView = separate(() => import('./board/Pages').then(module => module.BoardView))
const Personality = separate(() => import('./board/Personality').then(module => module.Personality))
const Apps = separate(() => import('./apps/Apps').then(module => module.Apps))
const General = separate(() => import('./settings/General').then(module => module.General))
const Speech = separate(() => import('./settings/Speech').then(module => module.Speech))
const Proactive = separate(() => import('./settings/Proactive').then(module => module.Proactive))
const Models = separate(() => import('./settings/Models').then(module => module.Models))
const ToolProviders = separate(() => import('./settings/ToolProviders').then(module => module.ToolProviders))
const Connections = separate(() => import('./settings/Connections').then(module => module.Connections))
const Agents = separate(() => import('./settings/Agents').then(module => module.Agents))
const Channels = separate(() => import('./settings/Channels').then(module => module.Channels))
const MemoryPage = separate(() => import('./memory/MemoryPage').then(module => module.MemoryPage))
const DocumentsView = separate(() => import('./documents/DocumentsView').then(module => module.DocumentsView))
const KamiSheet = separate(() => import('./kami/KamiSheet').then(module => module.KamiSheet))
const Palette = separate(() => import('./layout/Palette').then(module => module.default))
const Tasks = separate(() => import('./tasks/Tasks').then(module => module.Tasks))

function currentRoute(): AppRoute {
  return parseRoute(address(), imageGenerationSettingsEnabled)
}
/** The page with its filter, to come back to. */
function address() { return window.location.pathname + window.location.search }

function settingsNavigationAllowed(resume: () => void) {
  return window.dispatchEvent(new CustomEvent('kami:settings-navigation', { cancelable: true, detail: { resume } }))
}

function currentSession() {
  const route = currentRoute()
  return route.section === 'chats' ? route.id : undefined
}

/** Written in the quick window, for the message box of the chat that opens next. */
let handedOver = ''

function errorDeleting(error: unknown) {
  if (error instanceof APIError && error.message === 'session_busy') return 'This chat is busy. Try again when it finishes.'
  if (error instanceof APIError && error.message === 'session_has_schedule') return 'This chat still has scheduled reminders. Remove them before deleting it.'
  return 'The chat could not be deleted. Try again.'
}

export function App() {
  useEffect(fetchPagesWhenIdle, [])
  const [account, setAccount] = useState(savedAccount)
  const [accounts, setAccounts] = useState(savedAccounts)
  const [adding, setAdding] = useState(false)
  const [lastName, setLastName] = useState<string>()
  const [notices] = useState(() => new NoticeReader((user, query) => requestNow('/v1/board/notices' + query, undefined, user), (user, notice, name) => platform.onNotice?.(notice, user, savedAccounts().length > 1, name)))
  const [elsewhere] = useState(() => new OtherAccounts({
    waiting: readWaiting,
    chats: user => request('/v1/sessions?limit=100', undefined, user),
    topics: user => request('/v1/topics', undefined, user),
  }, ({ account }) => { if (platform.onNotice) void notices.look(account) }))
  const marks = useSyncExternalStore(elsewhere.subscribe, elsewhere.snapshot)
  const userId = account?.userId
  const others = accounts.map(account => account.userId).filter(name => name !== userId), followed = others.join()

  const show = useCallback((next?: SavedAccount) => { setAccount(next); setAccounts(savedAccounts()); setAdding(false) }, [])
  const open = useCallback((next: SavedAccount) => { saveAccount(next); setLastName(undefined); show(next) }, [show])
  useEffect(() => onAccountsChanged(() => setAccounts(savedAccounts())), [])
  useEffect(() => onSignedOut(user => {
    // An account that is not on the screen asks for its password when it is opened.
    if (!userId || (user ?? userId) !== userId) return
    forgetAccount(userId); forgetKept(userId); forgetThemes(userId); setLastName(userId); show()
  }), [userId, show])
  useEffect(() => {
    const accounts = followed ? followed.split(',') : [], stop = elsewhere.follow(accounts)
    if (platform.onNotice) for (const account of accounts) void notices.begin(account)
    const visible = () => { if (!document.hidden) void elsewhere.look() }
    document.addEventListener('visibilitychange', visible)
    return () => { document.removeEventListener('visibilitychange', visible); stop() }
  }, [elsewhere, notices, followed])
  useEffect(() => { if (!platform.desktop) document.title = userId && followed ? userId + ' · Kami' : 'Kami' }, [userId, followed])

  const leave = (path = '/') => window.history.replaceState(null, '', path)
  const switchTo = useCallback((name: string, path?: string) => {
    const next = savedAccounts().find(account => account.userId === name)
    if (!next) return
    const complete = () => { leave(path); open({ userId: next.userId, appAccess: next.appAccess }) }
    if (settingsNavigationAllowed(complete)) complete()
  }, [open])
  // A notification of the desktop app opens a chat, perhaps of another account.
  useEffect(() => {
    const go = (event: Event) => {
      const { account, path, text } = (event as CustomEvent<{ account?: string; path: string; text?: string }>).detail
      if (text) handedOver = text
      if (account && account !== userId) return switchTo(account, path)
      window.history.pushState(null, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
    window.addEventListener('kami:open-chat', go)
    return () => window.removeEventListener('kami:open-chat', go)
  }, [userId, switchTo])

  function signOutHere(name: string) {
    leave()
    drafts.forget(name + '/')
    void signOut(name).catch(() => {})
    forgetAccount(name)
    forgetKept(name); forgetThemes(name)
    forgetChief(name)
    setLastName(undefined)
    show(savedAccount())
  }
  const accountSwitch = { others, marks, onSwitch: switchTo, onAdd: () => {
    const complete = () => setAdding(true)
    if (settingsNavigationAllowed(complete)) complete()
  } }
  return <ExtensionDialogs>{account && !account.paused && !adding ? <AccountChat notices={notices} key={account.userId} userId={account.userId} appAccess={account.appAccess} accounts={accountSwitch}
    onStopped={() => { leave(); open({ ...account, paused: true }) }} onSignOut={() => signOutHere(account.userId)} />
    // The account of this tab comes first.
    : <AccountEntry key={adding ? 'adding' : lastName} saved={account ? [account, ...accounts.filter(other => other.userId !== userId)] : accounts} lastName={lastName} onBack={adding ? () => setAdding(false) : undefined} onOpen={(next, created) => {
      const before = lastName ?? userId
      if (created || (before && before !== next.userId)) leave()
      open({ userId: next.userId, appAccess: next.appAccess })
    }} />}</ExtensionDialogs>
}

function AccountChat({ notices, userId, appAccess, accounts, onStopped, onSignOut }: { notices: NoticeReader; userId: string; appAccess: string; accounts: AccountSwitch; onStopped: () => void; onSignOut: () => void }) {
  const { t, language } = useLocale()
 const appRequest = useCallback(<T,>(path: string, options?: RequestInit) => request<T>(path, options, userId), [userId])
  const [appCache] = useState(() => new AppCache((path, options) => requestNow(path, options, userId), browserAppStorage(platform.origin() + '/' + userId), new BrowserAppMedia(platform.origin() + '/' + userId, userId, appAccess, appRequest), kept(userId, 'apps')))
  const [topics] = useState(() => new TopicsManager(appRequest, undefined, kept(userId, 'topics')))
  const [themes] = useState(() => new ThemesStore(appRequest, webThemes(userId)))
  const [memory] = useState(() => new MemoryManager(memoryApi(appRequest)))
  const [activity] = useState(() => new ActivityManager(activityApi(appRequest), kept(userId, 'activity')))
  const [permissions] = useState(() => new PermissionsManager(permissionsApi(appRequest)))
  const [kamiOpen, setKamiOpen] = useState(false), openKami = useCallback(() => setKamiOpen(true), []), closeKami = useCallback(() => setKamiOpen(false), [])
  const [review, setReview] = useState(''), closeReview = useCallback(() => setReview(''), [])
  const proactive = useCallback(() => getProactiveSettings(userId), [userId])
  const chatsUnread = useSyncExternalStore(topics.subscribe, topics.chatsUnread), appsUnread = useSyncExternalStore(topics.subscribe, topics.appsUnread)
  const board = useMemo(() => boardClient(userId), [userId])
  if (appCache.media) appCache.media.translate = t
  const [browserEvents] = useState(() => new BrowserEvents(input => request('/v1/host/plugins/streams/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }, userId), chat => lookAt(userId, chat)))
  const [transcriptCache] = useState(() => {
    const cache = new TranscriptCache((id, sid, seq, replay, time) => { void appCache.shown(id, sid, seq, replay, time).catch(() => {}) })
    cache.onAttention = (id, _kind, reason) => {
      // The server announces all but a command that waits for permission: that one waits only while a client follows the chat.
      if (reason) platform.onNotice?.({ sessionId: id, text: reason, question: { callId: '' } }, userId, savedAccounts().length > 1)
      else if (platform.onNotice) void notices.look(userId)
    }
    return cache
  })
  const [keptChats] = useState(() => new KeptChats(keptChatDisk(userId), undefined, 200_000))
  useEffect(() => {
    keptChats.follow(transcriptCache)
    const leave = () => { keptChats.flush(); flushKept() }
    window.addEventListener('pagehide', leave)
    return () => { window.removeEventListener('pagehide', leave); keptChats.stop() }
  }, [keptChats, transcriptCache])
  const [agents] = useState(() => new AgentsManager(agentsAPI(userId), () => !document.hidden, routesAPI(userId)))
  const [waiting] = useState(() => new WaitingList(() => readWaiting(userId), kept(userId, 'waiting')))
  const [self] = useState(() => new SelfStore(selfCalls((path, init) => appRequest(path, init && { ...init, headers: { 'Content-Type': 'application/json' } }))))
  const [reveal, setReveal] = useState<Reveal>()
  const revealTaken = useCallback(() => setReveal(undefined), [])
  const [agentAccount, setAgentAccount] = useState<{ id: string }>()
  const [, updateSummaries] = useState(0)
  const [route, setRoute] = useState(currentRoute)
  const section = route.section
  const settingsTab = route.section === 'settings' ? route.tab : undefined
  /** The page of the settings on the screen. Memory is among them. */
  const settings = settingsPage(route)
  const mailOnly = route.section === 'settings' && Boolean(route.mail)
  const appId = route.section === 'apps' ? route.id : undefined

  // The chat of an app stands over the running app until another page is shown.
  const [appTalk, setAppTalk] = useState<{ app: string; chat: string }>()
  /** The chat that the app was opened from, and with what. */
  const [appFrom, setAppFrom] = useState<AppFrom & { app: string }>()
  const talking = appId && appTalk?.app === appId ? appTalk.chat : undefined
  const boardPage = route.section === 'board' ? route.page : undefined
  const [meeting, setMeeting] = useState<'first' | 'again'>()
  const [kind, setKind] = useState<AccountKind>(), kinds = useMemo(() => accountKindApi(appRequest), [appRequest])
  const saveKind = useCallback(async (next: AccountKind) => setKind(await kinds.save(next)), [kinds])
  const chief = useChief()
  const [newcomer, setNewcomer] = useState<{ starters: boolean }>()
  const greet = useCallback((starters: boolean) => setNewcomer({ starters }), [])
  // The account knows whether its user has met Kami, perhaps on another device.
  useEffect(() => {
    if (!newcomer || chief.account === 'away' || chief.account === 'loading') return
    setNewcomer(undefined)
    if (!chief.introduced) setMeeting(newcomer.starters ? 'first' : 'again')
  }, [newcomer, chief.account, chief.introduced])
  const [outgoing, setOutgoing] = useState<Outgoing>()
  const workspaceOpen = section !== 'chats'
  const [settingsVersion, setSettingsVersion] = useState(0)
  // An account that was open here before shows what was there last, and asks for everything at once. Without
  // that it first waits for the server to say that its Host runs. `opened` is that answer.
  const [keptMain] = useState(() => kept<string>(userId, 'main')), [firstMain] = useState(() => keptMain.read() ?? '')
  const [hostReady, setHostReady] = useState(Boolean(firstMain)), [opened, setOpened] = useState(false)
  useChiefAccount(userId, board.calls, hostReady, onPageShown)
  // Read again for each introduction, because Settings changes it too.
  useEffect(() => {
    if (!hostReady) return
    const call = new AbortController()
    void kinds.read(call.signal).then(next => { if (!call.signal.aborted) setKind(next) }, () => {}) // Without it an account counts as personal.
    return () => call.abort()
  }, [hostReady, kinds, meeting])
  const openingApp = useRef(appId)
  useEffect(() => {
    if (hostReady && openingApp.current) {
      void appCache.visit(openingApp.current).catch(() => {})
      openingApp.current = undefined
    }
  }, [hostReady, appCache])

  const [mainSessionId, setMainSessionId] = useState(firstMain)
  const [preparingPlugins, setPreparingPlugins] = useState(false)
  const [prepareError, setPrepareError] = useState(false)
  const [modelRequired, setModelRequired] = useState(false)
  const initialLocale = useRef(language)
  async function prepare() {
    setPreparingPlugins(true); setPrepareError(false)
    try { await whenBack(() => preparePlugins(userId), transcriptCache) }
    catch { setPrepareError(true) }
    finally { setPreparingPlugins(false) }
  }
  const [stoppingHost, setStoppingHost] = useState(false)
  const [stopHostError, setStopHostError] = useState('')
  const [hostAttempt, setHostAttempt] = useState(0)
  const [needsModel, setNeedsModel] = useState(false)
  const [selected, setSelected] = useState(() => currentSession() ?? (firstMain || undefined))
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [filesOpen, setFilesOpen] = useState(false)
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 1199px)').matches)
  const wide = useWide(), small = !wide
  /** On a wide screen the sidebar stays as the owner left it, on every page. The drawer of a phone is there until a chat is chosen. */
  const [sidebarOpen, setSidebarOpen] = useState(() => remembered('sidebar-open', true))
  /** A document or an app beside the chat needs the place of the sidebar in a small window, unless the owner opens it again. */
  const [sidebarHeld, setSidebarHeld] = useState(false)
  const [panel] = useState(() => new PanelTabs(remembered('panel-open', false), open => remember('panel-open', open))), panelState = useSyncExternalStore(panel.subscribe, panel.get)
  const roomForPanel = useAtLeast(900), roomForWork = useAtLeast(1100), roomForAll = useAtLeast(1500)
  /** Settings, memory and the page of an app have no place beside them. There a document opens over the page. */
  const besides = wide && roomForPanel && !filesOpen && (section === 'chats' || section === 'documents' || section === 'board' || section === 'tasks'), panelShown = besides && panelState.open
  const yields = panelShown && !sidebarHeld && !(panelState.active === 'work' ? roomForWork : roomForAll)
  useEffect(() => { if (!panelShown) setSidebarHeld(false) }, [panelShown])
  const chatsShown = wide ? sidebarOpen && !yields : drawerOpen
  const openedDocument = useOpenedDocument()
  useEffect(() => { if (openedDocument && besides) { panel.document(openedDocument); openDocument() } }, [openedDocument, besides, panel])
  const [searching, setSearching] = useState(false), closeSearch = useCallback(() => setSearching(false), [])
  const filesOverlay = filesOpen && compact
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const createInFlight = useRef(false)

  async function exitHost() {
    setStoppingHost(true)
    setStopHostError('')
    try {
      await stopHost(userId)
      onStopped()
    } catch (error) {
      setStoppingHost(false)
      setStopHostError(error instanceof APIError && error.status === 504
        ? 'Could not confirm the Host stopped. Try again to check its status.'
        : 'Could not stop your Host. Try again.')
    }
  }

  useEffect(() => {
    if (!hostReady) return
    const connection = new HostConnection(transcriptCache, (cursors, signal, opened, receive, traffic) =>
      readHostStream(userId, cursors, signal, opened, receive, traffic), event => browserEvents.receive(event), appCache, agents)
    const unsubscribeSummaries = transcriptCache.subscribe('@summaries', () => updateSummaries(version => version + 1))
    const stopAgents = agents.start()
    if (platform.onNotice) void notices.begin(userId)
    connection.start()
    const resume = () => connection.restart()
    const visible = () => { if (!document.hidden) connection.check() }
    window.addEventListener('desktop:resume', resume)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', visible)
    return () => { window.removeEventListener('desktop:resume', resume); window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', visible); connection.stop(); stopAgents(); unsubscribeSummaries() }
  }, [hostReady, userId, transcriptCache, appCache, agents, notices])

  // Before the first reads of the pages inside, which wait for a server that is away.
  useLayoutEffect(() => hostReady ? followServer(userId, transcriptCache) : undefined, [hostReady, userId, transcriptCache])
  useEffect(() => hostReady ? topics.start(transcriptCache) : undefined, [hostReady, topics, transcriptCache])
  useEffect(() => hostReady ? themes.start(transcriptCache) : undefined, [hostReady, themes, transcriptCache])
  useEffect(() => hostReady ? waiting.follow(transcriptCache) : undefined, [hostReady, waiting, transcriptCache])
  useEffect(() => hostReady ? self.follow(transcriptCache) : undefined, [hostReady, self, transcriptCache])

  useEffect(() => {
    if (opened) return
    let active = true
    // The computer may still be starting its server, or updating it.
    void whenBack(() => openAccount(userId, initialLocale.current), noStream, { tries: 20 }).then(({ mainSessionId }) => {
      if (active) {
        keptMain.write(mainSessionId)
        setMainSessionId(mainSessionId)
        setSelected(current => !current || current === firstMain ? mainSessionId : current)
        setHostReady(true); setOpened(true)
        setError('')
      }
    }, error => {
      if (active) {
        setHostReady(false)
        setError(accountStartError(error))
      }
    })
    return () => { active = false }
  }, [opened, hostAttempt, userId, keptMain, firstMain])

  useEffect(() => {
    if (opened) void prepare()
  }, [opened, userId])

  useEffect(() => {
    function pop() {
      const next = currentRoute()
      setRoute(next)
      if (next.section !== 'chats') { setDrawerOpen(false); return }
      setSettingsVersion(value => value + 1)
      setSelected(next.id ?? mainSessionId)
    }

    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [hostReady, mainSessionId])

  useEffect(() => { if (wide) setDrawerOpen(false) }, [wide])
  const keepSidebar = useCallback((open: boolean) => {
    setSidebarHeld(open); setSidebarOpen(open); remember('sidebar-open', open)
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.sidebar-toggle')?.focus())
  }, [])
  const shortcut = useStable((event: KeyboardEvent) => {
    const { target } = event, name = wide && shortcutOf(event, target instanceof HTMLElement && target.isContentEditable)
    if (!name || event.defaultPrevented || document.querySelector('dialog[open]')) return
    event.preventDefault()
    if (name === 'search') { if (hostReady) setSearching(true) }
    else if (name === 'sidebar') keepSidebar(!chatsShown)
    else if (name === 'panel' && besides) panel.toggle()
  })
  useEffect(() => { document.addEventListener('keydown', shortcut); return () => document.removeEventListener('keydown', shortcut) }, [shortcut])

  useEffect(() => {
    const layout = window.matchMedia('(max-width: 1199px)')
    function resize() { setCompact(layout.matches) }
    layout.addEventListener('change', resize)
    return () => layout.removeEventListener('change', resize)
  }, [])

  function closeDrawer() {
    setDrawerOpen(false)
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.rail-links > button')?.focus())
  }

  function closeFiles() {
    setFilesOpen(false)
    requestAnimationFrame(() => document.getElementById('account-menu-toggle')?.focus())
  }

  function toggleFiles() {
    if (filesOpen) {
      closeFiles()
      return
    }
    setDrawerOpen(false)
    panel.show(false)
    setFilesOpen(true)
  }

  function choose(id?: string, revealChats = false) {
    const complete = () => {
      const path = id ? '/chat/' + id : '/'
      if (window.location.pathname !== path) window.history.pushState(null, '', path)
      setSelected(id)
      setRoute({ section: 'chats', id })
      setDrawerOpen(small && revealChats)
      if (workspaceOpen) {
        setSettingsVersion(value => value + 1)
      }
    }
    if (!workspaceOpen || settingsNavigationAllowed(complete)) complete()
  }

  function unavailable(id: string) {
    if (selected !== id) return
    if (id === mainSessionId) { setError('Could not load chats.'); return }
    const path = '/chat/' + id
    if (window.location.pathname === path) window.history.replaceState(null, '', '/')
    else if (window.history.state?.returnTo === path) {
      window.history.replaceState({ returnTo: '/' }, '', window.location.href)
    }
    topics.removed(id)
    choose(mainSessionId)
    setError('This chat is no longer available.')
  }

  const showSettings = () => openSettings('models')
  /** Where the settings were opened from. */
  function returnTo(): string { return typeof window.history.state?.returnTo === 'string' ? window.history.state.returnTo : '/' }
  function openSettings(tab: SettingsTab, mail?: true) {
    if (settings) { selectSettings(tab); setDrawerOpen(false); return }
    const complete = () => {
      const next: AppRoute = { section: 'settings', tab, ...(mail && { mail }) }
      window.history.pushState({ returnTo: address() }, '', routePath(next))
      setRoute(next)
      setDrawerOpen(false)
    }
    if (settingsNavigationAllowed(complete)) complete()
  }

  const openTab = (tab: SettingsTab) => settings ? selectSettings(tab) : openSettings(tab)
  function showRequest(chat: string, id?: string, seq?: number) { setReveal(id ? { chat, id, seq } : undefined); if (chat !== talking && (workspaceOpen || selected !== chat)) choose(chat) }
  function openWaiting({ key, chat, request, question, signIn }: WaitingItem) {
    // A question of the chat in view has its place above the message box.
    if (!signIn) { if (question && chat === (talking ?? (workspaceOpen ? undefined : selected))) showRequest(chat, request); else setReview(key); return }
    if (signIn.kind === 'agent') setAgentAccount({ id: signIn.id })
    openTab(signIn.kind === 'agent' ? 'agents' : signIn.kind === 'connection' || signIn.kind === 'server' ? 'connections' : 'models')
  }
  // It comes with the chat, or with the account that it belongs to.
  useEffect(() => {
    if (!handedOver || !hostReady || !selected || section !== 'chats') return
    setOutgoing({ session: selected, text: handedOver, send: false }); handedOver = ''
  })
  const chatRef = useRef(selected); chatRef.current = section === 'chats' ? selected : undefined
  const chatTitle = (id: string) => id === mainSessionId ? chief.called : topics.titleOf(id)

  function showTasks(topic?: string) {
    const complete = () => {
      const next: AppRoute = { section: 'tasks', ...(topic && { topic }) }
      window.history.pushState({ returnTo: address() }, '', routePath(next))
      setRoute(next)
      setDrawerOpen(false)
    }
    if (section !== 'tasks' && settingsNavigationAllowed(complete)) complete()
  }
  function showDocuments() {
    const complete = () => {
      const next: AppRoute = { section: 'documents' }
      if (section !== 'documents') window.history.pushState({ returnTo: address() }, '', routePath(next))
      setRoute(next); setDrawerOpen(false)
    }
    if (settingsNavigationAllowed(complete)) complete()
  }
  function showMemory(note?: string) {
    const complete = () => {
      const next: AppRoute = { section: 'memory', ...(note && { note }) }
      if (address() !== routePath(next)) window.history.pushState({ returnTo: settings ? returnTo() : address() }, '', routePath(next))
      setRoute(next); setDrawerOpen(false)
    }
    if (settingsNavigationAllowed(complete)) complete()
  }
  /** Changes which topic the goals or tasks on the screen are of. */
  function filter(topic?: string) {
    const next = { ...route, topic } as AppRoute
    window.history.replaceState(window.history.state, '', routePath(next))
    setRoute(next)
  }

  function showBoard(page: BoardPage, topic?: string) {
    const complete = () => {
      const next: AppRoute = { section: 'board', page, ...(topic && { topic }) }
      if (address() !== routePath(next)) window.history.pushState({ returnTo: address() }, '', routePath(next))
      setRoute(next); setDrawerOpen(false)
    }
    if (settingsNavigationAllowed(complete)) complete()
  }
  function ask(text: string, send = false, chat = mainSessionId) {
    setOutgoing({ session: chat, text, send })
    choose(chat)
  }
  const [appRequestFailed, setAppRequestFailed] = useState<string>(), openingDevelopment = useRef(false)
  /** Drafts a request for an app in the Development topic. The main chat does not take its place. */
  async function askForApp(text: string) {
    if (openingDevelopment.current) return
    openingDevelopment.current = true
    setAppRequestFailed(undefined)
    try {
      const chat = (await topics.development()).sessionId
      setOutgoing({ session: chat, text, send: false, others: [placeText(language, 'draft').trim(), t(appPrompt)] })
      choose(chat)
    } catch { setAppRequestFailed(text) }
    finally { openingDevelopment.current = false }
  }

  function talkInApp(app: AppRow, text?: string) {
    if (!app.chat) return
    setAppTalk({ app: app.id, chat: app.chat })
    if (text) setOutgoing({ session: app.chat, text, send: true })
    if (appId !== app.id) showApps(app.id)
  }
  function showApps(id?: string, from?: AppFrom) {
    const complete = () => {
      setAppFrom(id && from ? { app: id, ...from } : undefined)
      const path = routePath({ section: 'apps', id })
      if (window.location.pathname !== path) window.history.pushState({ returnTo: address() }, '', path)
      setRoute({ section: 'apps', id })
      setDrawerOpen(false)
      if (id) void appCache.visit(id).catch(() => {})
    }
    if (settingsNavigationAllowed(complete)) complete()
  }

  /** Beside a chat an app opens there, and otherwise as a page. */
  function openApp(id: string, from?: AppFrom) {
    if (!besides || section !== 'chats') { showApps(id, from); return }
    panel.app(id, from)
    void appCache.visit(id).catch(() => {})
  }
  /** Something to say in the chat on the screen, or in the main chat. */
  function askAbout(about: About) {
    const chat = section === 'chats' && selected ? selected : mainSessionId
    setOutgoing({ session: chat, text: '', send: false, about })
    if (chat !== selected || section !== 'chats') choose(chat)
  }
  const chatOf = (from?: AppFrom) => from && {
    chat: from.chat,
    send: async (text: string) => { setOutgoing({ session: from.chat, text, send: true, card: true }); if (chatRef.current !== from.chat) choose(from.chat); return true },
    fill: (text: string) => { setOutgoing({ session: from.chat, text, send: false }); if (chatRef.current !== from.chat) choose(from.chat) },
  }

  function backToChat() {
    if (!appFrom) return
    if (window.history.state?.returnTo) window.history.back()
    else choose(appFrom.chat)
  }
  /** What an app says on the full screen is said in the chat that it was opened from. */
  const fromChat = appFrom && appFrom.app === appId ? {
    input: appFrom.input, back: backToChat,
    chat: chatOf(appFrom)!,
  } : undefined

  function toggleChats() {
    if (workspaceOpen) choose(selected || mainSessionId, true)
    else if (wide) keepSidebar(!chatsShown)
    else setDrawerOpen(value => !value)
  }

  function selectSettings(page: SettingsPage) {
    if (page === settings && !mailOnly) return
    const complete = () => {
      const next: AppRoute = page === 'memory' ? { section: page } : { section: 'settings', tab: page }
      window.history.replaceState(window.history.state, '', routePath(next))
      setRoute(next)
    }
    if (settingsNavigationAllowed(complete)) complete()
  }

  function closeSettings() {
    const complete = () => {
      const target = returnTo()
      window.history.replaceState(null, '', target)
      setNeedsModel(false)
      if (needsModel) setError('')
      const next = currentRoute()
      setRoute(next)
      if (next.section === 'chats') setSelected(next.id ?? mainSessionId)
      setSettingsVersion(value => value + 1)
      requestAnimationFrame(() => document.getElementById('account-menu-toggle')?.focus())
    }
    if (settingsNavigationAllowed(complete)) complete()
  }

  function markTitle(id: string, text: string) {
    // The main chat receives its initial model selection on the first send.
    if (id === mainSessionId) setSettingsVersion(value => value + 1)
    const clean = readAbout(text).text.trim().replace(/\s+/g, ' ')
    const runes = Array.from(clean)
    const title = runes.length > 56 ? runes.slice(0, 55).join('') + '…' : clean
    if (!topics.titleOf(id)) topics.titled(id, title)
  }

  async function start(topic?: string) {
    if (createInFlight.current || !hostReady) throw new Error('Host unavailable')
    createInFlight.current = true
    setCreating(true)
    setError('')
    setNeedsModel(false)
    try {
      const { sessionId } = await createSession(userId, topic)
      topics.added({ sessionId, createdAt: new Date().toISOString(), topic })
      choose(sessionId)
      topics.refresh()
    } catch (error) {
      if (error instanceof APIError && error.message === 'model_default_required') {
        setError('Set up an endpoint and a default model before creating a chat.')
        setNeedsModel(true)
        setModelRequired(true)
      } else {
        setError('Could not confirm a new chat. Check the list before trying again.')
        topics.refresh()
      }
      throw error
    } finally {
      createInFlight.current = false
      setCreating(false)
    }
  }

  useEffect(() => {
    const create = () => { if (hostReady && !creating) void start().catch(() => {}) }
    window.addEventListener('desktop:new-chat', create)
    return () => window.removeEventListener('desktop:new-chat', create)
  })

  async function remove(row: SessionRow) {
    setError('')
    try {
      await archiveSession(userId, row.sessionId)
    } catch (error) {
      if (error instanceof APIError && ['session_has_schedule', 'session_busy'].includes(error.message)) {
        if (!window.confirm(t('Stop this chat and delete its active schedules? The chat history and files will be kept.'))) return false
        try {
          await archiveSession(userId, row.sessionId, true)
        } catch (stopError) {
          setError(errorDeleting(stopError))
          return false
        }
      } else if (!(error instanceof APIError && error.status === 404)) {
        setError(errorDeleting(error))
        return false
      }
    }
    topics.removed(row.sessionId)
    drafts.keep(userId + '/' + row.sessionId, undefined)
    transcriptCache.delete(row.sessionId)
    if (selected === row.sessionId) {
      if (workspaceOpen) {
        if (window.history.state?.returnTo === '/chat/' + row.sessionId) {
          window.history.replaceState({ returnTo: '/' }, '', window.location.href)
        }
        setSelected(mainSessionId)
      } else choose(mainSessionId)
    }
    return true
  }

  /** Its chats leave the list with it, so the one on the screen makes way for the main chat. */
  async function archive(topic: Topic) {
    const leaves = selected && topics.topicOf(selected) === topic.slug
    await topics.archive(topic.slug, true)
    if (leaves) choose(mainSessionId, drawerOpen)
  }
  const topicChat = (slug?: string) => topics.active().find(topic => topic.slug === slug)?.sessionId

  const headerActions = <>{small && accounts.others.length > 0 && <span className="header-account" title={userId}>{userId}</span>}<WorkingButton words={wide} onOpen={() => besides ? panel.work() : openKami()} />{!(panelShown && panelState.active === 'work') && <WaitingMenu list={waiting} chatTitle={chatTitle} onOpen={openWaiting} />}
    {besides && !panelShown && <button type="button" className="icon-button panel-toggle" aria-expanded={false} aria-label={deskText(language, 'openPanel')} title={deskText(language, 'openPanel') + ' ' + shortcutLabel('panel')} onClick={() => panel.show(true)}><PanelRight size={18} /></button>}</>
  const railPage: RailPage | undefined = section === 'chats' || section === 'apps' || section === 'documents' ? section : boardPage === 'goals' || section === 'tasks' ? 'plans' : boardPage === 'feed' ? 'today' : undefined
  const openPage = (page: RailPage) => page === 'chats' ? toggleChats() : page === 'apps' ? showApps() : page === 'documents' ? showDocuments() : showBoard(page === 'today' ? 'feed' : 'goals')
  const account: AccountProps = { userId, accounts, settingsOpen: settings !== undefined, ready: hostReady, stopping: stoppingHost, error: stopHostError, onFiles: toggleFiles, onKami: openKami, onSettings: () => openSettings('companion'), onSignOut, onStop: () => void exitHost() }
  const unread = { chats: chatsUnread, apps: appsUnread }, newChat = () => { void start().catch(() => {}) }
  const plansTabs = (value: 'goals' | 'tasks', topic?: string) => <PlansTabs value={value} onChange={next => { if (next !== value) next === 'goals' ? showBoard('goals', topic) : showTasks(topic) }} />
  return (
    <AppCacheContext.Provider value={appCache}><TopicsContext.Provider value={topics}><ThemesContext.Provider value={themes}><PlacesContext.Provider value={topics}><AgentsContext.Provider value={agents}><SelfContext.Provider value={self}>
    <KeepBar />
    <div className={'app' + (filesOpen ? ' app-files-open' : '') + (chatsShown ? ' app-sidebar-open' : '') + (panelShown ? ' app-panel-open' : '') + (section === 'apps' ? ' app-apps' : '') + (talking ? ' app-talking' : '')}>
      {(small || !chatsShown) && <NavigationRail {...account} page={railPage} chatsOpen={drawerOpen} unread={unread} onOpen={openPage} onSidebar={wide ? () => keepSidebar(true) : undefined} />}
      <div className="sidebar-slot">
      <Sidebar waiting={waiting} cache={transcriptCache} mainChat={mainSessionId} selected={wide && workspaceOpen && !talking ? undefined : selected} creating={creating || !hostReady}
        wide={wide ? { page: railPage, unread, ready: hostReady, account, onOpen: openPage, onSearch: () => setSearching(true), onClose: () => keepSidebar(false) } : undefined}
        filesOverlay={filesOverlay}
        error={error} needsModel={needsModel} drawerOpen={chatsShown} onSettings={showSettings} onCreate={topic => { void start(topic).catch(() => {}) }} onChoose={id => choose(id)}
        onDelete={remove} onRename={async (row, title) => {
          const updated = await renameSession(userId, row.sessionId, title)
          topics.titled(row.sessionId, updated.title)
        }} onArchive={archive} onClose={closeDrawer}
        onRetry={() => { setError(''); if (!opened) setHostAttempt(attempt => attempt + 1) }} />
      </div>
      {workspaceOpen && <main className={'model-settings' + (section === 'tasks' ? ' tasks-workspace' : boardPage || section === 'documents' ? ' board-pane' : '')} inert={(drawerOpen || talking !== undefined) && small || filesOverlay}>
        {section !== 'apps' && <WorkspaceHeader title={boardPage ? boardTitles[boardPage] : section === 'tasks' ? 'Plans' : section === 'documents' ? 'Documents' : 'Settings'} actions={headerActions} />}
        {!settings ? <Page name={section + '/' + (boardPage ?? '')}>{!hostReady && !error && section !== 'apps' && section !== 'tasks' ? <div className="board"><RowsSkeleton /></div> : boardPage ? hostReady && <BoardView onApp={openApp} key={boardPage} client={board} page={boardPage} tabs={boardPage === 'goals' && plansTabs('goals', route.section === 'board' ? route.topic : undefined)} topic={route.section === 'board' ? route.topic : undefined} onTopic={filter} ask={(text, send, topic) => ask(text, send, topicChat(topic))} />
          : section === 'apps' ? <Apps from={fromChat} waiting={waiting} onRequest={showRequest} onTalk={talkInApp} userId={userId} language={language} headerActions={headerActions} onAsk={text => void askForApp(text)} selectedId={appId} onSelect={showApps} request={appRequest} t={t} />
          : section === 'documents' ? hostReady && <DocumentsView userId={userId} chatTitle={chatTitle} onChat={id => choose(id)} ask={text => ask(text)} onConnections={() => openSettings('connections')} />
          : section === 'tasks' ? <Tasks userId={userId} cache={transcriptCache} tabs={plansTabs('tasks', route.section === 'tasks' ? route.topic : undefined)} topic={route.section === 'tasks' ? route.topic : undefined} onTopic={filter} onChat={id => choose(id)} /> : null}</Page>
        : <div key="settings" className={'model-settings-panel page-enter' + (section === 'memory' ? ' memory-settings-panel' : '')}>
          <header className="settings-header">
            <div className="settings-header-actions">
              <button type="button" className="settings-back" onClick={closeSettings}><ArrowLeft size={17} /> {t(parseRoute(returnTo()).section !== 'chats' ? 'Back' : 'Back to chats')}</button>
            </div>
            <h1>{t('Settings')}</h1>
          </header>
          <SettingsNav page={settings} onOpen={selectSettings} />
          <div className="settings-content">
            <Page name={settingsTab === 'phone' || settingsTab === 'changes' ? 'language' : settings}>{!hostReady && !error && (section === 'memory' || settingsTab === 'personality' || settingsTab === 'connections' || settingsTab === 'agents' || settingsTab === 'channels') ? <RowsSkeleton /> : section === 'memory' ? hostReady && <MemoryPage manager={memory} path={route.section === 'memory' ? route.note : undefined} onOpen={showMemory} />
              : settingsTab === 'models' ? <Models userId={userId} />
              : settingsTab === 'personality' ? hostReady && <Personality calls={board.calls} />
              : settingsTab === 'companion' ? <DesignKami t={t} onIntroduction={() => setMeeting('again')} />
              : settingsTab === 'language' || settingsTab === 'phone' || settingsTab === 'changes' ? <General userId={userId} part={settingsTab === 'language' ? undefined : settingsTab} onChat={id => choose(id)} account={{ ready: hostReady, stopping: stoppingHost, error: stopHostError, onSignOut, onStop: () => void exitHost() }} />
              : settingsTab === 'speech' ? <Speech userId={userId} onSignIn={() => selectSettings('agents')} />
              : settingsTab === 'proactive' ? <Proactive userId={userId} onModels={() => selectSettings('models')} />
              : settingsTab === 'connections' ? hostReady && <Connections userId={userId} cache={transcriptCache} mail={mailOnly} onAll={() => selectSettings('connections')} />
              : settingsTab === 'agents' ? hostReady && <Agents focus={agentAccount} />
              : settingsTab === 'channels' ? hostReady && <Channels userId={userId} />
              : settingsTab === 'web-search' || settingsTab === 'image-generation' ? <ToolProviders key={settingsTab} userId={userId} page={settingsTab} /> : null}</Page>
          </div>
        </div>}
      </main>}
      {appRequestFailed !== undefined ? <div className="preparation-banner" role="alert">
        <span>{t('Could not open the Development topic. Try again.')}</span>
        <button type="button" className="text-button" onClick={() => void askForApp(appRequestFailed)}>{t('Retry')}</button>
        <button type="button" className="icon-button" aria-label={t('Dismiss')} title={t('Dismiss')} onClick={() => setAppRequestFailed(undefined)}><X size={16} /></button>
      </div> : hostReady && ((preparingPlugins && settingsTab === 'connections') || prepareError) && <div className="preparation-banner" role="status">
        <span>{t(preparingPlugins ? 'Preparing browser and Office capabilities…' : 'Some plugins could not be prepared.')}</span>
        {prepareError && <button className="text-button" onClick={() => void prepare()}>{t('Retry')}</button>}
        {settingsTab !== 'connections' && <button className="text-button" onClick={() => openTab('connections')}>{t('View plugins')}</button>}
        {prepareError && <button className="icon-button" aria-label={t('Dismiss')} title={t('Dismiss')} onClick={() => setPrepareError(false)}><X size={16} /></button>}
      </div>}
      {modelRequired && <ModelRequiredDialog onClose={() => setModelRequired(false)} onSettings={() => { setModelRequired(false); showSettings() }} />}
      {meeting && <Introduction userId={userId} kind={kind} onKind={saveKind} starters={meeting === 'first'} close={(prompt, app) => { setMeeting(undefined); if (prompt) app ? void askForApp(prompt) : ask(prompt) }} />}
      {searching && hostReady && <Page name="search"><Palette userId={userId} mainChat={mainSessionId} close={closeSearch} onChat={id => choose(id)} onPlace={openPage} onApp={id => showApps(id)} onSettings={page => page === 'memory' ? showMemory() : openTab(page)} onCreate={newChat} onAsk={text => ask(text, true)} /></Page>}
      {kamiOpen && hostReady && <Page name="kami"><KamiSheet activity={activity} permissions={permissions} memory={memory} cache={transcriptCache} browser={browserEvents} proactive={proactive} chatTitle={chatTitle} close={closeKami}
        onOpen={showRequest} onPlans={() => showTasks()} onLook={() => openTab('companion')} onPersonality={() => openTab('personality')} onMemory={() => showMemory()} /></Page>}
      {review && <ReviewDialog key={review} list={waiting} id={review} userId={userId} chatTitle={chatTitle} onChat={item => showRequest(item.chat, item.request)} close={closeReview} />}
      {!hostReady && !error && section === 'chats' && !settings && <Connecting />}
      {hostReady && <Chat business={kind === 'business'} dayStart={wide ? greeting => <DayStart greeting={greeting} userId={userId} mainChat={mainSessionId} waiting={waiting} activity={activity} cache={transcriptCache} chatTitle={chatTitle} onChat={showRequest} onSignIn={openWaiting} onApp={openApp} onTasks={() => showTasks()} /> : undefined} topicStart={wide ? topic => <TopicStart key={topic.slug} topic={topic} userId={userId} onApp={openApp} onTasks={showTasks} onGoals={slug => showBoard('goals', slug)} /> : undefined} onKami={openKami} waitingList={waiting} onReview={panelShown && panelState.active === 'work' ? undefined : openWaiting} reveal={reveal} revealTaken={revealTaken} onNewcomer={greet} kept={keptChats} outgoing={outgoing} outgoingTaken={() => setOutgoing(undefined)} browserEvents={browserEvents} onOpenApp={openApp} onGoals={topic => showBoard('goals', topic)} onTasks={showTasks} onNote={showMemory} onShow={showRequest} onClosePanel={talking ? () => { setAppTalk(undefined); requestAnimationFrame(() => document.querySelector<HTMLElement>('.app-actions > summary')?.focus()) } : undefined} hidden={workspaceOpen && !talking} userId={userId} cache={transcriptCache} settingsVersion={settingsVersion} onSettings={showSettings} onConnections={() => openSettings('connections')} onMail={() => openSettings('connections', true)} onApp={prompt => void askForApp(prompt)} isMain={(talking ?? selected) === mainSessionId} drawerOpen={drawerOpen && small} filesOverlay={filesOverlay} headerActions={headerActions} key={talking ?? selected ?? 'welcome'} id={talking ?? selected}
        onAccepted={(id, text) => { markTitle(id, text); if (appId && id === talking) appCache.expectChange(appId)
          const app = appCache.list.rows?.find(row => row.chat === id); if (app && panelState.tabs.some(tab => tab.kind === 'app' && tab.app === app.id)) appCache.expectChange(app.id) }} onUnavailable={unavailable} onTitleRefresh={topics.refresh} />}
      {hostReady && !besides && <DocumentHost userId={userId} ask={askAbout} />}
      {hostReady && wide && <SidePanel tabs={panel} hidden={!besides} request={appRequest} userId={userId} waiting={waiting} activity={activity} cache={transcriptCache} chatTitle={chatTitle} hostOf={chatOf}
        onAsk={askAbout} onAppPage={(id, from) => showApps(id, from)} onTalk={(chat, text) => { if (text) setOutgoing({ session: chat, text, send: true }); if (chat !== selected || section !== 'chats') choose(chat) }}
        onChat={(chat, id, seq) => showRequest(chat, id, seq)} onSignIn={openWaiting} onPlans={() => showTasks()} onAll={openKami} />}
      {hostReady && <HostFiles userId={userId} open={filesOpen} overlay={filesOverlay} onClose={closeFiles} />}
    </div></SelfContext.Provider></AgentsContext.Provider></PlacesContext.Provider></ThemesContext.Provider></TopicsContext.Provider></AppCacheContext.Provider>
  )
}
