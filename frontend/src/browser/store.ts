import type { BrowserInput } from './hands'

export type BrowserTab = { tabId: string; title: string; url: string; active: boolean; label?: string }
/** Words for the owner: a message of the catalogue and what stands in it. */
export type BrowserSentence = { text: string; name?: string }
export type BrowserOperation = { id: string; action: string; sentence: BrowserSentence; startedAt?: number; endedAt?: number; timestamp: number }
export type BrowserSession = {
  key: string; agentSessionId: string; browserSession: string; instanceId: string; connected: boolean
  frame?: string; width: number; height: number; tabs: BrowserTab[]; url: string; latestOperation?: BrowserOperation
  /** The names of what the Agent last saw on the page, by its references. */
  names: Record<string, string>
  /** The owner uses it now, on this device or another, and Kami waits. */
  held?: boolean
}
export type BrowserActivity = { key: string; id: string; type: 'command' | 'result' }
export type BrowserRequest = { instanceId: string; channel: string; message: unknown }

// Page activity is driven by structured browser operations, never Shell text.
export const browsing = new Set([
  'launch', 'navigate', 'back', 'forward', 'reload', 'pushstate',
  'click', 'dblclick', 'hover', 'focus', 'fill', 'type', 'press', 'keydown', 'keyup',
  'keyboard', 'keyboard_type', 'keyboard_inserttext', 'mouse', 'mousedown', 'mouseup', 'mousemove',
  'clear', 'selectall', 'setvalue', 'dispatch', 'highlight', 'bringtofront', 'inserttext', 'wheel', 'swipe', 'input_mouse', 'input_keyboard', 'input_touch',
  'scroll', 'scrollintoview', 'drag', 'tap', 'check', 'uncheck', 'select', 'upload',
  'boundingbox', 'innertext', 'innerhtml', 'inputvalue', 'count', 'styles',
  'waitforurl', 'waitforloadstate', 'waitforfunction', 'waitfordownload', 'mainframe',
  'getbyrole', 'getbytext', 'getbylabel', 'getbyplaceholder', 'getbyalttext', 'getbytitle', 'getbytestid', 'nth', 'evalhandle', 'multiselect',
  'snapshot', 'screenshot', 'title', 'url', 'content', 'evaluate', 'get', 'get_text', 'gettext', 'get_html',
  'wait', 'wait_for', 'find', 'pdf', 'download', 'frame', 'tab_new', 'tab_switch', 'tab_list', 'tab_close', 'window_new',
])
export function isBrowserActivity(event: Record<string, unknown>) {
  return (event.type === 'command' || event.type === 'result') && typeof event.id === 'string' &&
    typeof event.action === 'string' && browsing.has(event.action)
}
const object = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

const short = (value: unknown) => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text.length > 40 ? text.slice(0, 39).trimEnd() + '…' : text
}
/** What the Agent sees after it read the page: `e12` is the button “Search”. */
function seen(names: Record<string, string>, event: Record<string, unknown>) {
  const data = object(event.data), refs = object(data?.refs)
  if (!refs) return names
  const next = { ...names }
  for (const ref of Array.isArray(data?.removedRefs) ? data.removedRefs : []) delete next[String(ref)]
  for (const [ref, item] of Object.entries(refs)) next[ref] = short(object(item)?.name)
  return next
}
export function siteOf(address: unknown) {
  try { return new URL(String(address)).hostname.replace(/^www\./, '') } catch { return '' }
}

const actions: Record<string, string[]> = {
  'Going back': ['back'], 'Going forward': ['forward'], 'Reloading the page': ['reload'], 'Opening the browser': ['launch'],
  'Opening a new tab': ['tab_new', 'window_new'], 'Changing tabs': ['tab_switch'], 'Closing a tab': ['tab_close'],
  'Scrolling': ['scroll', 'scrollintoview', 'wheel', 'swipe'], 'Taking a picture of the page': ['screenshot'],
  'Choosing a file': ['upload'], 'Saving a file': ['download', 'pdf', 'waitfordownload'],
  'Waiting for the page': ['wait', 'wait_for', 'waitforurl', 'waitforloadstate', 'waitforfunction'],
  press: ['click', 'dblclick', 'tap'], choose: ['check', 'uncheck', 'select', 'multiselect'], look: ['hover', 'focus', 'highlight'],
  type: ['fill', 'type', 'press', 'keydown', 'keyup', 'keyboard', 'keyboard_type', 'keyboard_inserttext', 'inserttext', 'setvalue', 'clear', 'input_keyboard'],
  use: ['mouse', 'mousedown', 'mouseup', 'mousemove', 'drag', 'dispatch', 'selectall', 'input_mouse', 'input_touch', 'pushstate'],
}
const kinds = new Map(Object.entries(actions).flatMap(([kind, names]) => names.map(name => [name, kind])))
const named: Record<string, [string, string]> = {
  press: ['Pressing “{name}”', 'Using the page'], choose: ['Choosing “{name}”', 'Using the page'],
  look: ['Looking at “{name}”', 'Using the page'], type: ['Typing in “{name}”', 'Typing on the page'],
}
/** Says what an operation does. What is typed never appears, because it can be a password: only the name of its field does. */
function sentenceOf(action: string, params: Record<string, unknown> | undefined, names: Record<string, string>): BrowserSentence {
  const site = action === 'navigate' && siteOf(params?.url)
  if (site) return { text: 'Opening {name}', name: site }
  const finds = /^getby/.test(action) || action === 'nth' || action === 'find'
  const kind = action === 'navigate' ? 'Waiting for the page' : kinds.get(finds ? String(params?.subaction) : action) ?? (finds && params?.subaction ? 'use' : 'Reading the page')
  if (kind === 'use') return { text: 'Using the page' }
  if (!named[kind]) return { text: kind }
  // Only what finds an element is a name on the page. In any other operation `text` is what is typed.
  const found = finds ? params?.name ?? params?.text ?? params?.label ?? params?.placeholder ?? params?.title ?? params?.alt : undefined
  const ref = /^(?:@|ref=)?(e\d+)$/.exec(String(params?.selector ?? params?.ref ?? ''))?.[1]
  const name = short(found) || (ref && names[ref])
  return name ? { text: named[kind][0], name } : { text: named[kind][1] }
}

/** Existing SSE transport fans out observations; it holds no browser records. */
export class BrowserEvents {
  private listeners = new Set<(input: unknown) => void>()
  readonly request: (input: BrowserRequest) => Promise<unknown>
  /** The browsers of the chat on the screen, for what else shows them. */
  shown?: SessionBrowserState
  /** Says which chat is on the screen. Only its pictures are sent. */
  readonly look?: (chat: string) => void
  constructor(request: (input: BrowserRequest) => Promise<unknown>, look?: (chat: string) => void) { this.request = request; this.look = look }
  receive = (input: unknown) => this.listeners.forEach(listener => listener(input))
  subscribe = (listener: (input: unknown) => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
}

// An installed plugin has the name that it has in the catalogue.
const plugin = 'agent-browser'

/** Ephemeral data belonging to one mounted Agent chat, independent of its journal. */
export class SessionBrowserState {
  private sessions = new Map<string, BrowserSession>()
  private listeners = new Set<() => void>()
  private operations = new Set<(event: BrowserActivity) => void>()
  readonly agentSessionId: string
  private request: (input: BrowserRequest) => Promise<unknown>
  constructor(agentSessionId: string, request: (input: BrowserRequest) => Promise<unknown>) { this.agentSessionId = agentSessionId; this.request = request }
  get = (key: string) => this.sessions.get(key)
  /** The browser that did something last. */
  latest = () => [...this.sessions.values()].filter(session => session.connected && session.latestOperation).sort((a, b) => b.latestOperation!.timestamp - a.latestOperation!.timestamp).at(0)
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  onOperation = (listener: (event: BrowserActivity) => void) => { this.operations.add(listener); return () => { this.operations.delete(listener) } }
  private changed() { this.listeners.forEach(listener => listener()) }
  selectTab = async (key: string, tabId: string) => {
    const session = this.get(key)
    if (!session) return
    await this.request({ instanceId: session.instanceId, channel: 'browser', message: { action: 'select-tab', agentSessionId: this.agentSessionId, browserSession: session.browserSession, tabId } })
  }
  private ask(key: string, message: Record<string, unknown>) {
    const session = this.get(key)
    if (!session) return Promise.reject(Error('The browser has closed'))
    return this.request({ instanceId: session.instanceId, channel: 'browser', message: { ...message, agentSessionId: this.agentSessionId, browserSession: session.browserSession } })
  }
  private setHeld(key: string, held: boolean) {
    const session = this.get(key)
    if (session && Boolean(session.held) !== held) { this.sessions.set(key, { ...session, held }); this.changed() }
  }
  /** The owner uses the browser until `release`. Kami's commands wait. */
  hold = async (key: string) => { await this.ask(key, { action: 'hold' }); this.setHeld(key, true) }
  release = (key: string) => this.ask(key, { action: 'release' })
  input = (key: string, events: BrowserInput[]) => this.ask(key, { action: 'input', events })
  /** Browsers that did something before this chat was opened here. Kami may have asked the owner to use one. */
  restore = async () => {
    const answer = object(await this.request({ instanceId: plugin, channel: 'browser', message: { action: 'show', agentSessionId: this.agentSessionId } }).catch(() => undefined))
    for (const browser of Array.isArray(answer?.browsers) ? answer.browsers.map(object) : []) {
      if (typeof browser?.browserSession !== 'string' || !Array.isArray(browser.events)) continue
      const key = `${plugin}/${browser.browserSession}`, about = { plugin, instanceId: plugin, channel: 'browser' }, from = { agentSessionId: this.agentSessionId, browserSession: browser.browserSession }
      if (!this.sessions.has(key)) for (const event of browser.events) this.receive({ ...about, message: { ...from, type: 'session.event', event } })
      this.setHeld(key, browser.held === true)
    }
  }
  receive(input: unknown) {
    const stream = object(input)
    if (!stream || stream.channel !== 'browser' || ![plugin, '@kami/plugin-agent-browser'].includes(String(stream.plugin)) || typeof stream.instanceId !== 'string') return
    const message = object(stream.message)
    if (!message) return
    const instanceId = stream.instanceId
    if (message.type === 'stream.closed') {
      for (const [key, session] of this.sessions) if (session.instanceId === instanceId) this.sessions.delete(key)
      this.changed(); return
    }
    if (message.agentSessionId !== this.agentSessionId || typeof message.browserSession !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(message.browserSession)) return
    const key = `${instanceId}/${message.browserSession}`
    const empty = (): BrowserSession => ({ key, agentSessionId: this.agentSessionId, browserSession: message.browserSession as string, instanceId, connected: false, width: 500, height: 828, tabs: [], url: '', names: {} })
    if (message.type === 'session.added') {
      if (!this.sessions.has(key)) { this.sessions.set(key, empty()); this.changed() }
      return
    }
    if (message.type === 'session.removed') { this.sessions.delete(key); this.changed(); return }
    if (message.type === 'session.held' || message.type === 'session.released') { this.setHeld(key, message.type === 'session.held'); return }
    const event = object(message.event)
    if (message.type !== 'session.event' || !event) return
    const activity = isBrowserActivity(event)
    const previous = this.sessions.get(key)
    // First real operation is sufficient; metadata and frame ordering is irrelevant.
    if (!previous && !activity) return
    const next = { ...(previous ?? empty()), connected: true }
    if (event.type === 'frame' && typeof event.data === 'string' && /^[A-Za-z0-9+/=\r\n]+$/.test(event.data)) {
      next.frame = `data:${event.data.startsWith('iVBOR') ? 'image/png' : 'image/jpeg'};base64,${event.data}`
      const metadata = object(event.metadata)
      if (typeof metadata?.deviceWidth === 'number' && metadata.deviceWidth > 0) next.width = metadata.deviceWidth
      if (typeof metadata?.deviceHeight === 'number' && metadata.deviceHeight > 0) next.height = metadata.deviceHeight
    } else if (event.type === 'frame_clear') next.frame = undefined
    else if (event.type === 'status' || event.type === 'connection') next.connected = event.connected === true
    else if (event.type === 'url' && typeof event.url === 'string') { if (next.url && next.url !== event.url) next.frame = undefined; next.url = event.url }
    else if (event.type === 'tabs' && Array.isArray(event.tabs)) {
      const previousTab = next.tabs.find(tab => tab.active)
      next.tabs = event.tabs.filter(item => object(item) && typeof item.tabId === 'string' && typeof item.url === 'string').map(item => ({ tabId: item.tabId, title: typeof item.title === 'string' ? item.title : '', url: item.url, active: item.active === true, label: typeof item.label === 'string' ? item.label : undefined }))
      const activeTab = next.tabs.find(tab => tab.active)
      if (previousTab && (previousTab.tabId !== activeTab?.tabId || previousTab.url !== activeTab?.url)) next.frame = undefined
      next.url = activeTab?.url ?? ''
    } else if (activity) {
      const prior = next.latestOperation, id = event.id as string
      // An older result cannot overwrite a newer command. No operation history is kept.
      if (event.type === 'result' && prior && prior.id !== id) return
      if (event.type === 'result') next.names = seen(next.names, event)
      const timestamp = typeof event.timestamp === 'number' ? event.timestamp : Date.now()
      if (prior && prior.id !== id && timestamp < prior.timestamp) return
      next.latestOperation = { ...(prior?.id === id ? prior : {}), id, action: event.action as string, timestamp,
        sentence: event.type === 'result' && prior?.id === id ? prior.sentence : sentenceOf(event.action as string, object(event.params), next.names),
        ...(event.type === 'command' ? { startedAt: timestamp } : { endedAt: timestamp }) }
    } else return
    this.sessions.set(key, next); this.changed()
    if (activity) this.operations.forEach(listener => listener({ key, id: event.id as string, type: event.type as 'command' | 'result' }))
  }
}

export function browserTitle(session: BrowserSession, fallback: string) {
  const active = session.tabs.find(tab => tab.active)
  if (active?.title) return active.title
  try { return new URL(session.url).hostname || fallback } catch { return fallback }
}
