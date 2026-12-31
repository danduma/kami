import assert from 'node:assert/strict'
import test from 'node:test'
import { menuPlace } from '../src/messageMenuPlace.ts'

const screen = { from: 100, to: 800, reactions: 56, actions: 200 }

test('the reactions are over a message and the actions under it', () => {
  assert.deepEqual(menuPlace({ ...screen, top: 300, bottom: 400 }), { reactions: 236, actions: 408 })
})
test('a message longer than the screen keeps both parts in sight', () => {
  assert.deepEqual(menuPlace({ ...screen, top: -500, bottom: 1500 }), { reactions: 100, actions: 600 })
  assert.deepEqual(menuPlace({ ...screen, top: -500, bottom: 500 }), { reactions: 100, actions: 508 })
  assert.deepEqual(menuPlace({ ...screen, top: 300, bottom: 1500 }), { reactions: 236, actions: 600 })
})
test('a short message at the lower end is not covered', () => {
  assert.deepEqual(menuPlace({ ...screen, top: 700, bottom: 760 }), { reactions: 428, actions: 492 })
})
test('what is left of a message at the upper end pushes the actions under the reactions', () => {
  assert.deepEqual(menuPlace({ ...screen, top: 20, bottom: 110 }), { reactions: 100, actions: 164 })
})
test('a message of the owner has no reactions', () => {
  assert.deepEqual(menuPlace({ ...screen, reactions: 0, top: 700, bottom: 760 }), { reactions: 492, actions: 492 })
})
