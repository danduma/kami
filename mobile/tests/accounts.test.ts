import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { sessions } from './sessions.ts'

const daily = { userId: 'daily', token: 't1', appAccess: 'a1' }, work = { userId: 'work', token: 't2', appAccess: 'a2' }
const home = { server: 'http://192.0.2.1:8080', account: 'daily' }, office = { server: 'https://kami.example', account: 'work' }

test('the phone keeps every account, on any server', () => {
  const stored = new Map<string, string>(), { loadAccounts, saveAccounts, withAccount } = sessions(stored)
  assert.deepEqual(loadAccounts(), [])
  saveAccounts(withAccount(withAccount([], home, daily, 'main-1'), office, work))
  assert.deepEqual(loadAccounts(), [{ server: home.server, ...daily, mainSessionId: 'main-1' }, { server: office.server, ...work }])
  // Signing in again replaces the session and keeps the main chat.
  const again = withAccount(loadAccounts(), home, { ...daily, token: 't3' })
  assert.deepEqual(again.map(({ token, mainSessionId }) => [token, mainSessionId]), [['t3', 'main-1'], ['t2', undefined]])
  // The same name on another server is another account.
  assert.equal(withAccount(again, { ...office, account: 'daily' }, daily).length, 3)
})

test('the account from before the list stays signed in', async () => {
  const stored = new Map([['kami.session', JSON.stringify(daily)]]), { loadAccounts, saveAccounts } = sessions(stored)
  const accounts = loadAccounts({ ...home, mainSessionId: 'main-1' })
  assert.deepEqual(accounts, [{ server: home.server, ...daily, mainSessionId: 'main-1' }])
  assert.deepEqual(loadAccounts(office), [], 'a session of someone else has no known server')
  saveAccounts(accounts)
  assert.deepEqual(loadAccounts(), accounts)
  assert.equal(stored.has('kami.session'), false)
})

test('Android names accounts as the app does', () => {
  const { accountId } = sessions()
  assert.equal(accountId({ server: office.server, userId: 'work' }), 'https://kami.example/work')
  const kotlin = (name: string) => readFileSync(new URL('../modules/turn-notifier/android/src/main/java/com/kami/notify/' + name, import.meta.url), 'utf8')
  assert.match(kotlin('Accounts.kt'), /val id get\(\) = "\$server\/\$name"/)
  assert.equal(kotlin('TurnNotifierModule.kt').match(/"\$server\/\$account"/g)?.length, 2)
})
