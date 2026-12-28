import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BrowserHands, click, onPage, press, Typing, type BrowserInput } from '../src/browser/hands.ts'
import { SessionBrowserState } from '../src/browser/store.ts'
import { browserText } from '../src/browser/words.ts'

const letters = (events: BrowserInput[]) => events.map(event => event.eventType === 'char' ? event.text : event.eventType === 'keyDown' ? '<' : '').join('')
const moved = (x: number): BrowserInput => ({ type: 'input_mouse', eventType: 'mouseMoved', x, y: 0 })
const wheel = (deltaY: number): BrowserInput => ({ type: 'input_mouse', eventType: 'mouseWheel', x: 1, y: 1, deltaX: 0, deltaY })

test('letters keep their order, one request at a time, and moves are thinned out', async () => {
  const sent: BrowserInput[][] = []
  let answer = () => {}
  const hands = new BrowserHands(events => { sent.push(events); return new Promise<void>(resolve => { answer = resolve }) }, () => assert.fail())
  for (const text of 'open') hands.do([{ type: 'input_keyboard', eventType: 'char', text }])
  hands.do([moved(1), moved(2)]); hands.do([moved(3), ...click(3, 4)]); hands.do([wheel(5)]); hands.do([wheel(7)])
  assert.deepEqual(sent.map(letters), ['o'])
  answer(); await new Promise(resolve => setImmediate(resolve))
  assert.equal(letters(sent[1]).slice(0, 3), 'pen')
  assert.deepEqual(sent[1].slice(3), [moved(3), ...click(3, 4), wheel(12)])
  answer(); await new Promise(resolve => setImmediate(resolve)); assert.equal(sent.length, 2)
})
test('after a failure nothing that was waiting is sent late', async () => {
  let failed = 0, asked = 0
  const hands = new BrowserHands(async () => { asked++; throw Error('gone') }, () => { failed++ })
  hands.do(press('Enter')); hands.do(press('Tab')); await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual([failed, asked], [1, 1])
})
test('a field turns into letters, also when a keyboard corrects or joins them', () => {
  const typing = new Typing(), steps = ['t', 'te', 'teh', 'the', 'the 你', 'the 😀', 'the ', '']
  assert.deepEqual(steps.map(step => letters(typing.change(step))), ['t', 'e', 'h', '<<he', ' 你', '<😀', '<', '<<<<'])
})
test('a press lands on the same place of the page, and never outside', () => {
  const session = { width: 500, height: 1000 } as Parameters<typeof onPage>[0]
  assert.deepEqual([onPage(session, .5, .25), onPage(session, 1.2, -1)], [{ x: 250, y: 250 }, { x: 500, y: 0 }])
})
test('a chat that is opened later finds its browser, and hears who uses it', async () => {
  const asked: unknown[] = [], seen: string[] = [], frame = { type: 'frame', data: 'QUJD', metadata: { deviceWidth: 500, deviceHeight: 913 } }
  const store = new SessionBrowserState('a', async ({ message }) => { asked.push(message); return { browsers: [{ browserSession: 'shop', held: true, events: [{ type: 'command', id: '1', action: 'navigate', params: { url: 'https://a.example' }, timestamp: 1 }, frame] }] } })
  store.onOperation(({ id }) => seen.push(id))
  await store.restore(); await store.restore()
  const key = 'agent-browser/shop', session = store.get(key)!
  assert.deepEqual([seen, session.height, session.held, Boolean(session.frame)], [['1'], 913, true, true])
  store.receive({ plugin: '@kami/plugin-agent-browser', instanceId: 'agent-browser', channel: 'browser', message: { type: 'session.released', agentSessionId: 'a', browserSession: 'shop', hold: 'h' } }); assert.equal(store.get(key)!.held, false)
  await store.input(key, [moved(1)]); assert.deepEqual(asked.at(-1), { action: 'input', events: [moved(1)], agentSessionId: 'a', browserSession: 'shop' })
  const old = new SessionBrowserState('a', async () => { throw Error('Invalid browser request') }); await old.restore(); assert.equal(old.latest(), undefined)
})
test('every language has the words, with the name of the assistant', () => {
  const languages = ['en', 'zh-CN', 'zh-TW', 'es', 'ja', 'pt-BR', 'fr', 'de', 'ko']
  assert.equal(new Set(languages.map(language => browserText(language, 'take'))).size, languages.length)
  for (const language of languages) assert.match(browserText(language, 'using', 'Pip'), /Pip/)
})
