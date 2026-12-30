import test from 'node:test'
import assert from 'node:assert/strict'
import { NoticeReader, answerNotice, type Notice, type NoticePage } from '../src/desktop/notices.ts'

test('the desktop shows what is new, once, also when more comes while it looks', async () => {
  const all: Notice[] = [{ seq: 1, sessionId: 'a', text: 'old' }], asked: string[] = [], told: string[] = []
  let hold: Promise<void> | undefined, away = false
  const reader = new NoticeReader(async (_account, query): Promise<NoticePage> => {
    asked.push(query)
    if (away) throw new Error('host_stopped')
    const after = Number(/after=(\d+)/.exec(query)?.[1] ?? Infinity), page = { notices: all.filter(notice => notice.seq > after), latest: all.at(-1)!.seq, name: 'Luna' }
    await hold
    return page
  }, (account, notice, name) => told.push([account, name, notice.text].join('|')))
  await reader.begin('work')
  await reader.begin('work')
  assert.deepEqual([asked, told], [['?replies=1'], []], 'what was there is no news')
  all.push({ seq: 2, sessionId: 'a', text: 'The train leaves at 9:40.' })
  let go = () => {}
  hold = new Promise(resolve => { go = resolve })
  const looking = reader.look('work')
  all.push({ seq: 3, sessionId: 'b', text: 'Which day?' })
  await reader.look('work')
  go(); await looking
  assert.deepEqual(told, ['work|Luna|The train leaves at 9:40.', 'work|Luna|Which day?'])
  away = true; all.push({ seq: 4, sessionId: 'a', text: 'later' })
  await reader.look('work')
  away = false
  await reader.look('work')
  assert.equal(told.at(-1), 'work|Luna|later')
  assert.equal(told.length, 3)
})

test('an answer on a notification goes to its question, or else into the chat', async () => {
  const sent: unknown[] = []
  let status = 0
  const refuse = () => { if (status) throw Object.assign(new Error('refused'), { status }) }
  const calls = { send: async (...values: unknown[]) => { sent.push(values); if (values[4]) refuse() }, answer: async (...values: unknown[]) => { sent.push(values); refuse() } }
  const to = { account: 'work', chat: 'a' }, question = { callId: 'c', id: 'day' }
  await answerNotice({ ...to, text: 'Monday', chosen: true, question }, calls)
  await answerNotice({ ...to, text: 'next week', question }, calls)
  await answerNotice({ ...to, text: 'ok', about: 'm' }, calls)
  assert.deepEqual(sent.splice(0), [['work', 'a', 'c', [{ id: 'day', selected: ['Monday'] }]], ['work', 'a', 'c', [{ id: 'day', selected: [], custom: 'next week' }]], ['work', 'a', 'ok', false, 'm']])
  status = 409
  await answerNotice({ ...to, text: 'Monday', chosen: true, question }, calls)
  assert.deepEqual(sent.splice(0)[1], ['work', 'a', 'Monday', true], 'it was answered elsewhere')
  status = 503
  await assert.rejects(answerNotice({ ...to, text: 'Monday', question }, calls))
  assert.equal(sent.length, 1, 'nothing is sent twice while the server is away')
})
