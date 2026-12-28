import assert from 'node:assert/strict'
import test from 'node:test'
import { ActivityManager } from '../src/kami/ActivityManager.ts'
import { activityDays, comingUp, dayTitle, kamiStatus, newestOfApps, placeIn, rowText, type Activity, type ActivityPage } from '../src/kami/activity.ts'
import { PermissionsManager, permissionWords, reachText, type Permission, type PermissionCalls } from '../src/kami/permissions.ts'

const t = (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))
const noon = new Date(2026, 11, 28, 12).getTime(), hour = 3_600_000
const entry = (id: string, at: number, more: Partial<Activity> = {}): Activity => ({ id, kind: 'task', at, title: id, state: 'done', ...more })
const change = (id: string, at: number, more: Partial<Activity> = {}) => entry(id, at, { kind: 'change', connection: 'mail', name: 'Mail', chat: 'a', ...more })

test('changes next to each other in one account and chat are one row, and never across a day', () => {
  const midnight = new Date(2026, 11, 28).getTime()
  const days = activityDays([change('c5', noon + 5), change('c4', noon + 4), change('other', noon + 3, { chat: 'b' }), change('c3', midnight + 1), change('c2', midnight - 1), change('c1', midnight - 2)])
  assert.deepEqual(days.map(day => day.rows.map(row => row.entries.map(item => item.id))), [[['c5', 'c4'], ['other'], ['c3']], [['c2', 'c1']]])
  assert.equal(rowText(days[0].rows[0], t, 'en').title, '2 changes in Mail')
  // The key stays while newer changes join.
  assert.equal(activityDays([change('c6', noon + 6), change('c5', noon + 5), change('c4', noon + 4)])[0].rows[0].key, days[0].rows[0].key)
})
test('a day is called as the owner would call it', () => {
  const now = new Date(2026, 11, 28, 0, 30)
  assert.equal(dayTitle(new Date(2026, 11, 28, 0, 1).getTime(), 'en', t, now), 'Today')
  assert.equal(dayTitle(new Date(2026, 11, 27, 23, 59).getTime(), 'en', t, now), 'Yesterday')
  assert.equal(dayTitle(new Date(2026, 11, 20, 9).getTime(), 'en', t, now), 'Sunday, December 20')
  assert.match(dayTitle(new Date(2025, 11, 20, 9).getTime(), 'en', t, now), /2025/)
})
test('a row says in words what did not go well, and who decided', () => {
  const text = (more: Partial<Activity>) => rowText({ key: '', entries: [entry('x', noon, { kind: 'approval', ...more })] }, t, 'en')
  assert.equal(text({ state: 'refused' }).state, 'You refused this')
  assert.equal(text({ state: 'refused', person: 'Lin' }).state, 'Lin refused this')
  assert.equal(text({ state: 'unclear' }).state, 'It is not clear if this happened')
  assert.match(text({ person: 'Lin', name: 'Mail', chatTitle: 'Garden' }).place, / · Mail · Garden · Allowed by Lin$/)
})
test('an entry leads to its place in the chat, unless the chat is gone', () => {
  assert.deepEqual(placeIn(entry('approval:7', 1, { kind: 'approval', chat: 'a' })), { chat: 'a', id: '7', seq: undefined })
  assert.deepEqual(placeIn(entry('task:7', 1, { task: '7', chat: 'a' })), { chat: 'a', id: '7', seq: undefined })
  assert.deepEqual(placeIn(entry('scheduled:7', 1, { kind: 'scheduled', message: 'm', seq: 4, chat: 'a' })), { chat: 'a', id: 'm', seq: 4 })
  assert.equal(placeIn(entry('site:7', 1, { kind: 'site' })), undefined)
})
test('only the newest task of an app can be undone', () => {
  assert.deepEqual([...newestOfApps([entry('3', 3, { app: 'a' }), entry('2', 2, { app: 'b' }), entry('1', 1, { app: 'a' })])], ['3', '2'])
})
test('the line about Kami is true', () => {
  const status = (more: object) => kamiStatus({ connected: true, tasks: 0, answering: false, ...more }, t, 'en', noon)
  assert.equal(status({ connected: false, tasks: 2 }), 'Not connected')
  assert.equal(status({ tasks: 2, answering: true }), 'Working on 2 things')
  assert.equal(status({ answering: true }), 'Writing an answer')
  assert.equal(status({ check: noon - 1 }), 'Ready')
  assert.match(status({ check: noon + hour }), /^Next check at 01:00/)
  assert.match(status({ check: noon + 24 * hour }), /Tue/)
})
test('the next three tasks come up, without those that are over or paused', () => {
  const task = (id: string, day: number, status = 'active') => ({ status, record: { id, scheduledAt: new Date(2027, 0, day).toISOString() } }) as never
  assert.deepEqual(comingUp([task('d', 9), task('a', 1), task('p', 1, 'paused'), task('c', 5), task('b', 2)]).map(({ record }) => record.id), ['a', 'b', 'c'])
})

/** A Host whose answers come when the test lets them. */
function host() {
  const asked: { before?: string; answer: (page: ActivityPage) => Promise<void>; fail: () => Promise<void> }[] = []
  const settle = () => new Promise<void>(resolve => setTimeout(resolve))
  const manager = new ActivityManager({ detail: async id => 'detail of ' + id, schedules: async () => [], page: before => new Promise((resolve, reject) => {
    asked.push({ before, answer: page => { resolve(page); return settle() }, fail: () => { reject(new Error()); return settle() } })
  }) })
  return { manager, asked, ids: () => manager.get().entries.map(item => item.id) }
}
test('a late answer never replaces a newer one, and a failure keeps the list', async () => {
  const { manager, asked, ids } = host()
  void manager.refresh(); void manager.refresh()
  await asked[1].answer({ entries: [entry('new', 2)] }); await asked[0].answer({ entries: [entry('old', 1)] })
  assert.deepEqual(ids(), ['new'])
  void manager.refresh(); await asked[2].fail()
  assert.deepEqual(ids(), ['new']); assert.equal(manager.get().failed, true)
})
test('older pages stay when newer entries come, and a task that ran again is there once', async () => {
  const { manager, asked, ids } = host()
  void manager.refresh(); await asked[0].answer({ entries: [entry('d', 4), entry('c', 3)], next: '3~c' })
  void manager.more(); void manager.more()
  assert.equal(asked.length, 2); assert.equal(asked[1].before, '3~c')
  await asked[1].answer({ entries: [entry('b', 2), entry('a', 1)] })
  void manager.refresh(); await asked[2].answer({ entries: [entry('a', 5), entry('d', 4)], next: '4~d' })
  assert.deepEqual(ids(), ['a', 'd', 'c', 'b']); assert.equal(manager.get().next, undefined)
  // One that was taken away is not kept.
  void manager.refresh(); await asked[3].answer({ entries: [entry('a', 5), entry('c', 3)], next: '3~c' })
  assert.deepEqual(ids(), ['a', 'c', 'b'])
})
test('after a gap the list begins again, and an old page is not put below it', async () => {
  const { manager, asked, ids } = host()
  void manager.refresh(); await asked[0].answer({ entries: [entry('b', 2), entry('a', 1)], next: '1~a' })
  void manager.more(); void manager.refresh()
  await asked[2].answer({ entries: [entry('z', 9), entry('y', 8)], next: '8~y' }); await asked[1].answer({ entries: [entry('0', 0)] })
  assert.deepEqual(ids(), ['z', 'y']); assert.equal(manager.get().next, '8~y'); assert.equal(manager.get().older, '')
})
test('a kind that could not be read stays as it was', async () => {
  const { manager, asked, ids } = host()
  void manager.refresh(); await asked[0].answer({ entries: [entry('t', 3), change('c', 2)] })
  void manager.refresh(); await asked[1].answer({ entries: [change('d', 4), change('c', 2)], missing: ['task'] })
  assert.deepEqual(ids(), ['d', 't', 'c'])
})

const grants = { allowAsk: true, allowJobs: false, networkOrigins: ['https://weather.example'], connections: ['mail'], allowConnectionWrites: true }
const account: Permission = { kind: 'account', id: 'mail', title: 'Mail', reach: 'free', access: 'write', account: 'lin@garden.example' }
test('the permissions say what they reach', () => {
  const app: Permission = { kind: 'app', id: 'garden', title: 'Garden', reach: 'free', grants }
  assert.deepEqual(permissionWords(app, [account, app], t, 'en'), ['Uses Mail', 'Reaches https://weather.example'])
  assert.equal(reachText([account, app], t), 'Never asks in one account')
  assert.equal(reachText([{ ...account, reach: 'asks' }], t), 'Asks before what can’t be undone')
})
test('a changed row stays in its place, and an app that lost its last permission can get it back', async () => {
  let rows: Permission[] = [account, { kind: 'app', id: 'garden', title: 'Garden', reach: 'reads', grants: { ...grants, connections: [], networkOrigins: [] } }]
  const saved: unknown[] = []
  const manager = new PermissionsManager({ list: async () => ({ permissions: rows, typedYes: false }),
    access: async (_: string, access: 'read') => { rows = rows.map(row => row.id === 'mail' ? { ...row, access, reach: 'reads' } : row) },
    grants: async (_: string, next: unknown) => { saved.push(next); rows = rows.filter(row => row.kind !== 'app') } } as unknown as PermissionCalls)
  manager.open(); await new Promise(resolve => setTimeout(resolve))
  await manager.access(manager.get().permissions![0], 'read')
  assert.deepEqual(manager.groups().map(group => [group.reach, group.rows.map(row => row.access)]), [['free', ['read']], ['reads', [undefined]]])
  await manager.grant(manager.get().permissions![1], 'allowAsk', false)
  assert.equal((saved[0] as typeof grants).allowAsk, false)
  assert.equal(manager.get().permissions!.find(row => row.kind === 'app')!.grants!.allowAsk, false)
  manager.open(); await new Promise(resolve => setTimeout(resolve))
  assert.equal(manager.get().permissions!.length, 1)
})
