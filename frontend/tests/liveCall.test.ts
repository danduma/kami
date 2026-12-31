import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LiveCall, callProblem, type LiveState, type Peer } from '../src/chat/liveCall.ts'

type News = { seq: number; type: string; role?: string; text?: string; final?: boolean; error?: string }
function setup(answer: (path: string) => unknown = () => ({ id: 'one', sdp: 'v=0 answer' })) {
  const sent: string[] = [], asked: string[] = [], states: LiveState[] = [], heard: string[] = []
  const waiting: ((events: News[]) => void)[] = []
  const peer: Peer & { closed: number } = { offer: 'v=0 offer', closed: 0, accept: async sdp => { heard.push(sdp) }, mute: muted => { heard.push('muted ' + muted) }, close() { this.closed++ } }
  const call = new LiveCall(<T>(path: string, options?: RequestInit) => {
    sent.push((options?.method ?? 'GET') + ' ' + path + (options?.body ? ' ' + String(options.body) : ''))
    if (options?.method === 'POST' && path.endsWith('/calls')) return Promise.resolve().then(() => answer(path)) as Promise<T>
    if (options?.method) return Promise.resolve(undefined as T)
    return new Promise<T>((resolve, reject) => { waiting.push(events => resolve({ events } as T)); options?.signal?.addEventListener('abort', () => reject(new Error('aborted'))) })
  }, state => states.push(state), text => asked.push(text), () => 'The rest is in the chat.', 1)
  const settle = () => new Promise(resolve => setTimeout(resolve, 5))
  return { call, peer, sent, asked, states, heard, settle, news: async (...events: News[]) => { waiting.shift()!(events); await settle() } }
}
const about = { name: 'Ada', language: 'en', last: 'Hi' }

test('a call hands over what is asked for, reads the answer and hangs up once', async () => {
  const { call, peer, sent, asked, states, heard, settle, news } = setup()
  await call.start(about, async () => peer)
  assert.deepEqual(heard, ['v=0 answer'])
  assert.equal(sent[0], 'POST /v1/speech/calls {"sdp":"v=0 offer","name":"Ada","language":"en","last":"Hi"}')
  await news({ seq: 1, type: 'caption', role: 'user', text: 'Buy milk' }, { seq: 2, type: 'request', text: 'Buy milk.' })
  assert.deepEqual(asked, ['Buy milk.'])
  assert.equal(states.at(-1)!.working, true)
  assert.ok(sent.at(-1)!.endsWith('?after=2'))
  await news({ seq: 3, type: 'caption', role: 'assistant', text: 'On it' }, { seq: 4, type: 'caption', role: 'user', text: 'Buy milk.', final: true })
  assert.equal(states.at(-1)!.caption!.text, 'On it')
  call.answers([{ key: '1/1', text: 'Done.', over: true }])
  assert.equal(states.at(-1)!.working, true, 'Kami can say more')
  call.finished('The answer is in the chat.')
  assert.equal(states.at(-1)!.working, false)
  assert.equal(sent.filter(line => line.includes('/speech ')).length, 0, 'not into the last words of the person')
  await new Promise(resolve => setTimeout(resolve, 750))
  assert.ok(sent.includes('POST /v1/speech/calls/one/speech {"text":"Done."}'))
  assert.equal(sent.filter(line => line.includes('/speech ')).length, 1)
  await news({ seq: 5, type: 'request', text: 'And draw it.' })
  call.finished('The answer is in the chat.')
  assert.ok(sent.includes('POST /v1/speech/calls/one/speech {"text":"The answer is in the chat."}'))
  call.mute(true); assert.equal(heard.at(-1), 'muted true')
  call.hangUp(); call.hangUp(); await settle()
  assert.equal(peer.closed, 1)
  assert.equal(sent.filter(line => line.startsWith('DELETE')).length, 1)
  assert.deepEqual([states.at(-1)!.phase, states.at(-1)!.problem, states.at(-1)!.neverUp], ['ended', undefined, false])
})

test('a call that is refused says why, and that it never was up', async () => {
  const { call, peer, states } = setup(() => { throw Object.assign(new Error(''), { code: 'signed_out' }) })
  await call.start(about, async () => peer)
  assert.equal(states.at(-1)!.neverUp, true)
  assert.match(states.at(-1)!.problem!, /sign in again/)
  assert.equal(peer.closed, 1)
})

test('hanging up while the call connects leaves neither the microphone nor the Host waiting', async () => {
  const early = setup()
  let ready!: (peer: Peer) => void
  const starting = early.call.start(about, () => new Promise(resolve => { ready = resolve }))
  early.call.hangUp(); ready(early.peer); await starting
  assert.equal(early.peer.closed, 1)
  assert.deepEqual(early.sent, [])
  const late = setup()
  const connecting = late.call.start(about, async () => { queueMicrotask(() => queueMicrotask(() => late.call.hangUp())); return late.peer })
  await connecting; await late.settle()
  assert.equal(late.peer.closed, 1)
  assert.ok(late.sent.some(line => line === 'DELETE /v1/speech/calls/one'))
})

test('the end of a call on the other side is told once', async () => {
  const { call, peer, states, news } = setup()
  await call.start(about, async () => peer)
  await news({ seq: 1, type: 'ended', error: 'speech_unavailable' })
  assert.equal(states.at(-1)!.problem, callProblem)
  assert.equal(states.filter(state => state.phase === 'ended').length, 1)
})
