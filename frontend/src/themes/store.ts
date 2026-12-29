import type { Repeatable } from '../api/repeatable.ts'

/** A look that a chat can have: a picture that fills it, or a pattern that takes the colour. */
export type ChatTheme = {
  slug: string; name: string; color: string; fit: 'cover' | 'tile'
  /** Addresses on the Host, other ones when a picture changes. */
  picture: string; darkPicture?: string
  /** Made by the owner or for them, so it can be deleted. */
  own?: boolean
}
/** Without a theme the colour stands alone. `standard` is no look at all, also in a topic with one. */
export type ThemeChoice = { theme: string; color?: string }
export type ThemesView = { themes: ChatTheme[]; chats: Record<string, ThemeChoice> }
/** What a chat is drawn with. */
export type ChatLook = { colour: string; theme?: ChatTheme }

export const standard = 'standard'
const base = '/v1/themes'

type Request = <T>(path: string, options?: Repeatable) => Promise<T>
type Events = { connecting: boolean; subscribe(key: string, listener: () => void): () => void }
/** The last view, so that a chat has its look from the start. */
export type KeptThemes = { read(): ThemesView | undefined; write(view: ThemesView): void }

/** What was kept can be of another version. */
export function themesView(value: unknown): ThemesView | undefined {
  const view = value as ThemesView | null
  return view && Array.isArray(view.themes) && view.chats && typeof view.chats === 'object' ? view : undefined
}

/** The themes of the account and what its chats have chosen. The Host has the truth; this follows it. */
export class ThemesStore {
  view?: ThemesView
  /** A choice that the owner looks at before it counts. */
  trying?: { chat: string; choice: ThemeChoice }
  private version = 0
  private reading = 0
  private stopped = true
  private retry?: ReturnType<typeof setTimeout>
  private readonly listeners = new Set<() => void>()
  private readonly request: Request
  private readonly kept?: KeptThemes
  constructor(request: Request, kept?: KeptThemes) {
    this.request = request; this.kept = kept
    try { this.view = themesView(kept?.read()) } catch { /* It is read again. */ }
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = () => this.version
  private changed() { this.version++; for (const listener of this.listeners) listener() }
  private show(view: ThemesView) {
    this.view = view
    try { this.kept?.write(view) } catch { /* The next start reads it first. */ }
    this.changed()
  }

  start(events: Events) {
    this.stopped = false
    const again = () => { void this.refresh() }
    const stops = [events.subscribe('@themes', again), events.subscribe('@connection', () => { if (!events.connecting) again() })]
    again()
    return () => { this.stopped = true; this.reading++; clearTimeout(this.retry); for (const stop of stops) stop() }
  }
  async refresh(wait = 1000) {
    clearTimeout(this.retry)
    const reading = ++this.reading
    try {
      const view = await this.request<ThemesView>(base)
      if (reading === this.reading) this.show(view)
    } catch {
      if (reading === this.reading && !this.stopped) this.retry = setTimeout(() => { void this.refresh(Math.min(wait * 2, 30_000)) }, wait)
    }
  }

  private lookOf(choice?: ThemeChoice): ChatLook | undefined {
    if (!choice || choice.theme === standard) return
    if (!choice.theme) return choice.color ? { colour: choice.color } : undefined
    const theme = this.view?.themes.find(theme => theme.slug === choice.theme)
    return theme && { colour: choice.color || theme.color, theme }
  }
  /** What was chosen for this chat itself. */
  chosen(chat: string): ThemeChoice | undefined { return this.view?.chats[chat] }
  /** The look that a chat has from its topic when it has none of its own. */
  inherited(chat: string, topicChat?: string) { return topicChat && topicChat !== chat ? this.lookOf(this.chosen(topicChat)) : undefined }
  look(chat: string, topicChat?: string): ChatLook | undefined {
    const choice = this.trying?.chat === chat ? this.trying.choice : this.chosen(chat)
    return choice && (choice.theme || choice.color) ? this.lookOf(choice) : this.inherited(chat, topicChat)
  }

  try(chat: string, choice: ThemeChoice) { this.trying = { chat, choice }; this.changed() }
  /** Back to what the chat had. */
  leave(chat: string) { if (this.trying?.chat === chat) { this.trying = undefined; this.changed() } }

  private async change(path: string, options: Repeatable) {
    const view = await this.request<ThemesView>(base + path, options)
    this.reading++ // A list that is on its way is older.
    clearTimeout(this.retry)
    this.show(view)
  }
  choose(chat: string, choice: ThemeChoice) {
    return this.change('/chats/' + encodeURIComponent(chat), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(choice), again: true })
  }
  remove(slug: string) { return this.change('/' + encodeURIComponent(slug), { method: 'DELETE' }) }
  /** Makes a theme of a picture. The Host takes its colour from it. */
  async add(picture: BodyInit, name: string) {
    const theme = await this.request<ChatTheme>(base + '?' + new URLSearchParams({ name }), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: picture })
    if (this.view && !this.view.themes.some(other => other.slug === theme.slug)) this.show({ ...this.view, themes: [theme, ...this.view.themes] })
    void this.refresh()
    return theme
  }
}
