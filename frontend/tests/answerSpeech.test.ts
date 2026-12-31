import { afterEach, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { AnswerSpeech, answersOf, sentences, type Answer } from '../src/chat/answerSpeech.ts'

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }))
afterEach(() => mock.timers.reset())
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
const wait = async (ms: number) => { mock.timers.tick(ms); await settle() }
function setup() {
  const said: string[] = [], speech = new AnswerSpeech(async text => { said.push(text) }, () => 'The rest is in the chat.')
  return { said, speech, write: async (text: string, over = false, key = '1/1', before: Answer[] = []) => { speech.update([...before, { key, text, over }]); await settle() } }
}

test('the first sentence is read at once, the others in lumps, and none twice', async () => {
  const { said, write } = setup()
  await write('The train leaves')
  await write('The train leaves at 9. It')
  assert.deepEqual(said, ['The train leaves at 9.'])
  await write('The train leaves at 9. It takes two hours. You')
  await write('The train leaves at 9. It takes two hours. You change once. The price is 3.')
  assert.equal(said.length, 1)
  await wait(1200)
  assert.deepEqual(said.slice(1), ['It takes two hours. You change once.'], 'a number that is still written is no end')
  await write('The train leaves at 9. It takes two hours. You change once. The price is 3.50 euros', true)
  assert.deepEqual(said.slice(2), ['The price is 3.50 euros'])
  await write('The train leaves at 9. It takes two hours. You change once. The price is 3.50 euros', true); await wait(5000)
  assert.equal(said.length, 3)
})

test('several answers of one turn are read one after the other', async () => {
  const { said, write } = setup(), first = { key: '1/1', text: 'I look at the timetable', over: true }
  await write('Found it. The', false, '1/2', [first])
  assert.deepEqual(said, ['I look at the timetable'])
  await wait(1200); assert.equal(said.length, 1, '“Found it.” waits for more')
  await write('Found it. The train leaves at 9.', true, '1/2', [first])
  assert.deepEqual(said.slice(1), ['Found it. The train leaves at 9.'])
})

test('what is in the chat when a call begins is not read, but the rest of an answer is', async () => {
  const { said, speech } = setup(), old = { key: '1/1', text: 'An old answer.', over: true }
  speech.begin([old, { key: '2/1', text: 'Half of a new', over: false }])
  speech.update([old, { key: '2/1', text: 'Half of a new answer.', over: true }]); await settle()
  assert.deepEqual(said, ['answer.'])
  speech.update([{ key: '0/1', text: 'Loaded from an earlier page.', over: true }, old, { key: '2/1', text: 'Half of a new answer.', over: true }]); await wait(5000)
  assert.equal(said.length, 1)
})

test('nobody is interrupted, and a new request ends the reading of the old answer', async () => {
  const { said, speech, write } = setup()
  await write('This is the first sentence. And')
  speech.listen(false)
  await write('This is the first sentence. And this is the second one. More', false); await wait(3000)
  assert.equal(said.length, 1)
  speech.listen(true); await wait(700)
  assert.deepEqual(said.slice(1), ['And this is the second one.'], 'a cough changes nothing')
  speech.listen(false); speech.drop(); speech.listen(true)
  await write('This is the first sentence. And this is the second one. More of it here.', true); await wait(5000)
  assert.equal(said.length, 2)
  await write('Another answer.', true, '2/1'); assert.deepEqual(said.slice(2), ['Another answer.'])
})

test('a request leaves an answer alone that nobody has heard yet', async () => {
  const { said, speech, write } = setup()
  await write('Still'); speech.listen(false); speech.drop(); speech.listen(true); await wait(700)
  await write('Still the first answer.', true)
  assert.deepEqual(said, ['Still the first answer.'])
})

test('a long answer ends after a sentence and says where the rest is', async () => {
  const { said, write } = setup()
  await write('This is one of many sentences. '.repeat(100), true)
  assert.equal(said.length, 1)
  assert.ok(said[0].length < 1540 && said[0].endsWith('sentences. The rest is in the chat.'), said[0].slice(-60))
  await wait(5000); assert.equal(said.length, 1)
})

test('an answer that is written anew stays in the chat', async () => {
  const { said, write } = setup()
  await write('The first attempt is wrong. So'); await write('Something else entirely.', true); await wait(5000)
  assert.deepEqual(said, ['The first attempt is wrong.'])
})

test('sentences end at marks and lines, not in numbers or at the number of a list', () => {
  assert.equal(sentences('It is 3.5 km. Then'), 'It is 3.5 km.')
  assert.equal(sentences('Two things:\n1. Milk'), 'Two things:\n')
  assert.equal(sentences('今天很好。明'), '今天很好。')
})

test('an answer keeps its key from the first word to its place in the chat', () => {
  const draft = { attemptId: 'a', revision: 1, turn: 3, step: 2, startedAfterSeq: 0, nextIndex: 2, texts: { 0: 'Hel' } }
  const message = { id: 'm', role: 'assistant' as const, turn: 3, step: 2, blocks: [{ id: 'b', type: 'text' as const, text: 'Hello' }] }
  const [writing] = answersOf({ messages: [], draft }), done = answersOf({ messages: [message], draft })
  assert.deepEqual(writing, { key: '3/2', text: 'Hel', over: false })
  assert.deepEqual(done, [{ key: '3/2', text: 'Hello', over: true }])
})
