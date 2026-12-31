import test from 'node:test'
import assert from 'node:assert/strict'
import { routeCalls, type ChatQuestion, type RouteOption, type RoutesView } from '../src/api/routeCalls.ts'
import { RoutesManager } from '../src/agents/RoutesManager.ts'
import { AgentsManager } from '../src/agents/AgentsManager.ts'
import { agentCalls } from '../src/api/agentCalls.ts'
import { billingText, capabilities, chatHarness, chatRouteState, chosenModel, healthText, modelChoices, moveRoute, noticeText, optionFor, rankedOptions, routeKey, routeName, routeOf, routeOfKey, toggleExcluded, vendorText, waitingText } from '../src/agents/routes.ts'
import { translate } from '../src/i18n/translate.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 1))
const t = (text: string, values?: Record<string, string | number>) => translate('en', text, values)
const option = (id: string, more: Partial<RouteOption> = {}): RouteOption => ({
  id, route: id.startsWith('cli:') ? { engine: 'cli', cli: 'codex', account: id.slice(4) } : { engine: 'native', endpoint: id.slice(7) },
  engine: id.startsWith('cli:') ? 'cli' : 'native', label: id, vendor: 'openai', allowed: true, billing: 'subscription', charges: false, health: 'ready', rank: 1, ...more,
})
const question = (id: string, askedAt = '2026-12-27T10:00:00Z'): ChatQuestion => ({ id, chat: 'c1', title: 'Which one?', options: ['A', 'B'], askedAt })
const view = (more: Partial<RoutesView> = {}): RoutesView => ({
  default: { engine: 'native' }, automatic: false, fixed: false, alternatives: [], preferences: {},
  options: [option('native:main', { label: 'Kami (Main)', rank: 2, billing: 'api', charges: true }), option('cli:work', { label: 'Codex (work)', models: [{ id: 'gpt-5', name: 'GPT-5', efforts: ['low', 'high'], default: true }] })],
  ...more,
})

/** A Host that answers with what the test put into it, and only when the test lets it. */
function host() {
  const state = { views: {} as Record<string, RoutesView>, sent: [] as [string, string, unknown][], reads: [] as string[], hold: undefined as Promise<void> | undefined, fail: undefined as unknown }
  const send = async (path: string, options?: RequestInit) => {
    const method = options?.method ?? 'GET'
    const chat = new URL(path, 'http://host').searchParams.get('chat') ?? path.match(/chats\/([^/]+)/)?.[1] ?? ''
    if (method !== 'GET') {
      state.sent.push([method, path, JSON.parse(String(options!.body))])
      if (state.fail) throw state.fail
      return structuredClone(state.views[chat])
    }
    state.reads.push(path)
    const answer = structuredClone(state.views[chat])
    await state.hold
    if (state.fail) throw state.fail
    return answer
  }
  const manager = new RoutesManager(routeCalls(send as Parameters<typeof routeCalls>[0]))
  manager.start()
  return { state, manager }
}

test('the route calls name the chat and send what the Host expects', async () => {
  const sent: [string, RequestInit | undefined][] = []
  const calls = routeCalls(async <T,>(path: string, options?: RequestInit) => { sent.push([path, options]); return {} as T })
  await calls.view()
  await calls.view('c1')
  await calls.save({ default: { engine: 'cli', cli: 'codex', account: 'work' }, automatic: true, fixed: false, alternatives: [{ engine: 'native' }], preferences: { cost: 'subscription_only', speed: 'fast' } })
  await calls.saveChat('c1', { engine: 'native' })
  await calls.answer('c1', 'q/1', 'Yes')
  assert.deepEqual(sent.map(([path, options]) => [options?.method ?? 'GET', path]), [
    ['GET', '/v1/agents/routes'], ['GET', '/v1/agents/routes?chat=c1'], ['PUT', '/v1/agents/routes'],
    ['PUT', '/v1/agents/routes/chats/c1'], ['POST', '/v1/agents/routes/chats/c1/questions/q%2F1'],
  ])
  assert.deepEqual(JSON.parse(String(sent[2][1]!.body)).preferences, { cost: 'subscription_only', speed: 'fast' })
  assert.deepEqual(JSON.parse(String(sent[3][1]!.body)), { engine: 'native' })
  assert.deepEqual(JSON.parse(String(sent[4][1]!.body)), { answer: 'Yes' })
})

test('route keys are those of the Host, and read back', () => {
  assert.equal(routeKey({ engine: 'native' }), 'native:')
  assert.equal(routeKey({ engine: 'native', endpoint: 'main', model: 'gpt-5' }), 'native:main/gpt-5')
  assert.equal(routeKey({ engine: 'cli', cli: 'codex', account: 'work' }), 'cli:codex/work')
  assert.equal(routeKey({ engine: 'cli', cli: 'claude', account: 'home', model: 'opus' }), 'cli:claude/home/opus')
  assert.equal(routeKey({ engine: 'auto' }), 'auto')
  assert.deepEqual(routeOfKey('cli:claude/home/opus'), { engine: 'cli', cli: 'claude', account: 'home', model: 'opus' })
  assert.deepEqual(routeOfKey('native:'), { engine: 'native' })
  assert.deepEqual(routeOfKey('native:main/gpt-5'), { engine: 'native', endpoint: 'main', model: 'gpt-5' })
  assert.deepEqual(routeOfKey('auto'), { engine: 'auto' })
  assert.deepEqual(routeOf(option('cli:work'), 'gpt-5', ''), { engine: 'cli', cli: 'codex', account: 'work', model: 'gpt-5' })
})

test('options show in the order of use, with those that cannot work last', () => {
  const options = [option('cli:out', { rank: 0, health: 'used_up' }), option('native:main', { rank: 2 }), option('cli:work', { rank: 1 }), option('cli:off', { rank: 0, health: 'turned_off' })]
  assert.deepEqual(rankedOptions(options).map(item => item.id), ['cli:work', 'native:main', 'cli:out', 'cli:off'])
  assert.equal(optionFor(options, { engine: 'cli', account: 'work' })?.id, 'cli:work')
  assert.equal(optionFor(options, { engine: 'native', endpoint: 'main' })?.id, 'native:main')
  assert.equal(optionFor(options, { engine: 'native' }), undefined)
})

test('an option tells its health, billing, vendor and what it can do', () => {
  assert.equal(healthText(option('cli:a'), t, 'en'), 'Ready')
  assert.match(healthText(option('cli:a', { health: 'used_up', resetsAt: '2026-12-27T15:00:00Z' }), t, 'en', new Date('2026-12-27T12:00:00Z')), /^Used up until /)
  assert.equal(healthText(option('cli:a', { health: 'signed_out' }), t, 'en'), 'Sign-in needed')
  assert.equal(billingText(option('cli:a', { plan: 'Pro' }), t), 'Pro subscription')
  assert.equal(billingText(option('native:a', { billing: 'api', charges: true }), t), 'API charges')
  assert.equal(vendorText('anthropic', t), 'Chats go to Anthropic')
  assert.equal(vendorText('other', t), 'Chats go to Another provider')
  assert.equal(translate('zh-CN', 'Chats go to {vendor}', { vendor: 'OpenAI' }), '聊天内容发送至 OpenAI')
  const features = capabilities(option('cli:a', { capabilities: { transport: { images: 'yes', files: 'yes', tools: 'no' }, model: { images: 'unknown', files: 'yes' } } }))
  assert.deepEqual(features.filter(item => ['images', 'files', 'tools'].includes(item.feature)), [
    { feature: 'images', support: 'unknown' }, { feature: 'files', support: 'yes' }, { feature: 'tools', support: 'no' }])
})

test('fallbacks move and exclusions toggle', () => {
  const routes = [{ engine: 'native' as const }, { engine: 'cli' as const, account: 'a' }, { engine: 'cli' as const, account: 'b' }]
  assert.deepEqual(moveRoute(routes, 2, -1).map(routeKey), ['native:', 'cli:/b', 'cli:/a'])
  assert.deepEqual(moveRoute(routes, 0, -1), routes)
  assert.deepEqual(toggleExcluded({ cost: 'lowest' }, 'work'), { cost: 'lowest', excluded: ['work'] })
  assert.deepEqual(toggleExcluded({ excluded: ['work', 'x'] }, 'work'), { excluded: ['x'] })
})

test('a chat shows what answered it, why it moved and a switch that waits for the turn', () => {
  const chat = { id: 'c1', preferred: { engine: 'cli' as const, cli: 'codex', account: 'work', model: 'gpt-5' }, active: 'native:main', reason: 'codex is used up until 15:00' }
  const state = chatRouteState(view({ chat }), t)!
  assert.equal(state.preferred, 'Codex (work) · GPT-5')
  assert.equal(state.active, 'Kami (Main)')
  assert.equal(state.moved, true)
  assert.equal(state.reason, 'codex is used up until 15:00')
  assert.equal(state.pending, '')
  const switching = chatRouteState(view({ chat: { id: 'c1', preferred: { engine: 'auto' }, active: 'cli:codex/work', pending: 'auto' } }), t)!
  assert.equal(switching.moved, false)
  assert.equal(switching.pending, 'Automatic')
  assert.equal(chatHarness(view({ chat: { id: 'c1', preferred: { engine: 'native' }, active: 'native:' } })), undefined)
  assert.equal(chatHarness(view({ chat: { id: 'c1', preferred: { engine: '' as 'native' }, active: 'native:' } })), undefined)
  assert.equal(routeName(view().options, chat.preferred, t), 'Codex (work) · GPT-5')
  assert.equal(routeName(view().options, { engine: 'native' }, t), 'Kami')
  // Without a chosen model a coding agent names its usual one, and the effort reads as a word.
  assert.equal(routeName(view().options, { engine: 'cli', cli: 'codex', account: 'work', effort: 'xhigh' }, t), 'Codex (work) · GPT-5 · Extra high')
  assert.match(waitingText({ reasons: ['codex is used up'], resetsAt: '2026-12-27T15:00:00Z' }, t, 'en'), /^No harness can answer now\. codex is used up Kami tries again at /)
})

test('the usual model of a coding agent stands in the list once, with its real name', () => {
  const claude = option('cli:home', { label: 'Claude Code', models: [{ id: 'default', name: 'Default (recommended)', default: true }, { id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }] })
  assert.deepEqual(modelChoices(claude, t), [{ id: '', name: 'Default' }, { id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }])
  assert.equal(routeName([claude], routeOf(claude, 'default', 'high'), t), 'Claude Code · High')
  assert.equal(chosenModel(routeOf(claude, 'default')), '')
  // A newer Host says which model an alias means.
  const named = { ...claude, models: claude.models!.map(model => model.default ? { ...model, resolved: 'claude-opus-5-6' } : model) }
  assert.equal(modelChoices(named, t)[0].name, 'Default (Opus 5.6)')
  assert.equal(routeName([named], routeOf(named), t), 'Claude Code · Opus 5.6')
  const codex = option('cli:work', { models: [{ id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', default: true }, { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' }] })
  assert.deepEqual(modelChoices(codex, t).map(model => model.name), ['Default (Sol 6.1)', 'Sol 6.1', 'Astra 6.3'])
})

test('a watched chat is read, follows route events and is read again on reconnect', async () => {
  const { state, manager } = host()
  state.views.c1 = view({ chat: { id: 'c1', preferred: { engine: 'native' }, active: 'native:' } })
  let heard = 0
  manager.subscribe('routes/c1', () => heard++)
  const stop = manager.watch('c1')
  manager.connection(true)
  await tick()
  assert.equal(manager.view('c1')?.chat?.active, 'native:')
  // A switch during a turn shows at once, before the Host is asked again.
  state.hold = new Promise(() => {})
  manager.received('chat.route.changed', { chat: 'c1', preferred: { engine: 'cli', cli: 'codex', account: 'work' }, pending: 'cli:codex/work' })
  assert.equal(manager.view('c1')?.chat?.pending, 'cli:codex/work')
  assert.deepEqual(manager.view('c1')?.chat?.preferred, { engine: 'cli', cli: 'codex', account: 'work' })
  assert.ok(heard >= 2)
  // The turn ends; the read that hangs is replaced when the stream opens again.
  state.hold = undefined
  stop()
  const again = manager.watch('c1')
  state.views.c1 = view({ chat: { id: 'c1', preferred: { engine: 'cli', cli: 'codex', account: 'work' }, active: 'cli:codex/work' } })
  manager.received('chat.route.changed', { chat: 'c1', active: 'cli:codex/work', label: 'Codex (work)', reason: '' })
  assert.equal(manager.view('c1')?.chat?.pending, '')
  assert.equal(manager.view('c1')?.chat?.active, 'cli:codex/work')
  manager.received('chat.route.waiting', { chat: 'c1', reasons: ['all used up'], resetsAt: '2026-12-27T15:00:00Z' })
  assert.deepEqual(manager.waiting('c1'), { reasons: ['all used up'], resetsAt: '2026-12-27T15:00:00Z' })
  const reads = state.reads.length
  manager.connection(false); manager.connection(true)
  await tick()
  assert.ok(state.reads.length > reads)
  again()
})

test('questions arrive, are answered once and go', async () => {
  const { state, manager } = host()
  state.views.c1 = view({ chat: { id: 'c1', preferred: { engine: 'native' }, active: 'native:' } })
  const stop = manager.watch('c1')
  await tick()
  state.hold = new Promise(() => {})
  manager.received('chat.question.asked', question('q2', '2026-12-27T11:00:00Z'))
  manager.received('chat.question.asked', question('q1'))
  manager.received('chat.question.asked', question('q1'))
  assert.deepEqual(manager.view('c1')?.chat?.questions?.map(item => item.id), ['q1', 'q2'])
  state.hold = undefined
  state.views.c1 = view({ chat: { id: 'c1', preferred: { engine: 'native' }, active: 'native:', questions: [question('q2', '2026-12-27T11:00:00Z')] } })
  await manager.answer('c1', 'q1', 'A')
  assert.deepEqual(state.sent.at(-1), ['POST', '/v1/agents/routes/chats/c1/questions/q1', { answer: 'A' }])
  assert.deepEqual(manager.view('c1')?.chat?.questions?.map(item => item.id), ['q2'])
  manager.received('chat.question.withdrawn', question('q2'))
  assert.deepEqual(manager.view('c1')?.chat?.questions, [])
  stop()
})

test('a save wins over a read that began before it', async () => {
  const { state, manager } = host()
  state.views[''] = view()
  let release = () => {}
  state.hold = new Promise(resolve => { release = resolve })
  const stop = manager.watch()
  state.hold = undefined
  const saved = view({ default: { engine: 'cli', cli: 'codex', account: 'work' }, automatic: true })
  state.views[''] = saved
  await manager.save({ default: saved.default, automatic: true, fixed: false, alternatives: [], preferences: {} })
  assert.equal(manager.view()?.automatic, true)
  state.views[''] = view()
  release()
  await tick(); await tick()
  // The old answer was dropped, and the read asked again for the saved choices.
  assert.equal(manager.view()?.automatic, false)
  stop()
})

test('a failed read is reported and the choices stay for the owner to retry', async () => {
  const { state, manager } = host()
  state.fail = Object.assign(new Error('agents_unavailable'), { message: 'agents_unavailable' })
  const stop = manager.watch()
  await tick()
  assert.equal(manager.problem(), 'unavailable')
  stop()
})

test('quota warnings and rolled-back updates are notices until cleared', () => {
  const { manager } = host()
  manager.received('route.warning', { key: 'work/5h', level: 'low', text: 'Codex (work) has 10% left', window: '5h', resetsAt: '2026-12-27T15:00:00Z' })
  manager.received('agent.update.rolledback', { name: 'agent.update.rolledback', cli: 'claude', version: '2.1.0', previous: '2.0.9', failure: 'crashed' })
  assert.deepEqual(manager.notices.map(notice => notice.key), ['work/5h', 'update:claude'])
  assert.equal(noticeText(manager.notices[1], t, 'en'), 'Claude Code 2.1.0 did not work, so Kami went back to 2.0.9.')
  assert.match(noticeText(manager.notices[0], t, 'en'), /^Codex \(work\) has 10% left · resets /)
  manager.received('route.warning.cleared', { key: 'work/5h' })
  manager.dismiss('update:claude')
  assert.deepEqual(manager.notices, [])
})

test('the agents manager hands route and question events to its routes', async () => {
  const send = async (path: string) => path === '/v1/agents' ? { bootId: 'b', revision: 1, clis: [], accounts: [] } : path === '/v1/agents/tasks' ? { bootId: 'b', revision: 1, tasks: [] }
    : view({ chat: { id: 'c1', preferred: { engine: 'native' }, active: 'native:' } })
  const agents = new AgentsManager(agentCalls(send as Parameters<typeof agentCalls>[0]), () => true, routeCalls(send as Parameters<typeof routeCalls>[0]))
  const stop = agents.start(), unwatch = agents.routes!.watch('c1')
  await tick()
  agents.received('chat.question.asked', question('q1'))
  assert.deepEqual(agents.routes!.view('c1')?.chat?.questions?.map(item => item.id), ['q1'])
  agents.received('route.warning', { key: 'k', level: 'out', text: 'Used up' })
  assert.equal(agents.routes!.notices.length, 1)
  unwatch(); stop()
})
