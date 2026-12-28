import assert from 'node:assert/strict'
import test from 'node:test'
import { keepLeaving, type Kept } from '../src/chat/arrivals.ts'

const items = (...keys: string[]) => keys.map(key => ({ key, node: key }))
const show = (list: Kept<string>[]) => list.map(item => item.key + (item.gone ? '-' : '')).join(' ')

test('what leaves the chat keeps its place until it has closed', () => {
  const first = keepLeaving([], items('a', 'b', 'c'))
  assert.equal(show(first), 'a b c')
  const second = keepLeaving(first, items('a', 'c', 'd'))
  assert.equal(show(second), 'a b- c d')
  assert.equal(show(keepLeaving(second, items('d'))), 'a- b- c- d')
  assert.equal(show(keepLeaving(second, items('a', 'b', 'c', 'd'))), 'a b c d', 'it comes back')
  assert.equal(show(keepLeaving(keepLeaving([], items('a')), items('b'))), 'a- b')
})

test('a text leaves at once, and what followed it keeps its place', () => {
  const first = keepLeaving([], [{ key: 'text', node: 'text', bare: true }, ...items('card', 'end')])
  assert.equal(show(keepLeaving(first, items('end'))), 'card- end')
})
