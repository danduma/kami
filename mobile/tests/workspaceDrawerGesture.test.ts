import test from 'node:test'
import assert from 'node:assert/strict'
import { beginDrawerGesture, captureDrawerGesture, captureReplyGesture, keepContentGesture, repliesAt, replyLimit, replyOffset } from '../src/workspaceDrawerGesture.ts'

const right = { dx: 90, dy: 2, numberActiveTouches: 1 }
const left = { ...right, dx: -90 }

test('a right swipe anywhere on a chat opens a closed drawer', () => {
  for (const x of [0, 24, 25, 180, 389]) {
    assert.equal(captureDrawerGesture(beginDrawerGesture(x, 0, true, 1, 'anywhere'), right), true)
    assert.equal(captureDrawerGesture(beginDrawerGesture(x, 0, true, 1, 'anywhere'), left), false)
  }
})

test('on the other pages only a right swipe from the left 24 points opens it', () => {
  for (const x of [0, 8, 24]) assert.equal(captureDrawerGesture(beginDrawerGesture(x, 0, true, 1, 'edge'), right), true)
  for (const x of [-1, 25, 140, 389]) assert.equal(captureDrawerGesture(beginDrawerGesture(x, 0, true, 1, 'edge'), right), false)
})

test('an App leaves edge swipes to its page while an already-open drawer can still be closed', () => {
  for (const x of [0, 12, 24, 180]) assert.equal(captureDrawerGesture(beginDrawerGesture(x, 0, true, 1, 'nowhere'), right), false)
  assert.equal(captureDrawerGesture(beginDrawerGesture(360, 312, true, 1, 'nowhere'), left), true)
  assert.equal(captureDrawerGesture(beginDrawerGesture(180, 312, true, 1, 'nowhere'), left), false)
})

test('content that scrolls sideways keeps its swipes to the end of the touch, except from the edge', () => {
  const table = beginDrawerGesture(180, 0, true, 1, 'anywhere')
  keepContentGesture(table, 180)
  assert.equal(captureDrawerGesture(table, right), false)
  assert.equal(captureDrawerGesture(table, { ...right, dx: 240 }), false)
  const edge = beginDrawerGesture(12, 0, true, 1, 'anywhere')
  keepContentGesture(edge, 12)
  assert.equal(captureDrawerGesture(edge, right), true)
  const closing = beginDrawerGesture(360, 312, true, 1, 'anywhere')
  keepContentGesture(closing, 360)
  assert.equal(captureDrawerGesture(closing, left), true)
})

test('an open drawer closes only from the exposed page, leaving the sidebar to scroll', () => {
  for (const x of [312, 340, 389]) assert.equal(captureDrawerGesture(beginDrawerGesture(x, 312, true, 1, 'anywhere'), left), true)
  for (const x of [0, 24, 180, 311]) assert.equal(captureDrawerGesture(beginDrawerGesture(x, 312, true, 1, 'anywhere'), left), false)
  assert.equal(captureDrawerGesture(beginDrawerGesture(180, 156, true, 1, 'anywhere'), left), true)
})

test('vertical scrolling cannot later turn into a drawer drag', () => {
  for (const [x, offset] of [[12, 0], [360, 312]]) {
    const intent = beginDrawerGesture(x, offset, true, 1, 'anywhere')
    assert.equal(captureDrawerGesture(intent, { ...right, dx: 2, dy: 28 }), false)
    assert.equal(captureDrawerGesture(intent, offset ? left : right), false)
  }
})

test('a slanted swipe opens it, as thumbs move in an arc', () => {
  for (const move of [{ dx: 16, dy: 12 }, { dx: 30, dy: -28 }, { dx: 40, dy: 45 }]) assert.equal(captureDrawerGesture(beginDrawerGesture(180, 0, true, 1, 'anywhere'), { ...right, ...move }), true)
})

test('small movements and steep drags do not capture taps or scrolling', () => {
  const intent = beginDrawerGesture(12, 0, true, 1, 'anywhere')
  assert.equal(captureDrawerGesture(intent, { ...right, dx: 8 }), false)
  assert.equal(captureDrawerGesture(intent, { ...right, dx: 9, dy: 12 }), false)
  assert.equal(captureDrawerGesture(intent, right), true)
  const steep = beginDrawerGesture(12, 0, true, 1, 'anywhere')
  assert.equal(captureDrawerGesture(steep, { ...right, dx: 20, dy: 30 }), false)
  assert.equal(captureDrawerGesture(steep, right), false)
})

test('pinch gestures and disabled navigation never get captured', () => {
  assert.equal(captureDrawerGesture(beginDrawerGesture(12, 0, false, 1, 'anywhere'), right), false)
  assert.equal(captureDrawerGesture(beginDrawerGesture(12, 0, true, 2, 'anywhere'), right), false)
  const intent = beginDrawerGesture(12, 0, true, 1, 'anywhere')
  assert.equal(captureDrawerGesture(intent, { ...right, numberActiveTouches: 2 }), false)
  assert.equal(captureDrawerGesture(intent, right), false)
})

test('a swipe in the wrong direction cannot reverse into a drawer gesture', () => {
  const opening = beginDrawerGesture(12, 0, true, 1, 'anywhere')
  assert.equal(captureDrawerGesture(opening, left), false)
  assert.equal(captureDrawerGesture(opening, right), false)
  const closing = beginDrawerGesture(360, 312, true, 1, 'anywhere')
  assert.equal(captureDrawerGesture(closing, right), false)
  assert.equal(captureDrawerGesture(closing, left), false)
})

test('a left swipe answers a message, and a right one or a scroll never does', () => {
  assert.equal(captureReplyGesture({ blocked: false }, left), true)
  assert.equal(captureReplyGesture({ blocked: true }, left), false)
  assert.equal(captureReplyGesture({ blocked: false }, { ...left, numberActiveTouches: 2 }), false)
  for (const before of [right, { dx: -4, dy: 40, numberActiveTouches: 1 }]) {
    const intent = { blocked: false }
    assert.equal(captureReplyGesture(intent, before), false)
    assert.equal(captureReplyGesture(intent, left), false)
  }
  const small = { blocked: false }
  assert.equal(captureReplyGesture(small, { ...left, dx: -8 }), false)
  assert.equal(captureReplyGesture(small, left), true)
})

test('a message follows the finger to a limit, and is answered only when it is let go far enough', () => {
  assert.equal(Math.abs(replyOffset(30)), 0)
  assert.equal(replyOffset(-40), -40)
  assert.equal(replyOffset(-900), -replyLimit)
  assert.equal(repliesAt(-55), false)
  assert.equal(repliesAt(-56), true)
})
