import * as SecureStore from 'expo-secure-store'
import type { SignIn } from '../../frontend/src/api/controller'
import type { Profile } from './api'

/** Proof of one sign-in. It lasts until the user signs out, so the password is asked for once. */
export type Session = SignIn & { token: string }
/** An account this phone is signed in to. Each may be on another server. */
export type Account = Session & { server: string; mainSessionId?: string }

const key = 'kami.sessions', /** From when the app knew one account. */ oldKey = 'kami.session'

/** Tells accounts apart, also in the notifications. */
export const accountId = ({ server, userId }: Pick<Account, 'server' | 'userId'>) => server + '/' + userId
export const profileOf = ({ server, userId }: Account): Profile => ({ server, account: userId })
export const profileAccount = ({ server, account }: Profile) => ({ server, userId: account })

/** Adds an account or its new session. Its main chat stays known. */
export function withAccount(accounts: Account[], profile: Profile, { userId, token, appAccess }: Session, mainSessionId?: string): Account[] {
  const id = accountId({ server: profile.server, userId }), before = accounts.find(account => accountId(account) === id), main = mainSessionId || before?.mainSessionId
  const account = { server: profile.server, userId, token, appAccess, ...(main && { mainSessionId: main }) }
  return before ? accounts.map(item => item === before ? account : item) : [...accounts, account]
}

const isSession = (value: any): value is Session => typeof value?.userId === 'string' && typeof value.token === 'string' && typeof value.appAccess === 'string'
function read(name: string) { try { return JSON.parse(SecureStore.getItem(name) ?? 'null') } catch { return null } }

/** Read at once, so the app knows who is signed in before it draws anything. `last` tells the server of a session from before the list. */
export function loadAccounts(last?: Profile & { mainSessionId?: unknown }): Account[] {
  const saved = read(key)
  if (Array.isArray(saved)) return saved.filter(account => isSession(account) && typeof (account as Partial<Account>).server === 'string') as Account[]
  const session = read(oldKey)
  return isSession(session) && last && last.account === session.userId ? withAccount([], last, session, typeof last.mainSessionId === 'string' ? last.mainSessionId : undefined) : []
}
export function saveAccounts(accounts: Account[]) {
  try {
    // The app also reconnects in the background, while the phone is locked.
    SecureStore.setItem(key, JSON.stringify(accounts), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK })
    void SecureStore.deleteItemAsync(oldKey).catch(() => {})
  } catch { /* The accounts last as long as the app is open. */ }
}
