import type { SavedApproval } from '../chat/cards/approval.ts'

/** `waiting` and `ready` wait for the owner's button. Only the recovery service makes a change `installed`. */
export type ChangeState = 'looking' | 'waiting' | 'making' | 'checking' | 'ready' | 'installing' | 'installed' | 'returned' | 'refused' | 'stopped' | 'settled' | 'failed'
export type ProtectingPart = 'approvals' | 'sign-in' | 'sandbox' | 'recovery' | 'saved-data' | 'checks'
/** Something about Kami that the owner wants to be different. One with `sets` only selects others. */
export type SelfChange = {
  id: string; title: string; state: ChangeState; created: string; updated: string
  request?: string; plan?: string; reason?: string; said?: string; findings?: string
  asked?: string; seen?: boolean; approval?: string
  /** The apps that the plan names, and those in which it shows. */ apps?: App[]; shows?: Show[] | null
  files?: string[]; /** Apps that have to be installed anew for a part of it. */ newBuild?: App[]; parts?: ProtectingPart[]; failures?: { check: string; tests: string[]; text?: string }[]
  oneWay?: boolean; shared?: boolean; team?: boolean; version?: string; release?: string; on?: boolean; sets?: { update?: boolean }
}
/** `release` is set for one that the owner did not change. */
export type KamiVersion = { id: string; title?: string; release?: string; made?: string }
export type Recovery = {
  running: string; kept: string; release?: string; shared?: boolean; code?: string; phase?: string
  /** `published` says that newer releases can be looked for, and `newer` is one that was found. */
  published?: boolean; looked?: string; newer?: { id: string }
  versions: KamiVersion[]; waiting?: { before: string; until: string }
  build?: { version: string; state: string; error?: string }
}
export type Self = {
  /** False without a recovery service that answers. Then nothing can be changed. */
  available: boolean; problem?: string; chat?: string; resting?: boolean; behind?: boolean
  changes: SelfChange[]; recovery?: Recovery
}
export type SelfCalls = {
  read(): Promise<Self>
  ask(request: string, chat: string): Promise<SelfChange>
  edit(id: string, action: 'stop' | 'on' | 'off' | 'hide'): Promise<unknown>
  update(): Promise<unknown>
  keep(version: string): Promise<unknown>
  back(): Promise<unknown>
  /** Goes to a version that was there before. */
  choose(version: string): Promise<unknown>
  /** Asks now whether there is a newer release. */
  look(): Promise<unknown>
  /** Turns on again what the owner added and is paused. */
  resume(): Promise<unknown>
}

const root = '/v1/self'
export function selfCalls(request: <T>(path: string, init?: { method: string; body: string }) => Promise<T>): SelfCalls {
  const post = <T>(path: string, body: object = {}) => request<T>(path, { method: 'POST', body: JSON.stringify(body) })
  return {
    read: () => request<Self>(root),
    ask: (wish, chat) => post(root + '/ask', { request: wish, chat }),
    edit: (id, action) => post(root + '/changes/' + encodeURIComponent(id) + '/' + action),
    update: () => post(root + '/update'),
    keep: version => post(root + '/keep', { version }),
    back: () => post(root + '/back'),
    choose: version => post(root + '/choose', { version }),
    look: () => post(root + '/look'),
    resume: () => post('/v1/settings/plugins/resume'),
  }
}

const ended: readonly ChangeState[] = ['installed', 'returned', 'refused', 'stopped', 'settled', 'failed']
export const isOver = (change: SelfChange) => ended.includes(change.state)

/** What a chat shows of the changes that were asked for in it, the newest first. */
export const askedIn = (self: Self | undefined, chat: string) => (self?.changes ?? []).filter(change => change.asked === chat && !change.seen)

/** The version before the owner added anything. */
export const factory = 'factory'

/** The versions that the owner can go to, the newest first. After an update two of them can be the same release. */
export function goodVersions(recovery: Recovery) {
  return recovery.versions.filter(version => version.id !== recovery.running && !(version.id !== factory && version.release && version.release === recovery.release)).reverse()
    .filter(version => version.id !== factory || recovery.versions.find(one => one.id === recovery.running)?.release !== recovery.release)
}

/** Whether a new selection or an update is being made, and nothing else can begin. */
export const composing = (self: Self) => self.changes.some(change => change.sets && !isOver(change))

/** Whether a card is about Kami itself, and which button of the two it has. */
export const changesKami = (request: Pick<SavedApproval, 'kind'>): 'make' | 'install' | undefined =>
  request.kind === 'kami.write' ? 'make' : request.kind === 'kami.install' ? 'install' : undefined

/** What the second agent found, or nothing if it was content. */
export function findingsOf(change: SelfChange) {
  const text = change.findings?.trim() ?? ''
  return /NO FINDINGS/i.test(text) ? '' : text
}

/** The apps have pages of their own. The browser and the app for Mac and Windows share theirs. */
export const apps = ['web', 'phone'] as const
export type App = typeof apps[number]
export type Show = { app: App; /** Where to look, in the words of the agent that made it. */ where?: string }
const drawn = (file: string) => /\.(tsx|css|html|svg|png)$/.test(file)

/** The apps in which a change looks different: those of the plan until it is made. Nothing is known of an update, which has many. */
export function showsOf(change: SelfChange): Show[] | undefined {
  if (change.sets) return undefined
  if (change.shows) return change.shows
  if (!change.files?.length) return change.apps?.map(app => ({ app }))
  return apps.filter(app => change.files!.some(file => drawn(file) && file.startsWith(app === 'web' ? 'frontend/' : 'mobile/'))).map(app => ({ app }))
}

/** How a change that is being tried looks in the app that the owner has in front of them. */
export function seenIn(change: SelfChange, here: App): { at: 'here' | 'elsewhere' | 'nowhere'; app?: App; where?: string } {
  const shows = showsOf(change) ?? [], own = shows.find(show => show.app === here), other = own ?? shows[0]
  return other ? { at: own ? 'here' : 'elsewhere', ...other } : { at: 'nowhere' }
}

/** The change that the owner is trying, if it is one and not another selection. */
export const triedIn = (self: Self) => self.changes.find(change => !change.sets && !!change.version && change.version === self.recovery?.running)

/** What an owner should know before installing: how far it reaches, what it touches, and which checks fail. */
export function factsOf(change: SelfChange, say: (key: App | 'newBuild' | 'oneWay' | 'shared' | 'team' | 'parts' | 'fails' | ProtectingPart, name?: string) => string) {
  return [
    ...(change.newBuild ?? []).map(app => say('newBuild', say(app))),
    ...(['oneWay', 'shared', 'team'] as const).filter(fact => change[fact]).map(fact => say(fact)),
    ...(change.parts?.length ? [say('parts', change.parts.map(part => say(part)).join(', '))] : []),
    ...(change.failures ?? []).map(failure => say('fails', [failure.check, ...(failure.tests ?? [])].join(' · '))),
  ]
}

/** Whether the owner can turn a change off or on. That makes a new version with the others. */
export const canSwitch = (change: SelfChange) => !change.sets && !!change.version && (!!change.on || change.state === 'installed')

/** The time until a moment, in whole minutes such as 9 min, and only at the end in seconds such as 0:45.
 *  A text that changes all the time is hard to read, above all for a screen reader. */
export function timeLeft(until: string, now: number, minutes: (count: string) => string) {
  const seconds = Math.max(0, Math.round((Date.parse(until) - now) / 1000))
  return seconds > 60 ? minutes(String(Math.round(seconds / 60))) : '0:' + String(Math.min(59, seconds)).padStart(2, '0')
}

/** What the clients know of the changes. The Host's stream says when to read them again. */
export class SelfStore {
  private snapshot: { self?: Self; error: boolean } = { error: false }
  private read = 0
  private listeners = new Set<() => void>()
  readonly calls: SelfCalls
  constructor(calls: SelfCalls) { this.calls = calls }
  get = () => this.snapshot
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  refresh = async () => {
    const read = ++this.read
    let next = { ...this.snapshot, error: true }
    try { next = { self: await this.calls.read(), error: false } } catch { /* The Host is away while Kami is changed. */ }
    if (read !== this.read) return
    this.snapshot = next
    this.listeners.forEach(listener => listener())
  }
  follow(events: { subscribe(key: string, listener: () => void): () => void }) {
    const stop = events.subscribe('@self', () => { void this.refresh() })
    void this.refresh()
    return () => { stop(); this.read++ }
  }
}
