// A new chat is on the screen at once, however slow the server is, and what is written in it arrives.
// The server plays the Host. Every answer takes a quarter of a second, and making a chat takes five.
// Run: node frontend/tests/newChatJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, serve } = require('./agentsJourney.cjs')
const root = path.resolve(__dirname, '..')
const slow = 5000, away = 250, wait = time => new Promise(resolve => setTimeout(resolve, time))

function newChatHost() {
  const host = fakeHost(), topics = [{ slug: 'garden', title: 'Garden', sessionId: '00000100-2222-4222-8222-222222222222', path: '', archived: false, unread: 0 }], rows = [], chats = {}, early = []
  let seq = 0
  const answer = (method, url, body) => {
    const at = url.pathname
    if (at === '/v1/topics') return { topics }
    if (at === '/v1/sessions' && method === 'GET') return { sessions: rows }
    if (at === '/v1/sessions') { rows.unshift({ sessionId: body.id, topic: body.topic, createdAt: new Date().toISOString(), unread: 0 }); chats[body.id] = []; host.tell('sessions.changed', {}); return [201, { sessionId: body.id, topic: body.topic }] }
    const [, id, rest] = /^\/v1\/sessions\/([^/]+)\/(.*)/.exec(at) ?? []
    if (id && !chats[id]) early.push(id)
    if (chats[id] && rest === 'transcript') return { events: chats[id], before: null, throughSeq: seq, queue: [], questions: [], drafts: [] }
    if (chats[id] && rest === 'messages') {
      const event = { seq: ++seq, time: Date.now(), type: 'user/message', data: { id: url.searchParams.get('id'), blocks: [{ id: 'b' + seq, type: 'text', text: body.content }], source: 'user' } }
      chats[id].push(event); host.tell('session', event, id); return { messageId: event.data.id }
    }
    return host.answer(method, url, body)
  }
  return { ...host, answer, rows, chats, early }
}

async function run(browser, port, host, shots) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 860 }, colorScheme: 'light' }), page = await context.newPage(), problems = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => problems.push(String(error)))
  await page.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'x' })))
  await page.goto('http://127.0.0.1:' + port + '/')
  const button = page.getByRole('button', { name: 'New chat in Garden' })
  await button.waitFor({ state: 'attached' }); await page.waitForTimeout(800)
  /** Clicks, and says how long it takes until the other chat and its message box are painted. */
  const opened = button => button.evaluate(node => new Promise(resolve => {
    const before = location.pathname, began = performance.now(); node.click()
    const look = () => location.pathname !== before && document.querySelector('textarea:not([disabled])')?.offsetParent ? requestAnimationFrame(() => resolve(performance.now() - began)) : requestAnimationFrame(look)
    look()
  }))
  const time = await opened(button)
  assert.ok(time < 200, 'the new chat took ' + Math.round(time) + ' ms')
  assert.equal(host.rows.length, 0, 'the server has not made it yet')
  await page.keyboard.type('Water the roses on Sunday'); await page.keyboard.press('Enter')
  // The list names the chat after its first message too, so this looks for the bubble itself.
  const bubble = page.locator('.messages, main, .chat').getByText('Water the roses on Sunday').last(); await bubble.waitFor({ timeout: 300 })
  await page.waitForTimeout(700)
  if (shots) await page.screenshot({ path: path.join(shots, 'new-chat.png') })
  // Another one meanwhile, and back: neither waits for the other.
  const first = new URL(page.url()).pathname, second = await opened(page.getByRole('button', { name: 'New chat', exact: true }).first())
  assert.ok(second < 200, 'the second one took ' + Math.round(second) + ' ms')
  await page.goBack(); await page.waitForTimeout(100); assert.equal(new URL(page.url()).pathname, first)
  for (let left = 80; left && !(host.rows.length === 2 && host.chats[first.slice(6)]?.length); left--) await page.waitForTimeout(100)
  assert.equal(host.rows.length, 2); assert.equal(host.rows.find(row => '/chat/' + row.sessionId === first).topic, 'garden')
  assert.equal(host.chats[first.slice(6)].length, 1, 'the message arrived once')
  await page.waitForTimeout(700); await bubble.waitFor()
  assert.deepEqual(host.early.filter(id => host.chats[id]), [], 'nothing was asked about a chat before the server had it')
  assert.deepEqual(problems, [])
  await context.close()
  return [time, second]
}

async function journey() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-new-chat-')); let browser, server
  try {
    const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(root, 'node_modules')), 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root, build: { outDir: path.join(work, 'dist'), emptyOutDir: true, minify: false } })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const host = newChatHost(), inner = serve(host, path.join(work, 'dist'))
    server = http.createServer(async (request, response) => {
      request.on('error', () => {})
      if (request.url.startsWith('/v1/') && !request.url.startsWith('/v1/host/stream')) await wait(request.method === 'POST' && request.url === '/v1/sessions' ? slow : away)
      if (!request.destroyed) inner.emit('request', request, response) // The page may have gone on.
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const times = await run(browser, server.address().port, host, process.argv[2])
    console.log('new chat journey passed: on the screen after ' + times.map(Math.round).join(' and ') + ' ms, with a server that took ' + slow)
  } finally { await browser?.close(); server?.closeAllConnections(); server?.close(); await fs.rm(work, { recursive: true, force: true }) }
}
journey().catch(error => { console.error(error); process.exitCode = 1 })
