// Choosing a chat theme in the real Chat page, in a browser: every look, the picker, a photo and deleting one.
// The server below keeps the choices and has the shipped themes; no account, model or outside service is used.
// Run: node frontend/tests/themesJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), src = root + '/frontend/src'
const { themesHost } = require('./fixtures/themesHost.cjs')
const chat = '11111111-1111-4111-8111-111111111111'
const text = (id, value) => ({ id, type: 'text', text: value })
const plan = `Here is the plan for **Lisbon**, three days with little walking.

1. **Friday** – arrive at 14:20, dinner by the river
2. **Saturday** – tram 28, the castle, [a boat trip](https://example.com)
3. **Sunday** – market, then the train at 17:05

| Day | Cost |
| --- | --- |
| Friday | €84 |
| Saturday | €121 |

\`\`\`js
const total = days.reduce((sum, day) => sum + day.cost, 0)
\`\`\``

async function main() {
  await fs.mkdir(root + '/work/tmp', { recursive: true })
  const work = await fs.mkdtemp(root + '/work/tmp/themes-journey-'), shots = process.argv[2]
  const problems = [], calls = [], events = [], streams = new Set()
  let seq = 0, browser, server
  const host = themesHost(), { chats, files } = host
  const marks = { first: { kami: '🎉' } }
  const tell = (type, data) => streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ ...(type !== 'themes.changed' && { sessionId: chat }), type, data }) + '\n\n'))
  const add = (type, data) => { const event = { seq: ++seq, time: Date.now(), type, data }; events.push(event); tell('session', event) }
  add('user/message', { id: 'first', source: 'user', blocks: [text('first/0', 'Plan a weekend in Lisbon for two, please. We like boats and good food.')] })
  add('turn/start', { turn: 1 })
  add('assistant/message', { turn: 1, step: 1, message: { id: 'look', blocks: [text('look/0', 'I look at the trains first.'), { id: 'look/1', type: 'tool', name: 'web_search', callId: 'c1' }] } })
  add('tool/call', { callId: 'c1' }); add('tool/result', { callId: 'c1', status: 'succeeded' })
  add('assistant/message', { turn: 1, step: 2, message: { id: 'plan', blocks: [text('plan/0', plan)] } })
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })
  add('user/message', { id: 'second', source: 'user', blocks: [text('second/0', 'Great!')], replyTo: { messageId: 'plan', role: 'assistant', text: 'Here is the plan for Lisbon' } })
  add('turn/start', { turn: 2 })
  add('assistant/message', { turn: 2, step: 1, message: { id: 'end', blocks: [text('end/0', 'Shall I book it?\n```replies\nYes, book it\nNot yet\n```')] } })
  add('turn/end', { turn: 2, reason: { kind: 'completed' } })
  function answer(method, url, body) {
    const at = url.pathname
    if (at.startsWith('/v1/themes')) return host.answer(method, url, body)
    if (at.endsWith('/transcript')) return { events, before: null, throughSeq: seq, queue: [], questions: [], marks }
    if (at.endsWith('/permissions')) return { mode: 'read-only', approval: 'ask' }
    if (at === '/v1/settings/models') return { endpoints: {}, defaultEndpointId: '' }
    return {}
  }
  try {
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), `import React from 'react';import { createRoot } from 'react-dom/client';import { LocaleProvider } from '${src}/locale.tsx';import { ThemeProvider, useTheme } from '${src}/layout/Theme.tsx';import { Chat } from '${src}/chat/Chat.tsx';import { TranscriptCache } from '${src}/chat/transcriptCache.ts';import { HostConnection } from '${src}/chat/hostConnection.ts';import { readHostStream, requestNow } from '${src}/api/controller.ts';import { BrowserEvents } from '${src}/browser/store.ts';import { ThemesStore } from '${src}/themes/store.ts';import { ThemesContext } from '${src}/themes/useChatThemes.ts';import { webThemes } from '${src}/themes/webKept.ts';import '${src}/styles/app.css';
const cache = new TranscriptCache();new HostConnection(cache, (cursors, signal, opened, receive, traffic) => readHostStream('qa', cursors, signal, opened, receive, traffic)).start();const events = new BrowserEvents(async () => ({}));const none = () => {};
const themes = new ThemesStore((path, options) => requestNow(path, options, 'qa'), webThemes('qa'));themes.start(cache);
function Mode() { window.setMode = useTheme().setTheme; return null }
createRoot(document.getElementById('root')).render(<LocaleProvider><ThemeProvider><Mode /><ThemesContext.Provider value={themes}><div className="app"><Chat onConnections={none} outgoingTaken={none} browserEvents={events} userId="qa" cache={cache} id="${chat}" drawerOpen={false} filesOverlay={false} settingsVersion={0} onOpenApp={none} onSettings={none} onPlugins={none} isMain={false} onOpenMenu={none} onAccepted={none} onUnavailable={none} onTitleRefresh={none}/></div></ThemesContext.Provider></ThemeProvider></LocaleProvider>);`)
    const modules = await fs.realpath(path.join(root, 'frontend/node_modules'))
    const { build } = await import(pathToFileURL(path.join(modules, 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root: work, resolve: { alias: { 'react-dom': path.join(modules, 'react-dom'), react: path.join(modules, 'react') } }, build: { outDir: path.join(work, 'dist'), minify: false } })
    server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (!url.pathname.startsWith('/v1/')) {
        const file = url.pathname === '/' ? '/index.html' : url.pathname
        const data = await fs.readFile(path.join(work, 'dist', file)).catch(() => undefined)
        response.writeHead(data ? 200 : 404, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'application/octet-stream' }).end(data); return
      }
      if (url.pathname === '/v1/host/stream') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.flushHeaders()
        streams.add(response); request.on('close', () => streams.delete(response))
        tell('session.cursor', { cursor: seq }); return
      }
      if (files.has(url.pathname)) { assert.equal(request.headers['x-user-id'], 'qa'); response.writeHead(200, { 'Content-Type': 'image/webp' }).end(files.get(url.pathname)); return }
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      if (request.method !== 'GET') calls.push(request.method + ' ' + url.pathname + (request.method === 'PUT' ? ' ' + body : ''))
      const result = answer(request.method, url, body), [status, value] = Array.isArray(result) ? result : [200, result]
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 860 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => problems.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') problems.push(message.text()) })
    const address = `http://127.0.0.1:${server.address().port}/`, open = () => page.goto(address)
    const button = name => page.getByRole('button', { name, exact: true }), tile = name => page.getByRole('radio', { name, exact: true })
    const picker = page.getByRole('dialog', { name: 'Chat theme' }), wallpaper = page.locator('.conversation > .chat-wallpaper'), pattern = page.locator('.conversation > .chat-wallpaper > i')
    const shoot = async name => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, name + '.png') }) } }
    const pick = async () => { await button(page.viewportSize().width > 760 ? 'More' : 'Chat options').click(); await button('Chat theme').click(); await picker.waitFor() }
    await open()

    // Nothing has a look until somebody chooses one.
    await page.getByText('Shall I book it?').waitFor(); assert.equal(await wallpaper.count(), 0)
    await pick(); assert.equal(await tile('Standard').getAttribute('aria-checked'), 'true'); assert.ok(await button('Apply').isDisabled())
    // Each look shows in the chat at once, and is gone again unless it is applied.
    await tile('Travel').click(); await pattern.waitFor(); await shoot('picker-light')
    await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' }); assert.equal(await wallpaper.count(), 0); assert.deepEqual(calls, [])

    await pick(); await tile('Travel').click(); await tile('Rose').click(); await button('Apply').click(); await picker.waitFor({ state: 'detached' })
    assert.deepEqual(calls, [`PUT /v1/themes/chats/${chat} {"theme":"travel","color":"#ff9dbb"}`]); await shoot('travel-rose')
    await page.evaluate(() => window.setMode('dark')); await shoot('travel-rose-dark'); await page.evaluate(() => window.setMode('light'))
    // It is there from the first moment after a restart, and Kami's changes show without one.
    await open(); await pattern.waitFor()
    for (const [slug, mode] of [['hills', 'light'], ['mountains', 'dark'], ['work', 'light'], ['health', 'dark']]) {
      chats[chat] = { theme: slug }; tell('themes.changed', {})
      await page.evaluate(mode => window.setMode(mode), mode); await page.waitForFunction(([slug, tiled]) => document.querySelector('.conversation > .chat-wallpaper > i')?.className.startsWith(tiled ? 'tile' : 'cover'), [slug, host.themes.find(theme => theme.slug === slug).fit === 'tile']); await shoot(slug + '-' + mode)
    }
    // A photo of one's own, which can be deleted.
    await pick(); await page.locator('.theme-own input').setInputFiles({ name: 'photo.webp', mimeType: 'image/webp', buffer: files.get('/v1/themes/dunes/light') })
    await page.locator('.theme-tile[aria-checked=true]', { hasText: 'My photo' }).waitFor(); await shoot('photo-dark')
    await button('Delete').click(); await shoot('deleting'); await button('Delete').click(); await tile('My photo').waitFor({ state: 'detached' })
    assert.equal(calls.at(-1), 'DELETE /v1/themes/my-photo')
    // Kami makes one: the wish is begun in the message box.
    await button('Create with Kami').click(); await picker.waitFor({ state: 'detached' })
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Make a theme for this chat: ')
    await page.getByLabel('Message', { exact: true }).fill('')
    // On a phone it is a sheet below the chat.
    await page.setViewportSize({ width: 390, height: 800 }); await page.evaluate(() => window.setMode('light')); await pick(); await tile('Food').click(); await shoot('phone-picker')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await button('Apply').click(); await picker.waitFor({ state: 'detached' }); await shoot('phone-food')
    await pick(); await tile('Standard').click(); await button('Apply').click(); await wallpaper.waitFor({ state: 'detached' }); await shoot('phone-standard')
    assert.deepEqual(chats, {}); assert.deepEqual(problems, [])
    console.log('Chat themes journey passed.')
  } finally {
    await browser?.close(); streams.forEach(stream => stream.end()); server?.close(); await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
