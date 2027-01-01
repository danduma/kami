// The pictures of the manual (docs/manual/images). The built web app runs against the invented account below: no real
// account, model or outside service is used. Run it again when a screen in the manual has changed.
// Run: npm run build --prefix ../frontend && node scripts/manual-shots.cjs [name of one picture]
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { chromium } = require('playwright')

const looks = require('../../frontend/tests/fixtures/themesHost.cjs').themesHost()
const { startShop } = require('../../frontend/tests/businessApps.cjs')
const root = path.resolve(__dirname, '../..'), web = path.join(root, 'frontend/dist')
const out = process.env.MANUAL_IMAGES || path.join(root, 'docs/manual/images'), only = process.argv[2]
const now = Date.UTC(2026, 11, 28, 8, 40), day = 86_400_000, iso = at => new Date(at).toISOString()
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const main = uuid(1), travel = uuid(2), work = uuid(3), personal = uuid(4), development = uuid(5), hotels = uuid(6), trains = uuid(7), gift = uuid(8), budgetChat = uuid(9), draftChat = uuid(10), ruleChat = uuid(11), agentChat = uuid(12), postChat = uuid(13), habitsChat = uuid(14), mailChat = uuid(15), postsApp = uuid(26)

// ---------- what was said
const chats = {}
let seq = 0
const chat = id => chats[id] ??= { events: [], turn: 0, questions: [], drafts: [] }
const add = (id, type, data) => chat(id).events.push({ seq: ++seq, time: now - 600_000 + seq * 4000, type, data })
const text = (id, value) => ({ id, type: 'text', text: value })
function owner(id, value) { add(id, 'user/message', { id: 'user-' + seq, source: 'user', blocks: [text('u' + seq, value)] }) }
// A tool can be [name, what it was used on]. `first` is what Kami said before it began.
function kami(id, value, { tools = [], card, app, first } = {}) {
  const turn = ++chat(id).turn, blocks = [...tools, ...card ? ['show_card'] : [], ...app ? ['show_app'] : []].map((tool, i) => ({ id: 'b' + seq + i, type: 'tool', name: [tool].flat()[0], uses: [tool].flat()[1], callId: 'call-' + seq + '-' + i }))
  add(id, 'turn/start', { turn })
  if (blocks.length) {
    add(id, 'assistant/message', { turn, step: 1, message: { id: 'tools-' + seq, blocks: first ? [text('f' + seq, first), ...blocks] : blocks } })
    for (const block of blocks) { add(id, 'tool/call', { callId: block.callId }); add(id, 'tool/result', { callId: block.callId, status: 'succeeded', ...(block.name === 'show_card' && { card: { version: 1, ...card } }), ...(block.name === 'show_app' && { app }) }) }
  }
  if (value) add(id, 'assistant/message', { turn, step: 2, message: { id: 'said-' + seq, blocks: [text('t' + seq, value)] } })
  add(id, 'turn/end', { turn, reason: { kind: 'completed' } })
}
owner(main, 'What does my week look like?')
kami(main, 'Tuesday is the full one. The supplier call and the dentist overlap at 10:00, so I would move the call to the afternoon. Shall I ask Priya for 15:00?', { first: 'I’ll look at your calendar and your mail.', tools: [['connected_search', { source: 'calendar' }], ['connected_search', { source: 'mail' }]], card: { component: 'Days', text: 'Your week', days: [
  { date: '2026-12-29', events: [{ title: 'Call with Priya', start: '10:00', end: '10:45' }, { title: 'Dentist', start: '10:00', end: '10:30' }] }, { date: '2026-12-31', events: [{ title: 'Dinner at Tom’s', start: '19:30', end: '22:00' }] }] } })
owner(main, 'Yes please. And find me a night train to Lisbon in March')
kami(main, 'I have written to Priya and will tell you when she answers. The trains are in **Travel**, with the two best ones on top.', { tools: ['web_search', ['web_fetch', { url: 'https://nightrail.example/lisbon' }]] })
owner(travel, 'We want to go to Lisbon for four days in March')
kami(travel, 'The second weekend of March suits you both: nothing in either calendar, and flights are about €60 cheaper than the week after. I’ll keep the plan here.', { tools: [['connected_search', { source: 'calendar' }], 'web_search'] })
owner(travel, 'Check the fares every Monday and tell me if they drop')
kami(travel, 'I’ll look every Monday at 9:00 and write here only if the price went down.')
kami(travel, 'Fares to Lisbon went down to €89 return for 12 to 16 March. That is €24 less than last Monday.')
owner(draftChat, 'Tell Anna we arrive at noon on the 12th')
kami(draftChat, 'Here is the message. Change what you like before it goes out.')
chat(draftChat).drafts = [{ id: 'draft-1', hash: 'h1', account: 'maya@example.com', to: 'anna@example.com', subject: 'Lisbon on 12 March', body: 'Hi Anna,\n\nWe land at noon on Thursday the 12th and come straight to you.\n\nSee you soon,\nMaya' }]
owner(postChat, 'Post this photo everywhere and say that Saturday’s bread class is full')
kami(postChat, 'It is ready. X has a shorter text, because the other one is too long there.')
const words = 'Saturday’s bread class is full. Thank you all! The next one is on 23 January, and you can already sign up at https://juniper.example #sourdough', short = 'Saturday’s bread class is full. Thank you! Next one: 23 January.'
const marked = text => text.split(/(https:\S+|#\w+)/).filter(Boolean).map(part => ({ text: part, ...(part.startsWith('https:') ? { kind: 'link' } : part.startsWith('#') && { kind: 'tag' }) }))
const loaves = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#f1dcc0"/><rect y="560" width="1200" height="240" fill="#b98556"/><g stroke="#7a4a24" stroke-width="14" stroke-linecap="round"><ellipse cx="390" cy="480" rx="270" ry="165" fill="#c98a4b"/><path d="M250 420l60 110M360 385l60 150M480 390l50 130" fill="none"/><ellipse cx="850" cy="510" rx="230" ry="140" fill="#dba364"/><path d="M740 460l50 95M840 430l50 130M940 450l35 90" fill="none"/></g></svg>'
const post = { id: 'post-1', hash: 'h1', state: 'waiting', text: words, pictures: [{ hash: 'bread', name: 'bread.jpg', alt: 'Two loaves on a wooden table', width: 1200, height: 800 }],
  targets: [['bluesky', 'Bluesky', '@juniper.example', 300], ['x', 'X', '@juniperbakes', 280, short], ['instagram', 'Instagram', '@juniperbakes', 2200], ['linkedin', 'LinkedIn', '', 3000], ['mastodon', 'Mastodon', '@juniper@social.example', 500]].map(([service, network, handle, limit, own]) => ({ connection: service, service, network, name: 'Juniper Bakery', handle, avatar: false, on: true, own: !!own, text: own ?? words, parts: marked(own ?? words), length: (own ?? words).length, limit, pictures: [{ id: 'bread', alt: 'Two loaves on a wooden table', width: 1200, height: 800 }], state: 'waiting' })) }
chat(postChat).posts = [post]
owner(mailChat, 'Ask the plumber when he can come. Three sentences are enough.')
kami(mailChat, 'Sent. He usually answers in the evening.')
owner(mailChat, 'What can you do better?')
kami(mailChat, 'You shortened my messages to tradespeople twice this week. I have put it on a card.')
owner(ruleChat, 'Bob can fully control accounting')
kami(ruleChat, 'I have put it on a card. It holds once you confirm it.')
owner(agentChat, 'Compare three suppliers for oat flour, and make me a small app to track orders')
kami(agentChat, 'Two agents are on it. I’ll tell you when there is something to look at.', { tools: ['subagent', 'subagent'] })
owner(budgetChat, 'Group it by day, please')
kami(budgetChat, 'Done. The app now has one section per day, with its own total.')
owner(habitsChat, 'Show me my habits for today')
kami(habitsChat, 'Two are done already. Tap one when you have done it.', { app: { id: uuid(22), input: { day: 'Monday' } } })
// The part of the Habits app that is used in a chat.
const habitsPage = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>
body{font:16px system-ui;padding:14px 16px 16px;color:var(--kami-ink)}.head{display:flex;justify-content:space-between;margin-bottom:6px;font-weight:600}.head span{color:var(--kami-muted);font-weight:400}
button{display:flex;gap:12px;align-items:center;width:100%;min-height:46px;padding:0;border:0;border-top:1px solid var(--kami-line);background:none;color:inherit;font:inherit;text-align:left}
i{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;border:1.5px solid var(--kami-line);box-sizing:border-box;color:transparent;font:700 13px system-ui}.done i{background:#2f7d5b;border-color:#2f7d5b;color:#fff}.done b{color:var(--kami-muted)}b{flex:1;font-weight:400}small{font-size:14px;color:var(--kami-muted)}
</style></head><body><div class="head">Monday<span id="count"></span></div><div id="list"></div><script>
const habits=[['Water, eight glasses','12 days',1],['Portuguese, one lesson','5 days',1],['Run or walk','3 days'],['Read before bed','21 days'],['No phone after ten','2 days']]
const draw=()=>{count.textContent=habits.filter(h=>h[2]).length+' of '+habits.length;list.replaceChildren(...habits.map(h=>{const b=document.createElement('button');b.className=h[2]?'done':'';b.innerHTML='<i>\u2713</i><b>'+h[0]+'</b><small>'+h[1]+'</small>';b.onclick=()=>{h[2]=!h[2];draw()};return b}))};draw()
</script></body></html>`

// ---------- the account
const topic = (slug, title, sessionId, unread = 0) => ({ slug, title, sessionId, path: 'topics/' + slug + '/topic.md', archived: false, unread })
const topics = [topic('development', 'Development', development), topic('personal', 'Personal', personal), topic('travel', 'Travel', travel, 1), topic('work', 'Work', work)]
const sessions = [[hotels, 'Hotels near the river', 'travel'], [trains, 'Night trains', 'travel'], [gift, 'A gift for Tom'], [draftChat, 'Message to Anna'], [postChat, 'Bread class'], [habitsChat, 'Habits today'], [agentChat, 'Flour suppliers'], [budgetChat, 'Trip budget', 'travel', uuid(21)], [ruleChat, 'Accounting'], [mailChat, 'Plumber']]
  .map(([sessionId, title, topic, app], i) => ({ sessionId, title, createdAt: iso(now - i * 3_600_000), ...(topic && { topic }), ...(app && { app }) }))
const app = (n, title, type, more) => ({ id: uuid(n), title, type, projectPath: 'apps/' + n, published: true, pinned: false, updatedAt: iso(now - n * 3_600_000), build: 'b1', undo: 'b0', ...more })
const apps = [app(21, 'Trip budget', 'travel', { pinned: true, topic: 'travel', tile: '€420 left' }), app(22, 'Habits', 'health', { pinned: true, tile: '3 due today' }), app(23, 'Oven schedule', 'work', { topic: 'work' }), app(24, 'Household spending', 'finance'), app(25, 'Reading list', 'reading'), app(28, 'Chess with Dad', 'game'), app(26, 'Posts', 'other', { id: postsApp, presentation: { name: 'Posts', shows: ['post'], widget: { height: 380 } } })]
const events = [{ id: 'e1', title: 'Call with the florist', starts: '2026-12-28T10:30:00Z', ends: '2026-12-28T11:00:00Z' }, { id: 'e2', title: 'Flour delivery', starts: '2026-12-28T12:00:00Z', ends: '2026-12-28T12:30:00Z' }, { id: 'e3', title: 'Dinner at Tom’s', starts: '2026-12-28T19:30:00Z', ends: '2026-12-28T22:00:00Z' }]
const goal = (id, title, more) => ({ id, title, category: 'other', done: false, createdAt: now, updatedAt: now, ...more })
const board = {
  goals: [goal('g1', 'Speak Portuguese well enough to order dinner', { topic: 'travel', progress: 'Lesson 12 of 40', due: '2027-03-12' }), goal('g2', 'Run 10 km without stopping', { topic: 'personal', progress: '6.5 km last Sunday', due: '2027-05-01' }), goal('g3', 'Move the shop to one supplier for flour', { topic: 'work', progress: 'Two quotes in, one still open' })],
  ideas: [['🚆', 'Take the night train back', 'It is cheaper than the flight and saves a hotel night.'], ['📞', 'Call Dad on Wednesday', 'It is his first week after the move.'], ['🧾', 'Send the December invoices', 'Three customers have not had theirs yet.']].map(([emoji, title, detail], i) => ({ id: 'i' + i, title, detail, category: 'x', emoji, prompt: title, createdAt: now })),
  feed: [{ id: 'p1', emoji: '🥖', topic: 'Work', title: 'Oat flour is getting cheaper', body: 'Wholesale prices fell for the third week. If your quote is older than a month, it is worth asking again.', sources: [{ title: 'Example market report', url: 'https://example.com/flour' }], createdAt: now - 3_600_000 }],
  media: [], feedBrief: 'Food prices, Portugal, running', personality: '', checkIns: 'normal', running: false,
}
const due = (days, time) => iso(now + days * day).slice(0, 11) + time + 'Z' // London is at UTC in winter.
const schedule = (id, title, prompt, time, more) => ({ record: { id, title, prompt, kind: 'daily', scheduledAt: time ? due(1, time) : '', time, timeZone: 'Europe/London', ...more }, when: 'schedule', askFirst: false, status: 'active', updatedAt: iso(now), sessionId: main, target: { kind: 'session', sessionId: main } })
const tasks = [{ ...schedule('task-fares', 'Check fares', 'Look at fares to Lisbon for 12 to 16 March. Write only if they went down.', '09:00:00', { kind: 'weekly', weekdays: [1], scheduledAt: due(7, '09:00:00') }), topic: 'travel', note: 'topics/travel/scheduled/check-fares.md', lastResult: { at: iso(now), outcome: 'completed', text: 'Fares went down to €89.' }, sessionId: travel, target: { kind: 'session', sessionId: travel }, lastDelivery: { scheduledAt: iso(now), deliveredAt: iso(now), messageId: 'm', targetSessionId: travel } },
  schedule('task-morning', 'Morning briefing', 'Tell me what is on today, what is late, and what the weather does.', '07:30:00'), { ...schedule('task-invoices', 'Invoices', 'List the customers who have not paid yet.', '16:00:00', { kind: 'weekly', weekdays: [5], scheduledAt: due(4, '16:00:00') }), topic: 'work' },
  { ...schedule('task-late', 'Late orders', 'When a customer writes about a late order, draft an answer.', undefined, { kind: 'news' }), topic: 'work', when: 'news', askFirst: true, sessionId: work, target: { kind: 'session', sessionId: work } }]
const note = (path, title, description, body = description, more) => ({ path, title, description, revision: 'r1', movable: true, text: body, ...more })
const notes = [note('me/core.md', 'About you', 'Maya, runs a bakery in Bristol.', 'Maya runs a small bakery in Bristol and lives with Tom.', { fixed: true, movable: false }), note('me/preferences.md', 'Preferences everywhere', 'Short answers, no meetings before 10.', '- Short answers.\n- No meetings before 10:00.', { fixed: true, movable: false }),
  note('topics/travel/topic.md', 'Travel', 'Four days in Lisbon in March.', '', { fixed: true, movable: false }), note('topics/travel/lisbon.md', 'Lisbon trip', '12 to 16 March, staying with Anna.', 'Four days in Lisbon, **12 to 16 March**.\n\n- Staying with Anna, near the river\n- Night train back, if there are beds\n- Budget: €700 for two'),
  note('topics/work/topic.md', 'Work', 'The bakery: suppliers, staff and invoices.', '', { fixed: true, movable: false }), note('people/anna.md', 'Anna', 'Friend in Lisbon. Allergic to nuts.', 'Friend from university, lives in **Lisbon**.\n\n- Birthday: 4 May\n- Allergic to nuts\n- Prefers messages to calls'),
  note('people/tom.md', 'Tom', 'Partner. Vegetarian, loves trains.'), note('commitments/priya.md', 'Call with Priya', 'Tuesday, moved to 15:00.', 'Moved from 10:00 to 15:00 because of the dentist.', { starts: '2026-12-29' })]
const documents = [['Lisbon plan.md', 'Four days, with trams and restaurants', travel, 'Travel'], ['Flour suppliers.xlsx', 'Three quotes, side by side', agentChat, 'Flour suppliers'], ['Spring menu.docx', 'Draft for the printer', work, 'Work'], ['Opening talk.pptx', 'Eight slides for the market fair', work, 'Work']]
  .map(([name, description, chat, chatTitle], i) => ({ id: 'd' + i, name, description, chat, chatTitle, path: '/root/harness/' + name, size: 2400, updatedAt: now - i * 7_200_000 }))
const plan = '# Lisbon, 12 to 16 March\n\nFour days with Tom. We stay with Anna, near the river.\n\n## Thursday\n\n- Land at noon, and take the metro to Alameda\n- Lunch at the market\n- Tram 28 before the crowds, up to Graça\n\n## Friday\n\n- The tile museum in the morning\n- Bread class with Anna at 15:00\n- Dinner in Alfama. Nothing with nuts, because of Anna.\n\n## Saturday\n\n- Train to Sintra at 9:10\n- Back by six\n\n## Still open\n\n- [ ] Night train or flight home\n- [x] Ask Priya to look after the oven\n'
const locations = [{ id: 'drive', name: 'Google Drive', account: 'maya@example.com' }]
const agentAccount = (id, cli, name, plan, used, week) => ({ account: { id, cli, name, enabled: true, source: 'signed-in', createdAt: iso(now), login: { name: 'maya@example.com', plan } }, signedIn: true, models: [], quota: { known: true, plan, blocked: false, windows: [{ name: '5 hours', usedPercent: used, resetsAt: iso(now + 9_000_000) }, { name: 'Weekly', usedPercent: week, resetsAt: iso(now + 3 * day) }] } })
const agents = { bootId: 'b', revision: 1, clis: [['codex', 'Codex'], ['claude', 'Claude Code'], ['agy', 'Antigravity'], ['opencode', 'OpenCode']].map(([id, name]) => ({ id, name, installing: false, channels: id !== 'agy', version: '2.1.0' })), accounts: [agentAccount('claude-1', 'claude', 'Claude Code', 'Pro', 32, 41), agentAccount('codex-1', 'codex', 'Codex', 'Plus', 12, 18)] }
const task = (id, job, description, step, cli, name) => ({ task: { id, job, description, parent: agentChat, workspace: '/w', createdAt: iso(now) }, agent: { cli, name, model: '', effort: '', account: cli + '-1' }, state: 'running', step, since: iso(now) })
const running = [task('t1', 'Researcher', 'Compare three suppliers for oat flour', 'webSearch: https://www.oatmill.example/prices', 'claude', 'Claude Code'), task('t2', 'App builder', 'An app to track orders', 'shell: npm test', 'codex', 'Codex')]
// Only in its own pictures, so that the others do not count it under the bell.
const lesson = { id: 'lesson-1', hash: 'h', chat: mailChat, kind: 'memory.lesson', state: 'waiting', title: 'Short messages to tradespeople', reason: 'You shortened two of them this week. I can write them short from the start.',
  lesson: { kind: 'rule', text: 'Messages to tradespeople have at most three sentences: what is needed, where, and when.\n\nWhy: they read them on the phone, between two jobs.\nHow to apply: only to tradespeople, not to customers or suppliers.', said: [{ text: 'Way too long for the electrician, he only needs the address and the day', chat: 'Kitchen lights', at: now - 3 * day }, { text: 'Three sentences are enough', chat: 'Plumber', at: now }] } }
const approvals = [{ id: 'rule-1', hash: 'h', chat: ruleChat, kind: 'channel.rule', state: 'waiting', title: 'Bob can fully control accounting', detail: 'Bob is Bob Hughes on Slack.\n\nCan ask for changes in Stripe (Juniper Bakery), and approve what cannot be undone there.\n\nYou hear what Bob approved.' },
  { id: 'pay-1', hash: 'h', chat: work, kind: 'agent.command', state: 'waiting', title: 'Pay the flour invoice, €312.40' }]
const parts = [['mail', 'Gmail'], ['calendar', 'Calendar'], ['drive', 'Drive']].map(([id, name]) => ({ id, name, allowed: true, chosen: true, changes: true }))
const service = (id, name, category, about) => ({ id, name, category, about, methods: ['token'], fields: [], sources: [], permissions: [] })
const connectors = { redirect: 'http://localhost:47215/callback', services: [...[['linkedin', 'LinkedIn', 'Posting to your profile after you approve'], ['x', 'X', 'Reading when you ask, and posting after you approve'], ['instagram', 'Instagram', 'Your posts and the comments on them, and posting after you approve'], ['bluesky', 'Bluesky', 'Your posts, replies and mentions, and posting after you approve']].map(([id, name, about]) => ({ ...service(id, name, 'Social', about), plugin: { version: '1.0.0', publisher: 'Kami' }, installed: id === 'bluesky', posts: true })), service('google', 'Google', 'Mail, calendar and files', 'Gmail, Calendar, Drive, Docs, Sheets and Slides'), service('microsoft', 'Microsoft 365', 'Mail, calendar and files', 'Outlook mail and calendar, and OneDrive'), service('imap', 'IMAP mail', 'Mail, calendar and files', 'Incoming mail from any provider that offers IMAP'), service('dropbox', 'Dropbox', 'Files', 'Files and folders'), service('github', 'GitHub', 'Code', 'Repositories, issues and pull requests'), service('notion', 'Notion', 'Notes and documents', 'Pages and databases'), service('stripe', 'Stripe', 'Business', 'Payments and customers')],
  connections: [{ id: 'bluesky', service: 'bluesky', method: 'token', name: 'Bluesky', account: '@juniper.example', access: 'ask', index: ['posts'], shell: false, status: 'connected', indexed: [{ source: 'posts', items: 212, at: iso(now) }] }, { id: 'google', service: 'google', method: 'app', name: 'Google', account: 'maya@example.com', access: 'ask', index: ['mail', 'calendar', 'drive'], shell: false, status: 'connected', permissions: parts, indexed: [{ source: 'mail', items: 4210, at: iso(now) }, { source: 'calendar', items: 318, at: iso(now) }] }, { id: 'stripe', service: 'stripe', method: 'token', name: 'Stripe', account: 'Juniper Bakery', access: 'read', index: [], shell: false, status: 'connected', permissions: [], indexed: [] }] }
const plugin = (pluginId, name, description, icon) => ({ pluginId, name, package: '@kami/' + pluginId, version: '1.0.0', maintainer: 'Kami', license: 'MIT', icon: '/assets/plugins/' + pluginId + '/' + icon, description: { en: description } })
const plugins = { catalog: [plugin('officecli', 'OfficeCLI', 'Create and change Word, Excel and PowerPoint files.', 'icon.png'), plugin('agent-browser', 'agent-browser', 'Open websites, fill in forms and take pictures of pages.', 'icon.png')],
  settings: { packages: { '@kami/officecli': { catalogId: 'officecli', version: '1.0.0', enabled: true }, '@kami/agent-browser': { catalogId: 'agent-browser', version: '1.0.0', enabled: true } } },
  status: { runtime: 'running', packages: ['officecli', 'agent-browser'].map(id => ({ name: '@kami/' + id, version: '1.0.0', present: true })), instances: ['officecli', 'agent-browser'].map(id => ({ id, package: '@kami/' + id, state: 'ready' })) } }
// ---------- what Kami did, and may do
const mailbox = { connection: 'google', service: 'google', name: 'Google', chat: main, chatTitle: 'Kami' }
const did = [
  { id: 'approval:a1', kind: 'approval', at: now - 9 * 60_000, title: 'Send “Tuesday at 15:00?” to Priya', text: 'You asked me to move the call.', state: 'done', ...mailbox, detail: 'To: priya@example.com\nSubject: Tuesday at 15:00?\n\nHi Priya,\n\ncould we talk at 15:00 on Tuesday instead of 10:00?\n\nMaya' },
  ...[21, 22, 23, 24].map(back => ({ id: 'change:c' + back, kind: 'change', at: now - back * 60_000, title: back % 2 ? 'Add the label “Invoices”' : 'Archive a message', state: 'done', ...mailbox })),
  { id: 'task:t8', kind: 'task', at: now - 48 * 60_000, title: 'Add a total for each day to Trip budget', text: 'The app has one section per day, with its own total.', state: 'done', task: 't8', job: 'App builder', app: uuid(21), chat: budgetChat, chatTitle: 'Trip budget' },
  { id: 'scheduled:s1', kind: 'scheduled', at: now - 70 * 60_000, title: 'Morning briefing', text: 'Two meetings overlap on Tuesday, and the flour arrives at noon.', state: 'done', chat: main, chatTitle: 'Kami' },
  { id: 'approval:a3', kind: 'approval', at: now - 14 * 3_600_000, title: 'Write recipes in grams', text: 'You converted the cups three times.', state: 'done', chat: personal, chatTitle: 'Personal', lesson: 'l1', detail: 'Write recipes in grams.' },
  { id: 'approval:a2', kind: 'approval', at: now - 15 * 3_600_000, title: 'Delete 40 old newsletters', state: 'refused', ...mailbox },
  { id: 'site:w1', kind: 'site', at: now - 17 * 3_600_000, title: 'trains.example', state: 'done', chat: travel, chatTitle: 'Travel' },
]
const permissions = { typedYes: false, permissions: [
  { kind: 'account', id: 'stripe', title: 'Stripe', reach: 'free', service: 'stripe', account: 'Juniper Bakery', access: 'write' }, { kind: 'person', id: 'r1', title: 'Bob', reach: 'free', sentence: 'Bob can fully control accounting' },
  { kind: 'account', id: 'google', title: 'Google', reach: 'asks', service: 'google', account: 'maya@example.com', access: 'ask' },
  { kind: 'app', id: uuid(23), title: 'Oven schedule', reach: 'reads', grants: { allowAsk: true, allowJobs: true, networkOrigins: [], connections: [], allowConnectionWrites: false } }] }
// What the owner changed about Kami itself.
const self = { available: true, chat: development, changes: [
  { id: 'c1', title: 'Show the time next to every message', state: 'installed', on: true, created: iso(now - 6 * day), updated: iso(now - 6 * day), version: 'v1' },
  { id: 'c2', title: 'A larger font in long answers', state: 'installed', on: true, created: iso(now - 2 * day), updated: iso(now - 2 * day), version: 'v2' }],
  recovery: { running: 'v2', kept: 'v2', release: 'one', code: 'K7QM-2XPD-9RTW', published: true, looked: iso(now - 3_600_000), versions: [
    { id: 'factory', title: 'Kami 1.0', release: 'one', made: iso(now - 9 * day) }, { id: 'v1', title: 'Show the time next to every message', made: iso(now - 6 * day) }, { id: 'v2', title: 'A larger font in long answers', made: iso(now - 2 * day) }] } }
const channels = { business: true, connections: [], rules: [{ id: 'r1', person: 'Bob', sentence: 'Bob can fully control accounting', members: [{ connection: 's', sender: 'b', name: 'Bob Hughes' }], accounts: [{ id: 'stripe', name: 'Stripe', account: 'Juniper Bakery' }], decides: true }, { id: 'r2', person: 'Maria', sentence: 'Maria can change the calendar until Friday', members: [{ connection: 's', sender: 'm', name: 'Maria' }], accounts: [{ id: 'google', name: 'Google', account: 'maya@example.com' }], decides: false, lastDay: '2027-01-01' }], services: [['telegram', 'Telegram'], ['slack', 'Slack'], ['discord', 'Discord']].map(([id, name]) => ({ id, name, steps: [], tokens: [] })) }

// The page of the Posts App as one file, with the script that the Host puts into every page.
let postsPage, habitsView
async function readPostsPage() {
  const part = name => fs.readFile(path.join(root, 'extensions/apps/posts/page', name), 'utf8'), script = (code, type = '') => '<script' + type + '>' + code.replace(/<\//g, '<\\/') + '</script>'
  const runtime = (await fs.readFile(path.join(root, 'internal/apps/runtime.go'), 'utf8')).split('const bridgeJS = `')[1].split('`')[0] + await fs.readFile(path.join(root, 'internal/apps/media_runtime.js'), 'utf8')
  habitsView = habitsPage.replace('<head>', () => '<head>' + script(runtime))
  const code = (await part('texts.js')).replace('export const', 'const') + (await part('posts.js')).replace(/^import .*$/m, ''), style = await part('posts.css')
  postsPage = (await part('index.html')).replace('<head>', () => '<head>' + script(runtime)).replace(/<link rel="stylesheet"[^>]*>/, () => '<style>' + style + '</style>').replace(/<script type="module"[^>]*><\/script>/, () => script(code, ' type="module"'))
}

// The Apps of a business, over the invented print shop of tests/business with the real commands.
const businessApps = [app(31, 'Company', 'work', { presentation: { icon: 'building', accent: '#5b6470' } }), app(32, 'Invoices', 'finance', { presentation: { icon: 'receipt', accent: '#0a7f5c' } }), app(33, 'Money', 'finance', { presentation: { icon: 'bank', accent: '#b97100' } })]
const businessApp = at => businessApps.find(row => at.startsWith('/v1/apps/' + row.id + '/'))
let shop, businessPages = {}
async function openShop() {
  shop = await startShop()
  const runtime = (await fs.readFile(path.join(root, 'internal/apps/runtime.go'), 'utf8')).split('const bridgeJS = `')[1].split('`')[0] + await fs.readFile(path.join(root, 'internal/apps/media_runtime.js'), 'utf8')
  for (const row of businessApps) {
    const folder = path.join(shop.pages, row.title.toLowerCase(), 'page'), assets = await fs.readdir(folder + '/assets'), read = end => fs.readFile(path.join(folder, 'assets', assets.find(name => name.startsWith('index') && name.endsWith(end))), 'utf8')
    // The frame takes every plain script tag apart, also one that stands in the code as text.
    const code = (await read('.js')).replace(/<\//g, '<\\/').replaceAll('<script>', '<\\x73cript>'), style = await read('.css')
    businessPages[row.id] = (await fs.readFile(folder + '/index.html', 'utf8')).replace('<head>', () => '<head><script>' + runtime.replace(/<\//g, '<\\/') + '</script>').replace(/<link rel="stylesheet"[^>]*>/, () => '<style>' + style + '</style>').replace(/<script type="module"[^>]*><\/script>/, () => '<script type="module">' + code + '</script>')
  }
}

let introduced = true, learning = false, business = false
function answer(method, url) {
  const at = url.pathname, id = Object.keys(chats).find(id => at.startsWith('/v1/sessions/' + id + '/'))
  if (at === '/v1/session') return { userId: 'maya', appAccess: 'x' }
  if (at === '/v1/capabilities') return { protocols: ['responses'] }
  if (at === '/v1/host') return { status: 'running' }
  if (at === '/v1/host/start') return { mainSessionId: main }
  if (at === '/v1/sessions') return { sessions }
  if (at === '/v1/topics') return { topics }
  if (at.startsWith('/v1/themes')) return looks.answer('GET', url)
  if (at === '/v1/board') return board
  if (at === '/v1/board/settings') return { look: '', name: '', shifts: true, introduced, personality: '' }
  if (at === '/v1/board/reminder') return { due: false }
  if (at === '/v1/waiting') return { approvals: learning ? [lesson] : approvals, signIns: [], questions: [] }
  if (at === '/v1/host/schedules') return { tasks }
  if (at === '/v1/memory') return { notes: notes.map(note => ({ ...note, changedAt: now - 3_600_000 })) }
  if (at === '/v1/host/load') return { state: 'ok', memory: { used: 2.1 * 2 ** 30, total: 5.3 * 2 ** 30 }, disk: { used: 11.4 * 2 ** 30, total: 40 * 2 ** 30 }, cpu: .23, cores: 4, work: [{ kind: 'browser', count: 2, memory: 1.1 * 2 ** 30 }, { kind: 'agent', count: 2, memory: .6 * 2 ** 30 }, { kind: 'kami', count: 3, memory: .3 * 2 ** 30 }] }
  if (at === '/v1/activity') return { entries: did }
  if (at.startsWith('/v1/activity/')) return did.find(entry => entry.id === decodeURIComponent(at.slice(13))) ?? [404, {}]
  if (at === '/v1/permissions') return permissions
  if (at === '/v1/self') return self
  if (at === '/v1/memory/notes') return notes.find(note => note.path === url.searchParams.get('path')) ?? [404, {}]
  if (at === '/v1/memory/feedback') return { feedback: [] }
  if (at === '/v1/documents/d0/text') return url.searchParams.get('known') === '1' ? { version: '1' } : { version: '1', text: plan }
  if (at === '/v1/documents') return { documents, locations }
  if (at === '/v1/apps') return business ? businessApps : apps
  if (businessApp(at) && at.endsWith('/view')) return { app: businessApp(at), html: businessPages[businessApp(at).id], presentation: businessApp(at).presentation }
  if (at === '/v1/apps/' + postsApp + '/view') return { app: apps.find(row => row.id === postsApp), html: postsPage, presentation: { name: 'Posts', shows: ['post'], widget: { height: 380 } } }
  if (at === '/v1/apps/' + uuid(22) + '/view') return { app: apps.find(row => row.id === uuid(22)), html: habitsView, presentation: { name: 'Habits', widget: { height: 300 } } }
  if (at.startsWith('/v1/apps/') && at.endsWith('/records/changes')) return { changes: [], position: 0, more: false }
  if (at === '/v1/apps/market') return { apps: [], installed: [] }
  if (at === '/v1/agents') return introduced ? agents : { ...agents, accounts: [] }
  if (at === '/v1/agents/routes') return { default: { engine: 'native' }, automatic: false, fixed: false, alternatives: [], preferences: {}, options: [] }
  if (at === '/v1/agents/tasks') return { bootId: 'b', revision: 1, tasks: running }
  if (at === '/v1/agents/tasks/t1') return { bootId: 'b', revision: 1, ...running[0], found: 24, steps: ['WebSearch: oat flour wholesale Lisbon', 'WebSearch: oat flour supplier reviews', 'WebFetch: https://www.google.com/maps/place/mill', 'WebFetch: https://www.grainhouse.example/oats', running[0].step] }
  if (at === '/v1/connectors') return connectors
  if (at === '/v1/connectors/programs') return { programs: [], room: { free: 0, reserve: 0, memory: 0, freeMemory: 0 } }
  if (at === '/v1/connectors/calendar') return { entries: events }
  if (at === '/v1/channels') return channels
  if (at === '/v1/settings/plugins') return plugins
  if (at === '/v1/settings/account') return { kind: 'business' }
  if (at === '/v1/settings/proactive') return { enabled: true, phase: 'waiting', nextRunAt: now + 3_600_000, nextRunPurpose: 'See whether Priya has answered' }
  if (at === '/v1/settings/models' && !introduced) return { endpoints: {}, defaultEndpointId: '' }
  if (at === '/v1/settings/models') return { endpoints: { one: { name: 'My provider', protocol: 'responses', baseUrl: 'https://api.example.com/v1', models: ['large-model', 'small-model'], hasApiKey: true } }, defaultEndpointId: 'one' }
  if (at === '/v1/pairings') return { code: 'invented-code-for-the-manual', expiresAt: iso(now + 299_000) }
  if (at === '/v1/host/mcp') return { status: { servers: [] } }
  if (at.startsWith('/v1/host/extensions')) return []
  if (id && at.endsWith('/transcript')) return introduced ? { events: chats[id].events, before: null, throughSeq: seq, queue: [], questions: [], drafts: chats[id].drafts, posts: chats[id].posts ?? [] } : { events: [], before: null, throughSeq: 0, queue: [], questions: [], drafts: [] }
  if (id && at.endsWith('/permissions')) return { mode: 'workspace-write', approval: 'ask' }
  if (id && at.endsWith('/recall')) return [{ sequence: 1, turn: 1, owner: 'x', result: { notes: [{ path: 'topics/travel/lisbon.md', mode: 'silent', why: 'match' }, { path: 'me/core.md', mode: 'silent', why: 'always' }], always: '[me/core.md] About you', chosen: '[topics/travel/lisbon.md] Lisbon trip' }, read: [{ path: 'people/anna.md', title: 'Anna', how: 'read' }] }]
  if (id && at.endsWith('/model')) return { selection: { endpointId: 'one', modelId: 'large-model' }, status: 'ready' }
  return {}
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' }
const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (!url.pathname.startsWith('/v1/')) {
    // The plugins' own icons are in their repository, which stands beside this one.
    const icon = /^\/assets\/plugins\/([\w-]+)\/(icon\.\w+)$/.exec(url.pathname)
    const file = icon ? path.join(root, '../kami-plugins/plugins', icon[1], 'assets', icon[2]) : path.join(web, path.normalize(url.pathname)), found = path.extname(file) && await fs.readFile(file).catch(() => undefined)
    response.setHeader('Content-Type', types[found ? path.extname(file) : '.html'] ?? 'application/octet-stream')
    return response.end(found || await fs.readFile(path.join(web, 'index.html')))
  }
  if (url.pathname === '/v1/host/stream') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.flushHeaders()
    const send = data => response.write('event: host\ndata: ' + JSON.stringify(data) + '\n\n'), cursors = JSON.parse(url.searchParams.get('cursors') ?? '{}')
    for (const id of Object.keys(chats)) { send({ sessionId: id, type: 'session.cursor', data: { cursor: seq } }); if (cursors[id] !== undefined) send({ sessionId: id, type: 'drafts.state', data: { drafts: chats[id].drafts, posts: chats[id].posts ?? [] } }) }
    return
  }
  if (url.pathname === '/v1/apps/' + postsApp + '/tools/call') {
    let raw = ''; for await (const chunk of request) raw += chunk
    return response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ text: JSON.parse(raw).name === 'post_picture' ? 'data:image/svg+xml,' + encodeURIComponent(loaves) : JSON.stringify(post) }))
  }
  if (businessApp(url.pathname) && url.pathname.includes('/shared/company/')) {
    const chunks = []; for await (const chunk of request) chunks.push(chunk)
    const given = await fetch(shop.address + '/data/' + businessApp(url.pathname).title.toLowerCase() + '/' + url.pathname.split('/shared/company/')[1] + url.search, { method: request.method, ...(chunks.length && { body: Buffer.concat(chunks) }) })
    return response.writeHead(given.status, { 'Content-Type': 'application/json' }).end(Buffer.from(await given.arrayBuffer()))
  }
  if (url.pathname.startsWith('/v1/connectors/pictures/')) return response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(loaves)
  request.resume()
  if (looks.files.has(url.pathname)) return response.writeHead(200, { 'Content-Type': 'image/webp' }).end(looks.files.get(url.pathname))
  const result = answer(request.method, url), [status, value] = Array.isArray(result) && typeof result[0] === 'number' ? result : [200, result]
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
})

// ---------- the pictures: where to go, and what to do there first. Each is taken twice: NAME.png, and NAME-phone.png,
// which the website shows on small screens. `phone: true` means only on a phone, and `wide: true` only on a large screen.
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first()
const openKami = async (page, small) => {
  await button(page, 'Account actions').click(); await page.getByRole('button', { name: 'Kami: what it did and may do' }).last().click()
  await page.getByText('Morning briefing').first().waitFor()
  await page.mouse.move(0, 0) // No row looks pressed.
}
/** The day begins in the main chat when the owner has not written there since yesterday. */
const yesterday = page => page.route('**/v1/sessions/*/transcript*', async route => { const answer = await route.fetch(), body = await answer.json(); for (const event of body.events) event.time -= day; await route.fulfill({ json: body }) })
const panelOpen = { 'kami.web-panel-open': 'true' }
/** The desktop app around the page of its quick window, called over a browser. */
const quickShell = () => {
  let tell; const done = async () => {}
  localStorage.setItem('kami.desktop-account', JSON.stringify({ userId: 'maya', appAccess: 'x' }))
  window.desktop = { platform: 'darwin', oauth: {}, setLanguage: done, setServer: done, notify: done, configuration: async () => ({ controller: location.origin, version: '1', identity: { type: 'desktop', model: 'Mac' }, language: 'en' }), onCommand: listener => { tell = listener; return () => {} },
    quick: { keys: done, choose: done, hide: done, open: done, fit: async value => { if (value.starts) tell({ type: 'quick', call: 1, app: 'Safari', title: 'Night trains to Lisbon' }) } } }
}
const passage = async page => {
  await page.locator('.composer').waitFor(); await page.locator('.sidebar-search').click(); await page.locator('.palette input').fill('lisbon plan'); await page.locator('.palette-row', { hasText: 'Lisbon plan' }).first().click()
  await page.locator('.side-panel .editor-text li p').nth(2).click({ clickCount: 3 }); await page.locator('.editor-ask').click(); await page.keyboard.type('Is there a quieter way up?')
}
const whichAI = async page => { await button(page, /^My business/).click(); await button(page, 'Continue').click(); await page.getByRole('region', { name: 'Claude', exact: true }).waitFor() }
/** The page of the open App. */
const inApp = page => page.locator('iframe').first().contentFrame()
const shots = {
  day: { at: '/chat/' + main, wide: true, prepare: yesterday, before: page => page.locator('.day-start').waitFor() },
  'topic-list': { at: '/chat/' + travel, wide: true, prepare: yesterday, before: page => page.locator('.topic-start').waitFor() },
  'at-work': { at: '/chat/' + main, wide: true, store: panelOpen }, passage: { at: '/chat/' + main, wide: true, before: passage },
  quick: { at: '/quick', wide: true, size: { width: 560, height: 48 }, shell: true, clear: true, before: async page => { await page.locator('textarea').fill('What does it cost?') } },
  chat: { at: '/chat/' + main },
  topic: { at: '/chat/' + travel, before: page => button(page, /Topic: Travel/).click() },
  draft: { at: '/chat/' + draftChat }, post: { at: '/chat/' + postChat, size: { width: 1200, height: 960 }, before: page => page.locator('.post-previews:not(.post-previews-waiting)').waitFor() }, 'app-in-chat': { at: '/chat/' + habitsChat, before: page => page.locator('.app-widget iframe').contentFrame().getByText('2 of 5').waitFor() }, rule: { at: '/chat/' + ruleChat }, lesson: { at: '/chat/' + mailChat, learn: true, before: page => page.locator('[data-request=lesson-1]').evaluate(card => card.scrollIntoView()) }, agents: { at: '/chat/' + agentChat, before: page => page.locator('.agent-line-main').first().click() },
  bell: { at: '/chat/' + main, before: page => button(page, /Waiting for you/).click() },
  today: { at: '/feed' }, plans: { at: '/goals' }, tasks: { at: '/tasks' }, documents: { at: '/documents' }, apps: { at: '/apps' },
  memory: { at: '/memory', before: page => button(page, /Lisbon trip/).click() },
  connections: { at: '/settings/connections' }, 'who-may-do-what': { at: '/settings/channels' }, 'agent-accounts': { at: '/settings/agents' },
  proactive: { at: '/settings/proactive' }, personality: { at: '/settings/personality' }, look: { at: '/settings/companion' }, models: { at: '/settings/models' }, 'your-changes': { at: '/settings/changes', before: async page => { await page.getByText('Versions you can go to').click(); await page.getByRole('heading', { name: 'Your changes' }).evaluate(node => node.scrollIntoView()) } },
  'welcome-ai': { at: '/', fresh: true, before: whichAI }, 'welcome-look': { at: '/', fresh: true, before: async page => { await whichAI(page); await button(page, 'I don’t have one yet').click() } },
  'chat-theme': { at: '/chat/' + travel, before: async (page, small) => { await button(page, small ? 'Chat options' : 'More').click(); await button(page, 'Chat theme').click(); await page.getByRole('radio', { name: 'Sea', exact: true }).click(); await page.waitForTimeout(700) } },
  feedback: { at: '/chat/' + main, before: page => page.getByRole('button', { name: 'Give feedback' }).last().click({ force: true }) },
  'why-this': { at: '/chat/' + main, before: page => page.getByRole('button', { name: 'Why this?' }).last().click({ force: true }) },
  phone: { at: '/settings/phone', before: async page => { await page.locator('.phone-pairing input').fill('http://my-computer.example.ts.net:8081'); await button(page, 'Create code').click(); await page.locator('.phone-pairing').evaluate(node => node.scrollIntoView()) } },
  'what-kami-did': { at: '/chat/' + main, before: openKami }, 'what-kami-may-do': { at: '/chat/' + main, before: async (page, small) => { await openKami(page, small); await button(page, /^What Kami may do/).click() } },
  company: { at: '/apps/' + uuid(31), business: true, before: async page => { const app = inApp(page); await app.getByRole('tab', { name: 'Map' }).click(); await app.getByText('Inside').or(app.locator('.drawing')).first().waitFor() } },
  invoice: { at: '/apps/' + uuid(32), business: true, before: page => inApp(page).getByRole('button', { name: /^Bakery.*2026-0143/ }).first().click() },
  cash: { at: '/apps/' + uuid(33), business: true, before: page => inApp(page).getByText('The next 13 weeks').waitFor() },
  'phone-chat': { at: '/chat/' + main, phone: true },
}
;(async () => {
  await fs.mkdir(out, { recursive: true }); await readPostsPage()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  if (process.env.MANUAL_SERVE) return console.log(origin) // Only the invented account, to look around in.
  const browser = await chromium.launch({ headless: true, args: ['--disable-features=IsolateSandboxedIframes'], /* An app in a process of its own is drawn at half its size. */ ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) }), problems = []
  try {
    // One after the other, because a newcomer sees another start page.
    const all = Object.entries(shots).flatMap(([name, shot]) => shot.phone || shot.wide ? [[name, shot]] : [[name, shot], [name + '-phone', { ...shot, phone: true }]])
    for (const [name, { at, before, phone, fresh, learn, prepare, store = {}, size, shell, clear, business: shows }] of all) {
      if (only && only !== name) continue
      introduced = !fresh; learning = !!learn; business = !!shows
      if (shows && !shop) await openShop()
      const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London', viewport: phone ? { width: 390, height: 780 } : size ?? { width: 1200, height: 760 }, deviceScaleFactor: 2, hasTouch: !!phone, reducedMotion: 'reduce' })
      await context.addInitScript(store => { if (window === top) { localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'maya', appAccess: 'x' })); for (const key in store) localStorage.setItem(key, store[key]) } }, store)
      if (shell) await context.addInitScript(quickShell)
      await context.route(url => url.origin !== origin, route => route.abort())
      const page = await context.newPage(); page.setDefaultTimeout(6000)
      if (!shows) await page.clock.setFixedTime(now) // The shop goes by today.
      page.on('pageerror', error => problems.push(name + ': ' + error.message))
      try {
        await prepare?.(page); await page.goto(origin + at); await page.waitForTimeout(700)
        await before?.(page, phone); await page.waitForTimeout(450)
        await page.screenshot({ path: path.join(out, name + '.png'), omitBackground: !!clear })
      } catch (error) { problems.push(name + ': ' + error.message.split('\n')[0]); await page.screenshot({ path: path.join(out, name + '.png') }).catch(() => {}) }
      await context.close()
    }
  } finally { shop?.stop(); await browser.close(); server.closeAllConnections(); server.close() }
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1 } else console.log('Pictures are in ' + out)
})()
