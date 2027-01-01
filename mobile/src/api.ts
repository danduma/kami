import { requestDeadline } from './deadline'
import { mobileClientIdentity } from './clientIdentity'
import { clientIdentityHeader, encodeClientIdentity, type ClientDevice } from '../../frontend/src/clients/identity'
import type { PermissionMode, SessionPermission } from '../../frontend/src/chat/permissions'
import { fetch } from 'expo/fetch'
import { File } from 'expo-file-system'
import { Platform } from 'react-native'
import { createParser } from 'eventsource-parser'
import { appHeader, timeZone, timeZoneHeader } from '../../frontend/src/api/timeZone'
import type { ModelEndpoint, ModelSelection, ModelSettings, ProviderPage, ProviderSettings, SessionEvent, SessionModel, SessionRow, TranscriptPage } from '../../frontend/src/api/controller'
import type { Answer, FileRef } from '../../frontend/src/chat/transcript'
import type { WaitingPage } from '../../frontend/src/agents/waiting'
import { approvalAnswer, type SavedApproval } from '../../frontend/src/chat/cards/approval'
import { draftAnswer, draftSave, type DraftText, type SavedDraft } from '../../frontend/src/chat/cards/draft'
import { postPath, type PostCalls, type SavedPost } from '../../frontend/src/chat/cards/post'
import { whenBack, type Connection } from '../../frontend/src/chat/whenBack'
import { patienceFor, type Repeatable } from '../../frontend/src/api/repeatable'
import { messageId } from '../../frontend/src/chat/drafts'
import { NewChats, openNewChat } from '../../frontend/src/chat/newChats'
import type { TranscriptCache } from '../../frontend/src/chat/transcriptCache'
import type { TopicsManager } from '../../frontend/src/topics/TopicsManager'
import { sendQuery } from '../../frontend/src/chat/marks'
import type { Outcome } from '../../frontend/src/chat/opened'
import type { Timing } from '../../frontend/src/chat/timing'
import type { LibraryEntry } from './library'
import { KeptState } from './keptState'
import { mobileStateDisk } from './appStorage'
import { accountId, type Session } from './session'
import { certificateProblem, type Reply } from './signIn/address'
import { SignInProblem } from './signIn/strings'
import { loadPath, type ServerLoad } from '../../frontend/src/kami/load'
import type { ProactiveStatus } from '../../frontend/src/settings/proactiveState'

export type { ModelEndpoint, ModelSelection, ModelSettings, ProviderPage, ProviderSettings, SessionEvent, SessionRow }
export type Profile = { server: string; account: string }
export type HostFile = { name: string; path: string; size: number; isDir: boolean }
export type HostItems = { rootPath: string; path: string; files: HostFile[]; nextOffset?: number }
export type { Schedule, ScheduleCreate, ScheduleKind, SchedulePatch, ScheduleState, ScheduleTarget } from '../../frontend/src/tasks/schedules'
import type { Schedule, ScheduleCreate, SchedulePatch } from '../../frontend/src/tasks/schedules'
import { topicsPath, type Topic } from '../../frontend/src/topics/topic'
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: string) {
    super(code)
  }
}

export function normalizeProfile(profile: Profile): Profile {
  const account = profile.account.trim()
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(account)) throw new Error('账号使用 1–64 位小写字母、数字、下划线或连字符，以字母或数字开头。')
  return { account, server: normalizeServer(profile.server) }
}

export function normalizeServer(server: string): string {
  const raw = server.trim()
  if (!/^https?:\/\//i.test(raw) || /[\s\\]/.test(raw)) throw new Error('请输入完整的 HTTP 或 HTTPS 地址。')
  let url: URL
  try { url = new URL(raw) } catch { throw new Error('服务器地址格式有误。') }
  if (!url.hostname || url.username || url.password || url.search || url.hash) throw new Error('服务器地址格式有误。')
  return url.href.replace(/\/+$/, '')
}

/** Asks whether a server is there, with nothing in the request about the user. */
export async function askServer(server: string): Promise<Reply> {
  const deadline = new AbortController(), timer = setTimeout(() => deadline.abort(), 5000)
  try {
    const { status } = await fetch(normalizeServer(server) + '/readyz', { credentials: 'omit', redirect: 'error', signal: deadline.signal })
    return status === 200 ? 'ready' : 'other'
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (/redirect is not allowed/i.test(message)) return 'other'
    return certificateProblem(message, new URL(server).hostname, Platform.OS) ? 'certificate' : 'none'
  } finally { clearTimeout(timer) }
}

export function problem(error: unknown, fallback = '操作未完成，请重试。') {
  if (error instanceof ApiError) {
    if (error.code === 'legacy_account_settings') return '此账号使用旧版设置格式，当前版本无法打开。原有数据已保留。'
    if (error.code === 'invalid_model_protocol') return '请选择支持的接口协议。'
    if (error.code === 'model_base_url_required') return '请填写基础地址，不包含 /messages、/responses 或 /chat/completions。'
    if (error.code === 'api_key_required_for_new_origin') return '新地址需要重新填写 API key。'
    if (error.code === 'model_default_required') return '请先在「我的 → 模型」设置默认模型。'
    if (error.code === 'model_unavailable' || error.code === 'model_unconfigured') return '请为当前会话选择可用模型。'
    if (error.code === 'settings_saved_host_apply_failed') return '设置已保存，但 Host 暂未应用。可重试或重新连接。'
    if (error.code === 'session_has_schedule') return '此会话还有关联任务。'
    if (error.code === 'session_busy') return '会话正在执行中。'
    if (error.status === 413) return '附件超过上传限制。'
    if (error.code === 'sign_in_required') return 'You were signed out. Sign in again.'
    if (error.status === 401 || error.status === 403) return '入口拒绝了请求。请检查服务器地址或代理设置。'
  }
  return fallback
}

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const part = encodeURIComponent
const session = (id: string) => '/v1/sessions/' + part(id)
const schedulePath = '/v1/host/schedules'
const scheduleURL = (id: string) => schedulePath + '/' + part(id)

export class Controller {
  mainSessionId = ''
  /** The server no longer accepts this session. Being offline does not end it. */
  onSignedOut?: () => void
  /** Starts the Host. Set until a workspace that opened from a saved sign-in has reached it. */
  private waking?: () => Promise<void>
  /** What the pages showed last. */
  readonly kept: KeptState
  constructor(readonly profile: Profile, readonly session: Session) { this.kept = new KeptState(mobileStateDisk(accountId({ server: profile.server, userId: profile.account }))) }
  /** What this address answered last, to begin with. Its next answers are kept too. */
  last<T>(path: string) { return this.kept.last<T>(path) }

  static async signIn(profile: Profile, password: string): Promise<Session> {
    const signedOut = new Controller(profile, { userId: '', token: '', appAccess: '' })
    await signedOut.response('/readyz', undefined, 8000)
    const init = json('POST', { userId: profile.account, password })
    const session = await signedOut.request<Session>('/v1/session', { ...init, headers: { ...init.headers, 'X-Kami-Session': 'token' } })
    if (!session.token) throw new Error('这个地址未返回 Kami 账号数据。')
    return session
  }
  /** Creates an account on the server of one that is signed in, which vouches for it. */
  static async createAccount(profile: Profile, password: string, by: Session): Promise<Session> {
    const known = new Controller({ server: profile.server, account: by.userId }, by), init = json('POST', { userId: profile.account, password })
    const session = await known.request<Session>('/v1/accounts', { ...init, headers: { ...init.headers, 'X-Kami-Session': 'token' } })
    if (!session.token) throw new Error('这个地址未返回 Kami 账号数据。')
    return session
  }
  /** Signs in with the code of a QR code or connection string, which works once. */
  static async redeem(server: string, code: string): Promise<Session> {
    const signedOut = new Controller({ server, account: '' }, { userId: '', token: '', appAccess: '' })
    await signedOut.response('/readyz', undefined, 8000)
    const init = json('POST', { code })
    const session = await signedOut.request<Session>('/v1/pairings/redeem', { ...init, headers: { ...init.headers, 'X-Kami-Session': 'token' } }).catch(error => {
      if (error instanceof ApiError && (error.status === 400 || error.status === 410)) throw new SignInProblem('codeExpired')
      if (error instanceof ApiError && error.status === 404) throw new SignInProblem('serverTooOld')
      throw error
    })
    if (!session.token || !session.userId) throw new Error('这个地址未返回 Kami 账号数据。')
    return session
  }
  signOut() { return this.request<void>('/v1/session', { method: 'DELETE' }, 8000) }

  get headers() {
    return {
      'X-User-ID': this.profile.account, 'X-Kami-Controller-Origin': new URL(this.profile.server).origin, [timeZoneHeader]: timeZone(), [appHeader]: 'phone',
      ...(this.session.token && { Authorization: 'Bearer ' + this.session.token }),
    } as Record<string, string>
  }

  /** Opens without waiting for the server. The first request starts the Host, the others
   * wait for that, and after a failure the next one tries again. */
  resume(welcomeLocale: string, mainSessionId: string, done: (error?: unknown) => void) {
    this.mainSessionId = mainSessionId
    let start: Promise<void> | undefined
    this.waking = () => start ??= this.connect(welcomeLocale).then(() => { this.waking = undefined; done() },
      error => { start = undefined; done(error); throw error })
  }

  async response(path: string, init?: RequestInit, timeout?: number) {
    await this.waking?.()
    const making = this.newChats.ready(path)
    if (making) await making
    return this.reach(path, init, timeout)
  }
  private async reach(path: string, init?: RequestInit, timeout?: number) {
    const headers = new Headers(init?.headers)
    for (const [name, value] of Object.entries(this.headers)) headers.set(name, value)
    const deadline = timeout && !init?.signal ? new AbortController() : undefined
    const timer = deadline ? setTimeout(() => deadline.abort(), timeout) : undefined
    const response = await fetch(this.profile.server + path, {
      ...init, headers, redirect: 'error', signal: init?.signal ?? deadline?.signal,
    }).finally(() => clearTimeout(timer))
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      if (response.status === 401 && body?.error === 'sign_in_required') this.onSignedOut?.()
      throw new ApiError(response.status, typeof body?.error === 'string' ? body.error : '', typeof body?.detail === 'string' ? body.detail : typeof body?.message === 'string' ? body.message : undefined)
    }
    return response
  }

  /** The live stream, once there is one. While it is away, reads and what may be repeated wait for the server. */
  server?: Connection
  request<T>(path: string, init?: Repeatable, timeout = requestDeadline()): Promise<T> {
    const patience = patienceFor(init)
    if (!this.server || !patience) return this.requestNow(path, init, timeout)
    return whenBack(async signal => {
      const deadline = new AbortController(), leave = () => deadline.abort()
      signal.addEventListener('abort', leave)
      const timer = init?.signal ? undefined : setTimeout(leave, timeout)
      try { return await this.requestNow<T>(path, { ...init, signal: deadline.signal }) }
      finally { clearTimeout(timer); signal.removeEventListener('abort', leave) }
    }, this.server, { ...patience, signal: init?.signal })
  }
  /** Fails at once, for what has a stored copy to show. */
  async requestNow<T>(path: string, init?: RequestInit, timeout = requestDeadline()): Promise<T> {
    const response = await this.response(path, init, timeout)
    if (response.status === 204) return undefined as T
    const answer = await response.json() as T
    if (!init?.method || init.method === 'GET') this.kept.answered(path, answer)
    return answer
  }

  async connect(welcomeLocale: string = 'en') {
    await this.reach('/readyz', undefined, 8000)
    const host = await (await this.reach('/v1/host', undefined, requestDeadline())).json()
    if (typeof host?.status !== 'string') throw new Error('这个地址未返回 Kami 账号数据。')
    const started = await this.reach('/v1/host/start', json('POST', { welcomeLocale }), 320000)
    this.mainSessionId = (await started.json()).mainSessionId
    if (!this.mainSessionId) throw new Error('主会话未能准备完成。')
  }

  async preparePlugins() {
    const result = await this.response('/v1/host/plugins/prepare', { method: 'POST' }, 900000)
    return result.json()
  }
  clientIdentity() { return mobileClientIdentity() }
  clients(signal?: AbortSignal) { return this.request<{clients: ClientDevice[]}>('/v1/clients', { signal }) }
  stopHost() { return this.response('/v1/host/stop', { method: 'POST' }, 320000) }
  sessions(cursor = '') {
    return this.request<{ sessions: SessionRow[]; nextCursor?: string }>('/v1/sessions?limit=30' + (cursor ? '&cursor=' + part(cursor) : ''))
  }
  async latestSession(signal: AbortSignal) {
    type Page = { sessions: SessionRow[]; nextCursor?: string }
    let page = await this.request<Page>('/v1/sessions?latest=true', { signal })
    let latest: SessionRow | undefined
    // Older Hosts ignore latest and return the regular UUID-ordered pages.
    for (;;) {
      for (const row of page.sessions) {
        const created = Date.parse(row.createdAt)
        const previous = latest ? Date.parse(latest.createdAt) : -Infinity
        if (!latest || created > previous || created === previous && row.sessionId < latest.sessionId) latest = row
      }
      if (!page.nextCursor) return latest?.sessionId ?? ''
      page = await this.request<Page>('/v1/sessions?limit=100&cursor=' + part(page.nextCursor), { signal })
    }
  }
  /** The chats that this phone opened and the server still makes. Whatever is asked about one of them waits for it. */
  readonly newChats = new NewChats()
  /** Opens a new chat at once; the server makes it meanwhile. With `topic` the chat belongs to it from the start. `refused` hears why there can be none. */
  newChat(cache: TranscriptCache, topics: TopicsManager, refused: (error: unknown, id: string) => void, topic?: string) {
    return openNewChat(this.newChats, cache, topics, {
      create: (id, topic) => this.request('/v1/sessions', { ...json('POST', { id, topic }), again: true }),
      read: (id, signal) => this.transcript(id, null, signal),
    }, refused, topic)
  }
  rename(id: string, title: string) { return this.request<{title: string}>(session(id) + '/title', json('PUT', {title})) }
  archive(id: string, stopActivity = false) { return this.request(session(id) + (stopActivity ? '?stopActivity=true' : ''), { method: 'DELETE' }) }
  transcript(id: string, before: number | null, signal?: AbortSignal) {
    return this.requestNow<TranscriptPage>(session(id) + '/transcript?limit=20' + (before === null ? '' : '&before=' + before), { signal })
  }
  /** This phone among the clients that are connected. */
  private readonly streamClient = messageId()
  private looksAt = ''
  private toldChat = ''
  private streaming = 0
  private telling?: ReturnType<typeof setTimeout>
  /** Says which chat is on the screen, so that the server sends the pictures of its browsers and no others. */
  lookAt(chat: string) {
    this.looksAt = chat
    clearTimeout(this.telling)
    // From one chat to the next there is a moment without any.
    this.telling = setTimeout(() => this.tellChat(), 50)
  }
  private tellChat() {
    if (!this.streaming || this.looksAt === this.toldChat) return
    const chat = this.toldChat = this.looksAt
    // An older server does not know this and sends them all.
    void this.requestNow('/v1/host/stream/view', json('PUT', { client: this.streamClient, chat })).catch(() => {})
  }
  serverLoad(signal: AbortSignal) { return this.requestNow<ServerLoad>(loadPath, { signal }) }
  async hostStream(cursors: Record<string, number | null>, signal: AbortSignal, onOpen: () => void, onEvent: (type: string, data: unknown) => void, onTraffic?: () => void) {
    const chat = this.toldChat = this.looksAt
    const response = await this.response('/v1/host/stream?cursors=' + part(JSON.stringify(cursors)) + '&client=' + this.streamClient + '&chat=' + part(chat),
      { headers: { Accept: 'text/event-stream', [clientIdentityHeader]: encodeClientIdentity(await mobileClientIdentity()) }, signal })
    if (!response.body) throw new Error('服务器没有返回事件流。')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const parser = createParser({
      onEvent: event => {
        if (event.event) onEvent(event.event, JSON.parse(event.data))
      },
    })
    this.streaming++
    try {
      this.tellChat()
      onOpen()
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        onTraffic?.()
        parser.feed(decoder.decode(value, { stream: true }))
      }
    } finally {
      this.streaming--
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }

  send(id: string, content: string, attachments: LibraryEntry[], messageId: string, fromCard = false, replyTo?: string, signal?: AbortSignal) {
    const path = session(id) + '/messages' + sendQuery(messageId, fromCard, replyTo)
    if (!attachments.length) return this.request<{ messageId: string }>(path, { ...json('POST', { content }), signal })
    const body = new FormData()
    body.append('content', content)
    for (const attachment of attachments) {
      body.append(attachment.kind === 'image' ? 'images' : 'files', new File(attachment.uri), attachment.name)
    }
    return this.request<{ messageId: string }>(path, { method: 'POST', body }, requestDeadline(attachments))
  }
  /** Sets the owner's reaction to one of Kami's messages. An empty one takes it back. */
  react(id: string, messageId: string, emoji: string) {
    return this.request<void>(session(id) + '/messages/' + part(messageId) + '/reaction', json('PUT', { emoji }))
  }
  /** Tells the Host that a message was on the screen. It keeps that only for messages Kami started. */
  outcome(id: string, messageId: string, outcome: Outcome) {
    return this.request<void>(session(id) + '/messages/' + part(messageId) + '/outcome', json('PUT', { outcome }))
  }
  /** Writes how long one message took to the Host's log. */
  logTiming(client: string, timing: Timing) { return this.request<void>('/v1/host/chat-timings', json('POST', { client, ...timing }), 8000) }
  updateQueue(id: string, messageId: string, steer: boolean) {
    return this.request(session(id) + '/queue/' + part(messageId) + (steer ? '/steer' : ''), { method: steer ? 'POST' : 'DELETE' })
  }
  stopTurn(id: string, turn: number) { return this.request(session(id) + '/turns/' + turn + '/cancel', { method: 'POST' }) }
  answer(id: string, callId: string, answers: Answer[]) {
    return this.request(session(id) + '/questions/' + part(callId) + '/answer', json('POST', { answers }))
  }
  waiting() { return this.requestNow<WaitingPage>('/v1/waiting') }
  answerApproval(approval: SavedApproval, allow: boolean, always?: boolean, text?: string) {
    const { path, body } = approvalAnswer(approval, allow, always, text)
    return this.request<unknown>(path, json('POST', body))
  }
  answerDraft(draft: SavedDraft, text?: DraftText, always?: boolean) {
    const { path, body } = draftAnswer(draft, text, always)
    return this.request<unknown>(path, json('POST', body))
  }
  saveDraft(draft: SavedDraft, text: DraftText) {
    const { path, body } = draftSave(draft, text)
    return this.request<unknown>(path, json('PUT', body))
  }
  /** What the cards of posts need. */
  readonly posts: PostCalls = {
    read: id => this.request<SavedPost>(postPath(id)),
    edit: async (id, form) => {
      try { return { post: await this.request<SavedPost>(postPath(id), json('PUT', form)), old: false } }
      catch (error) { if (error instanceof ApiError && error.status === 409) return { post: await this.posts.read(id), old: true }; throw error }
    },
    answer: (id, hash, allow) => this.request<unknown>('/v1/approvals/' + part(id), json('POST', { allow, hash })),
    settle: (id, connection, action) => this.request<unknown>(postPath(id) + '/targets/' + part(connection), json('POST', { action })),
  }
  cancelQuestion(id: string, callId: string) {
    return this.request(session(id) + '/questions/' + part(callId) + '/cancel', { method: 'POST' })
  }
  lastPermission(id: string) { return this.last<SessionPermission>(session(id) + '/permissions') }
  lastModel(id: string) { return this.last<SessionModel>(session(id) + '/model') }
  lastModels() { return this.last<ModelSettings>('/v1/settings/models') }
  sessionPermission(id: string) { return this.request<SessionPermission>(session(id) + '/permissions') }
  selectPermission(id: string, mode: PermissionMode) { return this.request<SessionPermission>(session(id) + '/permissions', json('POST', { mode })) }
  modelSettings() { return this.request<ModelSettings>('/v1/settings/models') }
  proactiveSettings(signal?: AbortSignal) { return this.request<ProactiveStatus>('/v1/settings/proactive', { signal }) }
  saveProactiveSettings(enabled: boolean) { return this.request<ProactiveStatus>('/v1/settings/proactive', json('PUT', { enabled })) }
  sessionModel(id: string) { return this.request<SessionModel>(session(id) + '/model') }
  selectModel(id: string, choice: ModelSelection) { return this.request<SessionModel>(session(id) + '/model', json('PUT', choice)) }
  saveEndpoint(id: string | undefined, endpoint: Omit<ModelEndpoint, 'hasApiKey'> & { apiKey?: string }) {
    return this.request('/v1/settings/models/endpoints' + (id ? '/' + part(id) : ''), json(id ? 'PATCH' : 'POST', endpoint))
  }
  removeEndpoint(id: string) { return this.request('/v1/settings/models/endpoints/' + part(id), { method: 'DELETE' }) }
  setDefaultEndpoint(endpointId: string) { return this.request('/v1/settings/models/default', json('PUT', { endpointId })) }
  providers(page: ProviderPage) { return this.request<ProviderSettings>('/v1/settings/' + page) }
  saveProvider(page: ProviderPage, provider: { provider: string; apiKey?: string; model?: string; activate: boolean }) {
    return this.request<ProviderSettings>('/v1/settings/' + page, json('PUT', provider))
  }
  removeProvider(page: ProviderPage, provider: string) {
    return this.request<ProviderSettings>('/v1/settings/' + page + '?provider=' + part(provider), { method: 'DELETE' })
  }
  hostFiles(path: string, offset = 0, signal?: AbortSignal) {
    return this.request<HostItems>('/v1/host/files?path=' + part(path) + '&offset=' + offset, { signal })
  }
  lastSchedules() { return this.last<{ tasks: Schedule[] }>(schedulePath)?.tasks }
  schedules() { return this.request<{ tasks: Schedule[] }>(schedulePath) }
  createSchedule(input: ScheduleCreate) { return this.request<Schedule>(schedulePath, json('POST', input)) }
  editSchedule(id: string, expectedUpdatedAt: string | null, patch: SchedulePatch) {
    return this.request<Schedule>(scheduleURL(id), json('PATCH', { action: 'update', expectedUpdatedAt, patch }))
  }
  deleteSchedule(id: string, expectedUpdatedAt: string | null) {
    return this.request(scheduleURL(id), json('PATCH', { action: 'delete', expectedUpdatedAt }))
  }
  deleteEndedSchedules() { return this.request<{ deleted: number }>(schedulePath + '/ended', { method: 'DELETE' }) }
  schedule(id: string, signal?: AbortSignal) { return this.request<Schedule>(scheduleURL(id), { signal }) }
  runSchedule(id: string) { return this.request<Schedule>(scheduleURL(id) + '/run', { method: 'POST' }) }
  lastTopics() { return this.last<{ topics: Topic[] }>(topicsPath)?.topics }
  topics() { return this.request<{ topics: Topic[] }>(topicsPath) }

  fileURL(id: string, ref: FileRef, name?: string, fileBase?:string) {
    return this.profile.server + (fileBase ?? session(id)) + (ref.source === 'presented'
      ? '/files/content?path=' + encodeURIComponent(ref.path)
      : '/attachments/' + part(ref.attachmentId) + (name ? '?name=' + part(name) : ''))
  }
}
