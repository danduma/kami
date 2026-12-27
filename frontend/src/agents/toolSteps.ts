import type { LogEntry } from './taskLog.ts'

type Translate = (text: string, values?: Record<string, string | number>) => string
type Fields = Record<string, unknown>
export type StepIcon = 'agents' | 'app' | 'calendar' | 'command' | 'files' | 'image' | 'mail' | 'memory' | 'plan' | 'service' | 'web'
/** What an agent did with one tool, in words. `code` says that the detail is a command. */
export type ToolStep = { icon: StepIcon; title: string; detail?: string; code?: boolean }
/** Steps of one kind that follow each other. `count` is given when the details do not show how many there were. */
export type StepGroup = { by: 'tool'; icon: StepIcon; title: string; details: string[]; code?: boolean; count?: number }

/** Every title there is, so that a test can see that all are translated. */
export const stepTitles = [
  'Asked a question', 'Change in {name}', 'Checked an app', 'Listed files', 'Looked at images', 'Looked in {name}', 'Looked through memories', 'Looked through past chats',
  'Made images', 'Opened attachments', 'Ran commands', 'Read app data', 'Read emails', 'Read files', 'Read found items', 'Read web pages', 'Searched files', 'Searched the web',
  'Searched your accounts', 'Searched your calendar', 'Searched your files', 'Searched your mail', 'Searched {name}', 'Shared files', 'Started a helper', 'Submitted an app for publishing',
  'Updated memories', 'Updated the plan', 'Used a skill', 'Used {name}', 'Worked on an app', 'Worked on files', 'Worked on scheduled tasks', 'Worked with other agents',
] as const
type Title = typeof stepTitles[number]

/** The arguments of a tool. The Host cuts long ones, so the end of the JSON can be missing. */
export function toolFields(text: string): Fields {
  const read = (json: string) => { try { const value: unknown = JSON.parse(json); return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : undefined } catch { return undefined } }
  const whole = read(text)
  if (whole || !text.startsWith('{')) return whole ?? {}
  const json = text.replace(/…$/, ''), open: string[] = []
  let quoted = false, last = '{}' // Up to the last complete value.
  for (let i = 0; i < json.length; i++) {
    const char = json[i]
    if (quoted) { if (char === '\\') i++; else if (char === '"') quoted = false }
    else if (char === '"') quoted = true
    else if (char === '{' || char === '[') open.unshift(char === '{' ? '}' : ']')
    else if (char === '}' || char === ']') open.shift()
    else if (char === ',') last = json.slice(0, i) + open.join('')
  }
  const end = open.join('')
  return read(quoted ? json.replace(/\\(?:u[\da-f]{0,3})?$/i, '') + '…"' + end : json + end) ?? read(last) ?? {}
}

const words = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const list = (value: unknown) => Array.isArray(value) ? value.map(words).filter(Boolean).join(' · ') : ''
/** The end of a path, which says more than where the workspace is. */
const place = (path: string) => { const parts = path.split('/').filter(Boolean); return parts.length > 3 ? '…/' + parts.slice(-2).join('/') : path }
const places = (paths: string) => paths.split('\n').map(place).filter(Boolean).join(' · ')
const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.\s]+/g, ' ').trim()

function address(text: string) {
  try { return /^https?:\/\//i.test(text) ? new URL(text) : undefined } catch { return undefined }
}
/** An address as people read it. */
function page(url: URL) {
  let path = url.pathname.replace(/\/$/, '')
  try { path = decodeURIComponent(path) } catch { /* It stays as it is. */ }
  return url.hostname.replace(/^www\./, '') + path
}

/** Mail search without the braces that Gmail puts around alternatives. */
export function mailQuery(query: string) {
  let out = '', depth = 0
  for (const [part] of query.matchAll(/"[^"]*"?|[{}]|\s+|[^\s{}"]+/g)) {
    if (part === '{') depth++
    else if (part === '}') depth = Math.max(0, depth - 1)
    else out += /^\s/.test(part) ? depth ? ' / ' : ' ' : part
  }
  return out.replace(/ OR /g, ' / ').replace(/(?: \/)+ \/ /g, ' / ').replace(/^[ /]+|[ /]+$/g, '')
}
/** The words that a search of Drive looks for, without its query language. */
const driveQuery = (query: string) => [...query.matchAll(/(?:name|fullText)\s*(?:contains|=)\s*'((?:\\.|[^'\\])*)/g)].map(([, text]) => text.replace(/\\(.)/g, '$1')).join(' · ')

const services: [RegExp, string][] = [
  [/(^|\.)github\.com$/, 'GitHub'], [/(^|\.)gitlab\.com$/, 'GitLab'], [/(^|\.)linear\.app$/, 'Linear'], [/(^|\.)trello\.com$/, 'Trello'], [/(^|\.)notion\.com$/, 'Notion'],
  [/(^|\.)atlassian\.(net|com)$/, 'Atlassian'], [/(^|\.)asana\.com$/, 'Asana'], [/(^|\.)todoist\.com$/, 'Todoist'], [/(^|\.)clickup\.com$/, 'ClickUp'], [/(^|\.)airtable\.com$/, 'Airtable'],
  [/(^|\.)slack\.com$/, 'Slack'], [/(^|\.)hubapi\.com$/, 'HubSpot'], [/(^|\.)monday\.com$/, 'Monday'], [/(^|\.)sentry\.io$/, 'Sentry'], [/(^|\.)stripe\.com$/, 'Stripe'],
  [/(^|\.)intercom\.io$/, 'Intercom'], [/(^|\.)figma\.com$/, 'Figma'], [/(^|\.)calendly\.com$/, 'Calendly'], [/(^|\.)dropboxapi\.com$/, 'Dropbox'], [/(^|\.)box\.com$/, 'Box'], [/(^|\.)spotify\.com$/, 'Spotify'],
]
function service({ hostname, pathname }: URL): { name: string; icon: StepIcon } {
  if (hostname === 'gmail.googleapis.com' || /^\/(upload\/)?gmail\//.test(pathname)) return { name: 'Gmail', icon: 'mail' }
  if (hostname.endsWith('googleapis.com')) {
    if (pathname.startsWith('/calendar/')) return { name: 'Google Calendar', icon: 'calendar' }
    const files = hostname.startsWith('docs.') ? 'Google Docs' : hostname.startsWith('sheets.') ? 'Google Sheets' : hostname.startsWith('slides.') ? 'Google Slides' : /^\/(upload\/)?drive\//.test(pathname) ? 'Google Drive' : ''
    return files ? { name: files, icon: 'files' } : { name: 'Google', icon: 'service' }
  }
  if (hostname === 'graph.microsoft.com') {
    if (/\/(messages|mailFolders|sendMail)\b/i.test(pathname)) return { name: 'Outlook', icon: 'mail' }
    if (/\/(events|calendar\w*)\b/i.test(pathname)) return { name: 'Outlook', icon: 'calendar' }
    return /\/drives?\b/i.test(pathname) ? { name: 'OneDrive', icon: 'files' } : { name: 'Microsoft 365', icon: 'service' }
  }
  return { name: services.find(([host]) => host.test(hostname))?.[1] ?? hostname.replace(/^(www|api)\./, ''), icon: 'service' }
}

/** A call to the web API of a connected account. */
function connected(fields: Fields, text: string, t: Translate): ToolStep {
  const url = address(words(fields.url) || text)
  const connection = words(fields.connection)
  if (!url) return { icon: 'service', title: t('Used {name}', { name: connection ? connection[0].toUpperCase() + connection.slice(1) : 'API' }) }
  const { name, icon } = service(url), reason = words(fields.reason)
  if (!['', 'GET', 'HEAD'].includes(words(fields.method))) return { icon, title: t(reason ? 'Change in {name}' : 'Used {name}', { name }), detail: reason }
  if (icon === 'mail') {
    if (/\/attachments\/./i.test(url.pathname)) return { icon, title: t('Opened attachments') }
    if (/\/(messages|threads)\/./i.test(url.pathname)) return { icon, title: t('Read emails') }
  }
  const asked = fields.query && typeof fields.query === 'object' ? fields.query as Fields : Object.fromEntries(url.searchParams)
  const query = [asked.q, asked.query, asked.$search, asked.search].map(words).find(Boolean) ?? ''
  if (!query) return { icon, title: t('Looked in {name}', { name }) }
  return { icon, title: t('Searched {name}', { name }), detail: name === 'Gmail' ? mailQuery(query) : name === 'Google Drive' ? driveQuery(query) : query }
}

const sources: Record<string, [StepIcon, Title]> = { mail: ['mail', 'Searched your mail'], calendar: ['calendar', 'Searched your calendar'], files: ['files', 'Searched your files'] }
function search(fields: Fields, text: string, t: Translate): ToolStep {
  const [icon, title] = sources[words(fields.source)] ?? ['service', 'Searched your accounts']
  const after = words(fields.after), before = words(fields.before)
  return { icon, title: t(title), detail: [words(fields.query) || text, (after || before) && [after, '–', before].filter(Boolean).join(' ')].filter(Boolean).join(' · ') }
}

function command(text: string, t: Translate): ToolStep {
  // Some CLIs give the command with the shell around it.
  const [, single, double] = /^(?:\S*\/)?(?:ba|z)?sh -l?c (?:'([^]*?)'?|"([^]*?)"?)$/.exec(text) ?? [], line = (single ?? double ?? text).trim()
  // Only a command that does nothing else is called reading.
  const [, program = ''] = /[;&|<>`\n]|\$\(/.test(line) ? [] : /^(cat|head|tail|ls|rg|grep)\s/.exec(line + ' ') ?? []
  const title = !program ? 'Ran commands' : program === 'ls' ? 'Listed files' : /g/.test(program) ? 'Searched files' : 'Read files'
  return { icon: program ? 'files' : 'command', title: t(title), detail: line, code: true }
}

type Describe = (fields: Fields, text: string, t: Translate) => ToolStep
const plain = (icon: StepIcon, title: Title, detail?: (fields: Fields, text: string) => string): Describe => (fields, text, t) => ({ icon, title: t(title), detail: detail?.(fields, text) })
const first = (...names: string[]) => (fields: Fields, text: string) => names.map(name => words(fields[name]) || list(fields[name])).find(Boolean) || text
const path = (fields: Fields, text: string) => places(first('path', 'file_path', 'filePath')(fields, text))
// The names are those of Kami's own tools and of each CLI, in small letters and without separators.
const tools: [RegExp, Describe][] = [
  [/^connectedapi$/, connected],
  [/^connectedsearch$/, search],
  [/^connectedread$/, plain('service', 'Read found items')],
  // Codex also opens pages with its search, and then has the address for a query.
  [/^(websearch|webfetch|fetch)$/, (fields, text, t) => {
    const asked = first('url', 'query', 'queries')(fields, text), url = address(asked)
    return { icon: 'web', title: t(url ? 'Read web pages' : 'Searched the web'), detail: url ? page(url) : asked }
  }],
  [/^(shell|bash|shellexecute|execute|execcommand)$/, (fields, text, t) => command(first('command', 'cmd')(fields, text), t)],
  [/^(bashoutput|taskoutput|killshell|killbash|taskstop|writestdin|joboutput|joblist|jobkill)$/, plain('command', 'Ran commands')],
  [/^(edit|write|multiedit|notebookedit|editfile|writefile|applypatch|patch|delete|move)$/, plain('files', 'Worked on files', path)],
  [/^(read|readfile|notebookread)$/, plain('files', 'Read files', path)],
  [/^(list|ls)$/, plain('files', 'Listed files', path)],
  [/^(glob|grep|search)$/, plain('files', 'Searched files', first('pattern', 'query'))],
  [/^(imageview|viewimage|readimage)$/, plain('image', 'Looked at images', path)],
  [/^(imagegeneration|generateimage|imagegen)$/, plain('image', 'Made images')],
  [/^memory$/, (fields, text, t) => ['save', 'move', 'merge', 'forget'].includes(words(fields.action)) ? { icon: 'memory', title: t('Updated memories'), detail: words(fields.title) } : { icon: 'memory', title: t('Looked through memories'), detail: words(fields.query) || text }],
  [/^sessionsearch$/, plain('memory', 'Looked through past chats', first('query'))],
  [/^schedule(list|view|create|edit)$/, plain('calendar', 'Worked on scheduled tasks')],
  [/^(app|showapp)$/, (fields, _, t) => {
    const titles: Record<string, Title> = { inspect: 'Checked an app', list: 'Checked an app', query: 'Read app data', publish: 'Submitted an app for publishing' }
    return { icon: 'app', title: t(titles[words(fields.operation)] ?? 'Worked on an app'), detail: words(fields.title) }
  }],
  [/^(askkami|askowner|askuserquestion|requestuserinput)$/, plain('agents', 'Asked a question')],
  [/^(starthelper|agent|task|spawnagent)$/, plain('agents', 'Started a helper', first('name', 'description'))],
  [/^(listpeers|sendmessage|readagent|stophelper|wait|waitagent|sendinput|resumeagent|closeagent)$/, plain('agents', 'Worked with other agents')],
  [/^(todowrite|todoread|updateplan|taskcreate|taskupdate|tasklist|taskget|exitplanmode|think)$/, plain('plan', 'Updated the plan')],
  [/^present$/, plain('files', 'Shared files')],
  [/^skill$/, plain('plan', 'Used a skill', first('name', 'skill'))],
]

/** Says what an agent did with a tool. Arguments that nobody has words for are left out, never shown as JSON. */
export function toolStep(label: string, text: string, t: Translate): ToolStep {
  // Kami's tools come through MCP, and can lead to those of another server.
  const name = label.replace(/^(?:mcp__kami__|kami[._]|tools\.)/, '')
  const [, server, called] = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+)\.([\w-]+)$/.exec(name) ?? []
  const structured = /^[{[]/.test(text), fields = toolFields(text), own = name.toLowerCase().replace(/[_-]/g, '')
  const describe = server ? undefined : tools.find(([names]) => names.test(own))?.[1]
  const step: ToolStep = describe?.(fields, structured ? '' : text, t)
    ?? (server ? { icon: 'service', title: t('Used {name}', { name: spaced(server) }), detail: spaced(called) } : { icon: 'service', title: t('Used {name}', { name: spaced(name) }), detail: structured ? '' : text })
  return { icon: step.icon, title: step.title, ...step.detail && { detail: step.detail, ...step.code && { code: true } } }
}

/** The step that a card shows while the agent works. The Host writes it as "tool: arguments". */
export function currentStep(step: string, t: Translate) {
  const [, label, text = ''] = /^([^\s:]+):(?:\s+([^]*))?$/.exec(step) ?? []
  if (!label) return step
  const { title, detail } = toolStep(label, text.trim(), t)
  return detail ? title + ' · ' + detail.replace(/\s+/g, ' ') : title
}

/** The log with its tools in words. Steps of one kind that follow each other become one entry. */
export function worded(log: readonly LogEntry[], t: Translate): (StepGroup | LogEntry & { by: 'kami' | 'agent' })[] {
  const out: ReturnType<typeof worded> = []
  let steps = 0
  for (const { by, text } of log) {
    if (by !== 'tool') { out.push({ by, text }); continue }
    const [, label, rest = ''] = /^(\S+)(?:\s+([^]*))?$/.exec(text) ?? [, text]
    const { icon, title, detail, code } = toolStep(label!, rest, t), last = out.at(-1)
    let group: StepGroup
    if (last?.by === 'tool' && last.title === title && last.code === code) { group = last; steps++ }
    else { out.push(group = { by, icon, title, details: [], ...code && { code } }); steps = 1 }
    if (detail && !group.details.includes(detail)) group.details.push(detail)
    if (steps > Math.max(1, group.details.length)) group.count = steps
    else delete group.count
  }
  return out
}
