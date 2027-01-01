import { modelName } from '../../frontend/src/settings/modelName'
import { Appear, Arrivals, Fade, Grow, LiveContext, useFloat } from './motion'
import { AccountsContext } from './Accounts'
import { AnswersWith, ChatComposer, ChatRouteState, DraftAttachments, AttachmentToolbarSheet, composerStyles, RouteQuestionCards } from './ChatComposer'
import { chatHarness, routeName } from '../../frontend/src/agents/routes'
import { useRoutes } from '../../frontend/src/agents/useRoutes'
import { MentionList, useMentions } from './MentionList'
import { ChatEnd, nearEnd } from './topics/chatEnd'
import { DraftTags } from './topics/DraftTags'
import { TopicSheet } from './topics/TopicMenu'
import { useReading } from './topics/useReading'
import { useTopics } from '../../frontend/src/topics/useTopics'
import { PinnedApps, pinnedHeight } from './PinnedApps'
import { useKnownApps, usePinnedApps } from '../../frontend/src/apps/placesContext'
import { WidgetContext, type AppFrom } from '../../frontend/src/apps/widgetHost'
import { WidgetFieldContext } from './apps/AppWidget'
import { useWidgetField } from './apps/useWidgetField'
import { chatGap, chatThreadStyle } from './chatAppearance'
import { useTransientFeedback } from '../../frontend/src/chat/useTransientFeedback'
import { BrowserCard } from './BrowserCard'
import { BellContext } from './agents/Bell'
import { ReviewLine } from './agents/Review'
import { toReview } from '../../frontend/src/agents/review'
import { browserAnchor, useBrowserCards } from '../../frontend/src/browser/useBrowserCards'
import type { BrowserEvents } from '../../frontend/src/browser/store'
import { ChiefBit, useChief } from './Bit'
import { fitOf } from '../../frontend/src/bots/fit'
import { greetedBy } from '../../frontend/src/chat/welcome'
import type { BotState } from '../../frontend/src/bots/bits'
import { stateNames } from '../../frontend/src/bots/looks'
import { useChiefState } from '../../frontend/src/bots/useChiefState'
import { VideoViewport, notifyVideoViewport } from './VideoViewport'
import { useLocale } from './locale'
import { useContext, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { ActivityIndicator, Animated, AppState, BackHandler, Easing, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type GestureResponderEvent, type NativeScrollEvent } from 'react-native'
import { ArrowUp, AudioLines, ChevronDown, MessageCircleQuestion, Mic, Plus, ShieldAlert, Square, X } from 'lucide-react-native'
import { TopicIcon } from './topics/TopicIcon'
import type { AppRow } from '../../frontend/src/apps/bridge'
import { chatMessages, emptyTranscript, groupAssistantReplies, messageResults, messageText, settleUnsent, unsentMessage, visibleQueue, type Message, type Unsent } from '../../frontend/src/chat/transcript'
import type { TranscriptCache } from '../../frontend/src/chat/transcriptCache'
import { ApiError, Controller, problem, type ModelSelection, type ModelSettings } from './api'
import { activeEffort, effortNames } from '../../frontend/src/settings/effort'
import { LibrarySheet, ModelSheet, QuestionSheet } from './ChatSheets'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ChatMenu } from './ChatMenu'
import { AskedLine } from './self/AskedLine'
import { ImproveKami } from './self/ImproveKami'
import { HostFilesSheet } from './HostFilesSheet'
import { ImageViewer } from './ImageViewer'
import { addAttachments, pickFiles, pickPhotos, sentStore, wholeLibrary, type LibraryEntry } from './library'
import { keepSent, keepSentIn, withOwnCopies } from '../../frontend/src/chat/sentFiles'
import { MessageView, type Preview } from './Message'
import { TypingBubble } from './TypingBubble'
import { currentSign } from '../../frontend/src/chat/sign'
import { useAwaited } from '../../frontend/src/chat/useAwaited'
import { useOpened } from './useOpened'
import { accent, Button, edge, floating, glass, Hint, IconButton, ink, muted, s, Sheet, SheetScroll, useReducedMotion, accentSoft, warning, wash } from './ui'
import { ApprovalSheet, PermissionSheet, permissionNames } from './PermissionSheets'
import type { PermissionMode } from '../../frontend/src/chat/permissions'
import { useTranscript } from './useTranscript'
import { FeedbackSheet } from './Feedback'
import { MessageMenu, type Held } from './MessageMenu'
import * as Haptics from 'expo-haptics'
import { textSelect } from '../modules/text-select'
import { Quote, useScreenReader, type MessageUpdate } from './MessageParts'
import { messagePlaces, offeredReplies, quoteOf, toggleReaction, type MessageLink, type MessageQuote } from '../../frontend/src/chat/marks'
import { answersOf } from '../../frontend/src/chat/answerSpeech'
import { useOnCall } from '../../frontend/src/chat/voiceLine'
import { VoiceCall } from './VoiceCall'
import { VoiceStrip } from './VoiceStrip'
import { WhyThis } from './memory/WhyThis'
import { useChatLook } from '../../frontend/src/themes/useChatThemes'
import { LookContext, mode, useWordGround, Wallpaper } from './themes/look'
import { ThemeSheet } from './themes/ThemeSheet'
import { useListening } from './voice'
import { occupiedWhile } from './self/phonePages'
import { DictationBar } from './DictationBar'
import { joinSpeech } from '../../frontend/src/chat/voiceStream'
import { pagePatience, whenBack } from '../../frontend/src/chat/whenBack'
import { cardReplies } from '../../frontend/src/chat/cards/replies'
import { CardContext } from '../../frontend/src/chat/cards/useCards'
import { mobileCardCalls } from './cards/calls'
import { WaitingApprovalCards } from './cards/ApprovalCard'
import { DraftCard } from './cards/DraftCard'
import { PostCard } from './cards/PostCard'
import { PostContext } from '../../frontend/src/chat/cards/usePost'
import { RequestPlaces, useReveal } from './cards/requests'
import { useChatWork } from '../../frontend/src/agents/useChatWork'
import { SignInCard } from './agents/SignInSteps'
import { TaskCard } from './agents/TaskCard'
import { useStable } from '../../frontend/src/useStable'
import { reconnectNoticeDelay, useDelayed } from '../../frontend/src/useDelayed'
import { Drafts, joinText, MessageIds } from '../../frontend/src/chat/drafts'
import { askForNotifications, trackSend } from './turnNotifier'
import { useTextPlayback } from '../../frontend/src/chat/useTextPlayback'
import type { ChatTimings } from '../../frontend/src/chat/timing'
import { AppChatBar } from './apps/AppHistory'
import { chatTimingStore, draftStore } from './appStorage'
import { TextAction } from './extensions/shared'
import { phoneTimings } from './timing'
import type { KeptChats } from '../../frontend/src/chat/keptChats'

/** A request, task or message to bring into view, from the bell, a link or a notification. With `seq` it is a message that can be on an older page. */
export type Reveal = { chat: string; id: string; seq?: number }
/** Text another page hands to a chat, as a draft or as a message. */
export type Outgoing = { session: string; text: string; send: boolean; /** Pressed in an app, not typed. */ card?: boolean; /** Suggestions that this text takes the place of, if untouched. */ others?: string[] }

type Props = {
  reveal?: Reveal; revealTaken: () => void
  /** Stands beside the button of the chat list. */
  headerStart?: ReactNode
  outgoing?: Outgoing; outgoingTaken: () => void
  /** The main chat has nothing in it but the greeting. */
  onNewcomer: () => void
  browserEvents: BrowserEvents
  api: Controller; cache: TranscriptCache; kept: KeptChats; id: string; active: boolean
  preparation: 'running' | 'failed' | ''; retryPreparation: () => void
  resolving: boolean; lookupError: boolean; retryLookup: () => void
  onOpenApp: (id: string, from?: AppFrom) => void
  /** Shows a chat, and there a message, request or task. */
  onShow: (chat: string, id?: string, seq?: number) => void
  /** Shows the goals or tasks of a topic. */
  onGoals: (topic: string) => void; onTasks: (topic: string) => void
  /** Shows a note of the memory. */
  onNote: (path: string) => void
  bottomInset: number
  selectSession: (id: string) => void; onUnavailable: (id: string) => void; openModelSettings: () => void; openConnections: () => void
}
// Unsent text and attachments stay with their chat, also when the app was closed.
const drafts = new Drafts<{ text: string; files: LibraryEntry[]; replyTo?: MessageQuote }>(draftStore)
occupiedWhile(() => drafts.any())
keepSentIn(sentStore)
const messageIds = new MessageIds()
type Overlay = 'improve' | 'theme' | 'topic' | 'files' | 'model' | 'permission' | 'tools' | 'file' | ''

export function Chat({ browserEvents, api, cache, kept, id, active, preparation, retryPreparation, resolving, lookupError, retryLookup, selectSession, onUnavailable, openModelSettings, openConnections, bottomInset, onOpenApp, onShow, onGoals, onTasks, onNote, outgoing, outgoingTaken, onNewcomer, reveal, revealTaken, headerStart }: Props) {
  const { t, language } = useLocale()
  const { called } = useChief()
  const topics = useTopics(), knownApps = useKnownApps(), main = id === api.mainSessionId
  const slug = main || knownApps.some(app => app.chat === id) ? '' : topics.topicOf(id), topic = slug ? topics.topics.find(item => item.slug === slug) : undefined
  const look = useChatLook(id, topic?.sessionId, mode)
  const inset = useSafeAreaInsets()
  // The face needs no name in the chat that is Kami's own. Other chats say where they belong.
  const { others: accounts } = useContext(AccountsContext), named = !main || accounts.length > 0
  const headerHeight = inset.top + (named ? 92 : 72)
  const draftKey = api.profile.server + '/' + api.profile.account + '/' + id
  const [draft, setDraft] = useState(() => drafts.get(draftKey)?.text ?? '')
  const [attachments, setAttachments] = useState<LibraryEntry[]>(() => drafts.get(draftKey)?.files ?? [])
  const [replyTo, setReplyTo] = useState(() => drafts.get(draftKey)?.replyTo)
  const draftOwner = useRef(draftKey)
  const [selectedModel, setSelectedModel] = useState<ModelSelection | null>(() => id && api.lastModel(id)?.selection || null)
  const [modelSettings, setModelSettings] = useState(() => api.lastModels())
  const defaultModel = modelSettings?.endpoints[modelSettings.defaultEndpointId]?.models[0] ?? ''
  const effort = activeEffort(modelSettings, selectedModel ?? (defaultModel ? { endpointId: modelSettings!.defaultEndpointId, modelId: defaultModel } : undefined))
  // A chat that a coding agent answers shows that agent in place of Kami's model.
  const routes = useRoutes(id ?? '', Boolean(id)).view, harness = id ? chatHarness(routes) : undefined
  const harnessName = harness && routes ? routeName(routes.options, harness, t) : ''
  // Until the chat's own model is known, nothing is said that could be wrong.
  const [modelOf, setModelOf] = useState(() => id && api.lastModel(id) ? id : '')
  const kamiModel = (modelName(selectedModel?.modelId || defaultModel || '') || t('选择模型')) + (effort ? ' · ' + t(effortNames[effort]) : '')
  const answersWith = !id || !routes ? '' : harnessName || (modelOf === id ? 'Kami · ' + kamiModel : '')
  const [permission, setPermission] = useState<{ id: string; mode: PermissionMode } | undefined>(() => { const copy = id ? api.lastPermission(id) : undefined; return copy && { id, mode: copy.mode } })
  const [overlay, show] = useState<Overlay>('')
  const [sendingTo, setSendingTo] = useState<ReadonlySet<string>>(new Set())
  const sending = sendingTo.has(id)
  const [activity, setActivity] = useState<{ id: string; state: BotState }>({ id: '', state: 'idle' })
  const reportActivity = useCallback((state: BotState) => setActivity(previous => previous.id === id && previous.state === state ? previous : { id, state }), [id])
  const [creating, setCreating] = useState(false)
  const createInFlight = useRef(false)
  const [picking, setPicking] = useState(false)
  const [notice, setNotice] = useTransientFeedback(id)
  const [modelRequired, setModelRequired] = useState<'setup' | 'selection'>()
  const [pending, setPending] = useState<Pending>()
  useEffect(() => {
    if (draftOwner.current !== draftKey) {
      draftOwner.current = draftKey
      setDraft(drafts.get(draftKey)?.text ?? '')
      setAttachments(drafts.get(draftKey)?.files ?? [])
      setReplyTo(drafts.get(draftKey)?.replyTo)
      setNotice('')
      setPending(undefined)
      show(current => current === 'improve' || current === 'theme' ? '' : current)
      return
    }
    drafts.keep(draftKey, draft || attachments.length || replyTo ? { text: draft, files: attachments, ...(replyTo && { replyTo }) } : undefined)
  }, [draftKey, draft, attachments, replyTo])
  const timings = useMemo(() => phoneTimings(chatTimingStore, timing => api.logTiming(Platform.OS, timing)), [api])
  const scopedId = useRef(id)
  scopedId.current = id

  useEffect(() => {
    if (!active || !id) return
    let stale = false
    if (modelOf !== id) {
      const model = api.lastModel(id), before = api.lastPermission(id)
      setSelectedModel(model?.selection ?? null)
      if (model) setModelOf(id)
      if (before) setPermission({ id, mode: before.mode })
    }
    api.modelSettings().then(settings => {
      if (!stale) setModelSettings(settings)
    }).catch(() => {})
    api.sessionPermission(id).then(state => { if (!stale) setPermission({ id, mode: state.mode }) }).catch(() => {})
    api.sessionModel(id).then(model => { if (!stale) { setSelectedModel(model.selection); setModelOf(id) } }).catch(() => {})
    return () => { stale = true }
  }, [api, active, id])

  async function choose(model: ModelSelection) {
    if (!id) return
    await api.selectModel(id, model)
    if (scopedId.current === id) { setSelectedModel(model); setModelOf(id); if (cache.get(id)?.transcript.activeTurn != null) setNotice('将在下一轮使用此模型。') }
  }
  function switchChat(next?: string) {
    Keyboard.dismiss()
    setNotice('')
    setPending(undefined)
    if (next) selectSession(next)
    else onUnavailable(id)
    show('')
  }
  async function createChat() {
    if (createInFlight.current || sending) return
    createInFlight.current = true
    setCreating(true)
    setNotice('')
    try {
      const { sessionId } = await api.createSession()
      topics.added({ sessionId, createdAt: new Date().toISOString() })
      switchChat(sessionId)
    } catch (error) {
      setNotice(problem(error, '无法创建会话，请重试。'))
      if (error instanceof ApiError && error.code === 'model_default_required') { show(''); setModelRequired('setup') }
    } finally {
      createInFlight.current = false
      setCreating(false)
    }
  }
  function add(items: LibraryEntry[]) { setAttachments(addAttachments(attachments, items)) }
  async function attach(pick: () => Promise<LibraryEntry[]>) {
    setNotice('')
    setPicking(true)
    try { const items = await pick(); if (scopedId.current === id) add(items) }
    catch (e) { setNotice(e instanceof Error ? e.message : '无法添加图片。') }
    finally { setPicking(false) }
  }
  const isIdle = () => (cache.get(id)?.transcript.activeTurn ?? null) === null
  const livePermission = () => cache.get(id)?.transcript.permission?.mode ?? (permission?.id === id ? permission.mode : undefined)
  /** `tapped` is when the person sent it by hand, if they did. */
  async function deliver(content: string, files: LibraryEntry[] = [], tapped?: number, fromCard = false, replyTo?: MessageQuote) {
    if (!id || sending || (!content && !files.length)) return false
    setSendingTo(old => new Set(old).add(id))
    setNotice('')
    const settle = trackSend(id)
    const messageId = messageIds.next(draftKey, content, files, replyTo?.messageId)
    if (tapped !== undefined) timings.tap(id, messageId, tapped, cache.get(id)?.transcript ?? emptyTranscript(), files.length > 0)
    const own = files.map(({ uri, name, kind }) => ({ uri, name, image: kind === 'image' }))
    keepSent(messageId, own)
    setPending({ ...unsentMessage(messageId, content, replyTo, cache.get(id)?.transcript.activeTurn), session: id })
    try {
      // The Host takes a message only once, so one that finds no server can go out again. Files would start all over.
      const send = (signal?: AbortSignal) => api.send(id, content, files, messageId, fromCard, replyTo?.messageId, signal)
      const { messageId: accepted } = await (files.length ? send() : whenBack(send, cache, { patience: pagePatience.patience }))
      settle(true)
      // An older Host chooses its own IDs.
      if (accepted !== messageId) keepSent(accepted, own)
      if (accepted !== messageId) setPending(current => current?.id === messageId ? { ...current, id: accepted } : current)
      void askForNotifications()
      return true
    } catch (e) {
      if (cache.hasMessage(id, messageId)) { settle(true); return true } // Only the answer was lost.
      settle(false)
      messageIds.failed(draftKey, messageId, content, files, replyTo?.messageId)
      timings.failed(messageId)
      setPending(current => current?.id === messageId ? undefined : current)
      if (scopedId.current !== id) return false
      setNotice(problem(e, '发送失败，输入内容已保留。'))
      if (e instanceof ApiError && ['model_unconfigured', 'model_unavailable', 'model_default_required'].includes(e.code)) setModelRequired(e.code === 'model_unavailable' ? 'selection' : 'setup')
      return false
    } finally { setSendingTo(old => { const next = new Set(old); next.delete(id); return next }) }
  }
  async function send(tapped: number) {
    dictation.cancel()
    // The message leaves the box at once, and returns only if it cannot be sent.
    setDraft('')
    setAttachments([])
    setReplyTo(undefined)
    if (await deliver(draft.trim(), attachments, tapped, false, replyTo)) return
    if (scopedId.current !== id) { drafts.giveBack(draftKey, { text: draft, files: attachments, ...(replyTo && { replyTo }) }); return }
    setDraft(newer => joinText(draft, newer))
    setAttachments(newer => [...attachments, ...newer])
    setReplyTo(newer => replyTo ?? newer)
  }
  const mentions = useMentions(draft, setDraft)
  const pinned = usePinnedApps(id, id === api.mainSessionId)
  const written = Boolean(draft.trim() || attachments.length)
  const [calling, setCalling] = useState(false), onCall = useOnCall(id ?? undefined)
  useEffect(() => setCalling(false), [id])
  const beforeDictation = useRef('')
  const dictation = useListening(language, {
    onText: text => setDraft(joinSpeech(beforeDictation.current, text)),
    onProblem: setNotice, onEnd: send => { if (send) setHeard(draftKey) },
    onResume: () => { beforeDictation.current = (drafts.get(draftKey)?.text ?? '').trim() },
  }, { api, hints: [called], keep: { chat: draftKey, connection: cache } })
  // Send, pressed while recording, waits for the words, and then until the message before is out. It names the chat that it was pressed in.
  const [heard, setHeard] = useState('')
  useEffect(() => { if (!heard || heard === draftKey && sending) return; setHeard(''); if (heard === draftKey && written) void send(performance.now()) }, [heard, sending, draftKey])
  function dictate() { setNotice(''); beforeDictation.current = draft.trim(); void dictation.start() }
  useEffect(() => {
    if (!outgoing || outgoing.session !== id) return
    outgoingTaken()
    if (outgoing.send) void deliver(outgoing.text, [], undefined, outgoing.card).then(sent => { if (!sent && scopedId.current === id) setDraft(current => current || outgoing.text) })
    else setDraft(current => outgoing.others?.includes(current.trim()) ? outgoing.text : joinText(current, outgoing.text))
  }, [outgoing, id])

  const preparationNotice = preparation === 'failed' ? <View style={styles.preparation}>
    <Text style={[s.meta, { flex: 1 }]}>{t('部分插件未能准备完成。')}</Text>
    <Pressable accessibilityRole="button" onPress={retryPreparation} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={s.caption}>{t('重试')}</Text></Pressable>
  </View> : null
  const draftFiles = <>{!!id && <VoiceStrip chat={id} />}<DraftAttachments items={attachments} remove={id => setAttachments(previous => previous.filter(entry => entry.id !== id))} /></>
  return <LookContext.Provider value={look}>
    <View style={{ flex: 1, paddingBottom: bottomInset, backgroundColor: '#fff' }}>
    {look && <Wallpaper look={look} api={api} />}
    <View style={{ flex: 1 }}>
    {!id ? <View style={[styles.emptyChat, { paddingTop: headerHeight }]}>
      <ChiefBit accessibilityLabel={called} state="idle" still={!active} size={160} />
      {resolving && !lookupError ? <ActivityIndicator color={accent} accessibilityLabel={t('正在读取会话…')} />
        : <Button label={t('创建新会话')} primary busy={creating} onPress={createChat}><Plus size={18} color="white" /></Button>}
      {resolving && lookupError && <Button label={t('重新加载')} onPress={retryLookup} />}
      {!overlay && !!notice && <View style={styles.createError}><Hint error={notice !== '将在下一轮使用此模型。'}>{t(notice)}</Hint>
        {notice.includes('默认模型') && <Button label={t('打开模型设置')} onPress={openModelSettings} />}
      </View>}
    </View> : <Conversation reveal={reveal?.chat === id ? reveal : undefined} revealTaken={revealTaken} onNewcomer={onNewcomer} browserEvents={browserEvents} onOpenApp={onOpenApp} onShow={onShow} onNote={onNote} key={id} api={api} cache={cache} kept={kept} id={id} topInset={headerHeight} pinned={pinned} lead={preparationNotice} active={active && !overlay} onUnavailable={onUnavailable} timings={timings} openConnections={openConnections} quote={setReplyTo} say={(text, tapped, fromCard, about) => deliver(text, [], tapped, fromCard, about)} fill={text => setDraft(current => joinText(current, text))} calling={calling} endCall={() => setCalling(false)}
      pending={pending?.session === id ? pending : undefined} setPending={setPending} sending={sending} onActivityChange={reportActivity}
      renderComposer={({ fresh, generation, cancel, questionButton, review }) => <View pointerEvents="box-none" style={composerStyles.shell}>
        {questionButton}
        {!!id && <RouteQuestionCards chat={id} />}
        {!!id && <ChatRouteState chat={id} />}
        {id === api.mainSessionId && fresh && <View pointerEvents="box-none" style={{ flexDirection: 'row', justifyContent: 'center', gap: 24, marginBottom: 10 }}>
          <Pressable onPress={openModelSettings}><Text style={[s.caption, { color: accent }]}>{t('配置模型')}</Text></Pressable>
          <Pressable onPress={openConnections}><Text style={[s.caption, { color: accent }]}>{t('Connectors')}</Text></Pressable>
        </View>}
        {replyTo && <View style={styles.composerQuote}><Quote quote={replyTo} onRemove={() => setReplyTo(undefined)} /></View>}
        <MentionList mentions={mentions} />
        <DraftTags text={draft} />
        {!!answersWith && <AnswersWith name={answersWith} onPress={() => { Keyboard.dismiss(); show('model') }} />}
        <View>{!!id && <AskedLine chat={id} onOpen={onShow} />}{review}
        {dictation.levels ? <DictationBar above={draftFiles} levels={dictation.levels} working={dictation.working} waiting={dictation.waiting} failed={dictation.failed} sends={dictation.sends} text={draft} stop={() => { setNotice(''); dictation.stop() }}
          cancel={() => { dictation.cancel(); setDraft(beforeDictation.current) }} send={() => { setNotice(''); dictation.stop(true) }} />
        : <ChatComposer above={draftFiles} {...mentions.field} accessibilityLabel={t('消息')} placeholder={t(dictation.working ? 'Transcribing…' : dictation.listening ? 'Listening…' : 'Message {name}', { name: called })} value={draft} onChangeText={setDraft}
          start={<IconButton label={t('工具栏')} disabled={picking} style={composerStyles.toolButton} onPress={() => { Keyboard.dismiss(); show('tools') }}><Plus size={23} color={ink} /></IconButton>}>
            {generation && <IconButton label={t('停止生成')} onPress={cancel} style={composerStyles.toolButton}><Square fill={accent} size={15} color={accent} /></IconButton>}
            {/* The send button takes the place of the microphone when there is something to send. */}
            {!written && !sending && !onCall && !dictation.listening && !dictation.working && <IconButton label={t('Talk to {name}', { name: called })} style={composerStyles.toolButton} onPress={() => { Keyboard.dismiss(); setCalling(true) }}><AudioLines size={21} color={ink} /></IconButton>}
            {!onCall && (!written || dictation.listening || dictation.working) && <IconButton label={t(dictation.listening ? 'Stop dictation' : 'Dictate')} accessibilityState={{ selected: dictation.listening }} disabled={dictation.working} style={[composerStyles.toolButton, dictation.listening && { backgroundColor: accentSoft }]}
              onPress={() => { if (dictation.listening) dictation.stop(); else dictate() }}>{dictation.working ? <ActivityIndicator color={ink} /> : <Mic size={21} color={ink} />}</IconButton>}
            {/* Sending while speech is not in the box yet would lose it. */}
            {(written || sending) && <Appear as="pop"><IconButton label={t('发送消息')} disabled={sending || !written || dictation.silent || dictation.working} style={composerStyles.send} onPress={() => { const tapped = performance.now(); Keyboard.dismiss(); void send(tapped) }}>
              {sending ? <ActivityIndicator color="white" /> : <ArrowUp size={21} color="#fff" strokeWidth={2.6} />}
            </IconButton></Appear>}
        </ChatComposer>}</View>
        {!!notice && <View style={composerStyles.note}><Hint error={notice !== '将在下一轮使用此模型。'}>{t(notice)}</Hint>{notice.includes('默认模型') && <Button label={t('打开模型设置')} onPress={openModelSettings} />}</View>}
      </View>}
    />}
    </View>
    {/* No bar: the buttons and Kami float over the messages. Only behind the clock of the phone do the words fade. */}
    <View pointerEvents="box-none" style={[styles.headerLayer, { height: headerHeight }]}>
      <LinearGradient pointerEvents="none" colors={look ? [look.paint.ground[0] + 'f0', look.paint.ground[0] + 'c7', look.paint.ground[0] + '00'] : ['rgba(255,255,255,0.94)', 'rgba(255,255,255,0.78)', 'rgba(255,255,255,0)']} locations={[0, inset.top / (inset.top + 56), 1]} style={[styles.headerLayer, { height: inset.top + 56 }]} />
      <View pointerEvents="box-none" style={[styles.head, { marginTop: inset.top }]}>
        {!!id && <View style={styles.brandPosition} pointerEvents="box-none"><FloatingLogo active={active} main={main} named={named} topic={topic?.title} onTopic={() => { Keyboard.dismiss(); show('topic') }} state={activity.id === id ? activity.state : 'idle'} /></View>}
        <View style={{ width: 44, height: 44 }} />
        {headerStart}
        <View pointerEvents="none" style={{ flex: 1 }} />
        <View style={[floating, styles.headButtons]}>
          <ChatMenu onImprove={() => show('improve')} onTheme={() => show('theme')} onFiles={() => show('files')} onModel={() => show('model')} onPermission={() => {
            const mode = livePermission()
            if (mode) { setPermission({ id, mode }); show('permission') }
          }} choices={id ? () => ({ model: harnessName || kamiModel,
            permission: livePermission() ? t(permissionNames[livePermission()!]) : '', permissionDisabled: !isIdle() || sending || !livePermission() }) : undefined} />
        </View>
      </View>
    </View>
    </View>
    {overlay === 'theme' && !!id && <ThemeSheet key={id} api={api} chat={id} topicChat={topic?.sessionId} close={() => show('')} onMake={text => setDraft(current => joinText(current, text))} />}
    {overlay === 'improve' && !!id && <ImproveKami key={id} chat={id} close={() => show('')} />}
    {overlay === 'topic' && topic && <TopicSheet api={api} topic={topic} chat={id} close={() => show('')} go={{ chat: onShow, goals: onGoals, tasks: onTasks, app: id => onOpenApp(id) }} />}
    {overlay === 'permission' && permission?.id === id && <PermissionSheet mode={permission.mode} close={() => show('')}
      choose={async mode => { const state = await api.selectPermission(id, mode); if (scopedId.current === id) setPermission({ id, mode: state.mode }) }} />}
    {modelRequired && <Sheet title={t(modelRequired === 'selection' ? '选择模型' : '配置模型')} onClose={() => setModelRequired(undefined)}>{afterClose => <SheetScroll>
      <Text style={s.body}>{t(modelRequired === 'selection' ? '当前会话的模型不可用，请重新选择。' : '请先配置模型，再开始聊天。')}</Text>
      <Hint>{t('文字和附件已保留在输入框中。')}</Hint>
      {modelRequired === 'selection' && <Button primary label={t('选择模型')} onPress={() => afterClose(() => { setModelRequired(undefined); show('model') })} />}
      <Button primary={modelRequired !== 'selection'} label={t('打开模型设置')} onPress={() => afterClose(() => { setModelRequired(undefined); openModelSettings() })} />
    </SheetScroll>}</Sheet>}
    {overlay === 'files' && <HostFilesSheet api={api} close={() => show('')} />}
    {overlay === 'model' && <ModelSheet api={api} chat={id} choice={selectedModel} choose={choose} close={() => show('')} settingsOpen={openModelSettings} />}
    {overlay === 'tools' && <AttachmentToolbarSheet close={() => show('')} camera={() => { void attach(() => pickPhotos(true)) }} photos={() => { void attach(pickPhotos) }} files={() => {
      try { if (wholeLibrary().length) { show('file'); return } } catch { /* The phone's own files are still there. */ }
      void attach(pickFiles)
    }} />}
    {overlay === 'file' && <LibrarySheet close={() => show('')} add={add}
      remove={ids => setAttachments(previous => previous.filter(item => !ids.includes(item.id)))} />}
  </LookContext.Provider>
}

/** Kami fills this radius of its circle, which has 32, and floats this far up and down in what is left. */
const FILL = 29, FLOAT = 2
/** The name of the chat and the circle above it stand still in the top bar, and Kami floats in the circle. In a topic's chats the name is that of the topic and opens what belongs to it. */
function FloatingLogo({ active, state, main, named, topic, onTopic }: { active: boolean; state: BotState; main: boolean; named: boolean; topic?: string; onTopic: () => void }) {
  const { t } = useLocale(), { width } = useWindowDimensions()
  const { called, look } = useChief(), { onKami } = useContext(BellContext)!
  // The middle of a shape with its antenna is not the middle of the drawing, which is 96 wide and centred on 0, -7.
  const fit = fitOf(look), scale = FILL / fit.radius
  // With several accounts the chat says whose it is.
  const { current, others } = useContext(AccountsContext), account = others.length ? current : undefined
  const reduced = useReducedMotion()
  const offset = useFloat(active, FLOAT)
  const pulse = useRef(new Animated.Value(1)).current
  const busy = state === 'thinking' || state === 'working'
  useEffect(() => {
    if (!busy || !active || reduced) { pulse.setValue(1); return }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: .3, duration: 750, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]))
    animation.start()
    return () => animation.stop()
  }, [busy, active, reduced, pulse])
  const label = topic ?? called, doing = state === 'idle' || state === 'done' ? '' : t(stateNames[state]) + '…'
  // The mark before the name keeps its place, so that the name does not move when Kami starts to work.
  const plate = <>
    {(busy || !!topic) && <View style={styles.brandMark}>{busy ? <Animated.View style={[styles.workingDot, { opacity: pulse }]} /> : <TopicIcon size={13} color={ink} />}</View>}
    <Text numberOfLines={1} style={[styles.brandName, { flexShrink: 1 }]}>{label}</Text>
    {account && <Text numberOfLines={1} style={[styles.brandName, { flexShrink: 1, color: muted }]}>{' · ' + account}</Text>}
  </>
  const place = [floating, styles.brandTitle, { maxWidth: width - 48 }]
  return <View pointerEvents="box-none" accessibilityLiveRegion="polite" testID={'floating-bit-' + state} style={styles.brandBadge}>
    <Pressable testID="kami-button" accessibilityRole="button" accessibilityLabel={[t('{name}: what it did and may do', { name: called }), doing, account].filter(Boolean).join(' · ')} onPress={() => { Keyboard.dismiss(); onKami() }} style={({ pressed }) => pressed && s.pressed}>
      <View pointerEvents="none" style={[floating, styles.brandAvatar]}><Animated.View style={{ left: -fit.x * scale, top: -(fit.y + 7) * scale, transform: [{ translateY: offset }] }}><ChiefBit state={state} shifts={main} still={!active} size={96 * scale} /></Animated.View></View></Pressable>
    {topic ? <Pressable testID="topic-button" accessibilityRole="button" accessibilityLabel={[t('Topic: {name}', { name: topic }), doing].filter(Boolean).join(', ')} hitSlop={8} onPress={onTopic}
      style={({ pressed }) => [...place, pressed && s.pressed]}>{plate}</Pressable> : named && <View style={place}>{plate}</View>}
  </View>
}

type Pending = Unsent & { session: string }
function Conversation({ reveal, revealTaken, timings, onNewcomer, browserEvents, api, cache, kept, id, pending, setPending, active, sending, onUnavailable, onActivityChange, renderComposer, topInset, pinned, lead, onOpenApp, onShow, onNote, openConnections, say, fill, quote, calling, endCall }: {
  reveal?: Reveal; revealTaken: () => void
  onNewcomer: () => void
  timings: ChatTimings
  openConnections: () => void
  quote: (message: MessageQuote) => void
  /** `about` is the message that the text answers. */
  say: (text: string, tapped?: number, fromCard?: boolean, about?: MessageQuote) => Promise<boolean>; calling: boolean; endCall: () => void
  browserEvents: BrowserEvents; api: Controller; cache: TranscriptCache; kept: KeptChats; id: string; pending?: Pending; setPending: Dispatch<SetStateAction<Pending | undefined>>; active: boolean; sending: boolean
  onUnavailable: (id: string) => void; topInset: number; pinned: AppRow[]; lead?: React.ReactNode
  /** Writes into the message box, after what is there. */
  fill: (text: string) => void
  onOpenApp: Props['onOpenApp']; onShow: Props['onShow']; onNote: Props['onNote']
  onActivityChange: (state: BotState) => void
  renderComposer: (controls: { fresh: boolean; generation: boolean; cancel: () => void; questionButton?: React.ReactNode; review?: React.ReactNode }) => React.ReactNode
}) {
  const { t, language } = useLocale()
  const themed = useContext(LookContext), ground = useWordGround()
  const { state, before, older, loadOlder, loading, old, connecting, error, unavailable, reload } = useTranscript(api, id, cache, kept)
  // What was there last is on the screen, so at the start nobody waits for the server.
  const reconnecting = useDelayed(connecting && active && !error, old ? 6000 : reconnectNoticeDelay), slow = useDelayed(loading, 400)
  useEffect(() => { if (unavailable) onUnavailable(id) }, [id, onUnavailable, unavailable])
  const [closedQuestion, hideQuestion] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [failed, setFailed] = useTransientFeedback(id)
  useEffect(() => cache.subscribeNotices(id, setFailed), [cache, id, setFailed])
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  // It opens at its end, however long it is, and not at the top first.
  const [start] = useState({ x: 0, y: 1_000_000 })
  const panel = useRef<ComponentRef<typeof View>>(null)
  const following = useRef(true)
  const [away, setAway] = useState(false), [readingBack, setReadingBack] = useState(false)
  const end = useRef(new ChatEnd()).current, [atEnd, setAtEnd] = useState(true)
  const lookAtEnd = () => setAtEnd(following.current || end.inView)
  // The keyboard and loading images also move the end of the chat. Only a drag
  // means that the reader wants to stop following it.
  const dragged = useRef(false)
  // An answer that grows must not pull the chat out of the reader's hand.
  const touching = useRef(false)
  const turn = state.activeTurn
  const question = state.questions[0]
  // It stands in the chat at once. Kami reads it at once too, also while it works on another one.
  const unseen = useMemo(() => pending && settleUnsent(pending, state), [pending, state])
  useEffect(() => { if (pending && unseen !== pending) setPending(current => current === pending ? unseen && { ...unseen, session: pending.session } : current) }, [pending, unseen, setPending])
  const messages = useMemo(() => chatMessages(state, unseen && [unseen]), [state.messages, state.queue, state.activeTurn, state.draft, unseen])
  const reduced = useReducedMotion()
  // The height of what floats over the end of the chat. The first guess is a box of one line.
  const [dock, setDock] = useState(54)
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'))
    return () => listener.remove()
  }, [])
  const playback = useTextPlayback(api.profile.account + '/' + id, messages,
    active && foreground && !reduced && !loading && !connecting, state.streamEpoch)
  // Kami has nothing to answer while files are on their way.
  const uploading = sending && !!unseen?.blocks.some(block => block.type !== 'text')
  const awaiting = useAwaited(state, uploading ? undefined : unseen?.id, connecting)
  const browserCards = useBrowserCards(browserEvents, active && foreground, browserAnchor(playback.messages.at(-1)), id)
  const { called } = useChief(), bell = useContext(BellContext)!
  const grouped = groupAssistantReplies(playback.messages)
  const replies = id === api.mainSessionId && before === null ? greetedBy(grouped, called) : grouped
  const { cards, store: browsers, dismiss: dismissBrowser, anchors } = browserCards
  const renderBrowsers = useCallback((after: string | null) => cards.filter(card => card.after === after).map(card => ({ key: card.key, node: <BrowserCard store={browsers} browserKey={card.key} onClose={() => dismissBrowser(card.key)} /> })), [cards, browsers, dismissBrowser])
  const work = useChatWork(id, replies, state.toolResults, turn, state.messages, playback.pending)
  // An agent stands where Kami called it, between what was said before and the answer.
  const inlineAnchors = useMemo(() => new Set([...anchors, ...work.at.keys()]), [anchors, work])
  const renderInline = useCallback((after: string) => [...(work.at.get(after) ?? []).map(task => ({ key: task, node: <TaskCard id={task} /> })), ...renderBrowsers(after)], [work, renderBrowsers])
  // Only what comes while the chat is open moves in. Older pages, and what loads right behind the history, are simply there.
  const watched = useRef(false), page = useRef({ before, until: 0 }), ready = active && foreground && !reduced && !loading && !error && !connecting
  if (page.current.before !== before) page.current = { before, until: Date.now() + 400 }
  useEffect(() => {
    if (!ready) { watched.current = false; return }
    const timer = setTimeout(() => { watched.current = true }, 600)
    return () => clearTimeout(timer)
  }, [ready])
  const live = useCallback(() => watched.current && Date.now() > page.current.until, [])
  const openApp = useStable(onOpenApp)
  const openLink = useStable((link: MessageLink) => onShow(link.sessionId, link.messageId, link.seq))
  const openUpdate = useStable((update: MessageUpdate) => onShow(id, update.messageId, update.seq))
  const sendReply = useStable((text: string, tapped: number, quote?: MessageQuote) => say(text, tapped, true, quote))
  const showConnections = useStable(openConnections)
  const cardCalls = useMemo(() => mobileCardCalls(api, cache, id), [api, cache, id])
  const answered = useMemo(() => cardReplies(unseen ? [...state.messages, unseen] : state.messages, state.queue, state.toolResults, t, language),
    [state.messages, state.queue, state.toolResults, unseen, t, language])
  const cardsActive = active && foreground
  const { waitingDrafts, openPosts } = state
  const posts = useMemo(() => ({ calls: api.posts, open: openPosts ?? [] }), [api, openPosts])
  // These have cards of their own.
  const held = useMemo(() => [...waitingDrafts ?? [], ...openPosts ?? []], [waitingDrafts, openPosts])
  const cardHost = useMemo(() => ({ calls: cardCalls, replies: answered, active: cardsActive, busy: sending, send: sendReply, openConnections: showConnections }),
    [cardCalls, answered, cardsActive, sending, sendReply, showConnections])
  const fillBox = useStable(fill)
  const widgetHost = useMemo(() => ({ chat: id, active, open: openApp, grown: notifyVideoViewport, fill: fillBox, send: (text: string) => sendReply(text, performance.now()) }), [id, active, openApp, fillBox, sendReply])
  const idle = turn === null && !state.queue.length
  const generating = turn !== null || playback.pending
  const newcomer = id === api.mainSessionId && active && !loading && !connecting && !error && !unavailable && before === null && state.messages.length <= 1 && idle && !awaiting && !sending
  useEffect(() => { if (newcomer) onNewcomer() }, [newcomer, onNewcomer])
  const chiefState = useChiefState(id, state, awaiting || sending)
  useEffect(() => { onActivityChange(chiefState) }, [chiefState, onActivityChange])
  const queue = visibleQueue(state, unseen && [unseen])
  const places = useMemo(() => messagePlaces(state.messages), [state.messages])
  const offers = offeredReplies(replies, places, state.marks, idle && !generating && !awaiting && !question)
  const screenReader = useScreenReader()
  const [acting, setActing] = useState<{ message: Message; place: string; held: Held; selects: boolean }>()
  const [rating, setRating] = useState<string>()
  const [why, setWhy] = useState<{ turn: number; quote: MessageQuote }>()
  const selecting = useRef(false), tap = useRef<{ x: number; y: number; at: number }>(undefined)
  const act = useStable(async (message: Message, place: string, view: ComponentRef<typeof View>, { nativeEvent: { pageX, pageY } }: GestureResponderEvent) => {
    const text = await textSelect?.mark(pageX, pageY).catch(() => 'none' as const) ?? 'none'
    if (text === 'active') return // Android selects another word in it by itself.
    void textSelect?.end()
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}) // Not every phone can.
    // The message stands elsewhere once the keyboard is gone.
    if (Keyboard.isVisible()) await new Promise<void>(resolve => {
      const hidden = Keyboard.addListener('keyboardDidHide', () => setTimeout(resolve, 60))
      setTimeout(() => { hidden.remove(); resolve() }, 600)
      Keyboard.dismiss()
    })
    view.measureInWindow((x, y, width, height) => setActing({ message, place, held: { x, y, width, height }, selects: text === 'text' }))
  })
  const select = useStable(() => { selecting.current = true; void textSelect?.select().catch(() => {}).finally(() => { selecting.current = false }) })
  useEffect(() => {
    if (!active) { void textSelect?.end(); return }
    const back = BackHandler.addEventListener('hardwareBackPress', () => { if (!selecting.current) return false; void textSelect?.end(); return true })
    return () => back.remove()
  }, [active])
  const reply = useStable((message: Message, place: string) => quote(quoteOf(message, place)))
  const react = useStable((place: string, emoji: string) => {
    void toggleReaction(cache, id, place, emoji, next => api.react(id, place, next)).catch(() => setFailed('The reaction could not be saved. Try again.'))
  })
  const choose = useStable((text: string, tapped: number, quote?: MessageQuote) => { void sendReply(text, tapped, quote) })
  const spoken = useMemo(() => calling ? answersOf(state) : [], [calling, state.messages, state.draft])

  // What the person sees, for the timings only. This row is the first sign that Kami is working.
  const signShown = (awaiting || generating) && !question
  const sign = currentSign(state, unseen?.id)
  const inView = active && foreground && !preview
  useLayoutEffect(() => {
    // In the background the app can be ended at any time, so what is measured is saved now.
    if (!inView) { timings.leave(foreground ? id : undefined); return }
    timings.look(id, () => ({ transcript: state, playback, queue, pending: unseen?.id, sign: signShown, emoji: sign?.tool === false, following: () => following.current, connecting }))
  })
  useLayoutEffect(() => () => timings.leave(id), [timings, id])
  const opened = useOpened(api, id, panel, state.messages, places, inView && !loading && !error && !connecting, dock)

  const above = topInset + 16 + (pinned.length ? pinnedHeight : 0)
  const look = ({ layoutMeasurement, contentOffset, contentSize }: NativeScrollEvent) => {
    end.scrolled(contentSize.height, layoutMeasurement.height, contentOffset.y)
    const { below } = end
    if (below < nearEnd && !requests.holdingPlace) { following.current = true; if (!touching.current) dragged.current = false } // A drag begins near the end too.
    else if (dragged.current) following.current = false
    setAway(!following.current && below > 400)
    setReadingBack(!following.current)
    view.current = { top: contentOffset.y, height: layoutMeasurement.height }
    lookBelow(); lookAtEnd()
  }
  const [highlight, setHighlight] = useState<Reveal>()
  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => setHighlight(undefined), 1800)
    return () => clearTimeout(timer)
  }, [highlight])
  const requests = useReveal(scroll, loading || old || !active ? undefined : reveal?.id, above, () => {
    following.current = false
    setReadingBack(true)
    setHighlight(reveal)
    revealTaken()
  }, top => { end.jumped(top); lookAtEnd() })
  useEffect(() => { if (pending) { requests.release(); following.current = true; dragged.current = false; setAway(false); setReadingBack(false); scroll.current?.scrollToEnd({ animated: false }) } }, [pending?.id, requests])
  // Cards of this chat that the reader has left behind. The line above the message box names them.
  const { items: allWaiting } = useSyncExternalStore(bell.list.subscribe, bell.list.get), view = useRef({ top: 0, height: 0 }), [under, setUnder] = useState('')
  const lookBelow = useStable(() => setUnder(following.current ? '' : requests.below(view.current.top + view.current.height - dock - 40, allWaiting.filter(item => item.chat === id && item.approval).map(item => item.request!)).join(' ')))
  useEffect(lookBelow, [allWaiting, dock, readingBack, lookBelow])
  const waiting = useMemo(() => toReview(allWaiting, id, under.split(' ')), [allWaiting, id, under])
  const field = useWidgetField(panel, scroll, above)
  const { writing } = field
  /** Keeps what the reader is at: the field in a widget, or the end of the chat. */
  const stay = useStable(() => { if (writing) field.show(); else if (following.current && !touching.current && !requests.holdingPlace) scroll.current?.scrollToEnd({ animated: false }) })
  // The list takes a new height a moment later, and Android can then miss a jump made at once.
  const again = useRef<ReturnType<typeof setTimeout>>(undefined)
  const stayLater = useStable(() => { clearTimeout(again.current); again.current = setTimeout(stay, 50) })
  useEffect(() => () => clearTimeout(again.current), [])
  // The end moves with the box.
  useEffect(stayLater, [dock, writing, loading, requests, stayLater])
  // The message can be on an older page.
  useEffect(() => { if (reveal?.seq !== undefined && active && !loading && !older && !error && before !== null && reveal.seq < before) void loadOlder() }, [reveal, active, loading, older, error, before])
  // While a message is sought, the end of the chat is only passed by.
  useReading(id, cache.get(id)?.cursor ?? -1, inView && atEnd && !reveal && !loading && !connecting && Boolean(cache.get(id)))
  // A question has a sheet of its own, which may have been put away.
  useEffect(() => { if (reveal && active && state.questions.some(item => item.callId === reveal.id)) { hideQuestion(''); revealTaken() } }, [reveal, active, state.questions, revealTaken])

  async function action(work: () => Promise<unknown>) {
    setFailed('')
    try { await work() } catch (e) { setFailed(problem(e)) }
  }
  function message(item: Message) {
    const place = places.get(item.id), offer = offers.get(item.id)
    const tasks = work.tasks.get(item.id)
    return <MessageView tasks={tasks?.join(' ')} folds={tasks && work.folds} highlighted={!!place && highlight?.id === place} place={place} mark={place === undefined ? undefined : state.marks?.[place]} offer={offer} busy={offer && sending} screenReader={screenReader} frame={opened.frame} react={react} act={act} reply={reply} choose={choose} openLink={openLink} openUpdate={openUpdate} inlineAnchors={item.role !== 'assistant' ? undefined : tasks ? inlineAnchors : anchors} renderInline={item.role !== 'assistant' ? undefined : tasks ? renderInline : renderBrowsers} onOpenApp={openApp} api={api} id={id} key={item.id} message={item} results={messageResults(item, state.toolResults)} openImage={setPreview} />
  }

  // A streamed reply renders many times a second; the composer only when its own state changes.
  const fresh = !loading && state.messages.length <= 1
  const composer = useMemo(() => renderComposer({ fresh, review: waiting.length > 0 && <ReviewLine waiting={waiting} />, generation: turn !== null, cancel: () => { if (turn !== null) void action(() => api.stopTurn(id, turn)) },
    questionButton: question && <Button label={t(question.approval ? '查看执行审批' : '回答助手的问题')}
      onPress={() => { Keyboard.dismiss(); hideQuestion('') }}>
      {question.approval ? <ShieldAlert size={19} color={accent} /> : <MessageCircleQuestion size={19} color={accent} />}
    </Button> }), [renderComposer, fresh, turn, question, waiting, api, id, t])

  return <>
    <View ref={panel} collapsable={false} style={{ flex: 1 }} onLayout={opened.check}
      // A tap ends a selection. A drag scrolls, and leaves it.
      onTouchStart={({ nativeEvent: { pageX: x, pageY: y } }) => { tap.current = selecting.current ? { x, y, at: Date.now() } : undefined }}
      onTouchEnd={({ nativeEvent: { pageX, pageY } }) => { const from = tap.current; if (from && Date.now() - from.at < 350 && Math.hypot(pageX - from.x, pageY - from.y) < 10) void textSelect?.end() }}><VideoViewport active={active}><ScrollView ref={scroll} contentOffset={start} style={{ flex: 1 }} contentContainerStyle={[styles.thread, { paddingTop: topInset + 12 + (pinned.length ? pinnedHeight : 0), paddingBottom: 0 }]} keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={{ minIndexForVisible: Number(Boolean(lead)) + Number(before !== null) }} scrollEventThrottle={120}
      onScroll={({ nativeEvent }) => { notifyVideoViewport(); opened.check(); look(nativeEvent) }}
      onScrollBeginDrag={() => { dragged.current = touching.current = true; requests.release() }}
      onScrollEndDrag={({ nativeEvent }) => {
        touching.current = false; end.scrolled(nativeEvent.contentSize.height, nativeEvent.layoutMeasurement.height, nativeEvent.contentOffset.y)
        // Let go at the end and lying still: what comes now is followed. A throw goes on, and may leave it.
        if (Math.abs(nativeEvent.velocity?.y ?? 0) < .1) look(nativeEvent)
      }}
      // Android leaves out some positions, and the last one may be among them.
      onMomentumScrollEnd={({ nativeEvent }) => look(nativeEvent)}
      onLayout={({ nativeEvent }) => { end.sized(nativeEvent.layout.height); lookAtEnd(); requestAnimationFrame(stay) }}
      onContentSizeChange={(_width, height) => { end.grew(height); lookAtEnd(); notifyVideoViewport(); opened.check(); if (requests.holdingPlace) requests.resized(); else { stay(); stayLater() } }}>
      {!!lead && <View style={styles.item}>{lead}</View>}
      {before !== null && <View style={styles.item}><Button label={t('加载更早的消息')} onPress={() => { following.current = false; void loadOlder() }} busy={older} /></View>}
      {!!error && !old && replies.length > 0 && <View style={[styles.item, { gap: chatGap }]}><Hint error>{t(error)}</Hint><Button label={t('重新加载')} onPress={reload} /></View>}
      {!replies.length && (slow || !!error) && <View style={styles.welcome}>
        <ChiefBit accessibilityLabel={called} state="idle" still={!active} size={120} />
        <View style={ground}><Hint>{t(error || (reconnecting ? '正在重新连接…' : 'Loading chat…'))}</Hint></View>
        {!!error && <Button label={t('重新加载')} onPress={reload} />}
      </View>}
      {!loading && !error && !replies.length && !awaiting && !generating && browserCards.cards.length === 0 && !work.last.length && <View style={styles.welcome}>
        <ChiefBit accessibilityLabel={called} state="idle" still={!active} size={184} />
        <Text style={[styles.welcomeTitle, ground, ground && styles.welcomeGround]}>{t('今天想做什么？')}</Text>
      </View>}
      <LiveContext value={live}>
      <Arrivals items={renderBrowsers(null)} after={chatGap} />
      <WidgetFieldContext.Provider value={field.changed}><WidgetContext.Provider value={widgetHost}><RequestPlaces value={requests}><CardContext.Provider value={cardHost}><PostContext.Provider value={posts}>{replies.map(item => <Fragment key={item.id}>{message(item)}{item.role !== 'assistant' && <Arrivals items={renderBrowsers(browserAnchor(item)!)} after={chatGap} />}
        {work.signIns.get(item.id)?.map(account => <Grow key={account} after={chatGap}><SignInCard account={account} /></Grow>)}</Fragment>)}</PostContext.Provider></CardContext.Provider>
      <WaitingApprovalCards chat={id} api={api} cache={cache} drafts={held} />
      <Arrivals after={chatGap} items={[...work.last.map(task => ({ key: task, place: task, node: <TaskCard id={task} /> })),
        ...waitingDrafts?.map(item => ({ key: item.id, place: item.id, node: <DraftCard key={item.hash} draft={item} api={api} /> })) ?? [],
        ...openPosts?.map(item => ({ key: item.id, place: item.id, node: <PostCard post={item} api={api} /> })) ?? []]} /></RequestPlaces></WidgetContext.Provider></WidgetFieldContext.Provider>
      {/* The dots have a place of their own, so that nothing moves when they come and go. Below it is the room of the message box. */}
      <Grow><View style={{ height: signRoom + dock }}><Fade on={signShown} style={styles.sign}><TypingBubble label={t('{name} is writing', { name: called })} emoji={sign?.emoji} active={active && foreground && signShown} /></Fade></View></Grow>
      </LiveContext>
    </ScrollView></VideoViewport>
    {pinned.length > 0 && <PinnedApps apps={pinned} top={topInset} folded={readingBack} onOpen={app => openApp(app)} />}
    {away && <Appear as="pop" style={[styles.latestButton, { bottom: dock + 8 }]}><IconButton label={t('回到最新消息')} style={styles.latestIcon}
      onPress={() => { requests.release(); following.current = true; dragged.current = false; setAway(false); setReadingBack(false); setAtEnd(true); scroll.current?.scrollToEnd({ animated: !reduced }) }}><ChevronDown size={20} color={ink} /></IconButton></Appear>}
    <View pointerEvents="box-none" style={styles.dock} onLayout={({ nativeEvent }) => setDock(Math.ceil(nativeEvent.layout.height))}>
    {/* The chat goes under the box, and is gone below it. */}
    {!loading && !unavailable && !writing && !themed && <LinearGradient pointerEvents="none" colors={['rgba(255,255,255,0)', '#fff']} locations={[0, .7]} style={styles.dockFade} />}
    {queue.length > 0 && <View style={styles.queue}>
      {queue.map(item => <View key={item.id} style={s.row}><QueuedPictures message={item} />
        <Text numberOfLines={1} style={[s.caption, { flex: 1 }]}>{t('排队中') + ' · '}{messageText(item) || t('附件')}</Text>
        <Pressable accessibilityRole="button" style={styles.steer} onPress={() => action(() => api.updateQueue(id, item.id, true))}><Text style={s.caption}>{t('引导')}</Text></Pressable>
        <IconButton label={t('删除排队消息')} onPress={() => action(() => api.updateQueue(id, item.id, false))}><X size={16} color={muted} /></IconButton>
      </View>)}
    </View>}
    {old && !!error && <View style={[composerStyles.note, styles.dockNote, s.row]}><Hint>{t(error)}</Hint><TextAction label="Retry" onPress={reload} /></View>}
    {reconnecting && !(loading && !replies.length) && <View pointerEvents="none" style={[composerStyles.note, styles.dockNote]}><Hint>{t('正在重新连接…')}</Hint></View>}
    {!!failed && <View style={[composerStyles.note, styles.dockNote]}><Hint error>{t(failed)}</Hint></View>}
    <AppChatBar chat={id} onOpen={app => openApp(app)} />
    {/* The message box gives its room to a widget that is written in. It is there before the chat is: something can always be said. */}
    {!unavailable && !writing && composer}
    </View></View>
    {question && active && !preview && question.callId !== closedQuestion && (question.approval
      ? <ApprovalSheet key={question.callId} item={question} close={() => hideQuestion(question.callId)}
        decide={decision => api.answer(id, question.callId, [{ id: 'approval', selected: [decision] }])} />
      : <QuestionSheet key={question.callId} pending={question} close={() => hideQuestion(question.callId)}
        submit={answers => api.answer(id, question.callId, answers)} cancel={() => api.cancelQuestion(id, question.callId)} />)}
    {acting && <MessageMenu message={acting.message} held={acting.held} top={topInset} select={acting.selects ? select : undefined} mark={state.marks?.[acting.place]} react={emoji => react(acting.place, emoji)}
      reply={() => reply(acting.message, acting.place)} why={acting.message.role === 'assistant' && acting.message.turn !== undefined ? () => setWhy({ turn: acting.message.turn!, quote: quoteOf(acting.message, acting.place) }) : undefined}
      rate={acting.message.role === 'assistant' ? () => setRating(acting.place) : undefined} close={() => setActing(undefined)} />}
    {rating && <FeedbackSheet api={api} chat={id} message={rating} close={() => setRating(undefined)} />}
    {why && <WhyThis api={api} chat={id} turn={why.turn} close={() => setWhy(undefined)} onNote={onNote} tell={(text, tapped) => say(text, tapped, true, why.quote)} />}
    {preview && <ImageViewer preview={preview} close={() => setPreview(undefined)} />}
    {calling && <VoiceCall api={api} chat={id} answers={spoken} question={question?.callId} busy={awaiting || turn !== null || state.queue.length > 0} send={text => say(text)} close={endCall} />}
  </>
}

/** The pictures of a message that waits for its turn, as far as they were sent from this phone. */
function QueuedPictures({ message }: { message: Pick<Message, 'id' | 'blocks'> }) {
  return withOwnCopies(message).flatMap(block => block.type === 'image' && block.attachment.own ? [block.attachment.own] : []).slice(0, 3)
    .map(uri => <Image key={uri} source={{ uri }} resizeMethod="resize" style={styles.queuePicture} />)
}

const signRoom = 34
const styles = StyleSheet.create({
  item: { marginBottom: chatGap },
  // Nearer to the words than a message would be.
  sign: { position: 'absolute', left: 0, top: -10 },
  // At the edge, where it covers no words.
  latestButton: { position: 'absolute', right: 12 },
  latestIcon: { backgroundColor: '#f0f1f2', boxShadow: '0 4px 14px rgba(23,25,28,0.12)' },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  dockFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 30 },
  dockNote: { marginHorizontal: 14, marginBottom: 6 },
  headerLayer: { position: 'absolute', top: 0, left: 0, right: 0 },
  headButtons: { flexDirection: 'row' },
  preparation: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: '#f6f6f7', borderRadius: 14 },
  head: { flexDirection: 'row', alignItems: 'center', height: 64, paddingHorizontal: 16, gap: 8 },
  brandPosition: { position: 'absolute', left: 0, right: 0, top: 2, alignItems: 'center' },
  brandBadge: { alignItems: 'center' },
  brandAvatar: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  // It overlaps Kami's circle a little, so that both look like one thing.
  brandTitle: { marginTop: -7, height: 27, paddingHorizontal: 21, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  // Outside the row, so that the name stays in the middle.
  brandMark: { position: 'absolute', left: 5, top: 0, bottom: 0, width: 15, alignItems: 'center', justifyContent: 'center' },
  workingDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: ink },
  brandName: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ink, letterSpacing: -.2 },
  thread: chatThreadStyle,
  welcome: { alignItems: 'center', justifyContent: 'center', flex: 1, minHeight: 160, gap: 9 },
  welcomeGround: { paddingVertical: 6, overflow: 'hidden' },
  welcomeTitle: { color: ink, fontSize: 27, fontWeight: '700', letterSpacing: -0.6 },
  emptyChat: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 15, paddingHorizontal: 24, paddingBottom: 24 },
  createError: { alignItems: 'center', gap: 7, maxWidth: 360 },
  composerQuote: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 17, backgroundColor: glass },
  queue: { marginHorizontal: 20, paddingHorizontal: 10, borderRadius: 13, marginBottom: 6, backgroundColor: glass, borderWidth: 1, borderColor: edge },
  queuePicture: { width: 30, height: 30, borderRadius: 8 },
  steer: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
})
