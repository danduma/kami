import type { SessionRow } from '../api/controller.ts'
import type { Repeatable } from '../api/repeatable.ts'
import { appPath } from '../apps/bridge.ts'
import type { Kept } from '../kept.ts'
import type { PlacesView } from '../apps/places.ts'
import { topicsPath, type Topic } from './topic.ts'
import { arranged, placedAfter, type Order } from './order.ts'

type Request = <T>(path: string, options?: Repeatable) => Promise<T>
type Events = { connecting: boolean; onRead?: (chat: string, data: unknown) => void; subscribe(key: string, listener: () => void): () => void }
type ChatRead = Pick<SessionRow, 'unread' | 'lastMessageAt'>
/** The lists as they were last, to begin with. */
export type KeptTopics = { topics: Topic[]; rows: SessionRow[]; order: Order }
type Page = { sessions: SessionRow[]; nextCursor?: string }
/** Something learned while a list was on its way. The list is older, so this wins. `row` is absent for a chat that is gone. */
type News<T> = Map<string, { at: number; row?: T }>

const firstPage = 30, nextPage = 100, keptRows = 300
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
/** The Host has one topic of each name, so a change of a topic may be asked again when its answer was lost. */
const again = (method: string, body: unknown): Repeatable => ({ ...json(method, body), again: true })
const topicPath = (slug: string) => '/v1/topics/' + encodeURIComponent(slug)
const chatPath = (id: string) => '/v1/sessions/' + encodeURIComponent(id)
// The Host orders its pages the same way, so times that are equal do not shuffle the list.
const newestFirst = (a: SessionRow, b: SessionRow) => b.createdAt.localeCompare(a.createdAt) || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0)

/** The account's topics and chats, and what is unread in them. The Host has the truth; this follows it. */
export class TopicsManager implements PlacesView {
  topics: Topic[] = []
  rows: SessionRow[] = []
  /** The lists could not be read. What was known is still shown. */
  failed = false
  /** Both lists have been read at least once, or are there from the last time. */
  loaded = false
  /** They are from the last time, and the Host has not answered yet. */
  private old = false
  private topicsKnown = false
  private order: Order = {}
  // The order of the Host counts again once it has all that was arranged here.
  private arrangedAt = -1
  private arranging = 0
  private saving: Promise<unknown> = Promise.resolve()
  private cursor = ''
  private readStates = new Map<string, ChatRead>()
  // A tick for each thing that happens, to tell what is older.
  private tick = 0
  private countNews = new Map<string, number>()
  private rowNews: News<SessionRow> = new Map()
  private making = new Set<string>()
  private topicNews: News<Topic> = new Map()
  private stale = false
  private wanted = 0
  private chat = ''
  private reading?: AbortController
  private stopped = true
  private events?: Events
  private timer?: ReturnType<typeof setTimeout>
  private retry?: ReturnType<typeof setTimeout>
  private wait = 1000
  private seen = { chat: '', seq: 0 }
  private reported = new Map<string, number>()
  private telling?: ReturnType<typeof setTimeout>
  private version = 0
  private readonly listeners = new Set<() => void>()
  private readonly request: Request
  private readonly pause: number
  private readonly kept?: Kept<KeptTopics>
  /** `pause` is how long it waits for more events before it reads again, and before it counts a chat as read. */
  constructor(request: Request, pause = 200, kept?: Kept<KeptTopics>) {
    this.request = request; this.pause = pause; this.kept = kept
    const copy = kept?.read()
    if (!Array.isArray(copy?.topics) || !Array.isArray(copy.rows)) return
    this.topics = copy.topics; this.rows = copy.rows; this.order = copy.order ?? {}
    this.loaded = this.old = this.topicsKnown = true
    for (const row of [...copy.topics, ...copy.rows]) this.readStates.set(row.sessionId, { unread: row.unread, lastMessageAt: row.lastMessageAt })
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = () => this.version
  private changed() {
    this.version++
    for (const listener of this.listeners) listener()
    if (!this.kept || !this.loaded || this.old) return
    const now = <T extends { sessionId: string }>(row: T): T => ({ ...row, ...this.readStates.get(row.sessionId) })
    this.kept.write({ topics: this.topics.map(now), rows: this.rows.slice(0, keptRows).map(now), order: this.order })
  }

  private sortTopics() { this.topics = arranged(this.topics, this.order.topics, topic => topic.slug) }
  active() { return this.topics.filter(topic => !topic.archived) }
  title(slug: string) { return this.topics.find(topic => topic.slug === slug)?.title ?? slug }
  topicOfChat(chat: string) { return this.topics.find(topic => topic.sessionId === chat) }
  /** The chat's topic, '' for none, and undefined until it is known. */
  topicOf(chat: string) {
    const row = this.rows.find(row => row.sessionId === chat)
    return this.topicOfChat(chat)?.slug ?? row?.topic ?? (row || this.loaded && !this.old && !this.cursor ? '' : undefined)
  }
  titleOf(chat: string) { return this.topicOfChat(chat)?.title ?? this.rows.find(row => row.sessionId === chat)?.title ?? '' }
  get hasMore() { return Boolean(this.cursor) }
  /** Newest first, until the owner arranges them. A new chat then still comes on top. */
  private listed(topic: string) {
    const rows = this.rows.filter(row => !row.isMain && !row.topicChat && (row.topic ?? '') === topic && !this.topicOfChat(row.sessionId))
    return arranged(rows, this.order.chats?.[topic], row => row.sessionId, (row, known) => known.every(other => row.createdAt > other.createdAt))
  }
  /** The chats about one thing within a topic, and those of its apps, besides its lasting chat. */
  inside(slug: string) { return this.listed(slug) }
  /** The chats that belong to no topic. */
  side() { return this.listed('') }
  /** What is new in a chat. The chat that is being read has nothing new. */
  lastMessageAt(chat: string) { return this.readStates.get(chat)?.lastMessageAt }
  unread(chat: string) { return this.seen.chat === chat ? 0 : this.readStates.get(chat)?.unread ?? 0 }
  anyUnread = () => this.hasUnread(() => true)
  /** What the list of chats shows. The chat of an app stands there too, unless the topic of the app is archived. */
  chatsUnread = () => this.hasUnread(chat => !this.ofApp(chat) || !this.inArchived(chat))
  /** The chats of apps can also be opened from the apps, which mark them as well. */
  appsUnread = () => this.hasUnread(chat => this.ofApp(chat))
  private hasUnread(among: (chat: string) => boolean) { return [...this.readStates.keys()].some(chat => this.unread(chat) > 0 && among(chat) && !this.putAway(chat)) }
  private inArchived(chat: string) { const row = this.rows.find(row => row.sessionId === chat); return this.topics.some(topic => topic.archived && topic.slug === row?.topic) }
  private ofApp(chat: string) { return Boolean(this.rows.find(row => row.sessionId === chat)?.app) }
  /** An archived topic and its chats are out of sight. The Host leaves those chats out of its list, but their counts can still be known here. */
  private putAway(chat: string) {
    const own = this.topicOfChat(chat), row = this.rows.find(row => row.sessionId === chat)
    if (own) return own.archived
    return row ? !row.app && this.inArchived(chat) : this.loaded && !this.cursor
  }

  start(events: Events) {
    this.stopped = false; this.events = events
    const soon = () => { clearTimeout(this.timer); this.timer = setTimeout(this.refresh, this.pause) }
    const stops = ['@sessions', '@topics', '@moved'].map(key => events.subscribe(key, soon))
    // What changed while the stream was away is unknown, and an answer from before says nothing about it.
    // The first time nothing was lost: the list that is on its way is shown, and read once more after that.
    let lost = false
    stops.push(events.subscribe('@connection', () => {
      if (events.connecting) { lost = true; return }
      if (lost) { this.reading?.abort(); this.reading = undefined }
      this.refresh()
    }))
    events.onRead = this.heard
    this.refresh()
    return () => {
      this.stopped = true; events.onRead = undefined
      for (const timer of [this.timer, this.retry, this.telling]) clearTimeout(timer)
      this.reading?.abort(); this.reading = undefined
      for (const stop of stops) stop()
    }
  }

  // ---- Reading the lists

  refresh = () => { this.stale = true; void this.read() }
  /** Shows one more page of chats. */
  more = () => { if (this.cursor) { this.wanted = this.rows.length + firstPage; void this.read() } }
  /** Follows the chat on screen, which can be on a page that was not read yet. */
  open(chat: string) { this.chat = chat; void this.read() }

  /** A topic shows its chats, or folded, what is unread in them. Only the whole list tells which they are, so with topics it is all read. */
  private incomplete() { return Boolean(this.cursor) && (this.topics.length > 0 || this.rows.length < this.wanted || Boolean(this.chat) && this.topicOf(this.chat) === undefined) }
  /** One reader at a time, so a list can never overtake a newer one. */
  private async read() {
    if (this.stopped || this.reading) return
    const reader = this.reading = new AbortController()
    try {
      while (this.stale || this.incomplete()) {
        if (this.stale) { this.stale = false; await this.readAll(reader.signal) } else await this.readMore(reader.signal)
        if (reader.signal.aborted) return
        this.wait = 1000
      }
    } catch {
      if (reader.signal.aborted) return
      // While the server is away the list only waits for it.
      this.failed = !this.events?.connecting; this.changed()
      clearTimeout(this.retry)
      this.retry = setTimeout(this.refresh, this.wait)
      this.wait = Math.min(this.wait * 2, 30_000)
    } finally { if (this.reading === reader) this.reading = undefined }
  }
  private page(cursor: string, signal: AbortSignal) {
    return this.request<Page>('/v1/sessions?limit=' + (cursor ? nextPage + '&cursor=' + encodeURIComponent(cursor) : this.rows.length > firstPage ? nextPage : firstPage), { signal })
  }
  private async readAll(signal: AbortSignal) {
    const since = this.tick, before = this.rows.length
    const sessions = async () => {
      const rows: SessionRow[] = []
      let cursor = ''
      do {
        const page = await this.page(cursor, signal)
        rows.push(...page.sessions); cursor = page.nextCursor ?? ''
      } while (cursor && rows.length < before && !signal.aborted)
      return { rows, cursor }
    }
    // One list is still of use when the other cannot be read.
    const [topics, chats] = await Promise.allSettled([this.request<{ topics: Topic[]; order?: Order }>(topicsPath, { signal }), sessions()])
    if (signal.aborted) return
    if (topics.status === 'fulfilled') {
      this.topicsKnown = true
      this.topics = merged(topics.value.topics, this.topicNews, since, topic => topic.slug)
      if (!this.arranging && this.arrangedAt < since) this.order = topics.value.order ?? {}
      this.sortTopics()
      for (const topic of topics.value.topics) this.count(topic, since)
    }
    if (chats.status === 'fulfilled') {
      this.cursor = chats.value.cursor
      this.holdNew()
      this.rows = merged(chats.value.rows, this.rowNews, since, row => row.sessionId).sort(newestFirst)
      for (const row of chats.value.rows) this.count(row, since)
    }
    this.failed = false
    if (topics.status === 'rejected') throw topics.reason
    if (chats.status === 'rejected') throw chats.reason
    this.loaded = this.topicsKnown; this.old = false
    this.changed()
  }
  private async readMore(signal: AbortSignal) {
    const since = this.tick, page = await this.page(this.cursor, signal)
    if (signal.aborted) return
    const known = new Set(this.rows.map(row => row.sessionId))
    this.cursor = page.nextCursor ?? ''
    this.rows = [...this.rows, ...merged(page.sessions, this.rowNews, since, row => row.sessionId, true).filter(row => !known.has(row.sessionId))].sort(newestFirst)
    for (const row of page.sessions) this.count(row, since)
    this.changed()
  }

  // ---- What is unread

  private count({ sessionId: chat, unread, lastMessageAt }: ChatRead & { sessionId: string }, since: number) {
    if ((this.countNews.get(chat) ?? -1) >= since) return
    this.countNews.delete(chat); this.readStates.set(chat, { unread, lastMessageAt })
  }
  private heard = (chat: string, data: unknown) => {
    this.countNews.set(chat, this.tick++)
    this.readStates.set(chat, data as ChatRead)
    this.changed()
    this.tell()
  }
  /** The owner looks at the end of this chat, up to the event `seq`. '' when no chat is in view. */
  watch(chat: string, seq: number) {
    const before = this.seen
    this.seen = { chat, seq }
    if (before.chat !== chat) this.changed()
    this.tell()
  }
  // A chat that is only passed by is not read.
  private tell() {
    clearTimeout(this.telling)
    const { chat, seq } = this.seen
    if (this.stopped || !chat || !this.readStates.get(chat)?.unread || seq <= (this.reported.get(chat) ?? -1)) return
    this.telling = setTimeout(() => void this.report(chat, seq), this.pause)
  }
  private async report(chat: string, seq: number) {
    const since = this.tick
    this.reported.set(chat, seq)
    try {
      const state = await this.request<ChatRead>(chatPath(chat) + '/read', json('PUT', { seq }))
      if ((this.countNews.get(chat) ?? -1) >= since) return // An event came later than this answer was made.
      this.countNews.set(chat, this.tick++); this.readStates.set(chat, state); this.changed()
    } catch { if (this.reported.get(chat) === seq) this.reported.delete(chat) } // Tried again when the chat is next looked at.
  }

  // ---- What the owner changes. Errors reach whoever asked.

  private place(id: string, row?: SessionRow) {
    this.rowNews.set(id, { at: this.tick++, row })
    this.rows = [...this.rows.filter(item => item.sessionId !== id), ...row ? [row] : []].sort(newestFirst)
    if (!row) this.readStates.delete(id)
    else if (row.lastMessageAt && !this.readStates.has(id)) this.readStates.set(id, { lastMessageAt: row.lastMessageAt })
    this.changed()
  }
  added(row: SessionRow) { this.place(row.sessionId, row) }
  /** A chat that the server is still making. It stays in the list, although no answer of the server has it yet. */
  adding(row: SessionRow) { this.making.add(row.sessionId); this.place(row.sessionId, row) }
  confirmed(id: string) { const row = this.rows.find(row => row.sessionId === id); this.making.delete(id); if (row) this.place(id, row) }
  removed(id: string) { this.making.delete(id); this.place(id) }
  private holdNew() { for (const id of this.making) { const news = this.rowNews.get(id); if (news) news.at = this.tick } }
  titled(id: string, title: string) { const row = this.rows.find(row => row.sessionId === id); if (row) this.place(id, { ...row, title }) }

  private keep(topic: Topic) {
    const known = this.topics.find(item => item.slug === topic.slug)
    this.topicNews.set(topic.slug, { at: this.tick++, row: topic })
    this.topics = known ? this.topics.map(item => item === known ? topic : item) : [...this.topics, topic]
    this.changed()
    // Archiving hides chats, and bringing back shows them again.
    this.refresh()
    return topic
  }
  /** Makes a topic, with a new chat or from one that is there. With a name that is in use, it is that topic. */
  async create(title: string, sessionId?: string) { return this.keep(await this.request<Topic>('/v1/topics', again('POST', { title, sessionId }))) }
  /** The topic where apps are made. The owner may have put it away or deleted it: it is brought back, or made again. */
  async development() {
    const known = developmentOf(this.topics)
    if (known && !known.archived) return known
    // The list may not have been read yet, so the Host says whether there is one.
    const found = developmentOf((await this.request<{ topics: Topic[] }>(topicsPath)).topics)
    if (!found) return this.create('Development')
    return found.archived ? this.archive(found.slug, false) : found
  }
  async rename(slug: string, title: string) { return this.keep(await this.request<Topic>(topicPath(slug), again('PATCH', { title }))) }
  async archive(slug: string, archived: boolean) { return this.keep(await this.request<Topic>(topicPath(slug), again('PATCH', { archived }))) }
  /** Puts a chat into a topic, or with '' out of its topic. The chat of an app goes where the app goes. */
  async move(chat: string, topic: string) {
    const app = this.rows.find(row => row.sessionId === chat)?.app
    await this.request(app ? appPath(app) : chatPath(chat), json('PATCH', { topic }))
    const row = this.rows.find(row => row.sessionId === chat)
    if (row) this.place(chat, { ...row, topic: topic || undefined })
  }

  // ---- The order of the list. It shows at once, and the Host is told after that.

  /** Puts a topic right below another one, or first. */
  async arrangeTopic(slug: string, after?: string) {
    const topics = placedAfter(this.topics.map(topic => topic.slug), slug, after)
    this.order = { ...this.order, topics }
    this.sortTopics()
    await this.arrange(() => this.request('/v1/topics', json('PUT', { topics })))
  }
  /** Puts a chat into a topic, or with '' among the side chats, right below another chat there or first. */
  async arrangeChat(chat: string, topic: string, after?: string) {
    const row = this.rows.find(row => row.sessionId === chat)
    if (!row) return
    const moves = (row.topic ?? '') !== topic
    const chats = placedAfter(this.listed(topic).map(row => row.sessionId), chat, after)
    this.order = { ...this.order, chats: { ...this.order.chats, [topic]: chats } }
    if (moves) this.place(chat, { ...row, topic: topic || undefined })
    await this.arrange(async () => {
      if (moves) await this.move(chat, topic)
      await this.request('/v1/topics', json('PUT', { topic, chats }))
    })
  }
  /** One after the other, so that the last one stays. */
  private async arrange(save: () => Promise<unknown>) {
    this.arranging++
    this.changed()
    const saved = this.saving.then(save)
    this.saving = saved.catch(() => {})
    try { await saved } finally {
      this.arrangedAt = this.tick++
      this.arranging--
      // After a failure the list goes back to what the Host has.
      this.refresh()
    }
  }
}

/** The slug stays when the topic is renamed. One that was made again can have another slug, but has the title. */
function developmentOf(topics: Topic[]) {
  const all = topics.filter(topic => topic.slug === 'development' || topic.title.trim().toLowerCase() === 'development')
  return all.find(topic => !topic.archived) ?? all[0]
}

/** A list from the Host, corrected by what was learned after it was asked for. */
function merged<T>(list: T[], news: News<T>, since: number, id: (row: T) => string, part = false): T[] {
  const rows = new Map(list.map(row => [id(row), row]))
  for (const [key, { at, row }] of news) {
    if (at < since) { if (!part) news.delete(key) }
    else if (!row) rows.delete(key)
    else if (!part || rows.has(key)) rows.set(key, row)
  }
  return [...rows.values()]
}
