import assert from 'node:assert/strict'
import { test } from 'node:test'
import { find } from '../src/layout/find.ts'
import { shortcutOf } from '../src/layout/shortcuts.ts'
import { PanelTabs } from '../src/panel/tabs.ts'
import { panelWidth, savedWanted, wantedOf } from '../src/panel/size.ts'
import { rowTime } from '../src/topics/rowTime.ts'
import { changedBlocks } from '../src/documents/editor/changes.ts'
import { readAbout, withAbout, type About } from '../src/chat/about.ts'

test('search finds every word, without accents, and the best title first', () => {
  const rows = [{ title: 'Notes on Évora', also: 'Travel' }, { title: 'Travel' }, { title: 'A travel budget' }, { title: 'Bread' }]
  assert.deepEqual(find(rows, 'travel').map(row => row.title), ['Travel', 'A travel budget', 'Notes on Évora'])
  assert.deepEqual(find(rows, 'evora travel').map(row => row.title), ['Notes on Évora'])
  assert.equal(find(rows, ' ').length, 4); assert.equal(find(rows, 'x').length, 0); assert.equal(find(rows, '', 2).length, 2)
})
test('shortcuts go by the place of the key, and leave bold to a text', () => {
  const key = (code: string, more = {}) => ({ code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...more })
  assert.equal(shortcutOf(key('KeyK'), true, true), 'search'); assert.equal(shortcutOf(key('KeyB'), false, true), 'sidebar'); assert.equal(shortcutOf(key('KeyB'), true, true), undefined)
  assert.equal(shortcutOf(key('KeyB', { altKey: true }), true, true), 'panel'); assert.equal(shortcutOf(key('KeyK', { shiftKey: true }), false, true), undefined)
  assert.equal(shortcutOf(key('KeyK'), false, false), undefined); assert.equal(shortcutOf(key('KeyK', { metaKey: false, ctrlKey: true }), false, false), 'search')
})
test('the panel is as the owner left it after the last document is closed', () => {
  const kept: boolean[] = [], panel = new PanelTabs(false, open => kept.push(open))
  const open = (id: string) => panel.document({ id, name: id + '.md' } as never)
  open('a'); open('b'); panel.app('habits'); assert.deepEqual(panel.get().tabs.map(tab => tab.key), ['work', 'document/a', 'document/b', 'app/habits']); assert.equal(panel.get().active, 'app/habits')
  open('a'); assert.equal(panel.get().tabs.length, 4); assert.equal(panel.get().active, 'document/a')
  panel.close('document/a'); assert.equal(panel.get().active, 'document/b')
  panel.close('app/habits'); assert.equal(panel.get().active, 'document/b')
  panel.close('document/b'); assert.equal(panel.get().open, false); assert.deepEqual(kept, [])
  panel.close('work'); assert.equal(panel.get().tabs.length, 1)
  panel.work(); assert.equal(panel.showsWork, true); open('a'); panel.close('document/a'); assert.equal(panel.showsWork, true)
  panel.work(); assert.equal(panel.get().open, false); assert.deepEqual(kept, [true, false])
  for (let n = 0; n < 12; n++) open('d' + n)
  assert.equal(panel.get().tabs.length, 8); assert.equal(panel.get().tabs[0].kind, 'work'); assert.equal(panel.get().active, 'document/d11')
})
test('the chat keeps its room beside the panel', () => {
  assert.equal(panelWidth('work', 1200, 340), 340); assert.equal(panelWidth('work', 700, 480), 300); assert.equal(panelWidth('work', 500, 340), 280)
  assert.equal(panelWidth('part', 1400, .56), 784); assert.equal(panelWidth('part', 1000, .85), 600); assert.equal(panelWidth('part', 700, .56), 420)
  assert.equal(wantedOf('part', 600, 1200), .5); assert.equal(savedWanted('part', '0.5'), .5); assert.equal(savedWanted('part', '600'), .56); assert.equal(savedWanted('work', null), 340)
})
test('a list shows when something happened as short as it can', () => {
  const now = new Date(2026, 4, 14, 18, 0), at = (...parts: [number, number, number, number]) => rowTime(new Date(...parts).toISOString(), 'en-GB', now)
  assert.equal(at(2026, 4, 14, 9), '9:00'); assert.equal(at(2026, 4, 13, 23), 'Wed'); assert.equal(at(2026, 4, 2, 9), '2 May'); assert.equal(at(2025, 10, 2, 9), 'Nov 2025'); assert.equal(rowTime('', 'en', now), '')
})
test('what a message is about is read back as it was', () => {
  const all: About[] = [{ kind: 'document', name: 'Lisbon plan', path: 'Travel/lisbon-plan.md', quote: 'Tram 28\n\nup to Graça' }, { kind: 'document', name: 'Offer (2)', path: 'Work/offer (2).md' }, { kind: 'document', name: 'Notes', quote: 'one' }, { kind: 'window', app: 'Safari', title: 'Night trains (2)' }, { kind: 'window', app: 'Notes' }]
  for (const about of all) assert.deepEqual(readAbout(withAbout('Is it\n> quiet?', about)), { about, text: 'Is it\n> quiet?' })
  for (const text of ['About Lisbon: when?', 'While I am in Lisbon, call me', '> quote\n\nhi', 'About “Plan”:\nmore']) assert.deepEqual(readAbout(text), { text })
})
test('only what is new or different in a document is marked', () => {
  const blocks = (text: string) => [...text].map((look, n) => ({ look, from: n, to: n + 1 })), changed = (before: string, next: string) => changedBlocks(blocks(before), blocks(next)).map(block => block.look + block.from).join(' ')
  assert.equal(changed('abc', 'abc'), ''); assert.equal(changed('abc', 'aXc'), 'X1'); assert.equal(changed('abc', 'abcd'), 'd3'); assert.equal(changed('abc', 'ac'), ''); assert.equal(changed('aab', 'aaab').length, 2); assert.equal(changed('', 'ab'), 'a0 b1')
})
