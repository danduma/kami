import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalTitle, splitDetail, type SavedApproval } from '../src/chat/cards/approval.ts'
import { eventNotes, eventRows, eventText, eventWhen, type SavedEvent } from '../src/chat/cards/event.ts'
import { permissionWords, type Permission } from '../src/kami/permissions.ts'
import locale from '../src/i18n/languages.cjs'

const now = new Date('2030-01-01T00:00:00Z')
const dinner: SavedEvent = { does: 'add', title: 'Dinner with Robin', start: '2030-03-04T19:00', end: '2030-03-04T21:00', zone: 'Asia/Singapore', tentative: true, notes: 'About seven' }
const request: SavedApproval = { id: 'r', hash: 'h', chat: 'c', kind: 'connection.request', state: 'waiting', title: 'Add “Dinner with Robin” to your calendar (lin@garden.example)?', event: dinner }
// Some versions of Intl put a narrow space before AM and PM.
const plain = (text: string) => text.replaceAll('\u202f', ' ')

test('the time is what a clock there shows, and its place is named to an owner who is elsewhere', () => {
  assert.equal(plain(eventWhen(dinner, 'en', 'Asia/Singapore', now)), 'Mon, Mar 4, 7:00 PM – 9:00 PM')
  assert.equal(plain(eventWhen(dinner, 'en', 'Europe/Lisbon', now)), 'Mon, Mar 4, 7:00 PM – 9:00 PM (Singapore time)')
  assert.equal(plain(eventWhen({ ...dinner, end: '2030-03-05T01:00', zone: 'UTC+08:00' }, 'en', 'UTC', now)), 'Mon, Mar 4, 7:00 PM – Tue, Mar 5, 1:00 AM (UTC+08:00)')
  assert.equal(eventWhen({ title: 'Fair', start: '2030-03-04', end: '2030-03-05' }, 'en', 'UTC', now), 'Mon, Mar 4 – Tue, Mar 5')
  assert.equal(eventWhen({ title: 'Fair', start: '2030-03-04', end: '2030-03-04' }, 'en', 'UTC', new Date('2029-12-31T12:00:00Z')), 'Mon, Mar 4, 2030')
  assert.equal(eventWhen({ title: 'Soon', start: 'soon' }, 'en', 'UTC', now), 'soon')
})

test('the card lists what matters, and how it was before a change', () => {
  assert.deepEqual(eventRows(dinner, 'en', 'Asia/Singapore', now).map(row => row.key), ['when', 'notes'])
  assert.deepEqual(eventNotes(dinner, 'en'), ['Tentative'])
  const change: SavedEvent = { does: 'change', title: 'Supper', start: '2030-03-04', guests: ['Bo'], told: true, more: true, was: { title: 'Dinner', start: '2030-03-04', place: 'Harbour', guests: ['Bo'] } }
  assert.deepEqual(eventRows(change, 'en', 'UTC', now), [
    { key: 'title', text: 'Supper', before: 'Dinner' }, { key: 'when', text: 'Mon, Mar 4' }, { key: 'where', text: '–', before: 'Harbour' }, { key: 'guests', text: 'Bo' },
  ])
  assert.deepEqual(eventNotes(change, 'en'), [eventText('en', 'told'), eventText('en', 'more')])
  assert.deepEqual(eventNotes({ ...change, told: false, more: false }, 'en'), [eventText('en', 'untold')])
})

test('the question is in the owner’s language, and names somebody else who asks', () => {
  assert.equal(approvalTitle(request, 'en'), 'Add “Dinner with Robin” to your calendar?')
  assert.equal(approvalTitle({ ...request, shared: { person: 'Bob' } }, 'en'), request.title)
  assert.equal(approvalTitle({ ...request, event: undefined }, 'en'), request.title)
  for (const { id } of locale.languages) for (const key of eventKeys) {
    assert.ok(eventText(id, key), id + ' ' + key)
    if (key === 'add' || key === 'before' || key === 'zone') assert.match(eventText(id, key, '$& X'), /\$& X/)
    if (id !== 'en' && key !== 'notes') assert.notEqual(eventText(id, key), eventText('en', key), id + ' ' + key)
  }
})
const eventKeys = ['add', 'change', 'delete', 'doAdd', 'doChange', 'doDelete', 'when', 'where', 'guests', 'notes', 'title', 'before', 'repeats', 'tentative', 'told', 'untold', 'more', 'exact', 'always', 'covers', 'may', 'zone'] as const

test('the request itself is apart from its plain lines, also those of older Hosts', () => {
  assert.deepEqual(splitDetail('Deletes: api.example.com/tasks/1\n\nThe exact request:\nDELETE https://api.example.com/tasks/1'), { plain: 'Deletes: api.example.com/tasks/1', exact: 'DELETE https://api.example.com/tasks/1' })
  assert.deepEqual(splitDetail('To: Ana\n\nThe first request that changes something:\nPOST https://x'), { plain: 'To: Ana', exact: 'POST https://x' })
  assert.deepEqual(splitDetail('DELETE https://api.example.com'), { plain: 'DELETE https://api.example.com', exact: '' })
})

test('what is allowed in every chat is named in the owner’s language', () => {
  const row: Permission = { kind: 'task', id: 's', title: 'Google', account: 'lin@garden.example', reach: 'free', always: 'Add and change calendar events without guests', anywhere: 'events' }
  assert.deepEqual(permissionWords(row, [], text => text, 'de'), ['lin@garden.example', eventText('de', 'may')])
  assert.deepEqual(permissionWords({ ...row, anywhere: 'later' }, [], text => text, 'en').at(-1), 'May do this: Add and change calendar events without guests')
})
