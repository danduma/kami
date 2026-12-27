import assert from 'node:assert/strict'
import test from 'node:test'
import { channelCalls, ruleText, type ChannelRule } from '../src/api/connectionCalls.ts'
import { confirmsRule, type SavedApproval } from '../src/chat/cards/approval.ts'

const t = (key: string, values: Record<string, string> = {}) => key.replace(/\{(\w+)\}/g, (_, name: string) => values[name])
const rule: ChannelRule = { id: 'r 1', person: 'Bob', sentence: 'Bob can fully control accounting', decides: true, members: [{ connection: 'c', sender: '2', name: 'Bob Lee' }, { connection: 'd', sender: '9', name: 'Bob Lee' }], accounts: [{ id: 'books', name: 'QuickBooks', account: 'acme' }] }

test('a rule says whom it is about, what it opens and who decides', () => {
  assert.equal(ruleText(rule, t, 'en'), 'Bob Lee · QuickBooks acme · May approve what can’t be undone')
  assert.equal(ruleText({ ...rule, members: [], decides: false }, t, 'en'), 'Starts when Bob writes to Kami · QuickBooks acme · You approve what can’t be undone')
  assert.equal(ruleText({ ...rule, accounts: [], decides: false }, t, 'en'), 'Bob Lee')
})

test('the last day is the same in every time zone', () => {
  assert.match(ruleText({ ...rule, lastDay: '2027-01-03' }, t, 'en'), /Until Jan 3, 2027$/)
})

test('a rule is ended by its id', async () => {
  const sent: unknown[] = []
  await channelCalls(async (path, init) => { sent.push([path, init?.method]); return undefined as never }).endRule(rule.id)
  assert.deepEqual(sent, [['/v1/channels/rules/r%201', 'DELETE']])
})

test('only cards about people are confirmed instead of allowed once', () => {
  const kinds = ['channel.rule', 'channel.person', 'channel.post', 'connection.request']
  assert.deepEqual(kinds.map(kind => confirmsRule({ kind } as SavedApproval)), [true, true, false, false])
})
