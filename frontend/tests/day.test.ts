import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beginsHere, dayOf, pickUp, restOfDay } from '../src/day/day.ts'
import type { Schedule } from '../src/tasks/schedules.ts'
import { applySessionEvent, emptyTranscript } from '../src/chat/transcript.ts'

const at = (day: number, hour: number, minute = 0) => new Date(2027, 2, day, hour, minute).getTime(), iso = (time: number) => new Date(time).toISOString()

test('a day begins in the morning, not at midnight', () => {
  assert.equal(dayOf(at(3, 23)), dayOf(at(4, 2))); assert.notEqual(dayOf(at(4, 2)), dayOf(at(4, 6)))
  assert.equal(beginsHere(at(3, 22), at(4, 1)), false); assert.equal(beginsHere(at(3, 22), at(4, 8)), true); assert.equal(beginsHere(at(4, 7), at(4, 23)), false); assert.equal(beginsHere(undefined, at(4, 8)), true)
})
test('what is left of today is in the order of the clock', () => {
  const task = (id: string, time: number, status = 'active') => ({ record: { id, title: id, scheduledAt: iso(time) }, status }) as Schedule
  const entries = [{ id: '1', title: 'Dinner', starts: iso(at(4, 19)) }, { id: '2', title: 'Over', starts: iso(at(4, 7)), ends: iso(at(4, 8)) }, { id: '3', title: 'Going on', starts: iso(at(4, 8)), ends: iso(at(4, 10)) },
    { id: '4', title: 'Fair', starts: '2027-03-04', ends: '2027-03-05', wholeDay: true }, { id: '5', title: 'Tomorrow', starts: iso(at(5, 8)) }]
  const rows = restOfDay(entries, [task('Report', at(4, 17)), task('Early', at(4, 7)), task('Paused', at(4, 18), 'paused'), task('Next', at(5, 9)), { record: { id: 'x', title: 'News', scheduledAt: '' }, status: 'active' } as Schedule], at(4, 9))
  assert.deepEqual(rows.map(row => row.title), ['Fair', 'Going on', 'Report', 'Dinner'])
})
test('chats, documents and apps to go on with, the newest first', () => {
  const row = (kind: 'chat' | 'document' | 'app', time: number) => ({ kind, at: time })
  const found = pickUp([row('document', 9), row('document', 8), row('document', 7), row('app', 6), row('app', 5), row('chat', 4), row('chat', 3), row('chat', NaN)])
  assert.deepEqual(found.map(item => item.at), [9, 8, 6, 4, 3])
})
test('a chat knows when its owner last wrote', () => {
  const said = (seq: number, time: number, source: string) => ({ seq, time, type: 'user/message', data: { id: 'm' + seq, source, blocks: [{ id: 'b' + seq, type: 'text', text: 'x' }] } })
  const state = [said(1, 100, 'user'), said(2, 200, 'schedule')].reduce(applySessionEvent, emptyTranscript())
  assert.equal(state.ownerAt, 100)
})
