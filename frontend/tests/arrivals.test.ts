import assert from 'node:assert/strict'
import test from 'node:test'
import { keepLeaving, type Kept } from '../src/chat/arrivals.ts'
import { Pop, solid } from '../src/chat/glide.ts'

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

test('something new grows to its full size without going back, fast first, and tall things take longer', () => {
  const run = (height: number) => { const pop = new Pop(), sizes = [pop.at]; while (pop.step(height, 1 / 60)) sizes.push(pop.at); return [...sizes, pop.at] }
  const bubble = run(60), card = run(300)
  assert.equal(bubble[0], 0); assert.equal(bubble.at(-1), 1); assert.ok(bubble.length <= 14 && card.length > 28, bubble.length + ' ' + card.length)
  const steps = bubble.slice(1).map((size, at) => size - bubble[at])
  assert.ok(steps.every((step, at) => step >= 0 && (!at || step <= steps[at - 1] + 1e-9)))
  assert.equal(solid(0), 0); assert.equal(solid(.87), 1)
})
