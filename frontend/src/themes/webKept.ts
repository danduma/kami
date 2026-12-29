import { platform } from '../platform'
import type { KeptThemes } from './store'

const key = (account: string) => platform.storage + '-themes/' + account
export const webThemes = (account: string): KeptThemes => ({
  read: () => JSON.parse(localStorage.getItem(key(account)) ?? 'null'),
  write: view => localStorage.setItem(key(account), JSON.stringify(view)),
})
export function forgetThemes(account: string) { try { localStorage.removeItem(key(account)) } catch { /* Nothing was kept. */ } }
