// Reactions, quotes, choices and the message box in the real Chat page, in a browser.
// The server below keeps the chat and its marks; no account, model or outside service is used.
// Run: node frontend/tests/messengerJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), src = root + '/frontend/src'
const chat = '11111111-1111-4111-8111-111111111111'
const text = (id, value) => ({ id, type: 'text', text: value })
const offer = 'You won, **congratulations**! How do we celebrate?\n```replies\nDinner\nA trip\n```'

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-messenger-journey-')), shots = process.argv[2]
  const calls = [], problems = [], events = [], streams = new Set()
  let seq = 0, browser, server, refuse = false, feedback = [], take, running = false, joined
  const fetched = []
  const marks = { ask: { kami: '🎉' }, first: { link: { topic: 'sport', title: 'Sport', sessionId: chat, seq: 0 } } }
  const tell = (type, data) => streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId: chat, type, data }) + '\n\n'))
  const add = (type, data) => { const event = { seq: ++seq, time: Date.now(), type, data }; events.push(event); tell('session', event) }
  const mark = (id, change) => { marks[id] = { ...marks[id], ...change }; tell('chat.marks', { marks: { [id]: marks[id] }, throughSeq: seq }) }
  add('user/message', { id: 'ask', source: 'user', blocks: [text('ask/0', 'I won the race!')] })
  add('turn/start', { turn: 1 })
  add('assistant/message', { turn: 1, step: 1, message: { id: 'first', blocks: [{ id: 'first/0', type: 'tool', name: 'web_search', callId: 'c1' }, { id: 'first/1', type: 'tool', name: 'mcp__google__calendar_list', callId: 'c2' }] } })
  for (const callId of ['c1', 'c2']) { add('tool/call', { callId }); add('tool/result', { callId, status: 'succeeded' }) }
  add('assistant/message', { turn: 1, step: 2, message: { id: 'second', blocks: [text('second/0', offer)] } })
  add('turn/end', { turn: 1, reason: { kind: 'completed' } })
  function answer(method, url, body) {
    const at = url.pathname
    if (at.endsWith('/transcript')) return { events, before: null, throughSeq: seq, queue: [], questions: [], marks }
    if (at.endsWith('/reaction')) {
      if (refuse) return [503, { error: 'reaction_failed' }]
      seq++; mark(at.split('/').at(-2), { user: body.emoji || undefined }); return {}
    }
    if (at === '/v1/memory/feedback') return { feedback }
    if (at.endsWith('/feedback')) {
      if (refuse) return [503, { error: 'feedback_failed' }]
      feedback = body.verdict ? [{ sessionId: chat, messageId: at.split('/').at(-2), at: new Date().toISOString(), ...body }] : []; return {}
    }
    if (at.endsWith('/messages')) {
      const id = url.searchParams.get('id'), replyTo = url.searchParams.get('replyTo')
      add('user/message', { id, source: 'user', blocks: [text(id + '/0', body.content)], ...(replyTo && { replyTo: { messageId: replyTo, role: 'assistant', text: 'You won, **congratulations**! How do we celebrate?' } }) })
      if (!replyTo && ['Dinner', 'A trip'].includes(body.content)) mark('first', { choice: body.content })
      return { messageId: id }
    }
    if (at.endsWith('/permissions')) return { mode: 'read-only', approval: 'ask' }
    if (at === '/v1/settings/models') return { endpoints: {}, defaultEndpointId: '' }
    return {}
  }
  try {
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), `import React from 'react';import { createRoot } from 'react-dom/client';import { LocaleProvider } from '${src}/locale.tsx';import { Chat } from '${src}/chat/Chat.tsx';import { TranscriptCache } from '${src}/chat/transcriptCache.ts';import { HostConnection } from '${src}/chat/hostConnection.ts';import { readHostStream } from '${src}/api/controller.ts';import { BrowserEvents } from '${src}/browser/store.ts';import '${src}/styles/app.css';
const cache = new TranscriptCache();new HostConnection(cache, (cursors, signal, opened, receive, traffic) => readHostStream('qa', cursors, signal, opened, receive, traffic)).start();const events = new BrowserEvents(async () => ({}));const none = () => {};
createRoot(document.getElementById('root')).render(<LocaleProvider><div className="app"><Chat onConnections={none} outgoingTaken={none} browserEvents={events} userId="qa" cache={cache} id="${chat}" drawerOpen={false} filesOverlay={false} settingsVersion={0} onOpenApp={none} onSettings={none} onPlugins={none} isMain={false} onOpenMenu={none} onAccepted={none} onUnavailable={none} onTitleRefresh={none}/></div></LocaleProvider>);`)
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
      let raw = ''; for await (const chunk of request) raw += chunk
      if (/\/attachments\//.test(url.pathname)) fetched.push(url.pathname)
      if (/^multipart/.test(request.headers['content-type'] ?? '')) {
        await new Promise(resolve => { take = resolve })
        if (refuse) { response.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":"busy"}'); return }
        const id = url.searchParams.get('id'), words = raw.match(/name="content"\r\n\r\n([^\r]*)/)[1]
        const message = { id, source: 'user', blocks: [...words ? [text(id + '/0', words)] : [], { id: id + '/1', type: 'image', attachment: { attachmentId: 'sha256:1', name: 'tent.png', mediaType: 'image/png', width: 40, height: 40 } }] }
        if (running) joined = message
        if (running) tell('queue.state', { queue: [{ ...message, placement: 'steering' }], throughSeq: seq }); else add('user/message', message)
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ messageId: id })); return
      }
      const body = raw ? JSON.parse(raw) : undefined
      if (request.method !== 'GET') calls.push({ path: url.pathname, from: url.searchParams.get('from'), replyTo: url.searchParams.get('replyTo'), body })
      const result = answer(request.method, url, body), [status, value] = Array.isArray(result) ? result : [200, result]
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 740, height: 800 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => problems.push(String(error)))
    page.on('console', message => { if (message.type() === 'error' && !/503/.test(message.text())) problems.push(message.text()) })
    const open = () => page.goto(`http://127.0.0.1:${server.address().port}/`)
    const button = (name, where = page) => where.getByRole('button', { name, exact: true })
    const reply = page.locator('[data-place="first"]'), box = page.getByLabel('Message', { exact: true })
    await open()

    // Kami's reaction and its answer. The steps behind it are not shown.
    await page.locator('[data-place="ask"] .message-reaction', { hasText: '🎉' }).waitFor()
    await reply.getByText('How do we celebrate?').waitFor()
    assert.doesNotMatch(await page.locator('.transcript').innerText(), /Search|calendar/i)

    // The topic that the message comes from stands over its words, and says where it leads.
    const topic = button('See in Sport', reply); await topic.waitFor()
    assert.equal(await topic.innerText(), 'Sport')
    assert.ok((await topic.boundingBox()).y < (await reply.getByText('How do we celebrate?').boundingBox()).y)

    // The message box: attach, text and microphone. Send comes with the first word.
    assert.ok(await button('Dictate').isVisible())
    assert.equal(await button('Send message').count(), 0)
    assert.equal(await button('Chat permission').isVisible(), false)
    await button('Chat options').click(); await button('Chat permission').waitFor()
    if (shots) await page.screenshot({ path: path.join(shots, 'options.png') })
    await page.keyboard.press('Escape'); await button('Chat permission').waitFor({ state: 'hidden' })

    // A reaction shows, is taken back, and does not stay when it could not be saved.
    await reply.hover(); await button('React', reply).click(); await button('❤️', reply).click()
    const own = reply.locator('.message-reaction')
    await own.waitFor(); await own.click(); await own.waitFor({ state: 'detached' })
    refuse = true
    await reply.hover(); await button('React', reply).click(); await button('😂', reply).click()
    await page.getByRole('alert').getByText('The reaction could not be saved. Try again.').waitFor()
    assert.equal(await own.count(), 0)
    refuse = false
    await reply.hover(); await button('React', reply).click(); await button('❤️', reply).click(); await own.waitFor()
    assert.deepEqual(calls.map(call => [call.path.split('/').at(-2), call.body.emoji]), [['first', '❤️'], ['first', ''], ['first', '😂'], ['first', '❤️']])

    // Feedback is kept after a failure, is there when it is opened again, and can be taken back.
    const form = page.getByRole('dialog', { name: 'Give feedback' })
    const rate = async () => { await reply.hover(); await button('Give feedback', reply).click(); await form.waitFor() }
    await rate()
    assert.ok(await button('Save', form).isDisabled())
    await button('Stop messages like this', form).click(); await form.getByLabel('Why? (optional)').fill('That was me.')
    if (shots) await page.screenshot({ path: path.join(shots, 'feedback.png') })
    refuse = true
    await button('Save', form).click(); await form.getByRole('alert').getByText('Could not save your feedback. Try again.').waitFor()
    refuse = false
    await button('Save', form).click(); await form.waitFor({ state: 'detached' })
    assert.deepEqual([calls.at(-1).path.split('/').at(-2), calls.at(-1).body], ['first', { verdict: 'stop', note: 'That was me.' }])
    await rate(); await button('Take back', form).click(); await form.waitFor({ state: 'detached' })
    assert.deepEqual(calls.at(-1).body, { verdict: '' })

    // One tap chooses. It is sent as words that Kami wrote, and the others are closed.
    await button('A trip').click()
    await page.locator('.quick-replies [aria-pressed="true"]', { hasText: 'A trip' }).waitFor()
    assert.ok(await button('Dinner').isDisabled())
    assert.deepEqual([calls.at(-1).body.content, calls.at(-1).from, calls.at(-1).replyTo], ['A trip', 'card', null])

    // A quote goes with the message, and is typed by the owner.
    await reply.hover(); await button('Reply', reply).click()
    await page.locator('.composer .message-quote', { hasText: 'You won, congratulations! How do we celebrate?' }).waitFor()
    await page.keyboard.type('Really?')
    assert.equal(await button('Dictate').count(), 0)
    await button('Send message').click()
    await page.locator('.user-message .message-quote', { hasText: 'congratulations' }).waitFor()
    await page.locator('.composer .message-quote').waitFor({ state: 'detached' })
    assert.equal(await box.inputValue(), '')
    assert.deepEqual([calls.at(-1).body.content, calls.at(-1).from, calls.at(-1).replyTo], ['Really?', null, 'first'])

    // A picture lies in the box, is in the chat before the server has it, and is never fetched back.
    const tent = { name: 'tent.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 400, height: 300 } }) }
    const taken = async () => { for (const end = Date.now() + 8000; !take && Date.now() < end;) await page.waitForTimeout(20); const go = take; take = undefined; go() }
    const drawn = where => page.waitForFunction(query => { const picture = [...document.querySelectorAll(query)].at(-1); return picture?.complete && picture.naturalWidth > 0 }, where)
    const attach = () => page.locator('.composer input[type=file]').setInputFiles(tent)
    await attach(); await drawn('.composer .draft-picture img'); await box.fill('Our tent')
    if (shots) await page.screenshot({ path: path.join(shots, 'picture-in-box.png') })
    await button('Send message').click()
    const sent = page.locator('.user-message', { hasText: 'Our tent' })
    await sent.waitFor(); await drawn('.user-message .chat-image')
    assert.equal(await page.locator('.composer .draft-picture').count(), 0); assert.equal(await box.inputValue(), '')
    if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(shots, 'picture-on-its-way.png') }) }
    await sent.locator('.chat-image').evaluate(picture => { picture.dataset.first = 'yes' })
    await taken(); await page.locator('.user-message[data-place]', { hasText: 'Our tent' }).waitFor()
    assert.equal(await sent.count(), 1); assert.equal(await sent.locator('.chat-image').getAttribute('data-first'), 'yes', 'the same picture stays')

    // It comes back into the box if it could not be sent, and can go again.
    refuse = true; await attach(); await drawn('.composer .draft-picture img'); await button('Send message').click()
    await page.locator('.composer .draft-picture').waitFor({ state: 'detached' }); await taken()
    await drawn('.composer .draft-picture img'); assert.equal(await page.locator('.user-message .chat-image').count(), 1); refuse = false

    // While Kami works on something else, it stands in the chat at once too: under what Kami says just then, and over the answer to it.
    const step = (step, words) => {
      const attemptId = 'step-' + step
      tell('assistant-stream', { frame: { type: 'start', attemptId, revision: 1, turn: 9, step, startedAfterSeq: seq } })
      tell('assistant-stream', { frame: { type: 'chunk', attemptId, revision: 1, turn: 9, step, startedAfterSeq: seq, index: 0, chunk: { type: 'block-end', index: 0, block: { type: 'text', text: words } } } })
    }
    const order = async () => (await page.locator('.transcript').innerText()).split('\n').filter(line => ['I look for a place.', 'Two tents', 'There is room for two.'].includes(line.trim()))
    running = true; add('turn/start', { turn: 9 }); step(1, 'I look for a place.'); await button('Stop generating').waitFor(); await page.getByText('I look for a place.').waitFor()
    const joins = page.locator('.user-message', { hasText: 'Two tents' })
    await box.fill('Two tents'); await button('Send message').click(); await joins.waitFor(); await joins.evaluate(bubble => { bubble.dataset.first = 'yes' })
    assert.deepEqual(await order(), ['I look for a place.', 'Two tents'])
    await taken(); await page.waitForTimeout(100); assert.deepEqual(await order(), ['I look for a place.', 'Two tents'])
    assert.equal(await page.locator('.message-queue').count(), 0)
    if (shots) await page.screenshot({ path: path.join(shots, 'picture-joins.png') })
    // The next answer can be there before the history knows of the message.
    step(2, 'There is room for two.'); await page.getByText('There is room for two.').waitFor()
    assert.deepEqual(await order(), ['I look for a place.', 'Two tents', 'There is room for two.'])
    add('assistant/message', { turn: 9, step: 1, message: { id: 'one', blocks: [text('one/0', 'I look for a place.')] } }); add('user/message', joined)
    running = false; tell('queue.state', { queue: [], throughSeq: seq }); add('assistant/message', { turn: 9, step: 2, message: { id: 'two', blocks: [text('two/0', 'There is room for two.')] } }); add('turn/end', { turn: 9, reason: { kind: 'completed' } })
    await button('Stop generating').waitFor({ state: 'detached' })
    assert.deepEqual(await order(), ['I look for a place.', 'Two tents', 'There is room for two.'])
    assert.equal(await joins.count(), 1); assert.equal(await joins.getAttribute('data-first'), 'yes', 'the same bubble stays')
    assert.deepEqual(fetched, [])

    // All of it is there after a restart, and nowhere a marker.
    await open()
    await own.waitFor(); await page.locator('.user-message .message-quote').waitFor()
    assert.equal(await button('A trip').getAttribute('aria-pressed'), 'true')
    assert.doesNotMatch(await page.locator('.transcript').innerText(), /```|\[\[react/)
    for (const [name, width, theme] of [['wide-light', 1280, 'light'], ['phone-dark', 390, 'dark']]) {
      await page.setViewportSize({ width, height: 800 }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      await page.waitForTimeout(350)
      assert.equal(await page.evaluate(() => { const list = document.querySelector('.transcript-scroll'); return list.scrollWidth > list.clientWidth }), false)
      if (shots) await page.screenshot({ path: path.join(shots, name + '.png') })
      // Selected words stand out from the box and from the bubble that they are in.
      await box.fill('Bring the red tent'); await box.selectText()
      const marked = await page.evaluate(() => ['.composer textarea', '.user-message .message-blocks'].map(query => {
        const element = document.querySelector(query), style = getComputedStyle(element, '::selection'), ground = getComputedStyle(element.closest('.composer') ?? element).backgroundColor
        const light = colour => colour.match(/[\d.]+/g).slice(0, 3).map(part => part / 255).reduce((sum, x, at) => sum + [.2126, .7152, .0722][at] * (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4), 0)
        const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
        return { ground: contrast(style.backgroundColor, ground), words: contrast(style.color, style.backgroundColor) }
      }))
      for (const { ground, words } of marked) assert.ok(ground >= 4 && words >= 4.5, name + ': ' + JSON.stringify(marked))
      if (shots) await page.screenshot({ path: path.join(shots, 'selected-' + name + '.png') })
      await box.fill('')
      // A spoken conversation is in the message box, and the chat still ends above it.
      await page.getByRole('button', { name: /^Talk to/ }).click()
      const strip = page.getByRole('group', { name: /^Talk to/ }); await strip.waitFor(); await page.waitForTimeout(700)
      const heights = await page.evaluate(() => ['.voice-strip', '.composer'].map(query => { const { top, bottom } = document.querySelector(query).getBoundingClientRect(); return { top, bottom } }))
      assert.ok(heights[0].top >= heights[1].top && heights[0].bottom <= heights[1].bottom, 'the conversation is in the box')
      if (shots) await page.screenshot({ path: path.join(shots, 'talk-' + name + '.png') })
      await box.fill('Still typed'); await box.fill('')
      await strip.getByRole('button', { name: 'End call' }).click(); await strip.waitFor({ state: 'detached' }); await page.getByRole('button', { name: /^Talk to/ }).waitFor()
    }
    // The chat goes on under the message box, and still ends above it, also while the box grows.
    for (let i = 0; i < 9; i++) add('user/message', { id: 'more' + i, source: 'user', blocks: [text('more' + i + '/0', 'Bring the red tent, the small stove and enough water for the whole weekend. '.repeat(3))] })
    const last = page.locator('[data-place="more8"]'); await last.waitFor()
    const edges = () => page.evaluate(() => {
      const at = query => document.querySelector(query).getBoundingClientRect(), box = at('.composer')
      return { list: at('.transcript-scroll').bottom, whole: at('.conversation').bottom, last: at('[data-place="more8"]').bottom, box: box.top }
    })
    const above = async what => { await page.waitForTimeout(700); await page.waitForFunction(() => !document.querySelector('.growing')); const at = await edges(); assert.equal(at.list, at.whole, 'the chat goes to the lower edge, ' + what); assert.ok(at.last <= at.box, 'the last message is above the box, ' + what) }
    await above('with an empty box')
    await box.fill('One\nTwo\nThree\nFour\nFive'); await above('with five lines')
    await page.locator('.transcript-scroll').evaluate(list => { list.scrollTop -= 150 }); await page.waitForTimeout(350)
    if (shots) await page.screenshot({ path: path.join(shots, 'under-box.png') })
    await box.fill(''); await page.locator('.transcript-scroll').evaluate(list => { list.scrollTop = list.scrollHeight; list.scrollTop -= 190 }); await page.waitForTimeout(350)
    const under = await edges(); assert.ok(under.last > under.box, 'a message goes under the box')
    if (shots) await page.screenshot({ path: path.join(shots, 'under-box-empty.png') })
    await page.locator('.transcript-scroll').evaluate(list => { list.scrollTop = 0 }); await button('Back to latest').click(); await above('after going back to the latest')
    assert.deepEqual(problems, [])
    console.log('PASS messenger: reactions, choices, quotes and message box, live and after a restart')
  } finally {
    await browser?.close(); streams.forEach(stream => stream.end()); server?.close()
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
