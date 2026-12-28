import assert from 'node:assert/strict'
import test from 'node:test'
import { languages } from '../src/i18n/languages.cjs'
import { askedIn, canSwitch, changesKami, factsOf, findingsOf, isOver, SelfStore, selfCalls, timeLeft, type Self, type SelfChange } from '../src/self/changes.ts'
import { selfText } from '../src/self/words.ts'

const change = (more: Partial<SelfChange> = {}): SelfChange => ({ id: 'one', title: 'Bigger map', state: 'looking', created: '', updated: '', ...more })
const self = (...changes: SelfChange[]): Self => ({ available: true, changes })

test('a chat shows only what was asked for in it, until the owner hides it', () => {
  const all = self(change({ asked: 'a' }), change({ id: 'two', asked: 'b' }), change({ id: 'three', asked: 'a', seen: true, state: 'installed' }))
  assert.deepEqual(askedIn(all, 'a').map(one => one.id), ['one'])
  assert.deepEqual(askedIn(undefined, 'a'), [])
  assert.deepEqual([isOver(change()), isOver(change({ state: 'ready' })), isOver(change({ state: 'failed' }))], [false, false, true])
})

test('a wish goes to the Host with its chat, and never into the chat', async () => {
  const sent: unknown[] = []
  const calls = selfCalls(async (path, init) => { sent.push([path, init && JSON.parse(init.body)]); return undefined as never })
  await calls.ask('The map is too small', 'chat')
  await calls.edit('a/b', 'hide'); await calls.keep('v2'); await calls.back(); await calls.resume()
  assert.deepEqual(sent, [['/v1/self/ask', { request: 'The map is too small', chat: 'chat' }], ['/v1/self/changes/a%2Fb/hide', {}], ['/v1/self/keep', { version: 'v2' }], ['/v1/self/back', {}], ['/v1/settings/plugins/resume', {}]])
})

test('while Kami is restarted, what was known stays with a mark that the Host is away', async () => {
  let answer: () => Promise<Self> = async () => self(change()), told = 0
  const store = new SelfStore({ read: () => answer() } as never), listeners: Record<string, () => void> = {}
  store.subscribe(() => { told++ })
  const stop = store.follow({ subscribe: (key, listener) => { listeners[key] = listener; return () => { delete listeners[key] } } })
  await new Promise(setImmediate)
  assert.equal(store.get().self?.changes.length, 1)
  answer = async () => { throw new Error('away') }
  listeners['@self'](); await new Promise(setImmediate)
  assert.deepEqual([store.get().error, store.get().self?.changes.length, told], [true, 1, 2])
  // An answer that comes after the page was left changes nothing.
  answer = async () => self(); listeners['@self'](); stop(); await new Promise(setImmediate)
  assert.deepEqual([told, listeners], [2, {}])
})

test('an older answer does not replace a newer one', async () => {
  const waiting: ((value: Self) => void)[] = [], store = new SelfStore({ read: () => new Promise(resolve => waiting.push(resolve)) } as never)
  const first = store.refresh(), second = store.refresh()
  waiting[1](self(change({ id: 'new' }))); await second
  waiting[0](self(change({ id: 'old' }))); await first
  assert.equal(store.get().self?.changes[0].id, 'new')
})

test('the card says how far a change reaches, what it touches and what fails', () => {
  const say = (key: Parameters<Parameters<typeof factsOf>[1]>[0], name?: string) => selfText('en', key, name)
  assert.deepEqual(factsOf(change(), say), [])
  const facts = factsOf(change({ shared: true, parts: ['approvals', 'saved-data'], failures: [{ check: 'go', tests: ['TestMap'] }] }), say)
  assert.equal(facts.length, 3)
  assert.match(facts[1], /approvals, saved data/); assert.match(facts[2], /go · TestMap/)
  assert.deepEqual([findingsOf(change({ findings: 'NO FINDINGS' })), findingsOf(change({ findings: ' It is slow. ' })), findingsOf(change())], ['', 'It is slow.', ''])
  assert.deepEqual([changesKami({ kind: 'kami.write' }), changesKami({ kind: 'kami.install' }), changesKami({ kind: 'mail.send' })], ['make', 'install', undefined])
})

test('only an installed change is turned off and on', () => {
  assert.equal(canSwitch(change({ state: 'installed', version: 'v', on: true })), true)
  assert.equal(canSwitch(change({ state: 'installed', version: 'v', on: false })), true)
  assert.equal(canSwitch(change({ state: 'ready', version: 'v' })), false)
  assert.equal(canSwitch(change({ state: 'installed', version: 'v', on: true, sets: { update: true } })), false)
})

test('the countdown ends at zero', () => {
  const now = Date.parse('2026-01-01T10:00:00Z')
  assert.deepEqual([timeLeft('2026-01-01T10:09:05Z', now), timeLeft('2026-01-01T10:00:04.6Z', now), timeLeft('2026-01-01T09:00:00Z', now)], ['9:05', '0:05', '0:00'])
})

test('every language has its own words, with the same places for names', () => {
  const keys = ['improve', 'wish', 'send', 'looking', 'waiting', 'ready', 'install', 'keep', 'back', 'page', 'parts', 'fails', 'trying', 'problem'] as const
  for (const { id } of languages) for (const key of keys) {
    const text = selfText(id, key, '#')
    assert.ok(text)
    assert.equal(text.includes('#'), selfText('en', key, '#').includes('#'), id + ' ' + key)
    if (id !== 'en') assert.notEqual(text, selfText('en', key, '#'), id + ' ' + key)
  }
})
