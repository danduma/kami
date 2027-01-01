import { appHeader, timeZone, timeZoneHeader } from './timeZone.ts'
import { documentContent } from '../documents/documents.ts'
import type { Schedule, SchedulePatch } from '../tasks/schedules.ts'
import { topicsPath, type Topic } from '../topics/topic.ts'
import { platform } from '../platform.ts'
import type { ReasoningEffort } from '../settings/effort'
import type { ModelProtocol } from "../settings/modelProtocol"
import type { PermissionMode, SessionPermission } from '../chat/permissions'
import { messageRequest } from '../chat/attachments.ts'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import type { Answer, FileRef, PendingQuestion, QueueItem } from '../chat/transcript'
import { smallPicture, type PictureSide } from '../chat/pictures.ts'
import { approvalAnswer, type SavedApproval } from '../chat/cards/approval.ts'
import type { WaitingPage } from '../agents/waiting.ts'
import { draftAnswer, draftSave, type DraftText, type SavedDraft } from '../chat/cards/draft.ts'
import { postPath, type PostCalls, type SavedPost } from '../chat/cards/post.ts'
import { whenBack, type Connection } from '../chat/whenBack.ts'
import { patienceFor, type Repeatable } from './repeatable.ts'
import { NewChats, openNewChat } from '../chat/newChats.ts'
import type { TranscriptCache } from '../chat/transcriptCache.ts'
import type { TopicsManager } from '../topics/TopicsManager.ts'
import { sendQuery, type ChatMarks } from '../chat/marks.ts'
import type { Outcome } from '../chat/opened'
import type { Timing } from '../chat/timing'
import type { ProactiveStatus } from '../settings/proactiveState'

export type SessionRow = {
  isMain?: boolean
  sessionId: string
  createdAt: string
  title?: string
  cwd?: string
  /** The slug of the topic that the chat belongs to. */
  topic?: string
  /** Whether it is the lasting chat of that topic. */
  topicChat?: boolean
  /** The app whose own chat this is. */
  app?: string
  /** Messages of Kami that no device has reported as read. */
  unread?: number
  lastMessageAt?: string
}

export type SessionEvent = {
  seq: number
  time?: number
  type: string
  data: unknown
}

export type TranscriptPage = {
  events: SessionEvent[]
  before: number | null
  throughSeq: number | null
  queue: QueueItem[]
  questions: PendingQuestion[] | null
  drafts?: SavedDraft[]
  posts?: SavedPost[]
  marks?: ChatMarks
  baseline?: { revision: number; activeAttempt?: unknown }
  permission?: SessionPermission
}

export class APIError extends Error {
  status: number
  details?: unknown

  constructor(status: number, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.details = details
  }
}

export function settingsApplyFailed(error: unknown) {
  return error instanceof APIError && error.message === 'settings_saved_host_apply_failed'
}

let signedOut: (userId?: string) => void = () => {}
/** Reports that the server no longer accepts this device's session, and of which account if the request named one. */
export function onSignedOut(listener: (userId?: string) => void) {
  signedOut = listener
  return () => { signedOut = () => {} }
}

async function requireSuccess(response: Response, userId?: string) {
  if (response.ok) return response
  const failure = await response.json().catch(() => null)
  if (response.status === 401 && failure?.error === 'sign_in_required') signedOut(userId)
  throw new APIError(response.status, typeof failure?.error === 'string' ? failure.error : '', failure)
}

function controllerHeaders(input?: HeadersInit, userId?: string) {
  const headers = new Headers(input)
  if (userId) headers.set('X-User-ID', userId)
  if (platform.origin()) headers.set('X-Kami-Controller-Origin', platform.origin())
  headers.set(timeZoneHeader, timeZone())
  headers.set(appHeader, platform.desktop ? 'computer' : 'browser')
  return headers
}

let followed: { userId: string; connection: Connection } | undefined
/** The pages of this account wait for the server while its stream is away. */
export function followServer(userId: string, connection: Connection) {
  const own = followed = { userId, connection }
  return () => { if (followed === own) followed = undefined }
}

export function request<T>(path: string, options?: Repeatable, userId?: string): Promise<T> {
  const patience = patienceFor(options)
  if (!followed || followed.userId !== userId || !patience) return requestNow<T>(path, options, userId)
  return whenBack(signal => requestNow<T>(path, { ...options, signal }, userId), followed.connection, { ...patience, signal: options?.signal })
}
/** Fails at once, for what has a stored copy to show. */
export async function requestNow<T>(path: string, options?: RequestInit, userId?: string): Promise<T> {
  const making = newChats.ready(path)
  if (making) await making
  const headers = controllerHeaders(options?.headers, userId)
  const response = await requireSuccess(await fetch(path, { ...options, headers }), userId)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export type ModelSelection = { endpointId: string; modelId: string; reasoningEffort?: ReasoningEffort }
export type ModelEndpoint = { authType?: 'api-key' | 'oauth'; provider?: string; connectionStatus?: 'not_connected' | 'connected' | 'permission_required' | 'reauthorization_required'; accountLabel?: string; planUsageNoticeAcknowledged?: boolean; protocol?: ModelProtocol; name: string; baseUrl: string; hasApiKey: boolean; models: string[]; reasoningEffort?: ReasoningEffort }
export type ModelSettings = { defaultReasoningEffort?: ReasoningEffort; defaultEndpointId: string; endpoints: Record<string, ModelEndpoint> }
export type SessionModel = { selection: ModelSelection | null; status: 'ready' | 'unconfigured' | 'unavailable' }

function write(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

const schedulePath = (id: string) => '/v1/host/schedules/' + encodeURIComponent(id)

/** `seen` is the version on screen; the server refuses to change a newer one. */
export function editSchedule(userId: string, seen: Schedule, patch: SchedulePatch) {
  return request<Schedule>(schedulePath(seen.record.id), write('PATCH', { action: 'update', expectedUpdatedAt: seen.updatedAt ?? null, patch }), userId)
}
export function deleteSchedule(userId: string, seen: Schedule) {
  return request<unknown>(schedulePath(seen.record.id), write('PATCH', { action: 'delete', expectedUpdatedAt: seen.updatedAt ?? null }), userId)
}
export function readSchedule(userId: string, id: string, signal?: AbortSignal) {
  return request<Schedule>(schedulePath(id), { signal }, userId)
}
export function runSchedule(userId: string, id: string) {
  return request<Schedule>(schedulePath(id) + '/run', { method: 'POST' }, userId)
}

export function getTopics(userId: string, signal?: AbortSignal) {
  return request<{ topics: Topic[] }>(topicsPath, { signal }, userId)
}

export function getProactiveSettings(userId: string, signal?: AbortSignal) {
  return request<ProactiveStatus>('/v1/settings/proactive', { signal }, userId)
}

export function saveProactiveSettings(userId: string, enabled: boolean) {
  return request<ProactiveStatus>('/v1/settings/proactive', write('PUT', { enabled }), userId)
}

/** `appAccess` opens published app files, whose sandboxed frames cannot use the session. */
export type SignIn = { userId: string; appAccess: string }

export function registerAccount(userId: string, password: string) {
  return request<SignIn>('/v1/accounts', write('POST', { userId, password }))
}
export function signIn(userId: string, password: string) {
  return request<SignIn>('/v1/session', write('POST', { userId, password }))
}
/** Ends the session of one account. This device stays signed in to the others. */
export function signOut(userId: string) {
  return request<void>('/v1/session', { method: 'DELETE' }, userId)
}

/** A code that signs in one more client within a few minutes. */
export type Pairing = { code: string; expiresAt: string }
export function createPairing(userId: string) {
  return request<Pairing>('/v1/pairings', write('POST', {}), userId)
}

const modelSettingsPath = '/v1/settings/models'

export function getModelSettings(userId: string, signal?: AbortSignal) {
  return request<ModelSettings>(modelSettingsPath, { signal }, userId)
}

export type ProviderPage = 'web-search' | 'image-generation'
export type Provider = { id: string; name: string; defaultModel?: string; keyOptional?: boolean }
export type ProviderSettings = {
  provider: string
  defaultProvider: string
  providers: Provider[]
  entries: Record<string, { hasApiKey: boolean; model?: string }>
}

export function getProviderSettings(userId: string, page: ProviderPage, signal?: AbortSignal) {
  return request<ProviderSettings>('/v1/settings/' + page, { signal }, userId)
}

export function saveProviderSettings(userId: string, page: ProviderPage, settings: { provider: string; model?: string; apiKey?: string; activate?: boolean }) {
  return request<ProviderSettings>('/v1/settings/' + page, write('PUT', settings), userId)
}

export function removeProviderKey(userId: string, page: ProviderPage, provider: string) {
  return request<ProviderSettings>('/v1/settings/' + page + '?' + new URLSearchParams({ provider }), { method: 'DELETE' }, userId)
}

export function saveEndpoint(userId: string, endpointId: string | undefined, endpoint: Omit<ModelEndpoint, 'hasApiKey'> & { apiKey?: string }) {
  const path = modelSettingsPath + '/endpoints' + (endpointId ? '/' + encodeURIComponent(endpointId) : '')
  return request<{ endpointId: string; status: string }>(path, write(endpointId ? 'PATCH' : 'POST', endpoint), userId)
}

export function deleteEndpoint(userId: string, endpointId: string) {
  return request(modelSettingsPath + '/endpoints/' + encodeURIComponent(endpointId), { method: 'DELETE' }, userId)
}

export function saveDefaultEndpoint(userId: string, endpointId: string) {
  return request(modelSettingsPath + '/default', write('PUT', { endpointId }), userId)
}

export function getSessionModel(userId: string, id: string, signal?: AbortSignal) {
  return request<SessionModel>(sessionPath(id) + '/model', { signal }, userId)
}

export function saveSessionModel(userId: string, id: string, model: ModelSelection) {
  return request<SessionModel>(sessionPath(id) + '/model', write('PUT', model), userId)
}

export function getHostStatus(userId: string) {
  return request<{ status: string }>('/v1/host', undefined, userId)
}

export function accountStartError(error: unknown) {
  return error instanceof APIError && error.message === 'legacy_account_settings'
    ? 'This account uses an older settings format and cannot be opened by this version. Its data has been preserved.'
    : 'Could not start your Host. Try again.'
}

export function openAccount(userId: string, welcomeLocale: string = 'en') {
  return request<{ mainSessionId: string }>('/v1/host/start', write('POST', { welcomeLocale }), userId)
}

export function stopHost(userId: string) {
  return request<void>('/v1/host/stop', { method: 'POST' }, userId)
}

export type HostFile = { name: string; path: string; isDir: boolean; size: number }
export type HostFilesPage = {
  rootPath: string
  path: string
  files: HostFile[]
  nextOffset?: number
}

export async function listHostFiles(userId: string, path: string, offset: number, signal: AbortSignal) {
  const query = new URLSearchParams({ path, offset: String(offset) })
  const response = await requireSuccess(await fetch('/v1/host/files?' + query, {
    headers: { 'X-User-ID': userId }, cache: 'no-store', signal,
  }), userId)
  const page: HostFilesPage = await response.json()
  return {
    ...page,
    storage: response.headers.get('X-Harness-Storage'),
    storageSource: response.headers.get('X-Harness-Storage-Source'),
  }
}

function sessionPath(id: string) {
  return '/v1/sessions/' + encodeURIComponent(id)
}

/** The chats that this page opened and the server still makes. Whatever is asked about one of them waits for it. */
export const newChats = new NewChats()
/** Opens a new chat at once; the server makes it meanwhile. With `topic` the chat belongs to it from the start. `refused` hears why there can be none. */
export function newChat(userId: string, cache: TranscriptCache, topics: TopicsManager, refused: (error: unknown, id: string) => void, topic?: string) {
  return openNewChat(newChats, cache, topics, {
    create: (id, topic) => request('/v1/sessions', { ...write('POST', { id, topic }), again: true }, userId),
    read: (id, signal) => readTranscript(userId, id, null, signal),
  }, refused, topic)
}

export function archiveSession(userId: string, id: string, stopActivity = false) {
  return request<void>(sessionPath(id) + (stopActivity ? '?stopActivity=true' : ''), { method: 'DELETE' }, userId)
}

export function sendMessage(userId: string, id: string, content: string, files: File[], messageId: string, fromCard = false, replyTo?: string, signal?: AbortSignal) {
  return request<{ messageId: string }>(sessionPath(id) + '/messages' + sendQuery(messageId, fromCard, replyTo), { ...messageRequest(content, files), signal }, userId)
}

/** Sets the owner's reaction to one of Kami's messages. An empty one takes it back. */
export function saveReaction(userId: string, id: string, messageId: string, emoji: string) {
  return request<void>(sessionPath(id) + '/messages/' + encodeURIComponent(messageId) + '/reaction', write('PUT', { emoji }), userId)
}

/** Tells the Host that a message was on the screen or was dismissed. It keeps that only for messages Kami started. */
export function saveOutcome(userId: string, id: string, messageId: string, outcome: Outcome) {
  return request<void>(sessionPath(id) + '/messages/' + encodeURIComponent(messageId) + '/outcome', write('PUT', { outcome }), userId)
}

/** Writes how long one message took to the Host's log. The answer does not depend on it. */
export function logChatTiming(userId: string, timing: Timing) {
  return request<void>('/v1/host/chat-timings', { ...write('POST', { client: platform.desktop ? 'desktop' : 'web', ...timing }), keepalive: !platform.desktop }, userId)
}

export function readTranscript(userId: string, id: string, before: number | null, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: '20' })
  if (before !== null) query.set('before', String(before))
  return request<TranscriptPage>(sessionPath(id) + '/transcript?' + query, { signal }, userId)
}

export function updateQueue(userId: string, id: string, messageId: string, action: 'steer' | 'delete') {
  const path = sessionPath(id) + '/queue/' + encodeURIComponent(messageId)
  return request<void>(action === 'steer' ? path + '/steer' : path, { method: action === 'steer' ? 'POST' : 'DELETE' }, userId)
}

export function getSessionPermission(userId: string, id: string, signal?: AbortSignal) {
  return request<SessionPermission>(sessionPath(id) + '/permissions', { signal }, userId)
}

export function saveSessionPermission(userId: string, id: string, mode: PermissionMode) {
  return request<SessionPermission>(sessionPath(id) + '/permissions', write('POST', { mode }), userId)
}

export function answerQuestion(userId: string, id: string, callId: string, answers: Answer[]) {
  return request<void>(sessionPath(id) + '/questions/' + encodeURIComponent(callId) + '/answer', write('POST', { answers }), userId)
}

export function readWaiting(userId: string) {
  return request<WaitingPage>('/v1/waiting', undefined, userId)
}

export function answerApproval(userId: string, approval: SavedApproval, allow: boolean, always?: boolean, text?: string) {
  const { path, body } = approvalAnswer(approval, allow, always, text)
  return request<unknown>(path, write('POST', body), userId)
}

export function answerDraft(userId: string, draft: SavedDraft, text?: DraftText, always?: boolean) {
  const { path, body } = draftAnswer(draft, text, always)
  return request<unknown>(path, write('POST', body), userId)
}

export function saveDraft(userId: string, draft: SavedDraft, text: DraftText) {
  const { path, body } = draftSave(draft, text)
  return request<unknown>(path, write('PUT', body), userId)
}

/** What the cards of posts need, for one account. */
export function postCalls(userId: string): PostCalls {
  const read = (id: string) => request<SavedPost>(postPath(id), undefined, userId)
  return {
    read,
    edit: async (id, form) => {
      try { return { post: await request<SavedPost>(postPath(id), write('PUT', form), userId), old: false } }
      catch (error) { if (error instanceof APIError && error.status === 409) return { post: await read(id), old: true }; throw error }
    },
    answer: (id, hash, allow) => request<unknown>('/v1/approvals/' + encodeURIComponent(id), write('POST', { allow, hash }), userId),
    settle: (id, connection, action) => request<unknown>(postPath(id) + '/targets/' + encodeURIComponent(connection), write('POST', { action }), userId),
  }
}

export async function fetchPicture(userId: string, path: string, signal: AbortSignal) {
  return (await requireSuccess(await fetch(path, { headers: controllerHeaders(undefined, userId), signal }), userId)).blob()
}

export function stopTurn(userId: string, id: string, turn: number) {
  return request(sessionPath(id) + '/turns/' + turn + '/cancel', { method: 'POST' }, userId)
}

export async function fetchChatFile(userId: string, id: string, file: FileRef, name?: string, signal?: AbortSignal, fileBase?: string, side?: PictureSide) {
  const path = file.source === 'presented'
    ? '/files/content?path=' + encodeURIComponent(file.path)
    : '/attachments/' + encodeURIComponent(file.attachmentId) + (name ? '?' + new URLSearchParams({ name }) : '')
  const url = (fileBase ?? sessionPath(id)) + path
  const response = await requireSuccess(await fetch(side ? smallPicture(url, side) : url, {
    headers: { 'X-User-ID': userId }, signal,
  }), userId)
  return response.blob()
}

export async function fetchThemePicture(userId: string, path: string) {
  return (await requireSuccess(await fetch(path, { headers: { 'X-User-ID': userId } }), userId)).blob()
}

export async function fetchDocument(userId: string, id: string, signal?: AbortSignal, side?: PictureSide) {
  return (await requireSuccess(await fetch(side ? smallPicture(documentContent(id), side) : documentContent(id), { headers: { 'X-User-ID': userId }, signal }), userId)).blob()
}

/** This window among those that are connected. A page without HTTPS cannot make a name, and gets the pictures of every browser. */
const streamClient = globalThis.crypto?.randomUUID?.()
let looksAt = '', toldChat = '', streaming = false, telling: ReturnType<typeof setTimeout> | undefined
/** Says which chat is on the screen, so that the server sends the pictures of its browsers and no others. */
export function lookAt(userId: string, chat: string) {
  looksAt = chat
  clearTimeout(telling)
  // From one chat to the next there is a moment without any.
  if (streaming) telling = setTimeout(() => tellChat(userId), 50)
}
function tellChat(userId: string) {
  if (!streamClient || !streaming || looksAt === toldChat) return
  const chat = toldChat = looksAt
  // An older server does not know this and sends them all.
  void requestNow('/v1/host/stream/view', write('PUT', { client: streamClient, chat }), userId).catch(() => {})
}

export async function readHostStream(
  userId: string,
  cursors: Record<string, number | null>,
  signal: AbortSignal,
  onOpen: () => void,
  onEvent: (event: string, data: unknown) => void,
  onTraffic?: () => void,
) {
  const query = new URLSearchParams({ cursors: JSON.stringify(cursors), ...(streamClient && { client: streamClient, chat: looksAt }) })
  toldChat = looksAt
  const response = await fetch('/v1/host/stream?' + query, {
    headers: controllerHeaders({ Accept: 'text/event-stream', ...platform.streamHeaders() }, userId),
    signal,
  })
  await requireSuccess(response, userId)
  if (!response.body) throw new Error('The event stream has no body')
  const reader = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream({ onComment: onTraffic }))
    .getReader()
  try {
    streaming = true
    tellChat(userId)
    onOpen()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      onTraffic?.()
      if (!value.event) continue
      onEvent(value.event, JSON.parse(value.data))
    }
  } finally {
    if (!signal.aborted) streaming = false
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function renameSession(userId: string, id: string, title: string) {
  return request<{ title: string }>(`/v1/sessions/${encodeURIComponent(id)}/title`, write('PUT', { title }), userId)
}

// Streaming URL for native media elements, which send the cookies themselves. The account picks one of them.
export function chatVideoURL(userId: string, id: string, path: string, fileBase?: string) {
  return (fileBase ?? sessionPath(id)) + '/files/content?' + new URLSearchParams({ path, inline: '1', account: userId })
}
