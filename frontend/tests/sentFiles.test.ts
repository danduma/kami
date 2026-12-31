import assert from 'node:assert/strict'
import test from 'node:test'
import { keepSent, keepSentIn, withOwnCopies, type SentFile } from '../src/chat/sentFiles.ts'
import { emptyTranscript, groupDisplayBlocks, messageBlocksForDisplay, settleUnsent, textMessage, unsentMessage, type Block, type Message } from '../src/chat/transcript.ts'

const picture = (name: string): SentFile => ({ uri: 'file:///' + name, name, image: true })
const stored = (id: string, name: string): Block => ({ id, type: 'image', attachment: { attachmentId: 'sha256:' + name, name } })
const images = (message: Message) => groupDisplayBlocks(messageBlocksForDisplay(message), {}).flatMap(block => block.type === 'image-row' ? block.images : [])

test('a sent picture is shown from this device, before and after the server has it', () => {
  keepSent('m1', [picture('a.jpg'), { uri: 'file:///r.pdf', name: 'r.pdf', image: false }, picture('b.jpg')])
  const before = unsentMessage('m1', 'Look')
  assert.deepEqual(images(before).map(image => image.own), ['file:///a.jpg', 'file:///b.jpg'])
  const after: Message = { id: 'm1', role: 'user', blocks: [{ id: 's0', type: 'text', text: 'Look' }, stored('s1', 'a.jpg'), stored('s2', 'b.jpg'),
    { id: 's3', type: 'file', name: 'r.pdf', file: { source: 'attachment', attachmentId: 'x' } }] }
  // The same IDs, so that no picture is loaded again.
  assert.deepEqual(images(after).map(({ id, own }) => ({ id, own })), images(before).map(({ id, own }) => ({ id, own })))
  assert.deepEqual(images(after)[0].file, { source: 'attachment', attachmentId: 'sha256:a.jpg' })
  assert.deepEqual(messageBlocksForDisplay(after).flatMap(block => block.type === 'file' ? [block.own] : []), ['file:///r.pdf'])
})

test('nothing is guessed when the server has another number of pictures, or the message came from elsewhere', () => {
  keepSent('m2', [picture('a.jpg'), picture('b.jpg')])
  const one = { id: 'm2', blocks: [stored('s1', 'a.jpg')] }
  assert.equal(withOwnCopies(one), one.blocks)
  const other = { id: 'other', blocks: [stored('s1', 'a.jpg')] }
  assert.equal(withOwnCopies(other), other.blocks)
})

test('an unsent message waits beside a running turn, joins the chat when none runs, and gives way to the server', () => {
  const chat = emptyTranscript(), waiting = unsentMessage('m3', 'Hi', undefined, true)
  assert.equal(settleUnsent(waiting, { ...chat, activeTurn: 1 }), waiting)
  assert.equal(settleUnsent(waiting, chat)?.queued, false)
  const joined = settleUnsent(waiting, chat)!
  assert.equal(settleUnsent(joined, { ...chat, activeTurn: 2 }), joined)
  assert.equal(settleUnsent(waiting, { ...chat, activeTurn: 1, queue: [{ ...waiting, placement: 'queued' }] }), undefined)
  assert.equal(settleUnsent(joined, { ...chat, messages: [textMessage('m3', 'Hi')] }), undefined)
})

test('the list outlives the app and stays short', () => {
  let saved: [string, readonly SentFile[]][] = []
  keepSentIn({ read: () => [['old', [picture('old.jpg')]]], write: messages => { saved = messages } })
  const old: Message = { id: 'old', role: 'user', blocks: [stored('s1', 'old.jpg')] }
  assert.equal(images(old)[0].own, 'file:///old.jpg')
  for (let index = 0; index < 250; index++) keepSent('n' + index, [picture(index + '.jpg')])
  assert.equal(saved.length, 200)
  assert.equal(saved.at(-1)![0], 'n249')
})
