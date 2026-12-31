import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KeptChats, keptText, keptTranscript, type ChatDisk } from '../../frontend/src/chat/keptChats.ts'
import { TranscriptCache } from '../../frontend/src/chat/transcriptCache.ts'
import { emptyTranscript, messageText, textMessage } from '../../frontend/src/chat/transcript.ts'

function memory() {
  const files = new Map<string, string>()
  return { files, disk: { read: id => files.get(id) ?? null, write: (id, text) => { files.set(id, text) }, remove: id => { files.delete(id) } } satisfies ChatDisk }
}
const said = (seq: number, text: string) => ({ seq, type: 'user/message', data: { id: 'm' + seq, blocks: [{ id: 'b', type: 'text', text }] } })
const page = (...texts: string[]) => ({ events: texts.map((text, i) => said(i + 1, text)), before: null, throughSeq: texts.length, queue: [], questions: [] })
const tick = (time = 5) => new Promise(resolve => setTimeout(resolve, time))

test('a chat is there again when the app opens without its server', async () => {
  const { files, disk } = memory(), cache = new TranscriptCache(), kept = new KeptChats(disk, 1)
  kept.follow(cache)
  cache.beginLoad('main'); cache.finishLoad('main', page('Good morning') as never)
  await tick()
  assert.deepEqual(new KeptChats(disk).read('main')?.messages.map(messageText), ['Good morning'])
  cache.receive({ sessionId: 'main', type: 'session', data: said(2, 'And the news?') })
  kept.flush()
  assert.deepEqual(new KeptChats(disk).read('main')?.messages.map(messageText), ['Good morning', 'And the news?'])
  cache.delete('main')
  assert.equal(files.size, 0, 'a deleted chat leaves no copy')
})

test('nothing is written after the account was left', async () => {
  const { files, disk } = memory(), cache = new TranscriptCache(), kept = new KeptChats(disk, 1)
  kept.follow(cache)
  cache.beginLoad('main'); cache.finishLoad('main', page('Hello') as never)
  kept.stop(); await tick(); kept.flush()
  assert.equal(files.size, 0)
})

test('a copy holds the end of the chat, and nothing that waits or goes on', () => {
  const messages = Array.from({ length: 50 }, (_, i) => textMessage('m' + i, 'Message ' + i))
  const copy = keptTranscript(keptText({ ...emptyTranscript(), messages, activeTurn: 4, marks: { m1: {}, m49: { reaction: '👍' } } as never,
    questions: [{ callId: 'ask', turn: 4, step: 1, questions: [] }], toolResults: { gone: { status: 'succeeded' } } })!)!
  assert.equal(copy.messages.length, 20); assert.equal(copy.messages.at(-1)?.id, 'm49')
  assert.deepEqual([copy.activeTurn, copy.questions, copy.toolResults, Object.keys(copy.marks!)], [null, [], {}, ['m49']])
})

test('a very long message makes the copy shorter, and a damaged file is no copy', () => {
  const messages = Array.from({ length: 20 }, (_, i) => textMessage('m' + i, 'x'.repeat(90_000)))
  assert.equal(keptTranscript(keptText({ ...emptyTranscript(), messages })!)?.messages.length, 10)
  assert.equal(keptText(emptyTranscript()), undefined)
  for (const text of [null, '', '{', '{"version":2,"messages":[1]}', '{"version":1,"messages":[]}']) assert.equal(keptTranscript(text), undefined)
})
