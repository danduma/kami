import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pressedKeys, writtenKeys } from '../src/quick/keys.ts'
import { startsAnew } from '../src/quick/session.ts'

const press = (code: string, held: string[] = [], keyCode = 0) => ({ code, keyCode, metaKey: held.includes('meta'), ctrlKey: held.includes('ctrl'), altKey: held.includes('alt'), shiftKey: held.includes('shift') })

test('keys are taken as pressed, unless other apps would lose them', () => {
  assert.equal(pressedKeys(press('Space', ['alt', 'shift']), true), 'Alt+Shift+Space')
  assert.equal(pressedKeys(press('KeyY', ['ctrl'], 90), true), 'Control+Y')
  assert.equal(pressedKeys(press('KeyY', ['ctrl'], 90), false), 'Control+Z', 'a German keyboard on Windows')
  assert.equal(pressedKeys(press('KeyK', ['meta']), true), 'Command+K')
  assert.equal(pressedKeys(press('F19'), true), 'F19')
  assert.equal(pressedKeys(press('ShiftLeft', ['shift']), true), undefined)
  for (const lost of [press('KeyK'), press('KeyK', ['shift']), press('Enter', ['meta']), press('Tab', ['alt'])]) assert.equal(pressedKeys(lost, true), false)
})
test('keys are written as on the computer they belong to', () => {
  assert.equal(writtenKeys('Alt+Shift+Space', true), '⌥⇧ Space'); assert.equal(writtenKeys('Command+K', true), '⌘K'); assert.equal(writtenKeys('F19', true), 'F19')
  assert.equal(writtenKeys('Control+Shift+Space', false), 'Ctrl+Shift+Space'); assert.equal(writtenKeys('Control+Up', false), 'Ctrl+↑')
})
test('what was said there stays for a while', () => {
  assert.equal(startsAnew({ talked: false }, 0), true)
  assert.equal(startsAnew({ talked: true, hidden: 1000 }, 60_000), false)
  assert.equal(startsAnew({ talked: true, hidden: 0 }, 11 * 60_000), true)
})
