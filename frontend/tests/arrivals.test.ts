import assert from 'node:assert/strict'
import test from 'node:test'
import { keepLeaving, type Kept } from '../src/chat/arrivals.ts'
import { Pop, shownTo, solid, Spring, Unveiling } from '../src/chat/glide.ts'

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

test('something new swings a few pixels beyond its size and back, and tall things take longer', () => {
  const run = (height: number) => { const pop = new Pop(), sizes = [pop.at]; while (pop.step(height, 1 / 60)) sizes.push(pop.at); return [...sizes, pop.at] }
  for (const height of [44, 120, 300, 900]) {
    const sizes = run(height), beyond = (Math.max(...sizes) - 1) * height
    assert.equal(sizes[0], 0); assert.equal(sizes.at(-1), 1)
    assert.ok(beyond > 1.5 && beyond < 8, height + ' goes too far by ' + beyond)
  }
  assert.ok(run(60).length <= 20 && run(300).length > 28)
  assert.equal(solid(0), 0); assert.equal(solid(.87), 1)
})

test('a spring sets off at once, goes too far by a few pixels at most, and comes to rest', () => {
  for (const way of [24, 72, 200, 600]) for (const rate of [60, 120, 20]) {
    const spring = new Spring(100), places: number[] = []
    let more = true
    while (more && places.length < 400) { more = spring.step(100 + way, 1 / rate); places.push(spring.at) }
    const beyond = Math.max(...places) - 100 - way
    assert.equal(places.at(-1), 100 + way); assert.ok(places.length / rate < 1.4 * Math.max(1, 30 / rate) * (1 + way / 600), way + ' takes ' + places.length / rate)
    assert.ok(beyond > .5 && beyond < 9, way + ' at ' + rate + ' goes too far by ' + beyond)
  }
  const chased = new Spring(0) // The text goes on while the bubble still opens.
  let most = 0
  for (let frame = 0; frame < 240; frame++) { const to = 24 * Math.min(8, 1 + Math.floor(frame / 12)); chased.step(to, 1 / 60); most = Math.max(most, chased.at - to) }
  assert.ok(most < 9, 'too far by ' + most); assert.equal(chased.at, 192)
})

test('a text shows to the end of a line, never through one, and its last line waits until it cannot change', () => {
  const lines = [{ bottom: 24 }, { bottom: 48 }, { bottom: 84 }]
  assert.equal(shownTo(lines.slice(0, 1), 24, false, 0), 0)
  assert.equal(shownTo(lines, 84, false, 0), 48); assert.equal(shownTo(lines, 90, true, 48), 90)
  assert.equal(shownTo(lines.slice(0, 2), 48, false, 48), 48, 'what shows stays')
  assert.equal(shownTo([...lines, { bottom: 200, piece: true }], 200, false, 84), 200, 'a table is one piece')
})

test('a line comes in once the bubble has room for the whole of it', () => {
  const words = new Unveiling(24)
  words.open(84, [{ bottom: 24 }, { bottom: 48 }, { bottom: 84 }])
  assert.deepEqual(words.lines, [{ top: 24, bottom: 48, seen: 0 }, { top: 48, bottom: 84, seen: 0 }])
  words.step(40, 1 / 60); assert.ok(words.lines.every(line => !line.seen))
  assert.equal(words.drawn, 24)
  words.step(50, 1 / 60); assert.ok(words.lines[0].seen > 0 && !words.lines[1].seen); assert.equal(words.drawn, 48)
  while (words.step(84, 1 / 60)); assert.deepEqual(words.lines, []); assert.equal(words.shown, 84)
})
