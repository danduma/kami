import type { AppFrom } from '../apps/widgetHost.ts'
import type { OpenedDocument } from '../documents/open.ts'

export type PanelTab = { key: 'work'; kind: 'work' } | { key: string; kind: 'document'; document: OpenedDocument } | { key: string; kind: 'app'; app: string; from?: AppFrom }
export type PanelState = { open: boolean; active: string; tabs: PanelTab[] }
const work: PanelTab = { key: 'work', kind: 'work' }
const mostTabs = 8

/** What stands beside the chat: the work of Kami always, and the documents and apps that were opened there. */
export class PanelTabs {
  private state: PanelState
  private readonly listeners = new Set<() => void>()
  private readonly keep: (open: boolean) => void
  /** The owner wants the work there, also when nothing else is open. */
  private wanted: boolean
  /** `keep` remembers whether the owner wants the panel there when nothing is opened in it. */
  constructor(open: boolean, keep: (open: boolean) => void) { this.state = { open, active: 'work', tabs: [work] }; this.keep = keep; this.wanted = open }
  get = () => this.state
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private set(change: Partial<PanelState>) { this.state = { ...this.state, ...change }; this.listeners.forEach(tell => tell()) }

  get showsWork() { return this.state.open && this.state.active === 'work' }
  /** The chat that an app was opened from may say something else to it, so the newest one counts. */
  private add(tab: PanelTab) {
    const { tabs } = this.state, known = tabs.some(item => item.key === tab.key)
    const next = known ? tabs.map(item => item.key === tab.key ? tab : item) : [...tabs, tab]
    // The oldest one makes room, but never the work.
    this.set({ open: true, active: tab.key, tabs: next.length > mostTabs ? next.filter((_, index) => index !== 1) : next })
  }
  document(document: OpenedDocument) {
    const key = 'document/' + document.id
    // A document that is open keeps its place, and what is being written in it.
    if (this.state.tabs.some(tab => tab.key === key)) this.set({ open: true, active: key })
    else this.add({ key, kind: 'document', document })
  }
  app(app: string, from?: AppFrom) { this.add({ key: 'app/' + app, kind: 'app', app, from }) }
  select(key: string) { this.set({ active: key }) }
  /** The tab beside it takes its place. After the last one the panel is as the owner left it. */
  close(key: string) {
    const { tabs, active } = this.state, at = tabs.findIndex(tab => tab.key === key)
    if (at < 1) return
    const next = tabs.filter(tab => tab.key !== key)
    if (next.length === 1) this.set({ tabs: next, active: 'work', open: this.state.open && this.wanted })
    else this.set({ tabs: next, active: active === key ? next[Math.min(at, next.length - 1)].key : active })
  }
  show(open: boolean) { this.set({ open }); if (this.state.active === 'work') this.want(open) }
  private want(open: boolean) { this.wanted = open; this.keep(open) }
  /** Opens the work, or closes it if it is what one sees. */
  work() {
    if (this.showsWork) this.show(false)
    else { this.set({ open: true, active: 'work' }); this.want(true) }
  }
  toggle() { this.show(!this.state.open) }
}
