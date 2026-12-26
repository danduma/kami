import { platform } from './platform.ts'
import type { SignIn } from './api/controller.ts'

/** An account this device is signed in to. The session itself is an HttpOnly cookie. */
export type SavedAccount = SignIn & {
  /** The Host was stopped here, so a reload must not start it again. */
  paused?: boolean
}

/** The account that was opened last, and all of them. */
const lastKey = () => platform.storage + '-account', listKey = () => platform.storage + '-accounts'
/** Each browser tab keeps the account it shows. */
const tabKey = () => platform.storage + '-tab-account'
const accountName = /^[a-z0-9][a-z0-9_-]{0,63}$/

/** Storage can be off, and then the open account lasts as long as the window. */
function attempt<T>(use: () => T, otherwise: T) { try { return use() } catch { return otherwise } }
function read(value: unknown): SavedAccount | undefined {
  const { userId, appAccess, paused } = (value ?? {}) as Partial<SavedAccount>
  if (typeof userId !== 'string' || !accountName.test(userId) || typeof appAccess !== 'string') return undefined
  return { userId, appAccess, ...(paused === true && { paused }) }
}
const stored = (key: string) => attempt(() => JSON.parse(localStorage.getItem(key) ?? 'null') as unknown, null)

/** Every account this device is signed in to, by name. */
export function savedAccounts(): SavedAccount[] {
  const list = stored(listKey()), found = new Map<string, SavedAccount>()
  // Devices that knew only one account have no list.
  for (const value of [stored(lastKey()), ...(Array.isArray(list) ? list : [])]) {
    const account = read(value)
    if (account) found.set(account.userId, account)
  }
  return [...found.values()].sort((a, b) => a.userId < b.userId ? -1 : 1)
}

/** The account of this tab. A new tab begins with the one that was opened last. */
export function savedAccount(): SavedAccount | undefined {
  const accounts = savedAccounts(), tab = attempt(() => sessionStorage.getItem(tabKey()), null), last = read(stored(lastKey()))
  return accounts.find(({ userId }) => userId === tab) ?? accounts.find(({ userId }) => userId === last?.userId) ?? accounts[0]
}

function keep(accounts: SavedAccount[], last?: SavedAccount) {
  attempt(() => {
    if (accounts.length) localStorage.setItem(listKey(), JSON.stringify(accounts))
    else localStorage.removeItem(listKey())
    if (last) localStorage.setItem(lastKey(), JSON.stringify(last))
    else localStorage.removeItem(lastKey())
  }, undefined)
}

/** Shows an account in this tab and remembers it. */
export function saveAccount(account: SavedAccount) {
  keep([...savedAccounts().filter(({ userId }) => userId !== account.userId), account], account)
  attempt(() => sessionStorage.setItem(tabKey(), account.userId), undefined)
}

/** Forgets an account that was signed out. The others stay. */
export function forgetAccount(userId: string) {
  const accounts = savedAccounts().filter(account => account.userId !== userId), last = read(stored(lastKey()))
  keep(accounts, accounts.find(account => account.userId === last?.userId) ?? accounts[0])
  attempt(() => { if (sessionStorage.getItem(tabKey()) === userId) sessionStorage.removeItem(tabKey()) }, undefined)
}

/** Reports that another tab signed in or out. */
export function onAccountsChanged(listener: () => void) {
  const changed = (event: StorageEvent) => { if (event.key === null || event.key === listKey()) listener() }
  window.addEventListener('storage', changed)
  return () => window.removeEventListener('storage', changed)
}
