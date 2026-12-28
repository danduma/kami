import type { AgentTask } from '../api/agentCalls.ts'

type Translate = (text: string, values?: Record<string, string | number>) => string
type Fields = Record<string, unknown>
export type ActivityIcon = 'agents' | 'app' | 'browser' | 'calendar' | 'edit' | 'files' | 'image' | 'mail' | 'map' | 'place' | 'question' | 'reviews' | 'service' | 'test' | 'thinking' | 'time' | 'tools' | 'weather' | 'web'

/** What the owner is told of an agent's work: while it does it, and afterwards. Commands, prompts and
 *  the agent's own bookkeeping are left out, because they say nothing about what was looked at or done. */
const kinds = {
  web: ['web', 'Searching the web', 'Searched the web'],
  site: ['place', 'Looking on {name}', 'Looked on {name}'],
  reviews: ['reviews', 'Reading reviews', 'Read reviews'],
  map: ['map', 'Checking the map', 'Checked the map'],
  weather: ['weather', 'Checking the weather', 'Checked the weather'],
  time: ['time', 'Checking the time zone', 'Checked the time zone'],
  browser: ['browser', 'Using the browser', 'Used the browser'],
  mail: ['mail', 'Looking through your mail', 'Looked through your mail'],
  calendar: ['calendar', 'Checking your calendar', 'Checked your calendar'],
  accounts: ['service', 'Looking through your accounts', 'Looked through your accounts'],
  documents: ['files', 'Looking through your files', 'Looked through your files'],
  service: ['service', 'Using {name}', 'Used {name}'],
  files: ['files', 'Reading files', 'Read files'],
  edits: ['edit', 'Changing files', 'Changed files'],
  tests: ['test', 'Testing the work', 'Tested the work'],
  tools: ['tools', 'Using tools', 'Used tools'],
  pictures: ['image', 'Looking at pictures', 'Looked at pictures'],
  drawing: ['image', 'Making pictures', 'Made pictures'],
  app: ['app', 'Working on an app', 'Worked on an app'],
  sharing: ['files', 'Preparing files', 'Prepared files'],
  schedule: ['calendar', 'Working on scheduled tasks', 'Worked on scheduled tasks'],
  question: ['question', 'Asking a question', 'Asked a question'],
  thinking: ['thinking', 'Thinking', 'Thinking'],
  combining: ['thinking', 'Combining the results', 'Combining the results'],
} as const satisfies Record<string, readonly [ActivityIcon, string, string]>
type Kind = keyof typeof kinds
/** Every text there is, so that a test can see that all are translated. */
export const activityTexts: readonly string[] = [...Object.values(kinds).flatMap(([, now, done]) => [now, done]), '{count} searches', '{count} results', '{count} files']

export type Did = { kind: Kind; name?: string; times?: number }

/** The object or list that a text is. The Host cuts long ones, so the end of the JSON can be missing. */
export function readJSON(text: string): object | undefined {
  const read = (json: string) => { try { const value: unknown = JSON.parse(json); return value && typeof value === 'object' ? value : undefined } catch { return undefined } }
  const whole = read(text)
  if (whole || !/^[{[]/.test(text)) return whole
  const json = text.replace(/…$/, ''), open: string[] = []
  let quoted = false, last = '' // Up to the last complete value.
  for (let i = 0; i < json.length; i++) {
    const char = json[i]
    if (quoted) { if (char === '\\') i++; else if (char === '"') quoted = false }
    else if (char === '"') quoted = true
    else if (char === '{' || char === '[') open.unshift(char === '{' ? '}' : ']')
    else if (char === '}' || char === ']') open.shift()
    else if (char === ',') last = json.slice(0, i) + open.join('')
  }
  const end = open.join('')
  return read(quoted ? json.replace(/\\(?:u[\da-f]{0,3})?$/i, '') + '…"' + end : json + end) ?? read(last)
}
/** The arguments of a tool by their names. */
export function toolFields(text: string): Fields {
  const value = readJSON(text)
  return value && !Array.isArray(value) ? value as Fields : {}
}

const words = (value: unknown) => typeof value === 'string' ? value.trim() : ''
export const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.\s]+/g, ' ').trim()
export const capital = (name: string) => name && name[0].toUpperCase() + name.slice(1)
function address(text: string) { try { return /^https?:\/\//i.test(text) ? new URL(text.replace(/…$/, '')) : undefined } catch { return undefined } }

const services: [RegExp, string][] = [
  [/(^|\.)github\.com$/, 'GitHub'], [/(^|\.)gitlab\.com$/, 'GitLab'], [/(^|\.)linear\.app$/, 'Linear'], [/(^|\.)trello\.com$/, 'Trello'], [/(^|\.)notion\.com$/, 'Notion'],
  [/(^|\.)atlassian\.(net|com)$/, 'Atlassian'], [/(^|\.)asana\.com$/, 'Asana'], [/(^|\.)todoist\.com$/, 'Todoist'], [/(^|\.)clickup\.com$/, 'ClickUp'], [/(^|\.)airtable\.com$/, 'Airtable'],
  [/(^|\.)slack\.com$/, 'Slack'], [/(^|\.)hubapi\.com$/, 'HubSpot'], [/(^|\.)monday\.com$/, 'Monday'], [/(^|\.)sentry\.io$/, 'Sentry'], [/(^|\.)stripe\.com$/, 'Stripe'],
  [/(^|\.)intercom\.io$/, 'Intercom'], [/(^|\.)figma\.com$/, 'Figma'], [/(^|\.)calendly\.com$/, 'Calendly'], [/(^|\.)dropboxapi\.com$/, 'Dropbox'], [/(^|\.)box\.com$/, 'Box'], [/(^|\.)spotify\.com$/, 'Spotify'],
]
/** A call to the web API of a connected account. */
function connected(fields: Fields, text: string): Did[] {
  const url = address(words(fields.url) || text), connection = capital(words(fields.connection))
  if (!url) return [connection ? { kind: 'service', name: connection } : { kind: 'tools' }]
  const { hostname, pathname } = url, reads = ['', 'GET', 'HEAD'].includes(words(fields.method))
  const own = (kind: Kind, name: string): Did[] => [reads ? { kind } : { kind: 'service', name }]
  if (hostname === 'gmail.googleapis.com' || /^\/(upload\/)?gmail\//.test(pathname)) return own('mail', 'Gmail')
  if (hostname.endsWith('googleapis.com')) return pathname.startsWith('/calendar/') ? own('calendar', 'Google Calendar') : own('documents', 'Google Drive')
  if (hostname === 'graph.microsoft.com') return /\/(messages|mailFolders|sendMail)\b/i.test(pathname) ? own('mail', 'Outlook') : /\/(events|calendar\w*)\b/i.test(pathname) ? own('calendar', 'Outlook') : own('documents', 'OneDrive')
  return [{ kind: 'service', name: services.find(([host]) => host.test(hostname))?.[1] ?? hostname.replace(/^(www|api)\./, '') }]
}

const brands: Record<string, string> = {
  airbnb: 'Airbnb', agoda: 'Agoda', booking: 'Booking.com', vrbo: 'Vrbo', expedia: 'Expedia', hotels: 'Hotels.com', trip: 'Trip.com', tripadvisor: 'Tripadvisor', skyscanner: 'Skyscanner', kayak: 'Kayak', hostelworld: 'Hostelworld',
  amazon: 'Amazon', ebay: 'eBay', reddit: 'Reddit', youtube: 'YouTube', wikipedia: 'Wikipedia', wikivoyage: 'Wikivoyage', github: 'GitHub', linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram', google: 'Google', x: 'X', twitter: 'X',
  yelp: 'Yelp', trustpilot: 'Trustpilot', stackoverflow: 'Stack Overflow', nytimes: 'The New York Times', arxiv: 'arXiv', medium: 'Medium', etsy: 'Etsy', idealista: 'Idealista', zillow: 'Zillow', crunchbase: 'Crunchbase',
}
/** The name of a site as people know it, or its address without the parts that only computers need. */
function siteName(hostname: string) {
  const host = hostname.toLowerCase().replace(/^(?:(?:www\d?|m|mobile|en)\.)+/, ''), parts = host.split('.')
  // The label before the ending, which can have two parts, as in airbnb.co.uk.
  const end = parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3 ? 2 : 1
  const label = parts.at(-1 - end) ?? host
  return Object.hasOwn(brands, label) ? brands[label] : host
}
const here = /^(localhost|.*\.local|127\..*|0\.0\.0\.0|\[::1\]|10\..*|192\.168\..*)$/
const aboutReviews = /\b(reviews?|rese[ñn]as?|opiniones|bewertung(en)?|avis|avalia[çc][õo]es)\b|口コミ|评价|評價|리뷰|후기/i
const aboutMaps = /\b(maps?|directions|walking (distance|time)|distance (from|to|between)|how far)\b/i
const aboutWeather = /\b(weather|forecast)\b/i, aboutTime = /\btime ?zones?\b|\b(current|local) time\b/i

function page(url: URL): Did[] {
  const { hostname, pathname } = url
  if (here.test(hostname)) return [{ kind: 'tests' }]
  if (/^maps\.|(^|\.)openstreetmap\.org$|(^|\.)maps\.app\.goo\.gl$/.test(hostname) || /(^|\.)google\.[a-z.]+$/.test(hostname) && pathname.startsWith('/maps')) return [{ kind: 'map' }]
  if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.brave\.com)$/.test(hostname) && (url.searchParams.has('q') || pathname === '/')) return searched(url.searchParams.get('q') ?? '')
  return [{ kind: 'site', name: siteName(hostname) }, ...aboutReviews.test(pathname.replace(/[-_/]/g, ' ')) ? [{ kind: 'reviews' } as const] : []]
}
/** A search can also say what it was for. */
function searched(query: string, times = 1): Did[] {
  const sites = [...query.matchAll(/\bsite:([\w.-]+\.[a-z]{2,})/gi)].map(([, host]): Did => ({ kind: 'site', name: siteName(host) }))
  const about: [RegExp, Kind][] = [[aboutMaps, 'map'], [aboutWeather, 'weather'], [aboutTime, 'time'], [aboutReviews, 'reviews']]
  return [{ kind: 'web', times }, ...about.flatMap(([asks, kind]) => asks.test(query) ? [{ kind }] : []), ...sites]
}

/** The command itself. Some CLIs give it with the shell around it. */
export function shellLine(text: string) {
  const [, single, double] = /^(?:\S*\/)?(?:ba|z)?sh -l?c (?:'([^]*?)'?|"([^]*?)"?)$/.exec(text) ?? []
  return (single ?? double ?? text).trim()
}
export const isShell = (tool: string) => /^(shell|bash|shellexecute|execute|execcommand|runcommand|runshellcommand)$/.test(tool.toLowerCase().replace(/[_-]/g, ''))

const manuals = /\bSKILL\.md\b|\bAGENTS\.md\b|\bCLAUDE\.md\b|\/skills\//
function command(text: string): Did[] {
  const line = shellLine(text)
  if (manuals.test(line) || /^agent-browser skills\b/.test(line)) return []
  const url = address(/https?:\/\/[^\s'"<>|)]+/.exec(line)?.[0] ?? '')
  if (/\bagent-browser\b/.test(line)) return url ? page(url) : [{ kind: 'browser' }]
  if (/^(?:TZ=\S+ )?date\b|\btimedatectl\b|\bzoneinfo\b/i.test(line)) return [{ kind: 'time' }]
  if (url && /^(?:rtk )?(?:curl|wget)\b/.test(line)) return page(url)
  if (/\b(pytest|vitest|jest|playwright|(?:go|cargo|npm|pnpm|yarn|make)(?: run)? (?:test|check|lint)\S*)\b/.test(line)) return [{ kind: 'tests' }]
  return [{ kind: /^(?:rtk )?(cat|head|tail|sed|ls|rg|grep|find|tree|wc)\b/.test(line) && !/[<>;&]/.test(line) ? 'files' : 'tools' }]
}

type Read = (fields: Fields, text: string) => Did[]
const only = (kind: Kind): Read => () => [{ kind }], nothing: Read = () => []
const file = (kind: Kind): Read => (fields, text) => manuals.test([fields.path, fields.file_path, fields.filePath].map(words).find(Boolean) || text) ? [] : [{ kind }]
// The names are those of Kami's own tools and of each CLI, in small letters and without separators.
const tools: [RegExp, Read][] = [
  [/^connectedapi$/, connected],
  // An item is read by its number, which does not tell where it is from.
  [/^connected(search|read)$/, fields => [{ kind: ({ mail: 'mail', calendar: 'calendar', '': 'accounts' } as Record<string, Kind>)[words(fields.source)] ?? 'documents' }]],
  [/^browser/, only('browser')],
  // Codex also opens pages with its search, and then has the address for a query.
  [/^(websearch|webfetch|fetch|googlewebsearch|searchweb|readurl\w*)$/, (fields, text) => {
    const several = Array.isArray(fields.queries) ? fields.queries.map(words).filter(Boolean) : [], asked = [fields.url, fields.query].map(words).find(Boolean) || several.join(' ') || text, url = address(asked)
    return url ? page(url) : searched(asked, Math.max(1, several.length))
  }],
  [/^(shell|bash|shellexecute|execute|execcommand|runcommand|runshellcommand)$/, (fields, text) => command([fields.command, fields.cmd].map(words).find(Boolean) || text)],
  [/^(edit|write|multiedit|notebookedit|editfile|writefile|applypatch|patch|delete|move|replace)$/, file('edits')],
  [/^(read|readfile|notebookread|list|ls|listfiles|glob|grep|search)$/, file('files')],
  [/^(imageview|viewimage|readimage)$/, only('pictures')],
  [/^(imagegeneration|generateimage|imagegen)$/, only('drawing')],
  [/^schedule(list|view|create|edit)$/, only('schedule')],
  [/^(app|showapp)$/, only('app')],
  [/^(askkami|askowner|askuserquestion|requestuserinput)$/, only('question')],
  [/^present$/, only('sharing')],
  // How an agent organises itself.
  [/^(bashoutput|taskoutput|killshell|killbash|taskstop|writestdin|joboutput|joblist|jobkill|memory|sessionsearch|skill|toolsearch|starthelper|agent|task|spawnagent|listpeers|sendmessage|readagent|stophelper|wait|waitagent|sendinput|resumeagent|closeagent|todowrite|todoread|updateplan|taskcreate|taskupdate|tasklist|taskget|exitplanmode|enterplanmode|think)$/, nothing],
]

/** What one step of an agent was, which the Host writes as "tool: arguments". It is empty for what does not concern the owner. */
export function did(step: string): Did[] {
  if (!step) return []
  const [, label = step, rest = ''] = /^(\S+?):(?:\s+([^]*))?$/.exec(step) ?? [], text = rest.trim()
  // Kami's tools come through MCP, and can lead to those of another server.
  const name = label.replace(/^(?:mcp__kami__|kami[._]|tools\.)/, ''), [, server] = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+)\.([\w-]+)$/.exec(name) ?? []
  if (server) return [{ kind: 'service', name: capital(spaced(server)) }]
  const own = name.toLowerCase().replace(/[_-]/g, '')
  return tools.find(([names]) => names.test(own))?.[1](toolFields(text), /^[{[]/.test(text) ? '' : text) ?? [{ kind: 'tools' }]
}

/** The words and the picture for one tool. There are none for how an agent organises itself. */
export function stepWords(step: string, now: boolean, t: Translate) {
  const [first] = did(step)
  return first && { kind: first.kind, icon: kinds[first.kind][0], text: say(first, now, t) }
}

const say = ({ kind, name = '' }: Did, now: boolean, t: Translate) => t(kinds[kind][now ? 1 : 2], { name })

/** What the agent is at, in the few words of its line. */
export function doing(task: AgentTask, t: Translate) {
  const step = task.step ?? '', last = did(step).at(-1)
  if (step && last) return say(last, true, t)
  // The parts are in, and the one who leads puts them together.
  const all = task.helpers ?? []
  return say({ kind: all.length && all.every(helper => ['completed', 'failed', 'cancelled'].includes(helper.state)) ? 'combining' : 'thinking' }, true, t)
}

export type Activity = { key: Kind; icon: ActivityIcon; text: string; more?: string; now?: boolean }
const shownNames = 3
const few = (names: string[]) => names.slice(0, shownNames).join(', ') + (names.length > shownNames ? ' +' + (names.length - shownNames) : '')
export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
/** The names of the files that a step changed. */
function editedFiles(step: string): string[] {
  if (did(step)[0]?.kind !== 'edits') return []
  const text = step.slice(step.indexOf(':') + 1).trim(), fields = toolFields(text)
  const path = [fields.path, fields.file_path, fields.filePath].map(words).find(Boolean)
  // The Host cuts a long list, and then its last name.
  return path ? [fileName(path)] : /^[{[]/.test(text) ? [] : text.split('\n').filter(line => line && !line.endsWith('…')).map(fileName)
}

/** The whole work in a few lines, one for each kind of thing, in the order in which they began. What
 *  the agent is at is said as such, with a line of its own if it only thinks. */
export function activities(task: AgentTask, detail: { steps?: readonly string[]; found?: number; changed?: readonly string[] }, active: boolean, t: Translate): Activity[] {
  const rows = new Map<Kind, { times: number; names: string[] }>(), steps = detail.steps ?? []
  for (const { kind, name, times = 1 } of steps.flatMap(did)) {
    const row = rows.get(kind) ?? { times: 0, names: [] }
    row.times += times
    if (name && !row.names.includes(name)) row.names.push(name)
    rows.set(kind, row)
  }
  // Not from the folder, where others can have changed files too.
  const edited = [...new Set(steps.flatMap(editedFiles))]
  const running = active && task.state === 'running', present = running ? did(task.step ?? '').at(-1) : undefined
  if (present && !rows.has(present.kind)) rows.set(present.kind, { times: 1, names: present.name ? [present.name] : [] })
  const out = [...rows].map(([kind, { times, names }]): Activity => {
    const now = present?.kind === kind, count = kind === 'edits' ? detail.changed?.length ?? 0 : times
    const name = few(names)
    const more = kind === 'web' ? detail.found ? t('{count} results', { count: detail.found }) : count > 1 ? t('{count} searches', { count }) : '' : kind !== 'edits' ? '' : edited.length ? few(edited) : count > 1 ? t('{count} files', { count }) : ''
    return { key: kind, icon: kinds[kind][0], text: say({ kind, name }, now, t), ...more && { more }, ...now && { now } }
  })
  if (running && !present) out.push({ key: 'thinking', icon: 'thinking', text: doing(task, t), now: true })
  return out
}

/** The report of the agent. For one that ended without a word the Host lists its tools, which the lines above it say already. */
export function taskReport(content: readonly { text?: string }[] = []) {
  const text = content.flatMap(part => part.text ?? []).join('\n\n')
  return text.startsWith('Tools completed:\n- ') ? '' : text
}
