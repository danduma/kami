import type { TranscriptCache } from '../transcriptCache.ts'
import { passing, whenBack } from '../whenBack.ts'
import type { SavedDraft } from './draft.ts'
import type { SavedPost } from './post.ts'
import type { SelfChange } from '../../self/changes.ts'
import type { Lesson } from './lesson.ts'
import { eventText, type SavedEvent } from './event.ts'

/** Only the signed-in Host waiting endpoint supplies these; tool cards never do. */
export type SavedApproval = {
  id: string; hash: string; chat: string; kind: string; state: string
  title: string; detail?: string; reason?: string; connection?: string
  /** A message or a post, which the owner can also change before it goes out. */
  draft?: SavedDraft; post?: SavedPost
  /** The entry of a calendar that it adds, changes or deletes. */
  event?: SavedEvent
  /** Who asked for it in a chat with other people. */
  shared?: { person: string; owner?: boolean }
  /** The change to Kami itself that it is about. */
  change?: SelfChange
  /** What Kami wants to learn. */
  lesson?: Lesson
  /** The scheduled task that the work is for. */
  scheduled?: string
  /** What the owner can allow for every run of that task, in the words of its plugin. The Host leaves it out where it must ask each time. */
  always?: string
  /** What the owner can allow in all their chats. */
  anywhere?: 'events' | (string & {})
}
export type WaitingApprovals = { approvals: SavedApproval[] }

/** With a text it is allowed in these words of the owner. */
export function approvalAnswer(request: SavedApproval, allow: boolean, always = false, text?: string) {
  return { path: '/v1/approvals/' + encodeURIComponent(request.id), body: { allow, hash: request.hash, ...(always && { always }), ...(text !== undefined && { draft: { to: '', body: text } }) } }
}

/** The question in the owner's language, where Kami has words of its own for it. */
export const approvalTitle = (request: SavedApproval, language: string) =>
  request.event && (!request.shared || request.shared.owner) ? eventText(language, request.event.does, request.event.title) : request.title

const exactly = ['\n\nThe exact request:\n', '\n\nThe first request that changes something:\n']
/** What a request does in plain lines, and the request itself, which only few want to read. The Host writes both. */
export function splitDetail(detail: string) {
  const mark = exactly.find(mark => detail.includes(mark))
  if (!mark) return { plain: detail, exact: '' }
  const at = detail.indexOf(mark)
  return { plain: detail.slice(0, at), exact: detail.slice(at + mark.length) }
}

/** Long details are folded, so that the buttons stay near the question. */
export function foldedDetail(detail: string, lines = 12, length = 700) {
  const start = detail.split('\n').slice(0, lines).join('\n')
  const short = start.length > length ? start.slice(0, length).trimEnd() : start
  // A few more lines are shown at once.
  return detail.length - short.length > 80 ? short + '…' : detail
}

/** Asks whether a rule for another person holds from now on, not whether to do something once. */
export const confirmsRule = (request: SavedApproval) => request.kind === 'channel.rule' || request.kind === 'channel.person'

export function visibleApprovals(requests: SavedApproval[], drafts: readonly { id: string }[] = []) {
  const ids = new Set(drafts.map(draft => draft.id))
  return requests.filter(request => !ids.has(request.id))
}

/** Reload saved requests after Host events, including reconnect. A slower old read
 *  must not put a request back after another device has answered it. */
export class ChatApprovals {
  private snapshot: { requests: SavedApproval[]; error: boolean } = { requests: [], error: false }
  private revision = 0
  private listeners = new Set<() => void>()
  private chat: string
  private load: () => Promise<WaitingApprovals>
  private cache?: TranscriptCache
  private reading?: AbortController
  private failed = 0
  private timer?: ReturnType<typeof setTimeout>
  private pause: number
  constructor(chat: string, load: () => Promise<WaitingApprovals>, pause = 5000) { this.chat = chat; this.load = load; this.pause = pause }
  get = () => this.snapshot
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  refresh = async () => {
    const revision = ++this.revision
    clearTimeout(this.timer)
    this.reading?.abort()
    const { signal } = this.reading = new AbortController()
    try {
      const page = await (this.cache ? whenBack(this.load, this.cache, { signal }) : this.load())
      if (revision !== this.revision) return
      this.failed = 0
      this.snapshot = { requests: (page.approvals ?? []).filter(request => request.chat === this.chat && request.state === 'waiting'), error: false }
    } catch (error) {
      if (revision !== this.revision) return
      // A bad connection is told elsewhere. The chat asks again by itself, and says something only when that does not help.
      const again = Boolean(this.cache) && passing(error)
      if (again) this.timer = setTimeout(() => { void this.refresh() }, Math.min(this.pause * 2 ** this.failed, this.pause * 6))
      if (++this.failed < 4 && again) return
      this.snapshot = { ...this.snapshot, error: true }
    }
    this.listeners.forEach(listener => listener())
  }
  follow(cache: TranscriptCache) {
    this.cache = cache
    const stop = cache.subscribe('@waiting', () => { void this.refresh() })
    void this.refresh()
    return () => { stop(); this.revision++; clearTimeout(this.timer); this.reading?.abort() }
  }
}
