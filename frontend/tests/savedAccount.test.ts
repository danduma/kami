import test from 'node:test'
import assert from 'node:assert/strict'
import { forgetAccount, saveAccount, savedAccount, savedAccounts } from '../src/savedAccount.ts'

function use(name: 'localStorage' | 'sessionStorage', value: unknown) { Object.defineProperty(globalThis, name, { configurable: true, value }) }
function storage(values = new Map<string, string>()) {
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) }
}
const daily = { userId: 'daily-bot', appAccess: 'key' }, work = { userId: 'work', appAccess: 'other' }

test('the account survives a reload until it is left', () => {
  const values = new Map<string, string>()
  use('localStorage', storage(values)); use('sessionStorage', storage())
  assert.equal(savedAccount(), undefined)
  saveAccount(daily)
  assert.deepEqual(savedAccount(), daily)
  saveAccount({ ...daily, paused: true })
  assert.deepEqual(savedAccount(), { ...daily, paused: true })
  forgetAccount(daily.userId)
  assert.equal(savedAccount(), undefined)
  assert.equal(values.size, 0)
  for (const value of ['daily-bot', '{"userId":"../Not Valid","appAccess":"key"}', '{"userId":"daily-bot"}', 'null']) {
    values.set('kami.web-account', value)
    values.set('kami.web-accounts', value)
    assert.equal(savedAccount(), undefined, value)
  }
})

test('each tab keeps its account, and a new one begins with the last', () => {
  const personal = storage(), business = storage()
  use('localStorage', storage()); use('sessionStorage', personal)
  saveAccount(daily)
  use('sessionStorage', business)
  assert.deepEqual(savedAccount(), daily)
  saveAccount(work)
  assert.deepEqual(savedAccounts(), [daily, work])
  assert.deepEqual(savedAccount(), work)
  use('sessionStorage', personal)
  assert.deepEqual(savedAccount(), daily)
  use('sessionStorage', storage())
  assert.deepEqual(savedAccount(), work)
  // Signing out of one leaves the other, here and in its own tab.
  forgetAccount('work')
  assert.deepEqual(savedAccounts(), [daily])
  use('sessionStorage', business)
  assert.deepEqual(savedAccount(), daily)
})

test('a device that knew one account keeps it when another is added', () => {
  use('localStorage', storage(new Map([['kami.web-account', JSON.stringify(daily)]]))); use('sessionStorage', storage())
  saveAccount(work)
  assert.deepEqual(savedAccounts(), [daily, work])
})

test('blocked storage does not stop the app from opening', () => {
  const blocked = () => { throw new Error('blocked') }
  for (const name of ['localStorage', 'sessionStorage'] as const) use(name, { getItem: blocked, setItem: blocked, removeItem: blocked })
  assert.equal(savedAccount(), undefined)
  assert.doesNotThrow(() => { saveAccount(daily); forgetAccount(daily.userId) })
})
