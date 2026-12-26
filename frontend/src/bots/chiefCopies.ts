import { savedAccount } from '../savedAccount'

/** The bot that was on the screen last, before anyone signs in. Each account has a copy of its own too. */
const lastKey = 'kami.chief', keyOf = (account: string) => lastKey + ':' + account
function read(key: string) { try { return localStorage.getItem(key) } catch { return null } }

export const chiefCopy = (account: string) => read(keyOf(account))
/** What this tab draws first. */
export function firstChief() {
  const account = savedAccount()?.userId
  return (account && chiefCopy(account)) ?? read(lastKey)
}
export function keepChief(text: string, account: string) {
  try {
    localStorage.setItem(lastKey, text)
    if (account) localStorage.setItem(keyOf(account), text)
  } catch { /* Keep the choice for this window. */ }
}
export function forgetChief(account: string) { try { localStorage.removeItem(keyOf(account)) } catch { /* Nothing was kept. */ } }
export const isChiefKey = (key: string | null) => key === lastKey || !!key?.startsWith(lastKey + ':')
