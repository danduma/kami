// The text of an open document, shared by the web and mobile apps. It saves what the owner writes, and
// brings in what an agent changes meanwhile, without either being lost.
import { documentsPath } from './documents.ts'

export type SavedText = { version: string; text?: string }
/** Reads (`known` is the version that is here) or writes. A failure has the `status` of its answer. */
export type TextRequest = (path: string, body?: { version: string; text: string }) => Promise<SavedText>
/** `changed`: an agent changed what the owner is writing in. `failed`: it is not saved yet, and tried again. */
export type TextState = { phase: 'loading' | 'open' | 'missing'; saving: 'saved' | 'waiting' | 'saving' | 'failed' | 'changed'; text: string; /** Rises when the text came from the Host. */ load: number
  /** The text from before somebody else changed it, until the owner keeps the change, undoes it or writes on. */ before?: string }

const status = (error: unknown) => (error as { status?: number } | null)?.status
export class DocumentText {
  state: TextState = { phase: 'loading', saving: 'saved', text: '', load: 0 }
  private version = ''
  private theirs?: Required<SavedText>
  private writing?: Promise<void>
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private listeners = new Set<() => void>()
  private readonly path: string
  private readonly request: TextRequest
  private readonly pause: number
  constructor(id: string, request: TextRequest, pause = 800) { this.path = documentsPath + '/' + encodeURIComponent(id) + '/text'; this.request = request; this.pause = pause }

  get = () => this.state
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private set(change: Partial<TextState>) { this.state = { ...this.state, ...change }; this.listeners.forEach(tell => tell()) }

  /** Reads it, and later whatever an agent changed since. */
  read = async () => {
    if (this.closed || this.writing || this.state.saving !== 'saved') return
    const before = this.state.text
    try {
      const { version, text } = await this.request(this.path + (this.version && '?known=' + this.version))
      // The owner began to write while this was on its way: saving finds out.
      if (this.closed || this.state.saving !== 'saved' || before !== this.state.text) return
      this.version = version
      if (text !== undefined) this.set({ phase: 'open', text, load: this.state.load + 1, before: this.state.phase === 'open' && text !== before ? this.state.before ?? before : undefined })
    } catch (error) { if (this.state.phase === 'loading' || status(error) === 404) this.set({ phase: 'missing' }) }
  }
  retry = () => { this.set({ phase: 'loading' }); this.version = ''; return this.read() }

  /** What the owner wrote. It is saved when they pause. */
  write = (text: string) => {
    if (this.state.phase !== 'open' || text === this.state.text) return
    if (this.state.saving === 'changed') { this.set({ text }); return }
    this.set({ text, saving: 'waiting', before: undefined })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), this.pause)
  }
  /** Takes the change of somebody else as it is. */
  accept = () => this.set({ before: undefined })
  /** Puts back the text from before that change. */
  undo = () => {
    const { before } = this.state
    if (before === undefined || this.state.saving === 'changed') return
    this.set({ text: before, saving: 'waiting', load: this.state.load + 1, before: undefined })
    void this.save()
  }
  /** Saves at once. True if nothing is left that is only here. */
  save = async (): Promise<boolean> => {
    clearTimeout(this.timer)
    if (this.writing) { await this.writing; return this.save() }
    if (this.state.saving === 'saved') return true
    if (this.state.saving === 'changed') return false
    this.writing = this.put()
    await this.writing
    this.writing = undefined
    return this.state.saving === 'waiting' ? this.save() : this.saved
  }
  private get saved() { return this.state.saving === 'saved' }
  private async put() {
    const text = this.state.text
    this.set({ saving: 'saving' })
    try {
      this.version = (await this.request(this.path, { version: this.version, text })).version
      this.set({ saving: this.state.text === text ? 'saved' : 'waiting' })
    } catch (error) {
      if (status(error) === 409) {
        try {
          const now = await this.request(this.path)
          this.theirs = { version: now.version, text: now.text ?? '' }
          this.set({ saving: 'changed' })
          return
        } catch { /* It is tried again. */ }
      }
      this.set({ saving: 'failed' })
      if (!this.closed) this.timer = setTimeout(() => void this.save(), 5000)
    }
  }
  /** Decides between what the owner wrote and what an agent did to the same document. */
  keep = (whose: 'mine' | 'theirs') => {
    if (!this.theirs) return
    this.version = this.theirs.version
    if (whose === 'theirs') this.set({ text: this.theirs.text, saving: 'saved', load: this.state.load + 1 })
    else { this.set({ saving: 'waiting' }); void this.save() }
    this.theirs = undefined
  }
  close() { this.closed = true; clearTimeout(this.timer); if (this.state.saving !== 'saved' && this.state.saving !== 'changed') void this.save() }
}

/** "startup-credits.md" as the title "Startup credits". Other files keep their name. */
export function documentTitle(name: string) {
  const title = /\.(md|markdown)$/i.test(name) ? name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() : ''
  return title ? title[0].toUpperCase() + title.slice(1) : name
}
/** What the state is called for the owner. Nothing while all is well and nothing was written. */
export const savingLabel = { saved: 'Saved', waiting: 'Saving…', saving: 'Saving…', failed: 'Not saved yet. Trying again.', changed: 'Changed meanwhile' } as const
