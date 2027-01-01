import { BrowserEvents } from '../frontend/src/browser/store'
import { MobileAppMedia, AppMediaViewer } from './src/appMedia'
import { Introduction } from './src/Introduction'
import { appPrompt } from '../frontend/src/onboarding/steps'
import { placeText } from '../frontend/src/apps/placeText'
import { DesignKami, ChiefProvider, ChiefBit, forgetChief, onAppShown, useChief } from './src/Bit'
import { useChiefAccount } from '../frontend/src/bots/chief'
import { COLOURS } from '../frontend/src/bots/bits'
import { mobileAppCache } from './src/apps/mobile'
import { AppCacheContext } from '../frontend/src/apps/cacheContext'
import { TopicsManager } from '../frontend/src/topics/TopicsManager'
import { TopicsContext } from '../frontend/src/topics/useTopics'
import { PlacesContext } from '../frontend/src/apps/placesContext'
import { MessageIds } from '../frontend/src/chat/drafts'
import { languages, LocaleProvider, useLocale } from './src/locale'
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Alert, AppState, Animated, Easing, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, BackHandler } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { File, Paths } from 'expo-file-system'
import { SafeAreaInsetsContext, SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Goal as GoalIcon, Languages, LayoutGrid, Eye, EyeOff, FileText, LogIn, MessageCircle, Newspaper, Server } from 'lucide-react-native'
import { Controller, ApiError, askServer, problem, normalizeProfile, normalizeServer, type Profile } from './src/api'
import { accountId, loadAccounts, profileAccount, profileOf, saveAccounts, withAccount, type Account, type Session } from './src/session'
import { AccountsContext } from './src/Accounts'
import { OtherAccounts } from '../frontend/src/accounts/others'
import { signInError } from '../frontend/src/signInError'
import { reachServer } from './src/signIn/address'
import type { Pairing } from './src/signIn/pairing'
import { ScanForm, SignInTabs, StringForm, type SignInMethod } from './src/signIn/SignInMethods'
import { isSignInText, signInText, SignInProblem } from './src/signIn/strings'
import { Chat, type Outgoing, type Reveal } from './src/Chat'
import { Documents } from './src/Documents'
import { DocumentHost } from './src/DocumentViewer'
import { BoardScreen, PlansTop } from './src/board/Board'
import { Tasks } from './src/Tasks'
import { MemorySheet } from './src/memory/Memory'
import { memoryApi } from '../frontend/src/memory/memory'
import { MemoryManager } from '../frontend/src/memory/MemoryManager'
import { boardApi, type BoardPage } from '../frontend/src/board/board'
import { dark, themeChoice } from './src/theme'
import { AppMarket } from './src/AppMarket'
import { Apps } from './src/Apps'
import { OpenApps, type OpenedFrom } from './src/apps/OpenApps'
import type { AppFrom } from '../frontend/src/apps/widgetHost'
import { VoiceAway } from './src/VoiceStrip'
import { WorkspaceSidebar } from './src/WorkspaceSidebar'
import { forgetOpenTopics } from './src/topics/openTopics'
import { SideSwipe } from './modules/side-swipe'
import { groundLastView, keepLastView, liftLastView } from './modules/last-view'
import { flushDrafts, forgetChats, mobileChatDisk, mobileThemes } from './src/appStorage'
import { ThemesStore } from '../frontend/src/themes/store'
import { ThemesContext } from '../frontend/src/themes/useChatThemes'
import { KeptChats } from '../frontend/src/chat/keptChats'
import { whenBack } from '../frontend/src/chat/whenBack'
import { WorkspaceMenuButton } from './src/WorkspaceMenuButton'
import { useWorkspaceDrawer } from './src/useWorkspaceDrawer'
import { KeepSwipeContext, WorkspaceGestureBlockContext } from './src/WorkspaceGestures'
import { LanguageSheet } from './src/LanguageSheet'
import { Me, type MePage, type Section } from './src/Me'
import { TranscriptCache } from '../frontend/src/chat/transcriptCache'
import { HostConnection } from '../frontend/src/chat/hostConnection'
import { AgentsManager } from '../frontend/src/agents/AgentsManager'
import { AgentsContext } from '../frontend/src/agents/useAgents'
import { WaitingList, type WaitingItem } from '../frontend/src/agents/waiting'
import { agentCalls } from '../frontend/src/api/agentCalls'
import { routeCalls, routesPath } from '../frontend/src/api/routeCalls'
import { useStable } from '../frontend/src/useStable'
import type { AgentsFocus } from './src/agents/Agents'
import { Bell, BellContext } from './src/agents/Bell'
import { ReviewSheet } from './src/agents/Review'
import { SelfStore, selfCalls } from '../frontend/src/self/changes'
import { SelfContext } from '../frontend/src/self/useSelf'
import { KeepBar, useBelowKeepBar } from './src/self/KeepBar'
import { useFollowedPages, useLookAgain } from './src/self/usePhonePages'
import { activityApi } from '../frontend/src/kami/activity'
import { ActivityManager } from '../frontend/src/kami/ActivityManager'
import { PermissionsManager, permissionsApi } from '../frontend/src/kami/permissions'
import { KamiSheet } from './src/kami/KamiSheet'
import { Personality } from './src/board/Personality'
import { noticeTarget, whenWaiting } from './src/agents/notices'
import { resumeSignIn } from './src/agents/resume'
import { signInNote } from './src/agents/signInNote'
import { sender } from './src/connections/shared'
import { BackgroundWork } from './src/backgroundWork'
import { trackBackgroundWork, turnNotifier } from './src/turnNotifier'
import { accent, Ambient, Button, edge, Field, glass, Hint, ink, muted, Panel, s, Sheet, useReducedMotion } from './src/ui'

const profileFile = new File(Paths.document, 'controller-profile.json')

function saveProfile(profile: Profile, autoConnect: boolean) {
  try {
    if (!profileFile.exists) profileFile.create()
    profileFile.write(JSON.stringify({ ...profile, autoConnect }))
  } catch {}
}
/** Who is signed in, who used the app last, and whether it opens for them again. */
function savedSignIn() {
  let saved: Record<string, any> = {}, profile: Profile | undefined
  try { saved = JSON.parse(profileFile.textSync()); profile = normalizeProfile(saved as Profile) } catch { /* A new phone. */ }
  const accounts = loadAccounts(profile && { ...profile, mainSessionId: saved.mainSessionId })
  // A tapped notification opens the account that it came from.
  const tapped = accounts.find(account => accountId(account) === turnNotifier?.openedAccount?.())
  const last = accounts.find(account => profile && accountId(account) === accountId(profileAccount(profile)))
  return { accounts, last, profile: tapped ? profileOf(tapped) : profile, opens: tapped ?? (saved.autoConnect !== false ? last : undefined) }
}

function connectionError(error: unknown) {
  if (error instanceof SignInProblem) return error.message
  if (error instanceof ApiError && error.code === 'legacy_account_settings') return problem(error)
  const message = error instanceof Error ? error.message : ''
  if (/[\u4e00-\u9fff]/.test(message)) return message
  // The server answered with a reason; anything else is a connection problem.
  return error instanceof ApiError && error.code ? signInError(error) : '无法连接。请确认地址、账号和网络，并检查 Controller 是否已启动。'
}

const tabs = [
  { id: 'chat', label: 'Chats', Icon: MessageCircle }, { id: 'feed', label: 'Today', Icon: Newspaper }, { id: 'goals', label: 'Plans', Icon: GoalIcon },
  { id: 'documents', label: 'Documents', Icon: FileText },
  { id: 'apps', label: 'Apps', Icon: LayoutGrid },
] as const
type Tab = 'chat' | 'me'
/** Where the owner was when they left the app. It opens there again. */
type Place = Pane & { chat?: string; me?: MePage }
type Pane = { apps?: boolean; app?: string; market?: boolean; board?: BoardPage; /** The scheduled tasks of Plans. */ tasks?: boolean; documents?: boolean; /** Whose goals or tasks are shown. */ topic?: string }

export default function App() {
  return <SafeAreaProvider><StatusBar style={dark ? 'light' : 'dark'} /><LocaleProvider><ChiefProvider><Main /></ChiefProvider></LocaleProvider></SafeAreaProvider>
}

/** The address in full, or nothing while it is empty or incomplete. */
function completeServer(draft: string) {
  try { return normalizeServer(draft) } catch { return '' }
}

function Main() {
  const { language, t } = useLocale()
  const inset = useSafeAreaInsets()
  const [saved] = useState(savedSignIn)
  const [fields, setFields] = useState<Profile>(() => saved.profile ?? { server: '', account: '' })
  const [password, setPassword] = useState('')
  const [passwordShown, setPasswordShown] = useState(false)
  const [accounts, setAccounts] = useState(saved.accounts), kept = useRef(accounts)
  /** The account that was left for this form. Only its server may change without signing in again. */
  const [left, setLeft] = useState(() => saved.last && accountId(saved.last))
  /** The account to go back to while another one is added. */
  const [adding, setAdding] = useState<string>()
  const [create, setCreate] = useState(false)
  // Someone who is signed in goes straight to the chat, which connects by itself.
  const [api, setApi] = useState(() => saved.opens && resumed(saved.opens))
  const [, setMain] = useState(api?.mainSessionId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [languageOpen, setLanguageOpen] = useState(false)
  // Android password managers may guess that the address is the user name, even
  // with autofill off. So its field is only there until the account or password
  // is focused, whatever it holds; a tap on the address shown instead reopens it.
  const [serverView, setServerView] = useState<'new' | 'editing' | 'shown'>(saved.profile ? 'shown' : 'new')
  // A phone that was signed in before goes on with its account.
  const [method, setMethod] = useState<SignInMethod>(() => profileFile.exists ? 'manual' : 'scan')
  const { look } = useChief()
  useFollowedPages(api?.profile.server ?? '')
  useEffect(() => groundLastView('#ffffff', themeChoice), [])
  // The sign-in form is nothing to open with.
  useEffect(() => { keepLastView(!!api); if (!api) liftLastView() }, [api])
  const currentId = api && accountId(profileAccount(api.profile))

  function update(change: (accounts: Account[]) => Account[]) {
    kept.current = change(kept.current)
    setAccounts(kept.current)
    saveAccounts(kept.current)
  }
  function forget(profile: Profile) {
    const id = accountId(profileAccount(profile))
    turnNotifier?.stopWatching?.(profile.server, profile.account)
    forgetChief(id)
    forgetOpenTopics(id)
    forgetChats(id)
    update(accounts => accounts.filter(account => accountId(account) !== id))
  }
  function resumed(account: Account) {
    const profile = profileOf(account), mainSessionId = account.mainSessionId ?? '', controller = new Controller(profile, account)
    controller.onSignedOut = () => signedOut(controller)
    controller.resume(language, mainSessionId, error => {
      if (!controller.onSignedOut) return // The user has left it meanwhile.
      if (!error) {
        // Kept for the next time. An account whose main chat was not known yet shows it now.
        if (controller.mainSessionId !== mainSessionId) update(accounts => withAccount(accounts, profile, account, controller.mainSessionId))
        setMain(controller.mainSessionId)
      } else if (error instanceof ApiError && error.code === 'legacy_account_settings') { setApi(undefined); failed(error) }
    })
    return controller
  }
  function signedOut(controller: Controller) {
    controller.onSignedOut = undefined
    controller.kept.stop()
    forget(controller.profile)
    showForm(controller.profile)
    setError('You were signed out. Sign in again.')
  }
  /** Leaves the open account, if any, for the sign-in form. */
  function showForm(profile: Profile) {
    setFields(profile); setServerView('shown'); setMethod('manual'); setPassword(''); setCreate(false); setError('')
    setAdding(undefined); setLeft(accountId(profileAccount(profile)))
    setApi(undefined)
  }
  function switchTo(account: Account) {
    if (api) api.onSignedOut = undefined
    showForm(profileOf(account))
    saveProfile(profileOf(account), true)
    setApi(resumed(account))
  }
  function add(controller: Controller) {
    controller.onSignedOut = undefined
    showForm({ server: controller.profile.server, account: '' })
    setAdding(accountId(profileAccount(controller.profile))); setLeft(undefined)
  }
  const back = accounts.find(account => accountId(account) === adding)
  useEffect(() => {
    if (!back || api) return
    const press = BackHandler.addEventListener('hardwareBackPress', () => { switchTo(back); return true })
    return () => press.remove()
  })
  const followNotification = useStable(() => {
    const id = turnNotifier?.openedAccount?.(), account = kept.current.find(account => accountId(account) === id)
    if (account && id !== currentId && !busy) switchTo(account)
  })
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => { if (state === 'active') followNotification() })
    return () => listener.remove()
  }, [followNotification])

  // The other accounts are only read, so a stopped Host stays stopped.
  const [elsewhere] = useState(() => {
    const read = <T,>(id: string, path: string) => {
      const account = kept.current.find(account => accountId(account) === id)
      return account ? new Controller(profileOf(account), account).request<T>(path) : Promise.reject(new Error('signed out'))
    }
    return new OtherAccounts({ waiting: id => read(id, '/v1/waiting'), chats: id => read(id, '/v1/sessions?limit=100'), topics: id => read(id, '/v1/topics') })
  })
  const marks = useSyncExternalStore(elsewhere.subscribe, elsewhere.snapshot)
  const others = accounts.filter(account => accountId(account) !== currentId), followed = api ? others.map(accountId).join(' ') : ''
  useEffect(() => {
    const stop = elsewhere.follow(followed ? followed.split(' ') : [])
    const shown = AppState.addEventListener('change', state => { if (state === 'active') void elsewhere.look() })
    return () => { shown.remove(); stop() }
  }, [elsewhere, followed])

  function failed(error: unknown) {
    if (error instanceof ApiError && error.code === 'sign_in_required' && known) forget(profileOf(known))
    setError(connectionError(error))
  }
  async function open(profile: Profile, session: Session) {
    const controller = new Controller(profile, session)
    await controller.connect(language)
    controller.onSignedOut = () => signedOut(controller)
    // The address of its server has changed.
    if (known && session === known && known.server !== profile.server) forget(profileOf(known))
    update(accounts => withAccount(accounts, profile, session, controller.mainSessionId))
    saveProfile(profile, true)
    showForm(profile)
    setLanguageOpen(false)
    setApi(controller)
  }
  // The password is only needed once. The server's address may change, for
  // example away from home, without signing in again.
  const typed = completeServer(fields.server), named = accounts.filter(account => account.userId === fields.account.trim())
  const known = create ? undefined : named.find(account => account.server === typed) ?? named.find(account => accountId(account) === left)
  /** An account on this server, which may create another one. */
  const creator = accounts.find(account => account.server === typed)
  async function connect() {
    setError('')
    setBusy(true)
    try {
      const profile = normalizeProfile({ ...fields, server: await reachServer(fields.server, askServer) })
      let current: Session | undefined = known
      if (!current) {
        current = create && creator ? await Controller.createAccount(profile, password, creator) : await Controller.signIn(profile, password)
        await keep(profile, current)
      }
      await open(profile, current)
    } catch (error) {
      failed(error)
    } finally { setBusy(false) }
  }
  async function pair({ server: address, code }: Pairing) {
    setError('')
    setBusy(true)
    try {
      const server = normalizeServer(await reachServer(address, askServer))
      const current = await Controller.redeem(server, code)
      const profile = normalizeProfile({ server, account: current.userId })
      await keep(profile, current)
      // The code is used up. If the Host fails to start, the account can still continue.
      setFields(profile)
      setServerView('shown')
      setMethod('manual')
      await open(profile, current)
    } catch (error) {
      failed(error)
    } finally { setBusy(false) }
  }
  /** Keeps a new session, even if the Host then fails to start. */
  async function keep(profile: Profile, current: Session) {
    update(accounts => withAccount(accounts, profile, current))
    saveProfile(profile, true)
    setCreate(false)
  }
  /** Its Host was stopped, so it does not open by itself again. */
  function leave(controller: Controller) {
    controller.onSignedOut = undefined
    saveProfile(controller.profile, false)
    turnNotifier?.stopWatching?.(controller.profile.server, controller.profile.account)
    showForm(controller.profile)
  }
  function signOut(controller: Controller) {
    controller.onSignedOut = undefined
    controller.kept.stop()
    forget(controller.profile)
    void controller.signOut().catch(() => {})
    const next = kept.current[0]
    if (next) switchTo(next)
    else { saveProfile(controller.profile, false); showForm(controller.profile) }
  }
  const ready = !!fields.server.trim() && !!fields.account.trim() && (!!known || (create ? password.length >= 8 : !!password))

  // Kami waves hello, follows along while you type, and droops when it goes wrong.
  const mood = busy ? 'working' : error ? 'blocked' : password || fields.account && !known ? 'thinking' : 'waiting'
  function edit(next: Partial<Profile>) { setFields(old => ({ ...old, ...next })); setError('') }

  return <View style={styles.app}>
    <Ambient />
    {api ? <AccountsContext.Provider value={{ current: api.profile.account, others, marks, switchTo, add: () => add(api) }}><Workspace key={api.profile.server + '/' + api.profile.account + '/' + api.mainSessionId} api={api} signOut={() => signOut(api)} onStopped={() => leave(api)} /></AccountsContext.Provider> : <KeyboardAvoidingView style={styles.app} behavior="padding">
      <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: COLOURS[look.colour][0] + '24' }} contentContainerStyle={[styles.connect, { paddingTop: inset.top + 6, paddingBottom: Math.max(inset.bottom, 20) }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('语言')} accessibilityState={{ expanded: languageOpen }}
          style={({ pressed }) => [styles.languageButton, pressed && s.pressed]} onPress={() => { Keyboard.dismiss(); setLanguageOpen(true) }}>
          <Languages size={16} color={muted} />
          <Text style={s.caption}>{languages.find(item => item.id === language)?.name}</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <ChiefBit state={mood} size={170} style={styles.greeter} />
        <Panel style={styles.connectCard}>
          <Text accessibilityRole="header" style={styles.connectHeading}>{t(create ? 'Create an account' : 'Sign in to Kami')}</Text>
          <SignInTabs value={method} disabled={busy} onChange={next => { Keyboard.dismiss(); setMethod(next); setCreate(false); setError('') }} />
          {method === 'scan' ? <ScanForm busy={busy} onPairing={pairing => void pair(pairing)} onEdit={() => setError('')} />
            : method === 'string' ? <StringForm busy={busy} onPairing={pairing => void pair(pairing)} onEdit={() => setError('')} />
            : <View style={styles.manualForm}>
              {serverView === 'shown' ? <View style={styles.server}>
                <Server size={16} color={muted} />
                {completeServer(fields.server) ? <>
                  <Text style={styles.serverName} numberOfLines={2}>{completeServer(fields.server).replace(/^https?:\/\//, '')}</Text>
                  <Pressable accessibilityRole="button" disabled={busy} hitSlop={8} onPress={() => setServerView('editing')}><Text style={styles.serverChange}>{t('Change server')}</Text></Pressable>
                </> : <Pressable accessibilityRole="button" accessibilityLabel={t('服务器地址')} accessibilityValue={{ text: fields.server }} disabled={busy} hitSlop={8} style={{ flexShrink: 1 }} onPress={() => setServerView('editing')}>
                  <Text style={styles.serverChange} numberOfLines={2}>{fields.server.trim() || t('服务器地址')}</Text>
                </Pressable>}
              </View> : <View style={{ gap: 6 }}>
                <Field label={t('服务器地址')} keyboardType="url" autoCorrect={false} autoComplete="off" textContentType="none" importantForAutofill="no" autoFocus={serverView === 'editing'} editable={!busy} value={fields.server}
                  placeholder="http://192.168.1.10:8080" onChangeText={server => edit({ server })} />
                <Text style={s.meta}>{t('The address of the computer that runs Kami')}</Text>
              </View>}
              <Field label={t('账号')} autoComplete="username" textContentType="username" importantForAutofill="yes" autoCorrect={false} editable={!busy} value={fields.account} onFocus={() => setServerView('shown')}
                onChangeText={account => edit({ account })} />
              {!known && <View>
                <Field label={t('Password')} secureTextEntry={!passwordShown} autoComplete={create ? 'new-password' : 'current-password'} textContentType={create ? 'newPassword' : 'password'}
                  importantForAutofill="yes" autoCorrect={false} maxLength={256} editable={!busy} value={password} onFocus={() => setServerView('shown')} style={{ paddingRight: 52 }}
                  returnKeyType="go" onSubmitEditing={() => { if (ready && !busy) void connect() }} onChangeText={value => { setPassword(value); setError('') }} />
                <Pressable accessibilityRole="button" accessibilityLabel={t(passwordShown ? 'Hide password' : 'Show password')} onPress={() => setPasswordShown(!passwordShown)} style={styles.reveal}>
                  {passwordShown ? <EyeOff size={19} color={muted} /> : <Eye size={19} color={muted} />}
                </Pressable>
              </View>}
              <Button label={busy ? t('正在连接…') : known ? t('Continue as {name}', { name: known.userId }) : t(create ? 'Create account' : 'Sign in')} primary onPress={() => connect()}
                busy={busy} disabled={!ready}><LogIn color="white" size={18} /></Button>
            </View>}
          <Hint error>{isSignInText(error) ? signInText(language, error) : t(error, { name: fields.account.trim() })}</Hint>
          {method === 'manual' && creator && !known && <Button label={t(create ? 'I already have an account' : 'Create an account')} disabled={busy} onPress={() => { setCreate(!create); setError('') }} />}
          {back ? <Button label={t('Back')} disabled={busy} onPress={() => switchTo(back)} />
            : accounts.filter(account => account !== known).map(account => <Button key={accountId(account)} label={t('Continue as {name}', { name: account.userId })} disabled={busy} onPress={() => switchTo(account)} />)}
        </Panel>
        <View style={{ flex: 1.4 }} />
      </ScrollView>
      {languageOpen && <LanguageSheet onClose={() => setLanguageOpen(false)} />}
    </KeyboardAvoidingView>}
  </View>
}

function Workspace({ api, signOut, onStopped }: { api: Controller; signOut: () => void; onStopped: () => void }) {
  const [appCache] = useState(() => mobileAppCache(api))
  const changeMessageIds = useRef(new MessageIds()).current
  const [browserEvents] = useState(() => new BrowserEvents(input => api.request('/v1/host/plugins/streams/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }), chat => api.lookAt(chat)))
  const [transcriptCache] = useState(() => api.server = new TranscriptCache((id, sid, seq, replay, time) => { void appCache.shown(id, sid, seq, replay, time).catch(() => {}) }))
  const [keptChats] = useState(() => new KeptChats(mobileChatDisk(accountId(profileAccount(api.profile)))))
  useEffect(() => { keptChats.follow(transcriptCache); return () => keptChats.stop() }, [keptChats, transcriptCache])
  const [topics] = useState(() => new TopicsManager((path, options) => api.request(path, options), undefined, api.kept.kept('topics')))
  const [memory] = useState(() => new MemoryManager(memoryApi((path, options) => api.request(path, options)), undefined, api.kept.kept('notes'))), [memoryOpen, setMemoryOpen] = useState(false)
  const [activity] = useState(() => new ActivityManager(activityApi((path, options) => api.request(path, options)), api.kept.kept('activity')))
  const [permissions] = useState(() => new PermissionsManager(permissionsApi((path, options) => api.request(path, options)), api.last('/v1/permissions')))
  const [kamiOpen, setKamiOpen] = useState(false), [about, setAbout] = useState<'look' | 'personality'>()
  useEffect(() => topics.start(transcriptCache), [topics, transcriptCache])
  const [themes] = useState(() => new ThemesStore((path, options) => api.request(path, options), mobileThemes(accountId(profileAccount(api.profile)))))
  useEffect(() => themes.start(transcriptCache), [themes, transcriptCache])
  const anyUnread = useSyncExternalStore(topics.subscribe, topics.anyUnread)
  const [agents] = useState(() => new AgentsManager(agentCalls(sender(api)), () => AppState.currentState === 'active', routeCalls(sender(api)), chat => api.last(routesPath(chat))).begin(api.last('/v1/agents'), api.last('/v1/agents/tasks')))
  const [waiting] = useState(() => new WaitingList(() => api.waiting(), api.kept.kept('waiting')))
  const [self] = useState(() => new SelfStore(selfCalls((path, init) => api.request(path, init && { ...init, headers: { 'Content-Type': 'application/json' } }))))
  useEffect(() => agents.start(), [agents])
  useEffect(() => waiting.follow(transcriptCache), [waiting, transcriptCache])
  useEffect(() => self.follow(transcriptCache), [self, transcriptCache])
  useLookAgain(useSyncExternalStore(self.subscribe, self.get).self?.recovery?.running)
  const { t, language } = useLocale()
  if (appCache.media) appCache.media.translate = t
  const inset = useBelowKeepBar(self, useSafeAreaInsets())
  const { width } = useWindowDimensions()
  const reduced = useReducedMotion()
  // It opens where it was left. A tapped notification leads on from there.
  const [place] = useState(() => api.kept.kept<Place>('place')), [was] = useState<Place>(() => place.read() ?? {})
  const [tab, setTab] = useState<Tab>(was.me ? 'me' : 'chat')
  const [appId, setAppId] = useState(was.app)
  useEffect(() => appCache.subscribe('@apps', () => setAppId(current => current && appCache.isDeleted(current) ? undefined : current)), [appCache])
  const [appMarketOpen, setAppMarketOpen] = useState(!!was.market)
  // The Apps list stays open under an app or the market opened from it.
  const [appsOpen, setAppsOpen] = useState(!!was.apps)
  const [board, setBoard] = useState(was.board), [tasksOpen, setTasksOpen] = useState(!!was.tasks), [documentsOpen, setDocumentsOpen] = useState(!!was.documents), [plansTopic, setPlansTopic] = useState(was.topic)
  const [meeting, setMeeting] = useState<'first' | 'again'>()
  const chief = useChief(), called = useRef(chief.called)
  called.current = chief.called
  const { others: otherAccounts, marks: otherMarks } = useContext(AccountsContext), several = useRef(false)
  several.current = otherAccounts.length > 0
  const boardCalls = useMemo(() => boardApi((path, options) => api.request(path, options)), [api])
  useChiefAccount(api.profile.server + '/' + api.profile.account, boardCalls, true, onAppShown)
  const [newcomer, setNewcomer] = useState(false)
  const greet = useCallback(() => setNewcomer(true), [])
  // The account knows whether its user has met Kami, perhaps on another device.
  useEffect(() => {
    if (!newcomer || chief.account === 'away' || chief.account === 'loading') return
    setNewcomer(false)
    if (!chief.introduced) setMeeting('first')
  }, [newcomer, chief.account, chief.introduced])
  const [outgoing, setOutgoing] = useState<Outgoing>()
  const [reveal, setReveal] = useState<Reveal>(), revealTaken = useCallback(() => setReveal(undefined), [])
  // It may have been answered meanwhile, and must not pull the chat about later. An old message takes longer to reach.
  useEffect(() => {
    if (!reveal) return
    const timer = setTimeout(revealTaken, reveal.seq === undefined ? 10_000 : 60_000)
    return () => clearTimeout(timer)
  }, [reveal, revealTaken])
  // The chat pane shows one page at a time; with nothing chosen it is the chat.
  const showPane = useCallback((pane: Pane = {}) => {
    setAppsOpen(!!pane.apps); setAppId(pane.app); setAppMarketOpen(!!pane.market); setBoard(pane.board); setTasksOpen(!!pane.tasks); setDocumentsOpen(!!pane.documents); setPlansTopic(pane.topic)
  }, [])
  const [appFrom, setAppFrom] = useState<OpenedFrom>()
  const openApp = useCallback((id: string, from?: AppFrom) => {
    // What an app says on the full screen is said in the chat that it was opened from.
    const say = (send: boolean) => (text: string) => { setSession(from!.chat); setOutgoing({ session: from!.chat, text, send, card: send }); setAppId(undefined) }
    setAppFrom(from && { app: id, input: from.input, chat: { chat: from.chat, send: async text => { say(true)(text); return true }, fill: say(false) } })
    setAppId(id); void appCache.visit(id).catch(() => {}) }, [appCache])
  const closeApp = useCallback(() => setAppId(undefined), [])
  const closeApps = useCallback(() => setAppsOpen(false), [])
  // An open app fills the screen: its title bar has the way back.
  const appOnScreen = !!appId && tab === 'chat'
  const [gestureBlocks, setGestureBlocks] = useState(0)
  const blockWorkspaceGestures = useCallback((change: number) => setGestureBlocks(value => Math.max(0, value + change)), [])
  const sidebarWidth = Math.max(250, Math.min(width * .86, 400))
  const swipes = tab === 'chat' && gestureBlocks === 0
  const { visible: navigationVisible, isOpen: navigationOpen, motion: navigationMotion, open: openNavigation, close: closeNavigation, keepSwipe, panHandlers } = useWorkspaceDrawer(sidebarWidth, swipes, reduced,
    // An app has its own use for every swipe, and the other pages for all but those from the edge.
    appId ? 'nowhere' : appsOpen || appMarketOpen || board || tasksOpen || documentsOpen ? 'edge' : 'anywhere')
  useEffect(() => {
    if (!navigationVisible) return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { closeNavigation(); return true })
    return () => listener.remove()
  }, [navigationVisible, reduced])

  const [mePage, setMePage] = useState<MePage>(was.me ?? 'settings')
  const [returnToChat, setReturnToChat] = useState(false)
  const [keyboard, setKeyboard] = useState(false)
  useEffect(() => {
    const shown = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboard(true))
    const hidden = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false))
    return () => { shown.remove(); hidden.remove() }
  }, [])
  const [section, setSection] = useState<Section | null>(null), [agentsFocus, setAgentsFocus] = useState<AgentsFocus>()
  const [session, setSession] = useState<string | undefined>(was.chat || api.mainSessionId || undefined)
  useEffect(() => place.write({ chat: session, me: tab === 'me' ? mePage : undefined, app: appId, market: appMarketOpen, apps: appsOpen, board, tasks: tasksOpen, documents: documentsOpen, topic: plansTopic }),
    [place, session, tab, mePage, appId, appMarketOpen, appsOpen, board, tasksOpen, documentsOpen, plansTopic])
  useEffect(() => () => { api.kept.flush(); flushDrafts() }, [api])
  // The chat has found its end by then. Until then the picture of the last time stands over it.
  useEffect(() => { const timer = setTimeout(liftLastView, 150); return () => clearTimeout(timer) }, [])
  const [lookupError, setLookupError] = useState(false)
  const [lookupAttempt, setLookupAttempt] = useState(0)
  const pagePosition = useRef(new Animated.Value(0)).current
  const page = appId || appMarketOpen || appsOpen ? 'apps' : documentsOpen ? 'documents' : tasksOpen ? 'goals' : board ?? 'chat'
  const selected = tab === 'me' ? undefined : page
  useEffect(() => {
    const animation = Animated.timing(pagePosition, {
      toValue: tab === 'me' ? 1 : 0,
      duration: reduced ? 0 : 280,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    })
    animation.start()
    return () => animation.stop()
  }, [tab, reduced, pagePosition])

  function showChat(id: string) { setSection(null); setTab('chat'); showPane(); setSession(id) }
  function showSettings(next: Section, focus?: AgentsFocus) {
    Keyboard.dismiss(); setTab('me'); setMePage('settings'); setAgentsFocus(focus); setSection(next); setReturnToChat(true)
  }
  function showRequest(chat: string, id?: string, seq?: number) { setReveal(id ? { chat, id, seq } : undefined); showChat(chat) }
  function showSignIn({ kind, id }: Pick<NonNullable<WaitingItem['signIn']>, 'kind' | 'id'>) {
    showSettings(kind === 'agent' ? 'agents' : kind === 'connection' || kind === 'server' ? 'connections' : 'models', kind === 'agent' ? { account: id } : undefined)
  }
  const [review, setReview] = useState(''), closeReview = useCallback(() => setReview(''), [])
  // A question of the chat in view has its own sheet there.
  const openWaiting = (item: WaitingItem) => item.signIn ? showSignIn(item.signIn) : item.question && item.chat === session && tab === 'chat' ? showRequest(item.chat, item.request) : setReview(item.key)
  const looking = useRef<() => void>(undefined)
  const openNotice = useStable((key?: string | null) => {
    const target = noticeTarget(key)
    if (!target) return
    setKamiOpen(false); setAbout(undefined); setReview(''); setMemoryOpen(false) // The sheet would cover what opens. An unsaved edit stays in the manager.
    looking.current?.()
    if (target.signIn) { showSignIn(target.signIn); return }
    if (target.message) { showRequest(target.chat, target.message, target.seq); return }
    showChat(target.chat)
    looking.current = whenWaiting(waiting, target.chat, id => setReveal({ chat: target.chat, id }))
  })
  useEffect(() => () => looking.current?.(), [])
  const returnToSignIn = useStable((attempt: string) => { if (signInNote.fromSetup) setMeeting('first'); else showSettings('agents', { attempt }) })
  useEffect(() => resumeSignIn(agents, signInNote, returnToSignIn), [agents, returnToSignIn])

  useEffect(() => {
    const connection: HostConnection = new HostConnection(transcriptCache, (cursors, signal, opened, receive, traffic) =>
      api.hostStream(cursors, signal, opened, receive, traffic), event => browserEvents.receive(event), appCache, agents)
    const work: BackgroundWork = new BackgroundWork({
      notifier: turnNotifier, chats: transcriptCache, connection, waiting,
      working: t('Generating…'),
      notices: {
        expect: chats => turnNotifier?.expect?.(api.profile.server, api.profile.account, chats),
        look: async () => { await turnNotifier?.look?.(api.profile.server, api.profile.account, 8) },
      },
      name: () => several.current ? called.current + ' · ' + api.profile.account : called.current,
    })
    trackBackgroundWork(work)
    // Only messages that arrive after this point need an Android notification.
    const caughtUp = () => { void boardCalls.latestNotice().then(({ latest }) => turnNotifier?.noticed?.(api.profile.server, api.profile.account, latest)).catch(() => {}) }
    turnNotifier?.watch?.(api.profile.server, api.profile.account, api.session.token)
    caughtUp()
    const openFromNotification = () => openNotice(turnNotifier?.takeOpened())
    if (AppState.currentState !== 'background') connection.start()
    openFromNotification()
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background') { keptChats.flush(); api.kept.flush(); flushDrafts(); work.leave(); caughtUp() }
      else if (state === 'active') { work.enter(); caughtUp(); openFromNotification() }
    })
    return () => { listener.remove(); trackBackgroundWork(); work.dispose() }
  }, [api, boardCalls, transcriptCache, keptChats, browserEvents, appCache, agents, waiting, openNotice, t])

  const [preparation, setPreparation] = useState<'running' | 'failed' | ''>('running')
  async function prepare(signal?: AbortSignal) {
    setPreparation('running')
    // The app may have opened before the server could be reached.
    try { await whenBack(() => api.preparePlugins(), transcriptCache, { signal }); setPreparation('') }
    catch { if (!signal?.aborted) setPreparation('failed') }
  }
  useEffect(() => {
    const life = new AbortController()
    void prepare(life.signal)
    return () => life.abort()
  }, [api, transcriptCache])

  function unavailable(id: string) {
    if (session !== id) return
    if (id === api.mainSessionId) { setLookupError(true); return }
    topics.removed(id)
    setSession(api.mainSessionId)
  }

  function activate(next: Tab) {
    if (next === tab) return
    Keyboard.dismiss()
    setSection(null)
    setTab(next)
  }
  useEffect(() => {
    if (tab !== 'me') return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { if (mePage === 'settings') activate('chat'); else setMePage('settings'); return true })
    return () => listener.remove()
  }, [tab, mePage])
  useEffect(() => {
    if (tab !== 'chat' || !board && !tasksOpen && !documentsOpen || navigationVisible) return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { showPane(); return true })
    return () => listener.remove()
  }, [tab, board, tasksOpen, documentsOpen, navigationVisible, showPane])
  function choosePage(id: typeof tabs[number]['id']) {
    const change = () => showPane(id === 'chat' ? {} : id === 'apps' ? { apps: true } : id === 'documents' ? { documents: true } : { board: id })
    setReturnToChat(false)
    // Chats is open already, also after the first of two quick presses: the next one brings its list.
    if (id === 'chat' && selected === 'chat') { Keyboard.dismiss(); openNavigation(); return }
    if (tab === 'chat') { Keyboard.dismiss(); change(); return }
    setSection(null); setTab('chat'); change()
  }
  function ask(text: string, send = false, chat = api.mainSessionId, others?: string[]) {
    setSession(chat)
    setOutgoing({ session: chat, text, send, others })
    showPane()
  }
  const openingDevelopment = useRef(false)
  /** Drafts a request for an app in the Development topic. The main chat does not take its place. */
  async function askForApp(text: string) {
    if (openingDevelopment.current) return
    openingDevelopment.current = true
    try {
      const chat = (await topics.development()).sessionId
      ask(text, false, chat, [placeText(language, 'draft').trim(), t(appPrompt)])
    } catch {
      Alert.alert(t('Could not open the Development topic. Try again.'), undefined, [{ text: t('取消'), style: 'cancel' }, { text: t('Retry'), onPress: () => void askForApp(text) }])
    } finally { openingDevelopment.current = false }
  }
  function requestAppChange(id: string, text: string) {
    return appCache.requestChange(id, text, async (content, chat) => {
      const key = 'app:' + id, messageId = changeMessageIds.next(key, content, [])
      try { await api.send(chat, content, [], messageId) }
      catch (error) { changeMessageIds.failed(key, messageId, content, []); throw error }
    })
  }
  /** Shows the notes over the page that is open, which is there again when they are closed. */
  function showMemory(note = '') { Keyboard.dismiss(); memory.open(note); setMemoryOpen(true) }
  const topicChat = (slug?: string) => topics.active().find(topic => topic.slug === slug)?.sessionId
  const showTasks = (topic?: string) => showPane({ tasks: true, topic })
  function openModelSettings() { activate('me'); setMePage('settings'); setSection('models'); setReturnToChat(true) }
  function openConnections() { activate('me'); setMePage('settings'); setSection('connections'); setReturnToChat(true) }
  const bottomInset = keyboard ? Platform.OS === 'ios' ? Math.max(inset.bottom, 8) : 8 : Math.max(inset.bottom, 12) + 76

  return <WorkspaceGestureBlockContext.Provider value={blockWorkspaceGestures}><KeepSwipeContext.Provider value={keepSwipe}><AppCacheContext.Provider value={appCache}><TopicsContext.Provider value={topics}><ThemesContext.Provider value={themes}><PlacesContext.Provider value={topics}><AgentsContext.Provider value={agents}><SelfContext.Provider value={self}><BellContext.Provider value={{ api, list: waiting, onOpen: openWaiting, onTask: showRequest, onKami: () => setKamiOpen(true), onChat: showChat }}><KeepBar /><SafeAreaInsetsContext.Provider value={inset}>{meeting && <Introduction api={api} first={meeting === 'first'} close={(prompt, app) => { setMeeting(undefined); if (prompt || meeting === 'first') activate('chat'); if (prompt) { if (app) void askForApp(prompt); else ask(prompt) } }} />}{memoryOpen && <MemorySheet manager={memory} close={() => setMemoryOpen(false)} />}<KeyboardAvoidingView {...panHandlers} style={[styles.app, { overflow: 'hidden', backgroundColor: '#fafafa' }]} behavior="padding">
    <Animated.View collapsable={false} pointerEvents={navigationOpen ? 'auto' : 'none'} accessibilityElementsHidden={!navigationVisible} importantForAccessibility={navigationVisible ? 'auto' : 'no-hide-descendants'} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: sidebarWidth, opacity: navigationMotion, transform: [{ translateX: navigationMotion.interpolate({ inputRange: [0, 1], outputRange: [-16, 0] }) }] }}>
      <WorkspaceSidebar waiting={waiting} api={api} cache={transcriptCache} active={navigationOpen} selectedChat={session} topInset={inset.top} bottomInset={inset.bottom}
        close={closeNavigation} onSettings={() => { setMePage('settings'); setReturnToChat(true); activate('me') }}
        onChat={id => { showPane(); setSession(id) }} onModelSettings={openModelSettings} />
    </Animated.View>
    <Animated.View style={{ flex: 1, backgroundColor: '#fff', borderTopLeftRadius: navigationVisible ? 24 : 0, borderBottomLeftRadius: navigationVisible ? 24 : 0,
      shadowColor: '#000', shadowOpacity: navigationVisible ? .09 : 0, shadowRadius: 24, shadowOffset: { width: -8, height: 0 }, elevation: navigationVisible ? 12 : 0,
      transform: [{ translateX: Animated.multiply(navigationMotion, sidebarWidth) }] }}>
    <View style={{ flex: 1, borderTopLeftRadius: navigationVisible ? 24 : 0, borderBottomLeftRadius: navigationVisible ? 24 : 0, overflow: 'hidden' }}>
    <SideSwipe on={swipes && !appId} style={styles.pages}><View collapsable={false} style={{ flex: 1 }} accessibilityElementsHidden={navigationVisible} importantForAccessibility={navigationVisible ? 'no-hide-descendants' : 'auto'}>
    <Animated.View style={{ flex: 1, flexDirection: 'row', width: width * 2, transform: [{ translateX: Animated.multiply(pagePosition, -width) }] }}>
      <View style={{ width, flexShrink: 0 }} pointerEvents={tab === 'chat' ? 'auto' : 'none'} accessibilityElementsHidden={tab !== 'chat'} importantForAccessibility={tab === 'chat' ? 'auto' : 'no-hide-descendants'}><View style={{ flex: 1, display: page === 'chat' ? 'flex' : 'none' }}><Chat reveal={reveal} revealTaken={revealTaken} headerStart={<Bell floats chat={session} />} onNewcomer={greet} browserEvents={browserEvents} onOpenApp={openApp} onShow={showRequest} onGoals={topic => showPane({ board: 'goals', topic })} onTasks={showTasks} onNote={showMemory} outgoing={outgoing} outgoingTaken={() => setOutgoing(undefined)} api={api} cache={transcriptCache} kept={keptChats} id={session ?? ''} active={tab === 'chat' && !appId && !appMarketOpen && !board && !documentsOpen && !navigationVisible && !memoryOpen} bottomInset={bottomInset}
        preparation={preparation} retryPreparation={() => void prepare()} resolving={session === undefined} lookupError={lookupError} retryLookup={() => setLookupAttempt(value => value + 1)}
        selectSession={setSession} onUnavailable={unavailable} openModelSettings={openModelSettings} openConnections={openConnections} /></View>
        {board && <BoardScreen onApp={openApp} key={board} api={api} page={board} active={tab === 'chat' && !navigationVisible} topInset={inset.top} bottomInset={bottomInset} ask={(text, send, topic) => ask(text, send, topicChat(topic))} topic={plansTopic} onTopic={setPlansTopic} onTasks={() => showTasks(plansTopic)} />}
        {tasksOpen && <View style={{ flex: 1, backgroundColor: '#fff' }}><Tasks api={api} cache={transcriptCache} active={tab === 'chat' && !navigationVisible} openChat={showChat} topic={plansTopic} onTopic={setPlansTopic}
          header={<PlansTop value="tasks" topInset={inset.top} onChange={() => showPane({ board: 'goals', topic: plansTopic })} />} bottomInset={bottomInset} /></View>}
        {documentsOpen && <Documents api={api} active={tab === 'chat' && !navigationVisible} topInset={inset.top} bottomInset={bottomInset} onChat={showChat} ask={text => ask(text)} onConnections={openConnections}
          chatTitle={id => id === api.mainSessionId ? chief.called : topics.titleOf(id)} />}
        {appMarketOpen && <AppMarket active={tab === 'chat' && !navigationVisible} bottomInset={bottomInset} onExit={() => setAppMarketOpen(false)} />}
        {appsOpen && !appId && !appMarketOpen && <Apps active={tab === 'chat' && !navigationVisible} bottomInset={bottomInset}
          onExit={closeApps} onOpen={id => openApp(id)} onMarket={() => setAppMarketOpen(true)} onAsk={text => void askForApp(text)} />}
        <OpenApps from={appFrom} active={tab === 'chat' && !navigationVisible} selectedId={appId} bottomInset={Math.max(inset.bottom, 8)} onExit={closeApp} onChange={requestAppChange} />
      </View>
      <View style={{ width, flexShrink: 0 }} pointerEvents={tab === 'me' ? 'auto' : 'none'} accessibilityElementsHidden={tab !== 'me'} importantForAccessibility={tab === 'me' ? 'auto' : 'no-hide-descendants'}><Me agentsFocus={agentsFocus} meetKami={() => setMeeting('again')} showMemory={() => showMemory()} api={api} cache={transcriptCache} active={tab === 'me'} page={mePage} onPageChange={setMePage}
        section={section} open={next => { setAgentsFocus(undefined); setSection(next) }} close={() => setSection(null)} signOut={signOut} onStopped={onStopped} bottomInset={bottomInset}
        openChat={id => { showPane(); setSession(id); activate('chat'); setReturnToChat(false) }} returnToChat={returnToChat ? () => { activate('chat'); setReturnToChat(false) } : undefined} /></View>
    </Animated.View>
    </View></SideSwipe>
    {!keyboard && !appOnScreen && <View accessibilityRole="tablist" accessibilityElementsHidden={navigationVisible} importantForAccessibility={navigationVisible ? 'no-hide-descendants' : 'auto'} style={[styles.navDock, { paddingBottom: Math.max(inset.bottom, 12) }]}><View style={styles.tabs}>
      {tabs.map(({ id, label, Icon }) => <Pressable accessibilityRole="tab" accessibilityLabel={t(label)} accessibilityState={{ selected: selected === id }} key={id}
        onPress={() => choosePage(id)} style={({ pressed }) => [styles.tab, pressed && s.pressed]}>
        <TabIcon on={selected === id}><Icon size={22} color={selected === id ? accent : muted} strokeWidth={1.9} /></TabIcon>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8} maxFontSizeMultiplier={1.15} style={[styles.tabLabel, selected === id && { color: accent }]}>{t(label)}</Text>
      </Pressable>)}
    </View></View>}
    {session && !keyboard && !(tab === 'chat' && page === 'chat') && <VoiceAway chat={session} bottom={appOnScreen ? Math.max(inset.bottom, 12) + 8 : bottomInset + 8} onOpen={() => showChat(session)} />}
    {navigationVisible && <View style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#fff', opacity: navigationMotion.interpolate({ inputRange: [0, 1], outputRange: [0, .62] }) }]} />
      <Pressable accessibilityRole="button" accessibilityLabel={t('收起会话列表')} onPress={() => closeNavigation()} style={StyleSheet.absoluteFill} />
    </View>}
    {tab === 'chat' && !appId && <View style={{ position: 'absolute', left: 16, top: inset.top + 10 }}>
      <WorkspaceMenuButton unread={anyUnread || Object.values(otherMarks).some(Boolean)} expanded={navigationOpen} onPress={() => navigationOpen ? closeNavigation() : openNavigation()} />
    </View>}
    </View>
    </Animated.View>
  </KeyboardAvoidingView>{kamiOpen && <KamiSheet api={api} activity={activity} permissions={permissions} memory={memory} cache={transcriptCache} browser={browserEvents} close={() => setKamiOpen(false)} chatTitle={id => id === api.mainSessionId ? chief.called : topics.titleOf(id)}
    onOpen={showRequest} onPlans={() => { setTab('chat'); setSection(null); showTasks() }} onLook={() => setAbout('look')} onPersonality={() => setAbout('personality')} onMemory={() => showMemory()} />}
  {!!review && <ReviewSheet key={review} id={review} api={api} place={id => id === api.mainSessionId ? chief.called : topics.titleOf(id) ?? ''} onChat={item => showRequest(item.chat, item.request)} close={closeReview} />}
  {about === 'look' && <Sheet title={t('Name and look')} onClose={() => setAbout(undefined)}>{afterClose => <DesignKami onIntroduction={() => afterClose(() => setMeeting('again'))} />}</Sheet>}
  {about === 'personality' && <Sheet title={t('Personality')} onClose={() => setAbout(undefined)}>{afterClose => <Personality api={api} close={() => afterClose(() => {})} />}</Sheet>}
  <DocumentHost api={api} ask={text => ask(text)} /><AppMediaViewer media={appCache.media as MobileAppMedia} /></SafeAreaInsetsContext.Provider></BellContext.Provider></SelfContext.Provider></AgentsContext.Provider></PlacesContext.Provider></ThemesContext.Provider></TopicsContext.Provider></AppCacheContext.Provider></KeepSwipeContext.Provider></WorkspaceGestureBlockContext.Provider>
}

/** The icon of the place that was just opened gives a small hop. */
function TabIcon({ on, children }: { on: boolean; children: ReactNode }) {
  const reduced = useReducedMotion(), hop = useRef(new Animated.Value(1)).current, before = useRef(on)
  useEffect(() => {
    if (on && !before.current && !reduced) { hop.setValue(.8); Animated.spring(hop, { toValue: 1, speed: 18, bounciness: 14, useNativeDriver: true }).start() }
    before.current = on
  }, [on, reduced, hop])
  return <Animated.View style={{ transform: [{ scale: hop }] }}>{children}</Animated.View>
}

const styles = StyleSheet.create({
  app: { flex: 1 },
  pages: { flex: 1, overflow: 'hidden' },
  connect: { flexGrow: 1, paddingHorizontal: 20, width: '100%', maxWidth: 480, alignSelf: 'center' },
  // Kami stands on the top edge of the card.
  greeter: { alignSelf: 'center', marginBottom: -24, zIndex: 1 },
  connectCard: { gap: 16, paddingHorizontal: 22, paddingTop: 30, paddingBottom: 12, borderRadius: 28, borderWidth: 0, backgroundColor: glass },
  manualForm: { gap: 16 },
  connectHeading: { color: ink, fontSize: 26, lineHeight: 33, fontWeight: '700', letterSpacing: -0.4, textAlign: 'center' },
  server: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 8, rowGap: 4, minHeight: 32 },
  serverName: { flexShrink: 1, color: ink, fontSize: 14, fontWeight: '600' },
  serverChange: { color: muted, fontSize: 14, textDecorationLine: 'underline' },
  languageButton: { flexDirection: 'row', alignSelf: 'flex-end', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 4 },
  reveal: { position: 'absolute', right: 4, bottom: 2, width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  // Solid, so that a page never shows through the names.
  navDock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 6, alignItems: 'center', backgroundColor: '#fff' },
  tabs: { flexDirection: 'row', width: '100%', maxWidth: 440, paddingHorizontal: 12 },
  tab: { flex: 1, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', gap: 2 },
  tabLabel: { color: muted, fontSize: 11, lineHeight: 14, fontWeight: '600' },
})
