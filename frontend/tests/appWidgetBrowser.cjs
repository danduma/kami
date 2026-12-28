// Widgets of apps in the real client: used, grown, expanded and back, sent, two of one app, questions, a new build,
// apps without a widget, from the market and deleted. At 390 and 1280, light and dark. Synthetic Host, no accounts.
// Run: node --experimental-strip-types frontend/tests/appWidgetBrowser.cjs [folder for pictures]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), chat = '11111111-1111-4111-8111-111111111111'

const style = `body{margin:0;background:var(--kami-canvas);color:var(--kami-ink);font:15px/1.5 system-ui}main{padding:14px;display:grid;gap:12px}
h1{margin:0;font-size:17px;font-weight:600}button{min-height:44px;padding:8px 14px;border:0;border-radius:10px;font:inherit;background:var(--kami-raised);color:inherit}
button[aria-pressed=true]{background:var(--kami-accent-soft);color:var(--kami-accent)}button.main{background:var(--kami-button);color:var(--kami-button-text)}
.row{display:flex;gap:8px;overflow-x:auto}input{min-height:44px;padding:8px 10px;border:1px solid var(--kami-line);border-radius:10px;background:var(--kami-canvas);color:inherit;font:inherit}ul{margin:0;padding-left:18px}`
const dinner = version => `<!doctype html><html><head><title>Dinner</title><style>${style}</style></head><body><main>
<h1 id="what"></h1><div class="row" id="meals"></div><input aria-label="Note" placeholder="Anything else?"><ul id="more"></ul>
<div class="row"><button id="add">Add an idea</button><button id="ask">Start over</button><button id="full">More room</button><button id="days">My week</button><button class="main" id="send">${version === 'b2' ? 'Choose this' : 'Choose'}</button></div><p id="says" role="status" style="margin:0"></p></main>
<script>
window.starts=Math.random();const app=kami;let meal='Pasta';const say=text=>{document.getElementById('says').textContent=text};
app.watchInput(input=>{document.getElementById('what').textContent='What shall we cook on '+(input?.day??'any day')+'?'});
const draw=()=>{const box=document.getElementById('meals');box.replaceChildren(...['Pasta','Curry','Something new'].map(name=>{const b=document.createElement('button');b.textContent=name;b.setAttribute('aria-pressed',String(name===meal));b.onclick=()=>{meal=name;draw()};return b}))};draw();
document.getElementById('add').onclick=()=>{for(let n=0;n<3;n++){const li=document.createElement('li');li.textContent='Another idea';document.getElementById('more').append(li)}};
document.getElementById('ask').onclick=async()=>say(String(await app.ui.confirm({title:'Start over?',confirm:'Yes'})));
document.getElementById('full').onclick=()=>app.ui.expand();
document.getElementById('days').onclick=async()=>say(await app.tools.call('calendar_events',{days:7}));
document.getElementById('send').onclick=async()=>say(await app.chat.send(meal+', for 4'));
window.early=app.chat.send('sent by itself');
document.querySelector('input').oninput=()=>app.ui.saving(true);document.querySelector('input').onchange=()=>app.ui.saving(false);
</script></body></html>`
const block = (css, inner) => `<!doctype html><html><head><title>x</title><style>${css}</style></head><body>${inner}</body></html>`
const list = n => Array.from({ length: n }, (_, at) => `<p style="margin:0;height:40px">Line ${at + 1}</p>`).join('')
const pages = {
  dinner: { title: 'Dinner', widget: { height: 220 } },
  tall: { title: 'Everything', widget: {}, html: block('body{font:15px system-ui}', list(40)) },
  screen: { title: 'Screen', widget: {}, html: block('div{min-height:100vh}', '<div>As tall as the screen</div>') },
  percent: { title: 'Percent', widget: {}, html: block('html,body{height:100%}body{margin:0}', list(9)) },
  margins: { title: 'Margins', widget: {}, html: block('body{margin:8px}', '<h1 style="margin:20px 0;height:30px">Title</h1><p style="margin:20px 0;height:50px">Text</p>') },
  shop: { title: 'From the market', widget: {}, market: true, html: block('', '<button onclick="kami.chat.send(\'Buy milk\').then(t=>{this.textContent=t})">Milk</button>') },
  broken: { title: 'Broken', widget: {}, html: block('', '<p>Rates</p><script>setTimeout(()=>{throw new Error("No rates")},50)</script>') },
  plain: { title: 'Budget', html: block('', '<h1>Budget</h1>') },
}

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-widgets-')), pictures = process.argv[2]
  let browser, server
  try {
    if (pictures) await fs.mkdir(pictures, { recursive: true })
    const { build } = await import(pathToFileURL(await fs.realpath(root + '/frontend/node_modules/vite/dist/node/index.js')))
    await build({ root: root + '/frontend', logLevel: 'error', build: { outDir: work, emptyOutDir: true, minify: false } })
    const runtime = (await fs.readFile(root + '/internal/apps/runtime.go', 'utf8')).split('const bridgeJS = `')[1].split('`')[0] + await fs.readFile(root + '/internal/apps/media_runtime.js', 'utf8')
    const inject = html => html.replace('<head>', () => '<head><script>' + runtime.replace(/<\//g, '<\\/') + '</script>')

    let events, seq, builds, deleted, calls, drafts, tasks
    const streams = new Set(), tell = (type, data, sessionId = chat) => streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId, type, data }) + '\n\n'))
    const add = (type, data) => { const event = { seq: ++seq, time: Date.now(), type, data }; events.push(event); tell('session', event) }
    const text = (role, id, words) => ({ turn: 1, step: seq, id, message: { id, blocks: [{ id: id + '/t', type: 'text', text: words }] } })
    const show = (id, app, input, name = 'show_app') => {
      add('assistant/message', { turn: 1, step: seq, message: { id, blocks: [{ id: id + '/a', type: 'tool', name, callId: id + '/c' }] } })
      add('tool/result', { callId: id + '/c', status: 'succeeded', app: { id: app, ...(input && { input }) } })
    }
    const says = (id, words) => add('assistant/message', text('assistant', id, words))
    const start = shows => {
      events = []; seq = 0; builds = {}; deleted = new Set(); calls = []; drafts = {}
      add('user/message', { id: 'u1', blocks: [{ id: 'u1/t', type: 'text', text: 'Let me pick dinner for Friday.' }] })
      add('turn/start', { turn: 1 })
      shows()
      add('turn/end', { turn: 1, reason: { kind: 'completed' } })
    }
    const row = id => ({ id, title: pages[id].title, type: 'other', published: !drafts[id], pinned: false, position: 0, market: pages[id].market, build: drafts[id] ? undefined : builds[id] ?? 'b1', updatedAt: drafts[id] ?? 'now', projectPath: '' })
    server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
      if (!at.startsWith('/v1/')) {
        const file = path.extname(at) ? at : '/index.html'
        const data = await fs.readFile(work + file).catch(() => undefined)
        return response.writeHead(data ? 200 : 404, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'application/octet-stream' }).end(data)
      }
      if (at === '/v1/host/stream') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.flushHeaders()
        streams.add(response); request.on('close', () => streams.delete(response))
        const after = JSON.parse(url.searchParams.get('cursors') ?? '{}')[chat] ?? -1
        events.filter(event => event.seq > after).forEach(event => tell('session', event)); tell('session.cursor', { cursor: seq }); return
      }
      let raw = ''; for await (const chunk of request) raw += chunk
      const json = (value, status = 200) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
      const body = raw && request.headers['content-type']?.includes('json') ? JSON.parse(raw) : undefined
      if (request.method === 'POST') calls.push({ path: at, body, from: url.searchParams.get('from') })
      const live = Object.keys(pages).filter(id => !deleted.has(id))
      if (at === '/v1/host/start') return json({ mainSessionId: chat })
      if (at === '/v1/apps') return json(live.map(row))
      const [, id, rest] = /^\/v1\/apps\/([^/]+)\/(.*)$/.exec(at) ?? []
      if (id && !live.includes(id)) return json({ error: 'app_not_found' }, 404)
      if (rest === 'view') return json({ app: row(id), html: drafts[id] ? '' : inject(pages[id].html ?? dinner(builds[id])), presentation: !drafts[id] && pages[id].widget && { widget: pages[id].widget } })
      if (rest === 'tools/call') return json({ text: 'Dentist on Monday' })
      if (rest === 'records/changes') return json({ changes: [], position: 0, more: false })
      if (at === `/v1/sessions/${chat}/transcript`) return json({ events, before: null, throughSeq: seq, queue: [], questions: [] })
      if (at === `/v1/sessions/${chat}/messages`) { const messageId = url.searchParams.get('id'); add('user/message', { id: messageId, blocks: [{ id: messageId + '/t', type: 'text', text: body.content }] }); return json({ messageId }) }
      if (at === '/v1/agents/tasks' && tasks) return json(tasks)
      if (at === '/v1/sessions') return json({ sessions: [] })
      if (at === '/v1/board/settings') return json({ name: 'Bit', introduced: true })
      if (at === '/v1/topics') return json({ topics: [] })
      if (at === '/v1/waiting') return json({ approvals: [], questions: [], signIns: [] })
      if (at === '/v1/settings/models') return json({ endpoints: {}, defaultEndpointId: '' })
      if (at.endsWith('/permissions')) return json({ mode: 'read-only', approval: 'ask' })
      json({}, at.includes('/chief') || at.endsWith('/plugins/prepare') ? 200 : 404)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const settled = async (check, wanted, what) => { let got; for (let left = 100; left; left--) { got = await check(); if (JSON.stringify(got) === JSON.stringify(wanted)) return; await new Promise(resolve => setTimeout(resolve, 50)) } assert.deepEqual(got, wanted, what) }
    const open = async (width, theme, errors = []) => {
      const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 844 }, colorScheme: theme }), page = await context.newPage()
      page.setDefaultTimeout(8000)
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(theme => { if (window === top) { localStorage.setItem('kami.web-theme', theme); localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'key' })); localStorage.setItem('kami.web-accounts', JSON.stringify([{ userId: 'qa', appAccess: 'key' }])) } }, theme)
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      return { context, page, errors, shot: async name => { if (pictures) { await page.waitForTimeout(350); await page.screenshot({ path: `${pictures}/${name}-${theme}-${width}.png` }) } } }
    }
    const inside = card => card.frameLocator('.app-frame')
    const tall = card => card.locator('.app-widget-page').evaluate(node => node.clientHeight)
    const messages = () => calls.filter(call => call.path.endsWith('/messages')).map(call => [call.body.content, call.from])

    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      start(() => {
        says('a0', Array.from({ length: 14 }, () => 'Some words from earlier in this chat.').join('\n\n'))
        show('a1', 'dinner', { day: 'Friday' }); says('a2', 'And for the day after:'); show('a3', 'dinner', { day: 'Saturday' }); says('a4', 'Tell me what you like.')
      })
      const { context, page, errors, shot } = await open(width, theme)
      const friday = page.locator('.app-widget').nth(0), saturday = page.locator('.app-widget').nth(1)
      await inside(friday).getByText('What shall we cook on Friday?').waitFor(); await inside(saturday).getByText('What shall we cook on Saturday?').waitFor()
      const scroller = page.locator('.transcript-scroll'), top = () => scroller.evaluate(node => Math.round(node.scrollTop)), atEnd = () => scroller.evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight < 3)
      await settled(atEnd, true, 'the chat stays at its end as widgets grow')
      const fits = async card => { const frame = await (await card.locator('.app-frame').elementHandle()).contentFrame(); return frame.evaluate(() => [document.querySelector('main').offsetHeight - innerHeight, document.documentElement.scrollWidth - innerWidth, document.documentElement.dataset.kamiPlace]) }
      await settled(() => fits(friday), [0, 0, 'chat'], 'as tall as its content')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
      assert.ok((await friday.boundingBox()).width <= 560)
      await shot('chat')
      assert.deepEqual(messages(), [], 'a page that sends when it starts says nothing')
      // The wheel over a widget moves the chat.
      const before = await top(), box = await saturday.locator('.app-frame').boundingBox()
      await page.mouse.move(box.x + 30, box.y + 20); await page.mouse.wheel(0, -120)
      await settled(async () => await top() < before - 50, true, 'the wheel over a widget scrolls the chat')
      // Two of one app are separate, and one grows with its content.
      await inside(friday).getByRole('button', { name: 'Curry' }).click()
      assert.equal(await inside(saturday).getByRole('button', { name: 'Curry' }).getAttribute('aria-pressed'), 'false')
      const small = await tall(friday)
      await inside(friday).getByRole('button', { name: 'Add an idea' }).click()
      await settled(async () => await tall(friday) > small + 50, true, 'it grows'); await settled(() => fits(friday), [0, 0, 'chat'])
      // Tools are called in this chat.
      await inside(friday).getByRole('button', { name: 'My week' }).click(); await inside(friday).getByText('Dentist on Monday').waitFor()
      assert.deepEqual(calls.find(call => call.path.endsWith('/tools/call')).body, { name: 'calendar_events', arguments: { days: 7 }, chat })
      // A question lies over the chat, and Escape closes it.
      await inside(friday).getByRole('button', { name: 'Start over' }).click()
      await page.getByRole('dialog', { name: 'Start over?' }).waitFor()
      const [layer, whole] = await Promise.all(['.app-dialog-layer', '.conversation'].map(name => page.locator(name).boundingBox()))
      assert.deepEqual(layer, whole); await shot('question')
      await page.getByRole('button', { name: 'Yes' }).click(); await inside(friday).getByText('true').waitFor()
      // The keyboard gets in and out.
      await inside(friday).getByRole('button', { name: 'Curry' }).focus(); await page.keyboard.press('Escape')
      await settled(() => friday.getByRole('button', { name: 'Open on the full screen' }).evaluate(node => node === document.activeElement), true, 'Escape leaves the widget')
      await page.keyboard.press('Tab'); await settled(() => page.evaluate(() => document.activeElement.tagName), 'IFRAME')
      // A new build waits for what is being written.
      const note = inside(friday).getByLabel('Note'), begun = () => inside(friday).locator('html').evaluate(() => window.starts)
      await note.fill('No onions'); const first = await begun()
      builds.dinner = 'b2'; tell('apps.changed', { app: 'dinner', build: 'b2', position: 0 }, '')
      await inside(saturday).getByRole('button', { name: 'Choose this' }).waitFor()
      await page.waitForTimeout(300); assert.equal(await begun(), first); assert.equal(await note.inputValue(), 'No onions')
      await page.locator('#message').click()
      await inside(friday).getByRole('button', { name: 'Choose this' }).waitFor()
      // The full screen and back to the same place.
      await friday.scrollIntoViewIfNeeded(); const place = await top()
      await friday.getByRole('button', { name: 'Open on the full screen' }).click()
      const full = page.frameLocator('.app-content .app-frame')
      await full.getByText('What shall we cook on Friday?').waitFor(); await page.locator('.app-content .app-launch').waitFor({ state: 'detached' })
      await shot('full'); await page.getByRole('button', { name: 'Back', exact: true }).click()
      await friday.waitFor(); await settled(top, place, 'the same place in the chat')
      await inside(friday).getByRole('button', { name: 'More room' }).click(); await full.getByText('Friday').waitFor(); await page.goBack()
      await friday.waitFor(); await settled(top, place)
      // What is chosen on either is said in the chat.
      await inside(friday).getByRole('button', { name: 'Curry' }).click(); await inside(friday).getByRole('button', { name: 'Choose this' }).click()
      await page.locator('.user-message', { hasText: 'Curry, for 4' }).waitFor()
      await saturday.getByRole('button', { name: 'Open on the full screen' }).click(); await full.getByRole('button', { name: 'Choose this' }).click()
      await page.locator('.user-message', { hasText: 'Pasta, for 4' }).waitFor()
      assert.deepEqual(messages(), [['Curry, for 4', 'card'], ['Pasta, for 4', 'card']], 'never as typed words')
      deleted.add('dinner'); tell('apps.changed', { app: 'dinner', deleted: true }, '')
      await friday.getByText('This app was deleted.').waitFor(); await shot('deleted')
      assert.deepEqual(errors, [])
      await context.close()
    }

    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      start(() => { show('p1', 'tall'); show('p2', 'screen'); show('p3', 'percent'); show('p4', 'margins'); show('p5', 'shop'); show('p6', 'broken'); show('p7', 'plain', { day: 'x' }) })
      const { context, page, shot } = await open(width, theme)
      const card = title => page.locator(`.app-widget[aria-label="${title}"]`)
      const look = async title => { await settled(async () => { await card(title).evaluate(node => node.scrollIntoView({ block: 'center' })); await page.waitForTimeout(100); return card(title).locator('.app-frame').isVisible() }, true); await inside(card(title)).locator('body').waitFor() }
      await page.locator('.chat-app-card', { hasText: 'Budget' }).waitFor()
      const most = await page.locator('.transcript-scroll').evaluate(node => Math.round(node.clientHeight * .7))
      await look('Everything'); await settled(() => tall(card('Everything')), most, 'no taller than the chat allows')
      await shot('cut'); await card('Everything').getByRole('button', { name: 'Show all' }).click()
      await page.frameLocator('.app-content .app-frame').getByText('Line 40').waitFor(); await page.goBack()
      await look('Screen'); await page.waitForTimeout(300); assert.ok(await tall(card('Screen')) <= 260, 'a page of 100vh settles')
      await look('Percent'); await settled(() => tall(card('Percent')), 360, 'all of a page with height: 100%')
      await look('Margins'); await settled(() => tall(card('Margins')), 30 + 50 + 20 + 20 + 20 + 16, 'margins count')
      await look('From the market'); await inside(card('From the market')).getByRole('button').click(); await inside(card('From the market')).getByText('filled').waitFor()
      assert.equal(await page.locator('#message').inputValue(), 'Buy milk'); assert.deepEqual(messages(), [])
      await look('Broken'); await card('Broken').getByRole('alert').waitFor(); await shot('broken')
      assert.ok(await page.locator('.app-widget .app-frame').count() <= 5, 'those far away stop')
      // The heights of last time are there from the start.
      await page.reload(); await card('Everything').waitFor(); assert.equal(await tall(card('Everything')), most)
      await context.close()
    }
    // A new app is in the chat from its creation on, and turns into its widget or its picture when it is published.
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      start(() => says('n0', Array.from({ length: 14 }, () => 'Some words from earlier in this chat.').join('\n\n')))
      const { context, page, errors, shot } = await open(width, theme)
      await page.getByText('Some words').first().waitFor(); await page.waitForTimeout(500)
      drafts = { dinner: new Date().toISOString(), plain: new Date().toISOString() }
      add('turn/start', { turn: 1 }); show('n1', 'dinner', undefined, 'app'); show('n2', 'plain', undefined, 'app'); says('n3', 'Both are on their way.')
      add('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const made = name => page.locator('.chat-app-card', { hasText: name })
      await made('Dinner').getByText('Being made').waitFor(); await made('Budget').getByText('Being made').waitFor()
      assert.equal(await page.locator('.app-frame').count(), 0)
      const atEnd = () => page.locator('.transcript-scroll').evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight < 3)
      await settled(atEnd, true, 'the chat follows the new cards'); await page.waitForTimeout(400); await shot('making')
      const before = await made('Budget').boundingBox()
      drafts = { dinner: drafts.dinner }; tell('apps.changed', { app: 'plain', build: 'b1', position: 0 }, '')
      await made('Budget').locator('.chat-app-document.made').waitFor(); await made('Budget').getByText('App', { exact: true }).waitFor()
      const after = await made('Budget').boundingBox(); assert.equal(after.height, before.height, 'the picture has the size of the sketch')
      drafts = {}; tell('apps.changed', { app: 'dinner', build: 'b1', position: 0 }, '')
      const widget = page.locator('.app-widget')
      await inside(widget).getByText('What shall we cook on any day?').waitFor()
      assert.equal(await inside(widget).locator('html').getAttribute('data-kami-opens'), '', 'it comes in as something new')
      await settled(() => made('Dinner').count(), 0); await settled(atEnd, true, 'the chat stays at its end'); await shot('made')
      await page.reload(); await inside(widget).getByText('What shall we cook on any day?').waitFor()
      assert.equal(await inside(widget).locator('html').getAttribute('data-kami-opens'), null, 'and is simply there the next time')
      assert.deepEqual(errors, []); await context.close()
      // Nobody is at it any more.
      start(() => show('r1', 'dinner', undefined, 'app')); drafts = { dinner: '2026-01-01T00:00:00Z' }; tasks = { bootId: 'b', revision: 1, tasks: [] }
      const rest = await open(width, theme); await rest.page.locator('.chat-app-card').getByText('Not ready yet').waitFor()
      assert.equal(await rest.page.locator('.sketch-row').first().evaluate(node => node.getAnimations().length), 0); await rest.shot('resting'); await rest.context.close(); tasks = undefined
    }
    console.log('PASS: widgets are used, grow, are cut, expand and come back, send, ask, follow a new build and stop, at 390 and 1280 in light and dark')
  } finally {
    await browser?.close()
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
