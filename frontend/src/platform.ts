import type { LoopbackReceiver } from './extensions/useLoopbackAuthorization.ts'
import type { Language } from './i18n/languages.cjs'

export type ServerProblem = 'invalid' | 'unreachable'

/** What differs between the browser and the desktop app, which render the same interface. */
export type Platform = {
  desktop: boolean
  /** Prefix of the preferences kept on this device. */
  storage: string
  /** Address of the Controller that receives requests. */
  origin(): string
  /** Extra headers that identify this device on the event stream. */
  streamHeaders(): Record<string, string>
  /** Uses Kami at another address, and starts anew there. In the browser the page's own address says which one. */
  changeServer?(address: string): Promise<ServerProblem | undefined>
  systemLanguage?: Language
  onLanguage?(language: Language): void
  /** Something happened in a chat that may need the user. `named` tells several accounts apart. */
  onAttention?(sessionId: string, kind: 'approval' | 'question' | 'completed', account: string, named: boolean): void
  oauth?: LoopbackReceiver
}

export const platform: Platform = {
  desktop: false,
  storage: 'kami.web',
  origin: () => typeof window === 'undefined' ? '' : window.location.origin,
  streamHeaders: () => ({}),
}
export function setPlatform(value: Partial<Platform>) { Object.assign(platform, value) }
