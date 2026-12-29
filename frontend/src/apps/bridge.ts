import { recordErrorCode } from './records.ts'
import { mediaDocument, type AppMediaConfig } from './documentMedia.ts'
import type { AppEnvironment, AppLook, AppStart } from './environment.ts'
import type { AppShell } from './shell.ts'
import { mediaError, type AppMediaTransport, type MediaProgress } from './media.ts'
export type AppRequest = <T>(path: string, options?: RequestInit) => Promise<T>
export type AppType = 'dashboard' | 'travel' | 'shopping' | 'reading' | 'work' | 'finance' | 'health' | 'game' | 'other'
export type AppRow = {
  id: string
  title: string
  type: AppType
  projectPath: string
  published: boolean
  market?: boolean
  /** The name of an app that comes with Kami, such as money. */
  shipped?: string
  pinned: boolean
  updatedAt: string
  /** The published build, which its files are loaded from. A draft has none. */
  build?: string
  /** The build that an undo would bring back. Left out if there is none. */
  undo?: string
  /** The app's own chat, where it is used and changed. */
  chat?: string
  /** Rises with every save of the app's data. */
  position?: number
  /** The topic the app belongs to, by its slug. */
  topic?: string
  /** The app's own live line. It is text to show, and nothing else. */
  tile?: string
  /** How the app wants to look, for its icon. */
  presentation?: AppLook
}
export const appPath = (id: string) => '/v1/apps/' + encodeURIComponent(id)
const write = (method: string, body: unknown): RequestInit => {
  const raw = JSON.stringify(body)
  return { method, headers: { 'Content-Type': 'application/json' }, body: raw }
}
/** `/linked/travel` for data of another app, `/shared/company` for a shared database. */
function sourcePath(source: unknown) {
  const [kind, name] = Array.isArray(source) ? source : []
  if (kind !== 'linked' && kind !== 'shared' || typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw Error('invalid_source')
  return '/' + kind + '/' + name
}
function queryOf(options: unknown) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries((options ?? {}) as Record<string, unknown>)) if (value !== undefined && value !== null) query.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  const text = query.toString()
  return text && '?' + text
}
/** Methods that the account's cache answers, with its outbox and what it keeps for offline use. */
export const isRecordMethod = (message: unknown) => /^(records|source)\./.test(String((message as { method?: unknown } | null)?.method ?? ''))
export async function handleAppMessage(raw: unknown, id: string, request: AppRequest, readOnly = false, media?: { transport: AppMediaTransport; signal: AbortSignal; progress: (p: MediaProgress) => void }, shell?: AppShell) {
  const m = raw as { channel?: string; id?: string; method?: string; args?: Record<string, unknown> } | null
  if (!m || m.channel !== 'kami-app' || typeof m.id !== 'string' || m.id.length > 64) return
  const reply: { channel: string; id: string; value?: unknown; error?: string; code?: string; reason?: string; field?: string } = {
    channel: 'kami-app-result',
    id: m.id
  }
  try {
    const a = m.args ?? {},
      base = appPath(id)
    // Apps set their line whenever they start, so a preview takes it without keeping it.
    if (readOnly && m.method === 'tile.set') { reply.value = null; return reply }
    if (readOnly && !['records.collections', 'records.get', 'records.list', 'records.status', 'source.read', 'state.read', 'assets.get', 'assets.thumbnail'].includes(m.method ?? ''))
      throw Error('Read-only preview')
    if (shell && (m.method === 'error' || m.method === 'chat.send' || m.method?.startsWith?.('ui.'))) {
      reply.value = await shell.handle(m.method, a)
      return reply
    }
    switch (m.method) {
      case 'assets.get':
      case 'assets.thumbnail':
      case 'assets.retry':
      case 'assets.open':
      case 'assets.download':
      case 'assets.pick': {
        if (!media) throw Error('Media unavailable')
        const key = typeof a.assetId === 'string' ? a.assetId : ''
        switch (m.method) {
          case 'assets.get': reply.value = await media.transport.get(id, key); break
          case 'assets.thumbnail': reply.value = await media.transport.thumbnail(id, key); break
          case 'assets.retry': reply.value = await media.transport.retry(id, key); break
          case 'assets.open': await media.transport.open(id, key); reply.value = null; break
          case 'assets.download': await media.transport.download(id, key); reply.value = null; break
          case 'assets.pick': reply.value = await media.transport.pick(id, String(a.kind ?? 'file'), a.file, media.signal, media.progress); break
        }
        break
      }
      case 'fetch':
        reply.value = await request(base + '/fetch', write('POST', { url: a.url, method: a.method, headers: a.headers, body: a.body, key: a.key }))
        if ((reply.value as { pending?: boolean })?.pending) shell?.waits()
        break
      case 'ask':
        reply.value = await request(base + '/ask', write('POST', { prompt: a.prompt, schema: a.schema }))
        break
      case 'tools.list':
        reply.value = await request(base + '/tools?chat=' + encodeURIComponent(shell?.chat?.id ?? ''))
        break
      case 'tools.call':
        // The page does not say in which chat it is. An approval would be asked in the wrong place.
        reply.value = await request(base + '/tools/call', write('POST', { name: a.name, arguments: a.arguments, chat: shell?.chat?.id }))
        break
      case 'records.collections':
        reply.value = (await request<{ collections: string[] }>(base + '/records/collections')).collections
        break
      case 'records.get':
        reply.value = await request(base + '/records/' + encodeURIComponent(String(a.collection)) + '/' + encodeURIComponent(String(a.id)))
        break
      case 'records.list': {
        const query = new URLSearchParams({ collection: String(a.collection) })
        for (const [key, value] of Object.entries((a.options ?? {}) as Record<string, unknown>)) {
          if (key !== 'collection' && value !== undefined) query.set(key, key === 'where' ? JSON.stringify(value) : String(value))
        }
        reply.value = (await request<{ records: unknown[] }>(base + '/records?' + query)).records
        break
      }
      case 'records.mutate':
        if (!Array.isArray(a.changes)) throw Error('invalid_mutation')
        reply.value = await request(base + '/records', write('POST', { changes: a.changes }))
        break
      case 'records.status':
        reply.value = await request(base + '/records/status')
        break
      case 'source.read':
        reply.value = await request(base + sourcePath(a.source) + '/' + (a.path as string[]).map(part => encodeURIComponent(String(part))).join('/') + queryOf(a.options))
        break
      case 'source.write':
        if (!Array.isArray(a.changes)) throw Error('invalid_mutation')
        reply.value = await request(base + sourcePath(a.source) + '/records', write('POST', { changes: a.changes }))
        break
      case 'source.send':
        reply.value = await request(base + sourcePath(a.source) + '/' + (a.path as string[]).map(part => encodeURIComponent(String(part))).join('/'), write('POST', a.body ?? {}))
        if ((reply.value as { pending?: boolean } | null)?.pending) shell?.waits()
        break
      case 'tile.set':
        await request(base + '/tile', write('PUT', { text: String(a.text ?? '') }))
        reply.value = null
        break
      case 'state.read':
        reply.value = await request(base + '/state')
        break
      default:
        throw Error('Unsupported operation')
    }
  } catch (error) {
    if (typeof m.method === 'string' && m.method.startsWith('assets.') && (!readOnly || ['assets.get', 'assets.thumbnail'].includes(m.method))) {
      if ((error as Error)?.name === 'AbortError') { reply.value = null; return reply }
      reply.code = (error as {code?: string})?.code || (error as Error)?.message || 'request_failed'
      reply.error = media?.transport.translate?.(mediaError(error)) ?? mediaError(error)
      return reply
    }
    reply.code = readOnly ? 'read_only' : recordErrorCode(error)
    // What does not fit is told in words that the page can show.
    const { reason, field } = (error as { details?: { reason?: unknown; field?: unknown } } | null)?.details ?? {}
    if (typeof reason === 'string') { reply.reason = reason; if (typeof field === 'string') reply.field = field }
    reply.error = readOnly ? 'Preview is read-only. Publish before saving.' : reply.reason ?? reply.code
  }
  return reply
}
export function frameDocument(html: string, config?: AppMediaConfig, environment?: AppEnvironment, start?: AppStart) {
  const document = mediaDocument(html, config, environment, start).replace(
    /<script>([\s\S]*?)<\/script>/g,
    (_, script: string) =>
      '<script src="data:text/javascript;charset=utf-8,' + encodeURIComponent(script.replace(/<\\\//g, '</')) + '"></script>'
  )
  return { document, dispose: () => {} }
}

/** An app as `show_app` put it into a chat, or `app` when it was created there. */
export type AppPresentation = { id: string; input?: unknown }
