/** The pages of this app as a Kami made them after its owner changed it. `native` names what they need of the installed app. */
export type Pages = { version: string; native: string; files: { path: string; sha256: string; size: number }[] }
/** The part of the app that opens other pages than its own. Without `running`, they are its own. */
export type PagesOpener = {
  state(): { running?: string | null; failed?: string | null }
  started(): void
  fetch(version: string, from: string, files: Pages['files']): Promise<void>
  /** Both start the pages anew. */ use(version: string): Promise<void>; leave(): Promise<void>
}
/** `servers` has what the owner chose for each server, and `from` the server whose pages were opened last. */
export type Choices = { servers: Record<string, boolean>; from?: string }
/** `own`: this Kami has no changed pages. `another`: they need another build of the app. `broken`: they did not start. */
export type Shown = 'own' | 'asked' | 'off' | 'getting' | 'waiting' | 'shown' | 'another' | 'broken' | 'missing'
type Around = {
  opener?: PagesOpener; native: string
  /** What the server offers, or nothing. It fails if the server does not answer. */ offered(server: string): Promise<Pages | undefined>
  load(): Choices; save(choices: Choices): void
  /** Whether something would be lost if the pages started anew. */ occupied(): boolean
}

/** Opens the pages that belong to the Kami the owner uses. Pages can do all that the app can, so they
 *  come only from a server for which the owner allowed it here, and only while it is in use. */
export class ChangedApp {
  private around: Around
  private server?: string
  private now: Shown = 'own'
  private look?: Promise<void>
  private again = false
  /** The pages start anew at any moment, and the new ones look for themselves. */
  private over = false
  private listeners = new Set<() => void>()
  constructor(around: Around) { this.around = around }

  get = () => this.now
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private show(now: Shown) { if (now !== this.now) { this.now = now; this.listeners.forEach(listener => listener()) } }

  /** The server of the open account. */
  follow(server: string | undefined) {
    if (server === this.server) return Promise.resolve()
    this.server = server; this.now = 'own'
    return this.check()
  }
  /** The answer of the owner, who can change it at any time. */
  choose(on: boolean) {
    if (!this.server) return Promise.resolve()
    const choices = this.around.load()
    this.around.save({ ...choices, servers: { ...choices.servers, [this.server]: on } })
    return this.check()
  }
  /** One look at a time. What changes meanwhile is looked at afterwards. */
  check = (): Promise<void> => {
    if (this.over) return Promise.resolve()
    if (this.look) { this.again = true; return this.look }
    this.look = this.once().catch(() => {
      // The owner waits for them. Without that, a server that is away changes nothing.
      if (this.now === 'getting' || this.now === 'asked' && this.server && this.around.load().servers[this.server]) this.show('missing')
    }).finally(() => {
      this.look = undefined
      if (this.again) { this.again = false; return this.check() }
    })
    return this.look
  }
  private async once() {
    const { opener, native, occupied } = this.around, server = this.server
    if (!opener || !server) return
    const { running, failed } = opener.state(), { servers, from } = this.around.load()
    const own = async (now: Shown) => {
      if (running && occupied()) { this.show('waiting'); return }
      this.show(now)
      if (running) await this.restart(opener.leave())
    }
    if (running && from !== server) { await own('own'); return }
    const pages = await this.around.offered(server)
    if (server !== this.server) return
    if (!pages) return own('own')
    if (pages.native !== native) return own('another')
    if (servers[server] === undefined) return own('asked')
    if (!servers[server]) return own('off')
    if (pages.version === running) { this.show('shown'); return }
    if (pages.version === failed) return own('broken')
    this.show('getting')
    await opener.fetch(pages.version, server + '/v1/interface/phone/android', pages.files)
    if (server !== this.server || !this.around.load().servers[server]) { this.again = true; return }
    if (occupied()) { this.show('waiting'); return }
    this.around.save({ ...this.around.load(), from: server })
    await this.restart(opener.use(pages.version))
  }
  private async restart(started: Promise<void>) {
    this.over = true
    try { await started } catch (error) { this.over = false; throw error }
  }
}
