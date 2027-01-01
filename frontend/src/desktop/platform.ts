import type { ClientIdentity } from '../clients/identity'
import { clientIdentityHeader, encodeClientIdentity } from '../clients/identity'
import type { LoopbackReceiver } from '../extensions/useLoopbackAuthorization'
import type { Language } from '../i18n/languages.cjs'
import type { NoticeAnswer } from './notices'
import { setPlatform, type AppArrival, type Pages, type Platform, type ServerProblem } from '../platform'

export type DesktopCommand = { type: 'new-chat' | 'resume' | 'navigate' | 'quick' | 'quick-gone' | 'answer'; /** What was answered on a notification. */ answer?: NoticeAnswer; path?: string; account?: string; /** What was written in the quick window. */ text?: string
  /** The quick window was called for the `call`th time, over this app and window. */ call?: number; app?: string; title?: string }
/** The keys that open the quick window. None if the owner wants none. */
export type QuickKeys = { shortcut: string; standard: string; /** The system gave them to Kami. */ works: boolean; /** Another app has these. */ taken?: string }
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
      /** An app from before it showed texts goes by `kind`. */
      notify(value: { sessionId: string; kind: 'question' | 'completed'; account: string; named: boolean; text: string; name?: string
        /** It can be answered there. */ answer?: { replies: string[]; question?: { callId: string; id: string }; about?: string } }): Promise<boolean>
      /** An app from before it had a quick window has none of this. */
      quick?: {
        keys(): Promise<QuickKeys>; choose(value?: string | false): Promise<QuickKeys>
        fit(value: { height: number; busy: boolean; /** The page listens from now on, and what it missed is told again. */ starts?: boolean }): Promise<void>; hide(): Promise<void>; open(value: { path: string; account?: string; text?: string }): Promise<void>
      }
      /** An app from before it could be asked for the changed pages has none of this. */
      pages?: { look(): Promise<Pages>; show(on: boolean): Promise<void> }
      /** An app from before it kept mini apps has none of this. */
      apps?: {
        keep(value: { userId: string; access: string; apps: { app: string; build: string }[] }): Promise<void>; forget(userId: string): Promise<void>
        arrival(app: string, build: string): Promise<AppArrival | undefined>
        onArrival(listener: (value: { app: string; build: string; arrival?: AppArrival }) => void): () => void
      }
      onCommand(listener: (command: DesktopCommand) => void): () => void
    }
  }
}

// The desktop app renders this same interface, its own copy or that of the Controller. What
// differs there is set here, before the rest of the interface loads.
const { desktop } = window
const kept = desktop?.apps
const apps: Platform['apps'] = kept && {
  keep: value => { void kept.keep(value).catch(() => {}) },
  forget: userId => { void kept.forget(userId).catch(() => {}) },
  follow(app, build, listener) {
    let heard = false, live = true
    const stop = kept.onArrival(value => { if (value.app === app && value.build === build) { heard = true; listener(value.arrival) } })
    void kept.arrival(app, build).then(value => { if (live && !heard) listener(value) }, () => {})
    return () => { live = false; stop() }
  },
}
if (desktop) setPlatform({
  desktop: true,
  storage: 'kami.desktop',
  origin: () => '',
  oauth: desktop.oauth,
  pages: desktop.pages,
  apps,
  changeServer: address => desktop.setServer(address),
  onLanguage: language => { void desktop.setLanguage(language).catch(() => {}) },
  onNotice: ({ sessionId, text, replies, question, messageId, reply, signIn }, account, named, name) => {
    void desktop.notify({ sessionId, account, named, kind: question ? 'question' : 'completed', text, name,
      ...(!signIn && (!question || question.id) && { answer: { replies: replies ?? [], ...(question?.id && { question: { callId: question.callId, id: question.id } }), ...(messageId && !reply && { about: messageId }) } }) }).catch(() => {})
  },
})
export function configure({ controller, identity }: Configuration) {
  setPlatform({ origin: () => controller, streamHeaders: () => ({ [clientIdentityHeader]: encodeClientIdentity(identity) }) })
}
