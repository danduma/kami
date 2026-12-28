import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalAnswer, type SavedApproval } from '../src/chat/cards/approval.ts'
import { canSave, lessonText, saidWhere, undoProblem, type Lesson, type LessonKey } from '../src/chat/cards/lesson.ts'
import { activityApi, rowText, type Activity } from '../src/kami/activity.ts'
import { ActivityManager } from '../src/kami/ActivityManager.ts'
import locale from '../src/i18n/languages.cjs'

const lesson: Lesson = { kind: 'rule', text: 'Short mails.', said: [{ text: 'Too long', chat: 'Garden', at: Date.UTC(2026, 4, 3, 12) }] }
const request: SavedApproval = { id: 'r1', hash: 'h', chat: 'c', kind: 'memory.lesson', state: 'waiting', title: 'Short mails', lesson }

test('the words of the owner go with the answer, also when they take a rule out', () => {
  assert.deepEqual(approvalAnswer(request, true).body, { allow: true, hash: 'h' })
  assert.deepEqual(approvalAnswer(request, true, false, 'At most four sentences.').body, { allow: true, hash: 'h', draft: { to: '', body: 'At most four sentences.' } })
  assert.deepEqual(approvalAnswer(request, true, false, '').body, { allow: true, hash: 'h', draft: { to: '', body: '' } })
})
test('only a rule that is there can be emptied', () => {
  assert.equal(canSave(lesson, ' '), false)
  assert.equal(canSave({ ...lesson, kind: 'change', old: 'Long mails.' }, ''), true)
  assert.equal(canSave({ ...lesson, kind: 'change', old: 'Long mails.' }, 'Long mails. '), false)
})
test('every language has all words', () => {
  const keys: LessonKey[] = ['ask', 'everywhere', 'topic', 'before', 'now', 'gone', 'said', 'hint', 'no', 'undone', 'undo', 'changed', 'failed']
  for (const { id } of locale.languages) for (const key of keys) {
    const text = lessonText(id, key, '$& Garden')
    assert.ok(text)
    if (key === 'topic' || key === 'undo') assert.ok(text.includes('$& Garden'), id + ': ' + key)
    if (id !== 'en') assert.notEqual(text, lessonText('en', key, '$& Garden'), id + ': ' + key)
  }
  assert.equal(saidWhere({ chat: '', at: lesson.said![0].at }, 'en'), 'May 3')
})
test('what Kami learned is undone from the list, which then says so', async () => {
  const entry: Activity = { id: 'approval:r1', kind: 'approval', at: 1, title: 'Short mails', state: 'done', lesson: 'l/1' }, calls: string[] = []
  const manager = new ActivityManager(activityApi((async (path: string, init?: RequestInit) => {
    calls.push((init?.method ?? 'GET') + ' ' + path)
    return init ? undefined : { entries: [{ ...entry, ...(calls.length > 1 && { undone: true }) }] }
  }) as Parameters<typeof activityApi>[0]))
  await manager.refresh()
  await manager.unlearn('l/1')
  assert.deepEqual(calls, ['GET /v1/activity', 'DELETE /v1/memory/lessons/l%2F1', 'GET /v1/activity'])
  const [shown] = manager.get().entries, t = (text: string) => text
  assert.equal(rowText({ key: '', entries: [shown] }, t, 'en').state, 'Undone')
  assert.equal(rowText({ key: '', entries: [entry] }, t, 'en').state, '')
  assert.equal(undoProblem({ status: 409 }), 'changed')
  assert.equal(undoProblem(new Error('offline')), 'failed')
})
