import test from 'node:test'
import assert from 'node:assert/strict'
import { activeEffort, keptEffort, routeEfforts } from '../src/settings/effort.ts'
import type { ModelSettings } from '../src/api/controller.ts'
import type { RouteOption } from '../src/api/routeCalls.ts'

const endpoint = { name: 'ChatGPT', baseUrl: 'https://api.openai.com/v1', hasApiKey: false, models: ['model'] }
const settings: ModelSettings = { defaultReasoningEffort: 'low', defaultEndpointId: 'plain', endpoints: {
  plain: endpoint, tuned: { ...endpoint, reasoningEffort: 'medium' }, anthropic: { ...endpoint, protocol: 'anthropic_messages' },
} }
test('effort resolves from the chat, then the endpoint, then the deployment', () => {
  assert.equal(activeEffort(settings, { endpointId: 'tuned', modelId: 'model', reasoningEffort: 'high' }), 'high')
  assert.equal(activeEffort(settings, { endpointId: 'tuned', modelId: 'model' }), 'medium')
  assert.equal(activeEffort(settings, { endpointId: 'plain', modelId: 'model' }), 'low')
})
test('endpoints without an effort parameter offer no effort', () => {
  assert.equal(activeEffort(settings, { endpointId: 'anthropic', modelId: 'model' }), undefined)
  assert.equal(activeEffort(settings, undefined), undefined)
})

const cli = (models: RouteOption['models']) => ({ id: 'cli:a', route: { engine: 'cli', cli: 'claude', account: 'a' }, engine: 'cli', label: 'Claude', vendor: 'anthropic', allowed: true, billing: 'subscription', charges: false, health: 'ready', rank: 1, models }) as RouteOption
test('a coding agent offers effort with its usual model too', () => {
  const option = cli([{ id: 'default', default: true, efforts: ['low', 'high', 'max'] }, { id: 'opus', efforts: ['low', 'medium'] }])
  assert.deepEqual(routeEfforts(option, ''), ['low', 'high', 'max'])
  assert.deepEqual(routeEfforts(option, 'opus'), ['low', 'medium'])
})
test('a coding agent that names no levels still offers the common ones', () => {
  assert.deepEqual(routeEfforts(cli([{ id: 'one' }, { id: 'two', efforts: ['minimal', 'high'] }]), 'one'), ['minimal', 'high'])
  assert.deepEqual(routeEfforts(cli(undefined), ''), ['low', 'medium', 'high', 'xhigh'])
})
test('a new model keeps the effort only if it has that level', () => {
  const option = cli([{ id: 'a', efforts: ['low', 'max'] }, { id: 'b', efforts: ['low'] }])
  assert.equal(keptEffort('max', option, 'a'), 'max')
  assert.equal(keptEffort('max', option, 'b'), '')
  assert.equal(keptEffort('low', option, 'b'), 'low')
})
