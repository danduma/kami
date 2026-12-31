import test from 'node:test'
import assert from 'node:assert/strict'
import { patiently, settingsNow, soundOf, transcriber, windowRecordings } from '../src/chat/recording.ts'
import { DictationStream, speechProblem, voiceSetup, wav, type SpeechSettings } from '../src/chat/voiceStream.ts'

const settings = (more = {}) => ({ source: 'auto', localUrl: '', hasApiKey: false, chatgpt: true, models: [], ...more }) as SpeechSettings
function line(connecting = false) {
  const listeners = new Set<() => void>()
  return { connecting, subscribe(_: '@connection', listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    change(connecting: boolean) { this.connecting = connecting; [...listeners].forEach(listener => listener()) } }
}
const heard = (text: string) => new Response(JSON.stringify({ text, final: true }) + '\n')
const rest = (time: number) => new Promise(resolve => setTimeout(resolve, time))

test('a recording begins without the server, with what this device last knew', async () => {
  let kept: SpeechSettings | undefined
  const memory = { read: () => kept, write: (value: SpeechSettings) => { kept = value } }, never = () => new Promise<SpeechSettings>(() => {}), wait = { known: 20, unknown: 40 }
  assert.equal(await settingsNow(never, memory, line(), wait), undefined, 'also when nothing is known')
  assert.equal(await settingsNow(() => Promise.reject(new TypeError('offline')), memory, line(), wait), undefined)
  const now = settings()
  assert.equal(await settingsNow(async () => now, memory, line(), wait), now)
  assert.equal(await settingsNow(never, memory, line(true), wait), now)
  assert.equal(await settingsNow(never, memory, line(), wait), now)
  const changed = settings({ source: 'local' })
  assert.equal(await settingsNow(async () => changed, memory, line(), wait), changed, 'a change on another device counts at once')
})

test('what was said waits for a server that is away, and goes on by itself', async () => {
  const connection = line(true), waits: boolean[] = [], words: string[] = [], life = new AbortController()
  let sent = 0
  const stream = new DictationStream(transcriber({ source: 'chatgpt', recogniser: 'none', ask: async () => settings(), life: life.signal, connection, pause: 4, onWaiting: waiting => waits.push(waiting),
    post: async () => { sent++; if (connection.connecting) throw new TypeError('offline'); return heard('Buy milk.') } }), text => words.push(text))
  stream.push(new ArrayBuffer(1))
  const done = stream.stop()
  await rest(250)
  assert.ok(sent >= 2, 'it tries now and then, should the connection only look lost')
  assert.equal(stream.left.length, 1)
  connection.change(false); await done
  assert.deepEqual(words, ['Buy milk.']); assert.equal(waits.at(0), true); assert.equal(waits.at(-1), false); assert.equal(stream.left.length, 0)
})

test('a recording from before the settings were known asks where it goes', async () => {
  const connection = line(), asked: string[] = []
  let tries = 0
  const send = transcriber({ recogniser: 'poor', ask: async () => { if (++tries < 3) throw new TypeError('offline'); return settings() }, life: new AbortController().signal, connection, pause: 1, onWaiting: () => {},
    post: async source => { asked.push(source); return heard('Yes') } })
  await send(new ArrayBuffer(1), () => {}); await send(new ArrayBuffer(1), () => {})
  assert.deepEqual(asked, ['chatgpt', 'chatgpt']); assert.equal(tries, 3)
  const nowhere = transcriber({ recogniser: 'poor', ask: async () => settings({ chatgpt: false }), life: new AbortController().signal, connection, pause: 1, onWaiting: () => {}, post: async () => heard('') })
  await assert.rejects(nowhere(new ArrayBuffer(1), () => {}), error => speechProblem(error) === voiceSetup)
})

test('a failure keeps the recording, and it can be sent again', async () => {
  let fails = true
  const words: string[] = [], got: number[] = []
  const stream = new DictationStream(async (chunk, emit) => { got.push(chunk.byteLength); if (fails && chunk.byteLength === 2) throw new Error('limit'); emit({ text: 'word' + chunk.byteLength, final: true }) }, text => words.push(text))
  for (const size of [1, 2, 3]) stream.push(new ArrayBuffer(size))
  await assert.rejects(stream.stop(), /limit/)
  assert.deepEqual(stream.left.map(chunk => chunk.byteLength), [2, 3])
  fails = false; await stream.again()
  assert.deepEqual(got, [1, 2, 2, 3]); assert.equal(words.at(-1), 'word1 word2 word3')
})

test('a server that is there gets a few tries, a refusal only one, and a cancelled recording none', async () => {
  const tried = async (error: Error, life = new AbortController()) => {
    let tries = 0
    await assert.rejects(patiently(async () => { tries++; throw error }, { life: life.signal, connection: line(), pause: 1, onWaiting: () => {} }))
    return tries
  }
  assert.equal(await tried(new Error('no_answer')), 4)
  assert.equal(await tried(new Error('network')), 4)
  assert.equal(await tried(Object.assign(new Error('x'), { status: 503 })), 4)
  assert.equal(await tried(new Error('signed_out')), 1)
  assert.equal(await tried(Object.assign(new Error('x'), { status: 401 })), 1)
  const over = new AbortController(); over.abort()
  assert.equal(await tried(new Error('no_answer'), over), 0)
})

test('a kept recording still has its sound', () => {
  const kept = windowRecordings(), chunks = [wav(new Float32Array([0, .5, -.5]), 16000)]
  kept.write('a', { chunks, send: true })
  soundOf(kept.read('a')!, (samples, rate) => { assert.equal(rate, 16000); assert.deepEqual([...samples].map(value => Math.round(value * 10) / 10), [0, .5, -.5]) })
  kept.remove('a'); assert.equal(kept.read('a'), undefined)
})
