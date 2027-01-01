import assert from 'node:assert/strict'
import { test } from 'node:test'
import { followServer, newChat, newChats, request } from '../src/api/controller.ts'
import { TranscriptCache } from '../src/chat/transcriptCache.ts'
import { TopicsManager } from '../src/topics/TopicsManager.ts'

const settle = () => new Promise(resolve => setTimeout(resolve, 5))
const page = { events: [], before: null, throughSeq: 4, queue: [], questions: [], permission: { mode: 'workspace-write', approval: 'never' } }

/** A server that answers only when the test says so. */
async function slowServer(run: (server: { sent: string[]; answer: (start: string, body: unknown, status?: number) => Promise<void>; fail: (start: string) => Promise<void> }, cache: TranscriptCache, topics: TopicsManager) => Promise<void>) {
  const real = globalThis.fetch, sent: string[] = [], open: { key: string; done: (r: Response) => void; failed: (e: Error) => void }[] = []
  globalThis.fetch = ((path: string, options?: RequestInit) => new Promise<Response>((done, failed) => {
    const key = (options?.method ?? 'GET') + ' ' + path
    sent.push(key + (typeof options?.body === 'string' ? ' ' + options.body : '')); open.push({ key, done, failed })
  })) as typeof fetch
  const take = (start: string) => { const at = open.findIndex(item => item.key.startsWith(start)); assert.ok(at >= 0, 'asked: ' + start + '\n' + sent.join('\n')); return open.splice(at, 1)[0] }
  const cache = new TranscriptCache(), stop = followServer('dan', cache), topics = new TopicsManager((path, options) => request(path, options, 'dan'))
  cache.connection(false)
  try {
    await run({ sent, answer: async (start, body, status = 200) => { await settle(); take(start).done(Response.json(body, { status })); await settle() }, fail: async start => { await settle(); take(start).failed(TypeError('Network request failed')); await settle() } }, cache, topics)
  } finally { globalThis.fetch = real; stop() }
}
const never = (error: unknown) => { throw error }

test('a new chat is there at once, and what is written in it waits for the server', () => slowServer(async (server, cache, topics) => {
  const id = newChat('dan', cache, topics, never, 'travel')
  assert.deepEqual(topics.inside('travel').map(row => row.sessionId), [id])
  assert.ok(cache.get(id), 'it can be shown without an answer')
  assert.deepEqual(cache.cursors(), {}, 'the stream does not ask for a chat that the server does not know')
  const message = request<{ messageId: string }>('/v1/sessions/' + id + '/messages?id=1', { method: 'POST', body: '{}' }, 'dan')
  await settle()
  assert.deepEqual(server.sent, ['POST /v1/sessions ' + JSON.stringify({ id, topic: 'travel' })])
  // Leaving the chat and coming back meanwhile changes nothing.
  cache.cancelLoad(id)
  cache.receive({ sessionId: id, type: 'session', data: { seq: 5, type: 'user/message', data: { id: '1', blocks: [{ id: '1/0', type: 'text', text: 'Hello' }] } } })
  await server.answer('POST /v1/sessions', { sessionId: id }, 201)
  await server.answer('POST /v1/sessions/' + id + '/messages', { messageId: '1' })
  assert.equal((await message).messageId, '1')
  await server.answer('GET /v1/sessions/' + id + '/transcript', page)
  assert.equal(cache.get(id)?.transcript.permission?.mode, 'workspace-write')
  assert.deepEqual(cache.get(id)?.transcript.messages.map(item => item.id), ['1'], 'what came before the page is kept')
  assert.equal(newChats.has(id), false)
}))

test('a list that was read before the server had the chat does not take it away', () => slowServer(async (server, cache, topics) => {
  const stop = topics.start(cache), id = newChat('dan', cache, topics, never)
  for (let round = 0; round < 2; round++) {
    await server.answer('GET /v1/topics', { topics: [] }); await server.answer('GET /v1/sessions', { sessions: [] })
    assert.deepEqual(topics.side().map(row => row.sessionId), [id])
    if (!round) topics.refresh()
    await settle()
  }
  stop()
}))

test('a lost answer makes no second chat, and a refusal takes the chat away again', () => slowServer(async (server, cache, topics) => {
  let told = ''
  const id = newChat('dan', cache, topics, (_, refused) => { told = refused })
  await server.fail('POST /v1/sessions')
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.equal(server.sent.length, 2)
  assert.equal(server.sent[0], server.sent[1], 'asked again for the same chat')
  await server.answer('POST /v1/sessions', { error: 'model_default_required' }, 409)
  assert.equal(told, id)
  assert.deepEqual([topics.side().length, cache.get(id), newChats.has(id)], [0, undefined, false])
}))
