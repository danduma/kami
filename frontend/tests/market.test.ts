import assert from 'node:assert/strict'
import test from 'node:test'
import { offers, search } from '../src/connections/market.ts'
import type { ConnectionService } from '../src/api/connectionCalls.ts'
import type { CatalogEntry } from '../src/api/extensions.ts'

const service = (id: string, name: string, about: string, category = 'Files') => ({ id, name, about, category, methods: ['token'] }) as ConnectionService
const plugin = (pluginId: string, name: string, about: string) => ({ pluginId, name, package: '@kami/' + pluginId, maintainer: 'Kami', description: { en: about + '\n\n1. Open the slack console.', 'zh-CN': '连接社交网络' } }) as CatalogEntry
const all = offers([service('zeta', 'Zeta', 'Files'), service('slack', 'Slack search', 'Messages'), service('google', 'Google', 'Mail, calendar and files'), service('alpha', 'Alpha', 'Works with Google')],
  [plugin('x', 'X', 'Read and write posts')])
const found = (query: string, language = 'en') => search(all, query, language, text => text).map(offer => offer.id)

test('built-in services and plugins share one list, the most used first and unknown ones by name', () => {
  assert.deepEqual(all.map(offer => offer.kind + ':' + offer.id), ['service:google', 'service:slack', 'plugin:x', 'service:alpha', 'service:zeta'])
  assert.deepEqual(found('  '), all.map(offer => offer.id))
})

test('a search looks at names, descriptions and what people call a service', () => {
  assert.deepEqual(found('gmail'), ['google'])
  assert.deepEqual(found('Twitter'), ['x'])
  assert.deepEqual(found('mail cal'), ['google'])
  assert.deepEqual(found('社交', 'zh-CN'), ['x'])
  assert.deepEqual(found('nothing here'), [])
})

test('a match in the name comes first, and the setup text of a plugin is no match', () => {
  assert.deepEqual(found('google'), ['google', 'alpha'])
  assert.deepEqual(found('slack'), ['slack'])
})

test('the old X plugin gives way to the account plugin', () => {
  assert.deepEqual(offers([service('x', 'X', 'Posting')], [plugin('x', 'X', 'Posting'), plugin('office', 'Office', '')]).map(offer => offer.kind + ':' + offer.id), ['service:x', 'plugin:office'])
})
