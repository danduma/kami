import test from 'node:test'
import assert from 'node:assert/strict'
import { OtherAccounts, type AccountCalls, type News } from '../src/accounts/others.ts'

test('other accounts show what waits and tell only what is new', async () => {
  let approvals: object[] = [{ id: 'a1', chat: 'c1', state: 'waiting' }], unread = 0, stopped = false
  const read = <T,>(value: T) => stopped ? Promise.reject(new Error('host_stopped')) : Promise.resolve(value)
  const calls = {
    waiting: () => read({ approvals, questions: [] }),
    chats: () => read({ sessions: [{ sessionId: 'c2', createdAt: '', unread }] }),
    topics: () => read({ topics: [] }),
  } as unknown as AccountCalls
  const news: News[] = [], others = new OtherAccounts(calls, item => news.push(item), 1e6)
  const stop = others.follow(['work'])
  await others.look()
  assert.deepEqual(others.snapshot(), { work: 'waiting' })
  assert.deepEqual(news, [], 'what was there before is no news')

  approvals = []; unread = 2
  await others.look()
  assert.deepEqual(others.snapshot(), { work: 'unread' })
  approvals = [{ id: 'a2', chat: 'c2', state: 'waiting' }]; unread = 3
  await others.look()
  await others.look()
  // One notice for a chat that both asks and has something new, and none twice.
  assert.deepEqual(news, [{ account: 'work', chat: 'c2', kind: 'completed' }, { account: 'work', chat: 'c2', kind: 'approval' }])

  stopped = true
  await others.look()
  assert.deepEqual(others.snapshot(), { work: 'waiting' }, 'a stopped Host changes nothing')
  stop()
  others.follow([])()
  assert.equal(others.snapshot().work, undefined)
})
