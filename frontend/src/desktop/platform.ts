import type { ClientIdentity } from '../clients/identity'
import { clientIdentityHeader, encodeClientIdentity } from '../clients/identity'
import type { LoopbackReceiver } from '../extensions/useLoopbackAuthorization'
import type { Language } from '../i18n/languages.cjs'
import { setPlatform, type ServerProblem } from '../platform'

export type DesktopCommand = { type: 'new-chat' | 'resume' | 'navigate'; path?: string; account?: string }
export type Configuration = { controller: string; version: string; identity: ClientIdentity; language: Language }

declare global {
  interface Window {
    /** Only in the desktop app. */
    desktop?: {
      platform: string
      oauth: LoopbackReceiver
      setLanguage(value: Language): Promise<void>
      setServer(value: string): Promise<ServerProblem | undefined>
      configuration(): Promise<Configuration>
      notify(value: { sessionId: string; kind: 'approval' | 'question' | 'completed'; account: string; named: boolean }): Promise<boolean>
      onCommand(listener: (command: DesktopCommand) => void): () => void
    }
  }
}

// The desktop app renders this same interface, its own copy or that of the Controller. What
// differs there is set here, before the rest of the interface loads.
const { desktop } = window
if (desktop) setPlatform({
  desktop: true,
  storage: 'kami.desktop',
  origin: () => '',
  oauth: desktop.oauth,
  changeServer: address => desktop.setServer(address),
  onLanguage: language => { void desktop.setLanguage(language).catch(() => {}) },
  onAttention: (sessionId, kind, account, named) => { void desktop.notify({ sessionId, kind, account, named }).catch(() => {}) },
})
export function configure({ controller, identity }: Configuration) {
  setPlatform({ origin: () => controller, streamHeaders: () => ({ [clientIdentityHeader]: encodeClientIdentity(identity) }) })
}
