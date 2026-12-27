import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AppShell } from '../src/apps/shell.ts'
import { handleAppMessage, type AppRequest } from '../src/apps/bridge.ts'
import { LiveWidgets } from '../src/apps/liveWidgets.ts'
import { appChat, WidgetHeights, widgetSize } from '../src/apps/widgetHost.ts'

const call = (shell: AppShell, method: string, args: object = {}, request: AppRequest = async path => { throw Error('unexpected ' + path) }, readOnly = false) =>
  handleAppMessage({ channel: 'kami-app', id: '1', method, args }, 'owned', request, readOnly, undefined, shell)

test('all widgets on the screen run, and of the others the ones seen last', () => {
  const widgets = new LiveWidgets(), [a, b, c, d, e] = 'abcde'.split('').map(name => ({ name })), all = [a, b, c, d, e]
  const running = () => all.filter(item => widgets.runs(item)).map(item => item.name).join('')
  all.forEach(item => widgets.look(item, true))
  assert.equal(running(), 'abcde')
  for (const item of [a, b, c]) widgets.look(item, false)
  assert.equal(running(), 'cde', 'two are on the screen, and c left it last')
  widgets.look(e, false); widgets.look(d, false); widgets.look(a, true)
  assert.equal(running(), 'ade')
  widgets.leave(e)
  assert.equal(running(), 'acd', 'one that is gone makes room')
})

test('a widget is as tall as its page, up to a part of the chat', () => {
  assert.deepEqual(widgetSize(undefined, undefined, undefined, 1000), { height: 240, cut: false })
  assert.deepEqual(widgetSize(undefined, undefined, { widget: { height: 180 } }, 1000), { height: 180, cut: false })
  assert.deepEqual(widgetSize(undefined, 300, { widget: { height: 180 } }, 1000), { height: 300, cut: false })
  assert.deepEqual(widgetSize(900, 300, undefined, 1000), { height: 700, cut: true })
})

test('heights are kept for the next time, and the oldest are dropped', () => {
  let saved = ''
  const heights = new WidgetHeights('not JSON', text => { saved = text })
  for (let n = 0; n < 310; n++) heights.set('c/' + n, n + 1)
  const again = new WidgetHeights(saved, () => {})
  assert.equal(again.get('c/309'), 310); assert.equal(again.get('c/0'), undefined)
})

test('an own app speaks as the owner, one from the market only fills the message box', async () => {
  const said: string[] = [], filled: string[] = []
  const host = { chat: 'c1', send: async (text: string) => said.push(text) < 2, fill: (text: string) => { filled.push(text) } }
  const shell = new AppShell()
  assert.equal((await call(shell, 'chat.send', { text: 'x' }))?.value, 'unavailable', 'no chat')
  shell.chat = appChat(host, false)
  assert.equal((await call(shell, 'chat.send', { text: ' Curry,\nfor 4 ' }))?.value, 'sent')
  assert.equal((await call(shell, 'chat.send', { text: 'again' }))?.value, 'unavailable', 'the chat could not send it')
  assert.equal((await call(shell, 'chat.send', { text: ' ' }))?.value, 'unavailable')
  shell.chat = appChat(host, true)
  assert.equal((await call(shell, 'chat.send', { text: 'yes' }))?.value, 'filled')
  assert.deepEqual([said, filled], [['Curry,\nfor 4', 'again'], ['yes']])
  assert.equal((await call(shell, 'chat.send', { text: 'x' }, undefined, true))?.code, 'read_only')
})

test('tools are called in the chat of the client, whatever the page says', async () => {
  const seen: unknown[] = [], shell = new AppShell()
  const request: AppRequest = async <T>(path: string, options?: RequestInit) => { seen.push([path, options?.body && JSON.parse(String(options.body))]); return { text: 'done' } as T }
  await call(shell, 'tools.list', {}, request)
  shell.chat = appChat({ chat: 'c1', send: async () => true, fill: () => {} }, false)
  await call(shell, 'tools.list', { chat: 'other' }, request)
  assert.deepEqual((await call(shell, 'tools.call', { name: 'calendar', arguments: { days: 3 }, chat: 'other' }, request))?.value, { text: 'done' })
  assert.deepEqual(seen, [['/v1/apps/owned/tools?chat=', undefined], ['/v1/apps/owned/tools?chat=c1', undefined], ['/v1/apps/owned/tools/call', { name: 'calendar', arguments: { days: 3 }, chat: 'c1' }]])
  for (const method of ['tools.list', 'tools.call', 'ui.size', 'ui.expand', 'ui.saving']) assert.equal((await call(shell, method, {}, request, true))?.code, 'read_only', method)
})

test('the card around a page hears its height, its field and what is unsaved', async () => {
  const shell = new AppShell()
  let expanded = 0
  shell.expand = () => { expanded++ }
  assert.equal(shell.state.saving, undefined)
  await call(shell, 'ui.size', { height: 311 }); await call(shell, 'ui.size', { height: 'x' }); await call(shell, 'ui.focus', { top: 10, bottom: 50 }); await call(shell, 'ui.saving', { on: true }); await call(shell, 'ui.expand')
  assert.deepEqual([shell.state.height, shell.state.focus, shell.state.saving, expanded], [311, { top: 10, bottom: 50 }, true, 1])
  await call(shell, 'ui.focus', {}); assert.equal(shell.state.focus, undefined)
  shell.reset(); assert.equal(shell.state.saving, undefined)
})
