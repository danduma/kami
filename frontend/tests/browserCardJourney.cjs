// The card of a browser in the real Chat page: what Kami does in words, the live page without flicker, a phone's
// and a desktop's page, opened and closed, in light and dark. No account, model or outside service is used.
// Run: node frontend/tests/browserCardJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { pictures, story } = require('./browserPages.cjs')
const root = path.resolve(__dirname, '../..'), src = root + '/frontend/src', chat = '11111111-1111-4111-8111-111111111111'

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-browser-journey-')), shots = process.argv[2], problems = []
  let browser, server, seq = 0
  const events = [['user/message', { id: 'ask', blocks: [{ id: 'q', type: 'text', text: 'Check the exact price of the garden room.' }] }], ['turn/start', { turn: 1 }],
    ['assistant/message', { turn: 1, step: 1, message: { id: 'reply', blocks: [{ id: 'b', type: 'text', text: 'I am looking at it now.' }] } }]].map(([type, data]) => ({ seq: ++seq, time: Date.now(), type, data }))
  try {
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), `import React from 'react';import { createRoot } from 'react-dom/client';import { LocaleProvider } from '${src}/locale.tsx';import { Chat } from '${src}/chat/Chat.tsx';import { TranscriptCache } from '${src}/chat/transcriptCache.ts';import { BrowserEvents } from '${src}/browser/store.ts';import '${src}/styles/app.css';
const events = new BrowserEvents(async () => ({})), cache = new TranscriptCache(), none = () => {};window.browserEvent = events.receive;
createRoot(document.getElementById('root')).render(<LocaleProvider><div className="app"><Chat hidden={false} onConnections={none} outgoingTaken={none} browserEvents={events} userId="qa" cache={cache} id="${chat}" drawerOpen={false} filesOverlay={false} settingsVersion={0} onOpenApp={none} onSettings={none} onPlugins={none} isMain={false} onOpenMenu={none} onAccepted={none} onUnavailable={none} onTitleRefresh={none}/></div></LocaleProvider>);`)
    const modules = await fs.realpath(path.join(root, 'frontend/node_modules'))
    const { build } = await import(pathToFileURL(path.join(modules, 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root: work, resolve: { alias: { 'react-dom': path.join(modules, 'react-dom'), react: path.join(modules, 'react') } }, build: { outDir: path.join(work, 'dist'), minify: false } })
    server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (!url.pathname.startsWith('/v1/')) {
        const file = url.pathname === '/' ? '/index.html' : url.pathname, data = await fs.readFile(path.join(work, 'dist', file)).catch(() => undefined)
        response.writeHead(data ? 200 : 404, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'application/octet-stream' }).end(data); return
      }
      const value = url.pathname.endsWith('/transcript') ? { events, before: null, throughSeq: seq, queue: [], questions: [], drafts: [] } : url.pathname.endsWith('/permissions') ? { mode: 'read-only', approval: 'ask' } : url.pathname === '/v1/settings/models' ? { endpoints: {}, defaultEndpointId: '' } : url.pathname === '/v1/waiting' ? { approvals: [], questions: [], signIns: [] } : url.pathname === '/v1/host/mcp' ? { status: { servers: [] } } : url.pathname === '/v1/host/extensions/authorization' ? [] : {}
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const pages = await pictures(browser), page = await browser.newPage({ locale: 'en-US', viewport: { width: 900, height: 900 } })
    page.setDefaultTimeout(8000); page.on('pageerror', error => problems.push(String(error)))
    await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.getByText('I am looking at it now.').waitFor()
    const queue = [], kami = story(event => queue.push(event), chat), send = () => page.evaluate(list => list.forEach(event => window.browserEvent(event)), queue.splice(0))
    const card = page.getByRole('region', { name: 'Browser', exact: true }), says = text => card.getByRole('status').getByText(text, { exact: true }).waitFor()
    const shot = async name => { if (shots) { await fs.mkdir(shots, { recursive: true }); await page.waitForTimeout(450); await page.screenshot({ path: path.join(shots, 'browser-' + name + '.png') }) } }
    const shape = async () => { const box = await card.locator('.browser-picture').boundingBox(); return box.width / box.height }

    kami.does('navigate', { url: 'https://www.stay.example/rooms/1' }); await send(); await says('Opening stay.example'); await shot('waiting')
    kami.at('https://www.stay.example/rooms/1'); kami.frame(pages.first); await send(); await card.locator('img.here').waitFor(); await page.waitForTimeout(400)
    // From here on some picture always covers the card.
    await page.evaluate(() => {
      window.gaps = 0; window.looks = 0
      const look = () => { const seen = [...document.querySelectorAll('.chat-browser-card img')].some(image => Number(getComputedStyle(image).opacity) === 1 && image.complete); window.looks++; if (!seen) window.gaps++; requestAnimationFrame(look) }
      look()
    })
    for (let i = 0; i < 12; i++) { kami.frame(i % 2 ? pages.first : pages.again); await send(); await page.waitForTimeout(60) }
    kami.does('snapshot', { interactive: true }, { refs: { e1: { name: 'Reserve', role: 'button' }, e2: { name: 'Password', role: 'textbox' } } }); await send(); await says('Reading the page')
    kami.does('click', { selector: '@e1' }); await send(); await says('Pressing “Reserve”'); await shot('light')
    assert.ok(Math.abs(await shape() - .76) < .01, 'a phone page stands upright and is cut below')
    // What comes at once is shown one after the other, and only the last matters.
    kami.does('scroll'); kami.does('snapshot'); kami.does('fill', { selector: '@e2', value: 'hunter2' }); await send(); await says('Typing in “Password”')
    assert.ok(!(await page.content()).includes('hunter2'), 'what is typed is never shown')
    kami.at('https://www.stay.example/rooms/2'); await send(); assert.equal(await card.locator('img').count() > 0, true, 'the last page stays until the next is there')
    kami.frame(pages.second); await send(); await page.waitForTimeout(700); assert.equal(await card.locator('img').count(), 1); await shot('next-page')
    const [gaps, looks] = await page.evaluate(() => [window.gaps, window.looks]); assert.ok(looks > 30); assert.equal(gaps, 0, 'the picture never flickers')

    await card.getByRole('button', { name: 'Open browser' }).click(); const detail = page.getByRole('dialog', { name: 'Browser' }); await detail.locator('img.here').waitFor(); await shot('open'); await page.keyboard.press('Escape'); await detail.waitFor({ state: 'detached' })
    kami.at('https://ledger.example/invoices'); kami.frame(pages.wide); await send(); await page.waitForTimeout(700); assert.ok(await shape() > 1.6, 'a desktop page lies'); await shot('wide')
    await card.getByRole('button', { name: 'Open browser' }).click(); await detail.locator('img.here').waitFor(); await shot('open-wide'); await page.keyboard.press('Escape')
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await shot('wide-dark')
    kami.at('https://www.stay.example/rooms/1'); kami.frame(pages.first); await send(); await shot('dark'); await page.setViewportSize({ width: 390, height: 844 }); await shot('narrow-dark')
    await card.getByRole('button', { name: 'Close browser preview' }).click(); await card.waitFor({ state: 'detached' })
    kami.does('back'); await send(); await says('Going back')
    assert.deepEqual(problems, [])
    console.log('Browser card journey passed: words, live page, no flicker, phone and desktop pages, opened, closed, light and dark')
  } finally { await browser?.close(); server?.close(); await fs.rm(work, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
