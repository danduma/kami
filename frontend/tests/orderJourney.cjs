// The owner arranges topics and chats in the real app: with the mouse, with a finger and with the keyboard.
// The server plays the Host. No account, model or outside service is used.
// Run: node frontend/tests/orderJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, main, serve } = require('./agentsJourney.cjs')
const root = path.resolve(__dirname, '..')

/** The Host of the agents' journey, with topics and chats that can be arranged. */
function orderHost() {
  const host = fakeHost(), id = number => String(number).padStart(8, '0') + '-2222-4222-8222-222222222222'
  const topics = ['Garden', 'Travel', 'Work'].map((title, at) => ({ slug: title.toLowerCase(), title, sessionId: id(100 + at), path: '', archived: false, unread: 0 }))
  const rows = [['Night trains', 'travel'], ['Packing list', 'travel'], ['Hotels by the sea', 'travel'], ['Old roses'], ['A cake for Robin'], ['Bicycle repair'], ['Chess openings']]
    .map(([title, topic], at) => ({ sessionId: id(at + 1), title, topic, createdAt: new Date(Date.UTC(2026, 11, 20) - at * 3_600_000).toISOString(), unread: 0 }))
  const order = {}, state = { fail: false }, saved = []
  const answer = (method, url, body) => {
    const at = url.pathname
    if (method === 'PUT' && at === '/v1/topics') {
      if (state.fail) return [503, { error: 'topics_unavailable' }]
      saved.push(body)
      if (body.topics) order.topics = body.topics; else order.chats = { ...order.chats, [body.topic]: body.chats }
      host.tell('topics.changed', { order }); return { order }
    }
    if (at === '/v1/topics') return { topics, order }
    if (at === '/v1/sessions' && method === 'GET') return { sessions: rows }
    const row = rows.find(row => at === '/v1/sessions/' + row.sessionId)
    if (row && method === 'PATCH') { row.topic = body.topic || undefined; host.tell('sessions.changed', { sessionId: row.sessionId }); return { sessionId: row.sessionId, topic: body.topic } }
    return host.answer(method, url, body)
  }
  return { ...host, answer, rows, order, saved, state }
}

async function run(browser, port, host, touch, shots) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: touch ? 390 : 1280, height: 860 }, hasTouch: touch, isMobile: touch, colorScheme: 'light' }), page = await context.newPage(), problems = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => problems.push(String(error)))
  await page.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'x' })))
  const shot = async name => { if (shots) await page.screenshot({ path: path.join(shots, (touch ? 'touch-' : 'mouse-') + name + '.png') }) }
  const row = name => page.locator('#chat-sidebar .chat-link').and(page.locator('[title^="' + name + '"]')).first()
  /** The list as it is seen, with the chats of a topic behind it. */
  const seen = () => page.evaluate(() => [...document.querySelectorAll('#chat-sidebar [data-line=topic], #chat-sidebar [data-line=own], #chat-sidebar [data-line=chat], #chat-sidebar [data-line=side]')].filter(node => node.offsetParent)
    .map(node => (node.dataset.line === 'side' ? '--' : (node.closest('.topic-chats') ? '· ' : '') + (node.querySelector('.chat-label') ?? node).firstChild.textContent)))
  const listed = async wanted => { let now; for (let left = 60; left; left--) { now = await seen(); if (JSON.stringify(now) === JSON.stringify(wanted)) return; await page.waitForTimeout(50) } assert.deepEqual(now, wanted) }
  const cdp = await context.newCDPSession(page)
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  /** Drags a row to the lower or upper half of another one. `during` looks at it before it is let go. */
  async function drag(name, onto, below, during) {
    await page.waitForTimeout(220) // Whatever glides has arrived.
    await row(name).scrollIntoViewIfNeeded()
    const from = await row(name).boundingBox(), to = await (typeof onto === 'string' ? row(onto) : onto).boundingBox()
    const x = from.x + 60, y = from.y + from.height / 2, end = to.y + to.height * (below ? .8 : .2)
    if (touch) { await finger('touchStart', x, y); await page.waitForTimeout(380) } else { await page.mouse.move(x, y); await page.mouse.down() }
    for (let step = 1; step <= 8; step++) { const at = y + (end - y) * step / 8; if (touch) await finger('touchMove', x, at); else await page.mouse.move(x, at); await page.waitForTimeout(16) }
    await page.waitForTimeout(220); await during?.()
    if (touch) await finger('touchEnd'); else await page.mouse.up()
  }
  try {
    await page.goto(`http://127.0.0.1:${port}/`)
    const list = async () => { if (await page.locator('#chat-sidebar').evaluate(item => item.inert)) await page.locator('.rail-button').filter({ hasText: 'Chats' }).first().click() }
    await list(); await row('Travel').waitFor()
    const side = ['Old roses', 'A cake for Robin', 'Bicycle repair', 'Chess openings']
    await listed(['Garden', 'Travel', 'Work', '--', ...side])
    const address = page.url()

    await drag('Work', 'Garden', false, () => shot('topic')); await listed(['Work', 'Garden', 'Travel', '--', ...side])
    assert.deepEqual(host.saved.at(-1), { topics: ['work', 'garden', 'travel'] })
    // A topic takes its chats along.
    if (touch) assert.deepEqual([await row('Travel').getAttribute('aria-expanded'), await row('Travel').locator('.row-count [aria-hidden]').textContent(), await row('Garden').getAttribute('aria-expanded')], ['false', '4', null], 'only a topic with chats is a folder')
    if (!touch) { await wide({ page, row, listed, drag, shot, host, side, address, list }); assert.deepEqual(problems, []); return }
    await row('Travel').click(); assert.equal(page.url(), address, 'a folder opens no chat'); const trips = ['· Travel chat', '· Night trains', '· Packing list', '· Hotels by the sea']
    await listed(['Work', 'Garden', 'Travel', ...trips, '--', ...side])
    await drag('Travel', 'Work', false, () => shot('topic-with-chats')); await listed(['Travel', ...trips, 'Work', 'Garden', '--', ...side])
    // Chats within a topic, and side chats.
    await drag('Hotels', 'Night trains', false); await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Night trains', '· Packing list', 'Work', 'Garden', '--', ...side])
    await drag('Old roses', 'Bicycle', true, () => shot('chat')); await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Night trains', '· Packing list', 'Work', 'Garden', '--', 'A cake for Robin', 'Bicycle repair', 'Old roses', 'Chess openings'])
    // Into a topic, which says so and unfolds, and out of one.
    await drag('Chess', 'Garden', true, async () => { assert.equal(await page.locator('.drop-here').textContent(), 'Garden'); await shot('into') })
    await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Night trains', '· Packing list', 'Work', 'Garden', '· Garden chat', '· Chess openings', '--', 'A cake for Robin', 'Bicycle repair', 'Old roses'])
    assert.equal(host.rows.find(row => row.title === 'Chess openings').topic, 'garden')
    await drag('Night trains', 'A cake', true); await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Packing list', 'Work', 'Garden', '· Garden chat', '· Chess openings', '--', 'A cake for Robin', 'Night trains', 'Bicycle repair', 'Old roses'])
    assert.equal(host.rows.find(row => row.title === 'Night trains').topic, undefined)
    assert.equal(page.url(), address, 'a drag opens no chat')
    assert.equal(await page.locator('.context-menu').count(), 0)

    await page.waitForTimeout(400) // The list shows it at once, and the Host is told a moment later.
    // Held without moving, a row opens its menu. A swipe scrolls and moves nothing.
    await row('Old roses').scrollIntoViewIfNeeded(); const box = await row('Old roses').boundingBox(), before = host.saved.length
    await finger('touchStart', box.x + 60, box.y + 20); await page.waitForTimeout(450); await finger('touchEnd')
    await page.getByRole('menuitem', { name: 'Rename chat' }).waitFor(); await page.keyboard.press('Escape')
    await finger('touchStart', box.x + 60, box.y + 20); for (let step = 1; step < 6; step++) await finger('touchMove', box.x + 60, box.y + 20 - step * 20); await finger('touchEnd')
    await page.waitForTimeout(400); assert.equal(host.saved.length, before)
    const last = ['Travel', '· Travel chat', '· Hotels by the sea', '· Packing list', 'Work', 'Garden', '· Garden chat', '· Chess openings', '--', 'A cake for Robin', 'Night trains', 'Bicycle repair', 'Old roses']
    await listed(last)
    // What the Host did not take goes back, and it says so.
    host.state.fail = true; await drag('Old roses', 'A cake', false); await page.getByText('Could not save the order. Try again.').waitFor(); await listed(last); host.state.fail = false
    await page.reload(); await list()
    await listed(last)
    assert.deepEqual(problems, [])
  } catch (error) { await shot('failed'); if (problems.length) console.error(problems); throw error } finally { await context.close() }
}

/** With room the list goes into a topic and comes back. So chats are arranged in there, and leave it by their menu. */
async function wide({ page, row, listed, drag, shot, host, side, address, list }) {
  const back = () => page.locator('.level-back').click(), focused = name => row(name).evaluate(node => node === document.activeElement)
  assert.deepEqual([await row('Travel').getAttribute('aria-expanded'), await row('Travel').innerText()], [null, 'Travel\n, Chats: 4'])
  await drag('Travel', 'Work', false, () => shot('topic-with-chats')); await listed(['Travel', 'Work', 'Garden', '--', ...side])
  await drag('Old roses', 'Bicycle', true, () => shot('chat')); await listed(['Travel', 'Work', 'Garden', '--', 'A cake for Robin', 'Bicycle repair', 'Old roses', 'Chess openings'])
  // Into a topic, which says so.
  await drag('Chess', 'Garden', true, async () => { assert.equal(await page.locator('.drop-here').textContent(), 'Garden'); await shot('into') })
  await listed(['Travel', 'Work', 'Garden', '--', 'A cake for Robin', 'Bicycle repair', 'Old roses'])
  assert.equal(host.rows.find(row => row.title === 'Chess openings').topic, 'garden')
  assert.equal(page.url(), address, 'a drag opens no chat')
  // The list goes into the topic, with its own chat open, and the chats in there have their order too.
  await row('Travel').click(); await listed(['Travel', '· Travel chat', '· Night trains', '· Packing list', '· Hotels by the sea']); await page.waitForURL(url => url.href !== address)
  await drag('Hotels', 'Night trains', false); await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Night trains', '· Packing list']); await shot('inside')
  await row('Night trains').hover(); await page.getByRole('button', { name: 'Actions for Night trains' }).click(); await page.getByRole('menuitem', { name: 'Move out of the topic' }).click()
  await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Packing list'])
  await back(); await row('Night trains').waitFor(); assert.ok(await focused('Travel'), 'the keyboard goes on from the topic')
  assert.equal(host.rows.find(row => row.title === 'Night trains').topic, undefined)
  await drag('Night trains', 'A cake', true); const last = ['Travel', 'Work', 'Garden', '--', 'A cake for Robin', 'Night trains', 'Bicycle repair', 'Old roses']; await listed(last)
  await row('Work').focus(); await page.keyboard.press('Alt+ArrowUp'); await listed(['Work', 'Travel', ...last.slice(2)])
  assert.ok(await focused('Work')); await page.keyboard.press('Alt+ArrowDown'); await listed(last)
  // Escape puts it back.
  await page.waitForTimeout(400); const before = host.saved.length
  await drag('Old roses', 'A cake', false, () => page.keyboard.press('Escape')); await page.waitForTimeout(400); assert.equal(host.saved.length, before)
  // What the Host did not take goes back, and it says so.
  host.state.fail = true; await drag('Old roses', 'A cake', false); await page.getByText('Could not save the order. Try again.').waitFor(); await listed(last); host.state.fail = false
  // After a reload the list is where the open chat is.
  await row('Travel').click(); await row('Packing').click(); await page.reload(); await list()
  await listed(['Travel', '· Travel chat', '· Hotels by the sea', '· Packing list']); await back(); await listed(last)
}

async function journey() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-order-journey-')), shots = process.argv[2], servers = []
  let browser
  if (shots) await fs.mkdir(shots, { recursive: true })
  try {
    const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(root, 'node_modules')), 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root, build: { outDir: path.join(work, 'dist'), emptyOutDir: true, minify: false } })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const runs = await Promise.allSettled([false, true].map(async touch => {
      const host = orderHost(), server = serve(host, path.join(work, 'dist'))
      servers.push(server)
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      await run(browser, server.address().port, host, touch, shots); console.log('the order passed with ' + (touch ? 'a finger' : 'the mouse'))
    }))
    for (const { reason } of runs) if (reason) { console.error(reason); process.exitCode = 1 }
  } finally {
    await browser?.close(); servers.forEach(server => { server.closeAllConnections(); server.close() }); await fs.rm(work, { recursive: true, force: true })
  }
}
// The phone's test plays with the same Host.
if (require.main === module) journey().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { orderHost, main }
