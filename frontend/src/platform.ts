import type { LoopbackReceiver } from './extensions/useLoopbackAuthorization.ts'
import type { Language } from './i18n/languages.cjs'
import type { Notice } from './desktop/notices.ts'

/** Which pages the desktop app shows: `none` if its Kami has no changed ones, `off` if it has and the app shows its own. */
export type Pages = 'none' | 'off' | 'on'
export type ServerProblem = 'invalid' | 'unreachable'

/** How much of a mini app has come to this computer. `waiting`: its server is out of reach, and it goes on by itself. */
export type AppArrival = { loaded: number; total: number; waiting: boolean }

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
  /** Shows a notice of a chat outside the window. `named` tells several accounts apart. */
  onNotice?(notice: Omit<Notice, 'seq'>, account: string, named: boolean, name?: string): void
  oauth?: LoopbackReceiver
  /** The desktop app has a copy of the pages. A Kami that its owner changed has others, which it can show instead. */
  pages?: { look(): Promise<Pages>; show(on: boolean): Promise<void> }
  /** The desktop app keeps the files of mini apps, and brings them before they are opened. */
  apps?: {
    keep(value: { userId: string; access: string; apps: { app: string; build: string }[] }): void
    /** After signing out. */
    forget(userId: string): void
    /** Tells how much has arrived, and nothing if all is there. */
    follow(app: string, build: string, listener: (arrival?: AppArrival) => void): () => void
  }
}

export const platform: Platform = {
  desktop: false,
  storage: 'kami.web',
  origin: () => typeof window === 'undefined' ? '' : window.location.origin,
  streamHeaders: () => ({}),
}
export function setPlatform(value: Partial<Platform>) { Object.assign(platform, value) }
