// A post for social networks in the real Chat page, in a browser: write, save, post, and what became of it.
// The server below keeps the post; no account, model or outside service is used.
// Run: node frontend/tests/postsJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), src = root + '/frontend/src'
const chat = '11111111-1111-4111-8111-111111111111', id = 'post-1'
const picture = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#d99a4e"/><circle cx="150" cy="150" r="70" fill="#7a3b1d"/></svg>')

const network = (service, name, limit, more) => ({ connection: service, service, network: name, name: 'Ana Ruiz', handle: '@ana.example', avatar: false, on: true, own: false, limit, pictures: [{ id: 'p1', alt: 'A full room', width: 300, height: 300 }], state: 'waiting', ...more })
/** What the Host works out from a post, so that the page shows only what it was told. */
function look(post) {
  for (const target of post.targets) {
    if (!target.own) target.text = post.text
    target.length = target.text.length; target.parts = [{ text: target.text }]
    if (post.state === 'waiting') target.problem = target.length > target.limit ? { text: '{count} characters too many', values: { count: target.length - target.limit } } : undefined
  }
  return post
}

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-posts-journey-')), shots = process.argv[2]
  const calls = [], problems = [], streams = new Set()
  const tell = (type, data) => streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId: chat, type, data }) + '\n\n'))
  let browser, server, version = 1
  const say = (seq, type, data) => ({ seq, time: 1, type, data })
  const events = [
    say(1, 'turn/start', { turn: 1 }),
    say(2, 'assistant/message', { turn: 1, step: 1, message: { id: 'reply', blocks: [{ id: 'b0', type: 'tool', name: 'publish', callId: 'c0' }] } }),
    say(3, 'tool/result', { callId: 'c0', status: 'succeeded', card: { version: 1, component: 'Post', text: 'The workshop is full.', post: id } }),
    say(4, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const post = look({ id, hash: 'h1', state: 'waiting', text: 'The workshop is full. Thank you all!', pictures: [{ hash: 'a1', name: 'room.jpg', alt: 'A full room', width: 300, height: 300 }],
    targets: [network('bluesky', 'Bluesky', 300), network('x', 'X', 40, { own: true, text: 'The workshop is full.' }), network('linkedin', 'LinkedIn', 3000), network('threads', 'Threads', 500, { on: false })] })
  const open = () => post.state === 'finished' && post.targets.every(target => !target.on || ['posted', 'left'].includes(target.state)) ? [] : [post]
  const change = () => { look(post); if (post.hash) post.hash = 'h' + ++version; tell('drafts.state', { drafts: [], posts: open() }) }
  function answer(method, url, body) {
    const at = url.pathname
    if (at === '/v1/host/extensions/authorization') return [200, []]
    if (at === '/v1/host/mcp') return { status: { servers: [] } }
    if (at === `/v1/sessions/${chat}/transcript`) return { events, before: null, throughSeq: 4, queue: [], questions: [], drafts: [], posts: open() }
    if (at === '/v1/waiting') return { approvals: post.state === 'waiting' ? [{ id, hash: post.hash, chat, title: 'Post to Bluesky?', detail: 'Not to be seen beside its card', state: 'waiting' }] : [], questions: [], signIns: [] }
    if (at === `/v1/connectors/posts/${id}`) {
      if (method === 'GET') return post
      if (body.hash !== post.hash) return [409, { error: 'post_changed', post }]
      post.text = body.text
      post.pictures = body.pictures.map(want => ({ ...post.pictures.find(item => item.hash === want.hash), alt: want.alt }))
      for (const want of body.targets) Object.assign(post.targets.find(target => target.connection === want.connection), { on: want.on, own: want.text !== null, ...(want.text !== null && { text: want.text }) })
      change(); return post
    }
    if (at.startsWith(`/v1/connectors/posts/${id}/targets/`)) {
      Object.assign(post.targets.find(target => target.connection === at.split('/').pop()), body.action === 'retry' ? { state: 'posted', url: 'https://x.example/2', problem: undefined } : { state: body.action === 'posted' ? 'posted' : 'left' })
      change(); return post
    }
    if (at === `/v1/approvals/${id}`) {
      if (body.hash !== post.hash) return [409, { error: 'request_changed' }]
      post.state = 'posting'; delete post.hash; post.targets = post.targets.filter(target => target.on); post.targets.forEach(target => { target.state = 'posting' }); change()
      return { state: 'allowed' }
    }
    if (at.endsWith('/permissions')) return { mode: 'read-only', approval: 'ask' }
    if (at === '/v1/settings/models') return { endpoints: {}, defaultEndpointId: '' }
    return {}
  }
  try {
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), `import React from 'react';import { createRoot } from 'react-dom/client';import { LocaleProvider } from '${src}/locale.tsx';import { Chat } from '${src}/chat/Chat.tsx';import { TranscriptCache } from '${src}/chat/transcriptCache.ts';import { HostConnection } from '${src}/chat/hostConnection.ts';import { readHostStream } from '${src}/api/controller.ts';import { BrowserEvents } from '${src}/browser/store.ts';import { AppCacheContext } from '${src}/apps/cacheContext.tsx';import { AppCache } from '${src}/apps/cache.ts';import '${src}/styles/app.css';
const cache = new TranscriptCache();new HostConnection(cache, (cursors, signal, opened, receive, traffic) => readHostStream('qa', cursors, signal, opened, receive, traffic)).start();const events = new BrowserEvents(async () => ({}));const none = () => {};const apps = new AppCache(async () => [], { read: async () => undefined, write: async () => {}, remove: async () => {} });
createRoot(document.getElementById('root')).render(<LocaleProvider><AppCacheContext.Provider value={apps}><div className="app"><Chat hidden={false} onConnections={none} outgoingTaken={none} browserEvents={events} userId="qa" cache={cache} id="${chat}" drawerOpen={false} filesOverlay={false} settingsVersion={0} onOpenApp={none} onSettings={none} onPlugins={none} isMain={false} onOpenMenu={none} onAccepted={none} onUnavailable={none} onTitleRefresh={none}/></div></AppCacheContext.Provider></LocaleProvider>);`)
    const modules = await fs.realpath(path.join(root, 'frontend/node_modules'))
    const { build } = await import(pathToFileURL(path.join(modules, 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root: work, resolve: { alias: { 'react-dom': path.join(modules, 'react-dom'), react: path.join(modules, 'react') } }, build: { outDir: path.join(work, 'dist'), minify: false } })
    server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (!url.pathname.startsWith('/v1/')) {
        const file = url.pathname === '/' ? '/index.html' : url.pathname
        const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'application/octet-stream'
        const data = await fs.readFile(path.join(work, 'dist', file)).catch(() => undefined)
        response.writeHead(data ? 200 : 404, { 'Content-Type': type }).end(data); return
      }
      if (url.pathname === '/v1/host/stream') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.flushHeaders()
        streams.add(response); request.on('close', () => streams.delete(response))
        tell('session.cursor', { cursor: 4 }); return
      }
      assert.equal(request.headers['x-user-id'], 'qa')
      if (url.pathname.startsWith('/v1/connectors/pictures/')) { response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(picture); return }
      let text = ''; for await (const chunk of request) text += chunk
      const body = text ? JSON.parse(text) : undefined
      if (request.method !== 'GET') calls.push({ method: request.method, path: url.pathname, body })
      const result = answer(request.method, url, body), [status, value] = Array.isArray(result) ? result : [200, result]
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 1000 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => problems.push(String(error)))
    page.on('console', message => { if (message.type() === 'error' && !/409/.test(message.text())) problems.push(message.text()) })
    const go = () => page.goto(`http://127.0.0.1:${server.address().port}/`)
    const card = name => page.getByRole('region', { name, exact: true }), button = (where, name) => where.getByRole('button', { name, exact: true })
    const settled = async check => { for (let left = 80; !await check(); left--) { assert.ok(left, 'not settled: ' + check); await page.waitForTimeout(50) } }
    const shot = async name => {
      if (!shots) return
      for (const [size, width, theme] of [['wide-light', 1280, 'light'], ['phone-dark', 390, 'dark']]) {
        await page.setViewportSize({ width, height: 1000 }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
        await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, 'post-' + name + '-' + size + '.png') })
      }
    }
    await go()

    const ready = card('Ready to post')
    await ready.getByRole('img', { name: 'A full room' }).waitFor()
    assert.equal(await page.getByText('Not to be seen beside its card').count(), 0)
    assert.equal(await ready.getByRole('textbox').count(), 0)
    await shot('waiting')

    // A tick takes a network in without opening the editor.
    await ready.getByRole('checkbox', { name: /Threads/ }).click()
    await button(ready, 'Post to 4 networks').waitFor()
    await ready.getByRole('checkbox', { name: /Threads/ }).click()
    await button(ready, 'Post to Bluesky, X, LinkedIn').waitFor()

    // Cancel leaves the post alone, also after leaving the chat with something written.
    await button(ready, 'Edit').click(); await ready.getByLabel('Text', { exact: true }).fill('Never mind'); await button(ready, 'Cancel').click()
    await ready.getByText('The workshop is full. Thank you all!').waitFor()

    // One network gets a text that is too long for it. It cannot go out until that is mended.
    await button(ready, 'Edit').click()
    await ready.getByLabel('Text for X').fill('The workshop is full, and we thank everybody who came.')
    await ready.getByLabel('What the picture shows').fill('A room full of people')
    await shot('editing')
    await button(ready, 'Save').click()
    await ready.getByText('14 characters too many').waitFor()
    assert.ok(await button(ready, 'Post to Bluesky, X, LinkedIn').isDisabled())
    assert.equal(post.pictures[0].alt, 'A room full of people')

    // Kami changes the open post. The owner's text is not lost, and does not replace Kami's unseen.
    await button(ready, 'Edit').click(); await button(ready, 'Use the same text').click()
    await ready.getByLabel('Text', { exact: true }).fill('Full! Thank you.')
    post.text = 'Written by Kami'; change()
    await button(ready, 'Post').click()
    await ready.getByText(/Kami changed this post in the meantime/).waitFor()
    assert.equal(calls.filter(call => call.path.startsWith('/v1/approvals')).length, 0)
    assert.equal(await ready.getByLabel('Text', { exact: true }).inputValue(), 'Full! Thank you.')
    // Post right after writing sends exactly what was written.
    await button(ready, 'Post').click()
    await card('Posting…').waitFor()
    assert.equal(post.targets.map(target => target.text).join('|'), Array(3).fill('Full! Thank you.').join('|'))
    assert.deepEqual(calls.at(-1), { method: 'POST', path: '/v1/approvals/' + id, body: { allow: true, hash: 'h' + version } })

    // The networks do not wait for each other, and one that failed can be tried again.
    const [first, second, third] = post.targets
    Object.assign(first, { state: 'posted', url: 'https://bluesky.example/1' }); change()
    await card('Posting…').getByRole('link', { name: 'Open' }).waitFor()
    Object.assign(second, { state: 'failed', problem: { text: 'You already said that.' } }); Object.assign(third, { state: 'unclear' }); post.state = 'finished'; change()
    const rest = card('Not posted everywhere')
    await rest.getByText('You already said that.').waitFor()
    await shot('failed')
    await go() // The same after a restart.
    await button(rest, 'It’s there').click(); await settled(async () => await rest.getByText('Posted', { exact: true }).count() === 2)
    await button(rest, 'Try again').click()

    // What stays is at the place where Kami wrote it, with the links.
    await card('Posted').getByRole('link', { name: 'X' }).waitFor()
    await rest.waitFor({ state: 'detached' })
    await shot('posted')
    assert.equal(await page.evaluate(() => { const list = document.querySelector('.transcript-scroll'); return list.scrollWidth > list.clientWidth }), false)
    assert.deepEqual(problems, [])
    console.log('posts journey passed')
  } finally {
    await browser?.close(); server?.closeAllConnections(); server?.close(); await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exit(1) })
