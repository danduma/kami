import test from 'node:test'
import assert from 'node:assert/strict'
import { feedbackApi, verdictLabel, verdicts } from '../src/chat/feedback.ts'

test('feedback names the message, finds what was said before and can be taken back', async () => {
  const sent: { path: string; body?: unknown }[] = []
  const rows = [{ sessionId: 'a/b', messageId: 'm1', verdict: 'poor', at: '' }, { sessionId: 'a/b', messageId: 'm2', verdict: 'stop', at: '' }]
  const api = feedbackApi(async <T>(path: string, init?: RequestInit) => {
    sent.push({ path, body: init?.body && JSON.parse(String(init.body)) })
    return { feedback: [...rows] } as T
  })
  assert.deepEqual((await api.list()).map(row => row.messageId), ['m2', 'm1'])
  assert.equal((await api.find('a/b', 'm1'))?.verdict, 'poor')
  assert.equal(await api.find('other', 'm1'), undefined)
  sent.length = 0
  await api.save('a/b', 'm1', 'stop', ' That was me. ')
  await api.takeBack('a/b', 'm1')
  const path = '/v1/sessions/a%2Fb/messages/m1/feedback'
  assert.deepEqual(sent, [{ path, body: { verdict: 'stop', note: 'That was me.' } }, { path, body: { verdict: '' } }])
  assert.deepEqual(verdicts.map(item => verdictLabel(item.verdict)), ['Stop messages like this', 'Not useful', 'More like this'])
})
