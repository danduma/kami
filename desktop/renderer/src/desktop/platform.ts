import type { ClientIdentity } from '../../../../frontend/src/clients/identity'
import { clientIdentityHeader, encodeClientIdentity } from '../../../../frontend/src/clients/identity'
import type { LoopbackReceiver } from '../../../../frontend/src/extensions/useLoopbackAuthorization'
import type { Language } from '../../../../frontend/src/i18n/languages.cjs'
import { setPlatform, type ServerProblem } from '../../../../frontend/src/platform'

export type DesktopCommand = { type: 'new-chat' | 'resume' | 'navigate'; path?: string; account?: string }
export type Configuration = { controller: string; version: string; identity: ClientIdentity; language: Language }

declare global {
  interface Window {
    desktop: {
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

// The app renders the Web interface from frontend/. Everything that differs on
// the desktop is set here, before that interface loads.
setPlatform({
  desktop: true,
  storage: 'kami.desktop',
  origin: () => '',
  oauth: window.desktop.oauth,
  changeServer: address => window.desktop.setServer(address),
  onLanguage: language => { void window.desktop.setLanguage(language).catch(() => {}) },
  onAttention: (sessionId, kind, account, named) => { void window.desktop.notify({ sessionId, kind, account, named }).catch(() => {}) },
})
export function configure({ controller, identity }: Configuration) {
  setPlatform({ origin: () => controller, streamHeaders: () => ({ [clientIdentityHeader]: encodeClientIdentity(identity) }) })
}
