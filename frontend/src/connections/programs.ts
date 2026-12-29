// The programs beside Kami, as the page Connectors shows them on the web and the phone.
import type { ProgramText } from './programText.ts'

export type ProgramCopy = { name: string; at: string; size: number }
export type Program = {
  id: string; name: string; category: string; about: string; licence: string; site: string; hosted?: string; version: string; memory: number; disk: number
  /** It needs a mail address for its first account. */
  needsEmail?: boolean
  /** What this computer lacks for it. */
  tight?: 'disk' | 'memory' | 'both'
  first: string
  /** Empty unless it is installed. */
  state?: 'fetching' | 'starting' | 'running' | 'stopped' | 'copying' | 'updating' | 'loading' | 'removing' | 'failed'
  problem?: string; runs?: string; address?: string; local?: boolean; own?: boolean; account?: string; service: string; linked?: boolean; copies: ProgramCopy[]
}
export type Programs = { programs: Program[]; room: { free: number; reserve: number; memory: number; freeMemory: number }; unavailable?: string }
export type ProgramWish = { email?: string; fresh?: boolean; address?: string; copy?: string; forget?: boolean }

type Send = <T>(path: string, options?: RequestInit) => Promise<T>
const path = '/v1/connectors/programs'
export const programCalls = (send: Send) => ({
  list: (signal?: AbortSignal) => send<Programs>(path, { signal }),
  password: (id: string) => send<{ password: string }>(`${path}/${encodeURIComponent(id)}/account`),
  run: (id: string, action: 'install' | 'address' | 'start' | 'stop' | 'copy' | 'restore' | 'remove', wish: ProgramWish = {}) =>
    send<unknown>(`${path}/${encodeURIComponent(id)}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(wish) }),
})

/** Whether it is there. One that never started is not, although it says why. */
export const isInstalled = (one: Program) => !!one.state && (one.state !== 'failed' || !!one.address)
export const isBusy = (one: Program) => ['fetching', 'starting', 'copying', 'updating', 'loading', 'removing'].includes(one.state ?? '')
/** A newer version is there for one that runs. */
export const hasUpdate = (one: Program) => isInstalled(one) && !!one.runs && one.runs !== one.version

const states: Record<NonNullable<Program['state']>, ProgramText> = { fetching: 'fetching', starting: 'starting', running: 'running', stopped: 'stopped', copying: 'copying', updating: 'updating', loading: 'restoring', removing: 'removing', failed: 'failed' }
export const stateWord = (one: Program): ProgramText | undefined => one.state && states[one.state]

export function sizeText(bytes: number, language: string) {
  const large = bytes >= 1e9
  return new Intl.NumberFormat(language, { style: 'unit', unit: large ? 'gigabyte' : 'megabyte', maximumFractionDigits: large ? 1 : 0 }).format(bytes / (large ? 1e9 : 1e6))
}
