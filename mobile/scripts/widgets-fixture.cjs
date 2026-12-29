// A Host whose chat shows apps as widgets, for a phone. Nothing here reaches an account, a model or an outside service.
// It is a process of its own, because the phone is inspected synchronously. POST /test/<name> controls it.
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { fakeHost } = require('../../frontend/tests/agentsJourney.cjs')
const root = path.resolve(__dirname, '../..'), chat = '11111111-1111-4111-8111-111111111111', token = 'synthetic-phone', fallback = fakeHost()
const app = n => `018f6d2e-0000-7000-8000-00000000000${n}`

const style = `body{margin:0;background:var(--kami-canvas);color:var(--kami-ink);font:15px/1.5 system-ui}main{padding:14px;display:grid;gap:12px}main>*{min-width:0}
h1{margin:0;font-size:17px;font-weight:600}button{min-height:44px;padding:8px 14px;border:0;border-radius:10px;font:inherit;background:var(--kami-raised);color:inherit;white-space:nowrap}
button[aria-pressed=true]{background:var(--kami-accent-soft);color:var(--kami-accent)}button.main{background:var(--kami-button);color:var(--kami-button-text)}
.row{display:flex;gap:8px;overflow-x:auto}input{min-height:44px;padding:8px 10px;border:1px solid var(--kami-line);border-radius:10px;background:var(--kami-canvas);color:inherit;font:inherit}ul{margin:0;padding-left:18px}`
const page = (body, script = '') => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${style}</style></head><body><main>${body}</main><script>${script}</script></body></html>`
const dinner = version => page(`<h1 id="what"></h1><div class="row" id="meals"></div><ul id="more"></ul>
<div class="row"><button class="main" id="send">${version === 'b2' ? 'Choose this' : 'Choose'}</button><button id="add">Add an idea</button><button id="ask">Start over</button><button id="days">My week</button></div><p id="says" style="margin:0">Nothing yet</p><input aria-label="Note" placeholder="Anything else?">`, `
const app=kami;let meal='Pasta';const at=id=>document.getElementById(id),say=text=>{at('says').textContent=text};
app.watchInput(input=>{at('what').textContent='What shall we cook on '+(input?.day??'any day')+'?'});
const draw=()=>at('meals').replaceChildren(...['Pasta','Curry','Something new','Soup','Leftovers','Pancakes'].map(name=>{const b=document.createElement('button');b.textContent=name;b.setAttribute('aria-pressed',String(name===meal));b.onclick=()=>{meal=name;for(const other of at('meals').children)other.setAttribute('aria-pressed',String(other.textContent===meal))};return b}));draw();
at('add').onclick=()=>{for(let n=0;n<3;n++){const li=document.createElement('li');li.textContent='Another idea';at('more').append(li)}};
at('ask').onclick=async()=>say('Start over: '+await app.ui.confirm({title:'Start over?',text:'Your choice is cleared.',confirm:'Yes'}));
at('days').onclick=async()=>say(await app.tools.call('calendar_events',{days:7}));
at('send').onclick=async()=>say('Chat: '+await app.chat.send(meal+', for 4'));
app.chat.send('sent by itself');
const field=document.querySelector('input');field.oninput=()=>app.ui.saving(true);field.onchange=()=>app.ui.saving(false);`)
const lines = Array.from({ length: 40 }, (_, at) => `<p style="margin:0">Line ${at + 1}</p>`).join('')
const pages = {
  [app(1)]: { title: 'Dinner', widget: { height: 220 }, html: dinner },
  [app(2)]: { title: 'Everything', widget: {}, html: () => page(lines) },
  [app(3)]: { title: 'From the market', widget: {}, market: true, html: () => page('<button id="milk">Buy milk</button>', "document.getElementById('milk').onclick=e=>kami.chat.send('Buy milk').then(t=>{e.target.textContent=t})") },
  [app(4)]: { title: 'Broken', widget: {}, html: () => page('<p>Rates</p>', "setTimeout(()=>{throw new Error('No rates')},50)") },
  [app(5)]: { title: 'Budget', html: () => page('<h1>Budget</h1>') },
  // Made of the shared controls, as an agent builds it.
  [app(6)]: { title: 'Shopping', widget: { height: 420 }, html: () => shopping },
}
const runtime = fs.readFileSync(root + '/internal/apps/runtime.go', 'utf8').split('const bridgeJS = `')[1].split('`')[0] + fs.readFileSync(root + '/internal/apps/media_runtime.js', 'utf8')
const inject = html => html.replace('<head>', () => '<head><script>' + runtime.replace(/<\//g, '<\\/') + '</script>')

let shopping
async function buildShopping() {
  fs.mkdirSync(root + '/work/tmp', { recursive: true })
  const work = fs.mkdtempSync(root + '/work/tmp/shopping-'), modules = fs.realpathSync(root + '/build/apps/node_modules')
  try {
    const { build } = await import(pathToFileURL(modules + '/vite/dist/node/index.js'))
    await build({ configFile: false, logLevel: 'error', root: work, define: { 'process.env.NODE_ENV': '"production"' }, oxc: { jsx: { runtime: 'classic' } }, resolve: { alias: [
      { find: '@kami/apps/ui', replacement: root + '/build/apps/sdk/ui/index.jsx' }, { find: '@kami/apps', replacement: root + '/build/apps/sdk/index.jsx' },
      { find: 'react-dom', replacement: modules + '/react-dom' }, { find: 'react', replacement: modules + '/react' }] },
      build: { outDir: work, emptyOutDir: false, lib: { entry: root + '/frontend/tests/fixtures/appMotion.tsx', formats: ['iife'], name: 'shopping', fileName: () => 'app.js' } } })
    const code = fs.readFileSync(work + '/app.js', 'utf8').replace(/<\//g, '<\\/')
    shopping = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>' + code + '</script></body></html>'
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

let events, seq, builds, deleted, calls, drafts
const streams = new Set(), send = (stream, type, data) => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId: chat, type, data }) + '\n\n')
const tell = (type, data) => streams.forEach(stream => send(stream, type, data))
const add = (type, data) => { const event = { seq: ++seq, time: Date.now(), type, data }; events.push(event); tell('session', event) }
const says = (id, text) => add('assistant/message', { turn: 1, step: seq, message: { id, blocks: [{ id: id + '-t', type: 'text', text }] } })
const show = (id, of, input, name = 'show_app') => {
  add('assistant/message', { turn: 1, step: seq, message: { id, blocks: [{ id: id + '-a', type: 'tool', name, callId: id + '-c' }] } })
  add('tool/result', { callId: id + '-c', status: 'succeeded', app: { id: app(of), ...(input && { input }) } })
}
const user = (id, text) => add('user/message', { id, blocks: [{ id: id + '-t', type: 'text', text }] })
const chats = {
  plain() { says('p0', 'What shall I make?') },
  dinner() { says('a0', Array.from({ length: 14 }, () => 'Some words from earlier in this chat.').join('\n\n')); show('a1', 1, { day: 'Friday' }); says('a2', 'And for the day after:'); show('a3', 1, { day: 'Saturday' }); says('a4', 'Tell me what you like.') },
  document() { says('d0', 'I found nine programs. The largest one closes on 1 March.'); add('assistant/message', { turn: 1, delivery: true, message: { id: 'delivery/d', blocks: [{ id: 'file/1/d', type: 'file', name: 'startup-credits.md', description: 'Nine programs, with sources', file: { source: 'presented', path: '/root/harness/startup-credits.md', document: 'd0' } }] } }) },
  others() { for (const [at, of] of [2, 3, 4, 5, 1].entries()) { says('w' + at, 'Here is one more.'); show('b' + at, of, { day: 'Sunday' }) } says('end', 'That is all.') },
}
function start(which) {
  events = []; seq = 0; builds = {}; deleted = new Set(); calls = []; drafts = new Set()
  user('u1', 'Let me pick dinner for Friday.'); add('turn/start', { turn: 1 }); chats[which](); add('turn/end', { turn: 1, reason: { kind: 'completed' } })
}
start('dinner')
const row = id => ({ id, title: pages[id].title, type: 'other', published: !drafts.has(id), pinned: false, position: 0, market: pages[id].market, build: drafts.has(id) ? undefined : builds[id] ?? 'b1', updatedAt: drafts.has(id) ? new Date().toISOString() : 'now', projectPath: '' })
let document
const newDocument = () => { document = { version: 1, text: '# Startup credits\n\nPrograms that a **small company** can use, see [the list](https://example.com/list).\n\n## Cloud\n\n| Program | Credits |\n| --- | --- |\n| Northwind | 5,000 |\n| Contoso | 1,000 |\n\n- [x] Compare\n- [ ] Apply\n\nLast line.\n' } }
newDocument()
const controls = {
  document({ text }) { if (text !== undefined) document = { version: document.version + 1, text }; return document },
  chat: ({ which }) => start(which),
  make() {
    drafts.add(app(6)); add('turn/start', { turn: 2 }); show('m1', 6, undefined, 'app'); says('m2', 'It is on its way.'); add('turn/end', { turn: 2, reason: { kind: 'completed' } })
  },
  publish() { drafts.delete(app(6)); tell('apps.changed', { app: app(6), build: 'b1', position: 0 }) },
  build() { builds[app(1)] = 'b2'; tell('apps.changed', { app: app(1), build: 'b2' }) },
  remove() { deleted.add(app(1)); tell('apps.changed', { app: app(1), deleted: true }) },
  calls: () => calls,
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
  let raw = ''; for await (const chunk of request) raw += chunk
  const body = raw && /json/.test(request.headers['content-type']) ? JSON.parse(raw) : undefined
  const json = (value, status = 200) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
  if (at.startsWith('/test/')) return json(controls[at.slice(6)](body ?? {}) ?? {})
  if (at === '/v1/session') return request.method === 'DELETE' ? json(undefined, 204) : json({ userId: 'marlo', token, appAccess: '' })
  if (at === '/readyz') return json({})
  // The page that shows a document comes from the web build in WEB_BUILD.
  if (process.env.WEB_BUILD && (at === '/document-editor' || at.startsWith('/assets/'))) {
    const data = fs.readFileSync(path.join(process.env.WEB_BUILD, at === '/document-editor' ? 'document-editor.html' : path.normalize(at)))
    return response.writeHead(200, { 'Content-Type': { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(at)] ?? 'text/html' }).end(data)
  }
  if (request.headers.authorization !== 'Bearer ' + token) return json({ error: 'sign_in_required' }, 401)
  if (at === '/v1/host/stream') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.flushHeaders()
    streams.add(response); request.on('close', () => streams.delete(response))
    const after = JSON.parse(url.searchParams.get('cursors') ?? '{}')[chat] ?? -1
    events.filter(event => event.seq > after).forEach(event => send(response, 'session', event)); send(response, 'session.cursor', { cursor: seq }); return
  }
  if (request.method === 'POST') calls.push({ path: at, body, from: url.searchParams.get('from') })
  if (at === '/v1/host') return json({ status: 'running' })
  if (at === '/v1/board/notices') return json({ latest: 0, notices: [] })
  if (at === '/v1/apps') return json(Object.keys(pages).filter(id => !deleted.has(id)).map(row))
  const [, id, rest] = /^\/v1\/apps\/([^/]+)\/(.*)$/.exec(at) ?? []
  if (id) {
    if (!pages[id] || deleted.has(id)) return json({ error: 'app_not_found' }, 404)
    const files = build => Buffer.from(pages[id].html(build))
    if (rest === 'view') return json({ app: row(id), html: drafts.has(id) ? '' : inject(pages[id].html(builds[id])), presentation: !drafts.has(id) && pages[id].widget && { widget: pages[id].widget } })
    if (rest === 'tools/call') return json({ text: 'Dentist on Monday' })
    if (rest === 'records/changes') return json({ changes: [], position: 0, more: false })
    const [, of, file] = /^builds\/([^/]+)(\/files\/index\.html)?$/.exec(rest) ?? [], build = of === 'current' ? builds[id] ?? 'b1' : of
    if (file) return response.writeHead(200, { 'Content-Type': 'text/html' }).end(files(build))
    if (of) { const data = files(build); return json({ id: build, bytes: data.length, files: [{ path: 'index.html', size: data.length, sha256: createHash('sha256').update(data).digest('hex') }] }) }
    return json({})
  }
  if (at === `/v1/sessions/${chat}/transcript`) return json({ events, before: null, throughSeq: seq, queue: [], questions: [], drafts: [] })
  if (at === `/v1/sessions/${chat}/messages`) { const messageId = url.searchParams.get('id'); json({ messageId }); return user(messageId, body.content) }
  if (at === '/v1/documents') return json({ documents: [{ id: 'd0', name: 'startup-credits.md', path: '/root/harness/startup-credits.md', size: document.text.length, updatedAt: Date.now(), chat }], locations: [] })
  if (at === '/v1/documents/d0/text') {
    if (request.method === 'GET') return json({ version: String(document.version), ...(url.searchParams.get('known') !== String(document.version) && { text: document.text }) })
    if (body.version !== String(document.version)) return json({ error: 'document_changed' }, 409)
    document = { version: document.version + 1, text: body.text }; return json({ version: String(document.version) })
  }
  const result = fallback.answer(request.method, url, body)
  return Array.isArray(result) && typeof result[0] === 'number' ? json(result[1], result[0]) : json(result)
})
server.keepAliveTimeout = 120_000 // The journeys wait for the phone longer than the usual five seconds.
buildShopping().then(() => server.listen(Number(process.env.PORT) || 0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port)))
