// The server goes away and comes back, as it does for an update, while Kami is open in a browser.
// Needs a build in frontend/dist: node frontend/tests/awayJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { chromium } = require('../../desktop/node_modules/playwright')
const { startFixture } = require('../../desktop/scripts/controller-fixture.cjs')

async function main() {
  const out = process.argv[2], complaint = /could not|couldn't|try again|^retry$/i
  const fixture = await startFixture({ webRoot: path.join(__dirname, '../dist') }), sockets = new Set()
  let away = false, browser
  // Like a port without a server: the connection is lost, and there is no answer.
  const gate = http.createServer((request, response) => {
    if (away) return request.socket.destroy()
    const next = http.request(fixture.origin + request.url, { method: request.method, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response) })
    next.on('error', () => response.destroy()); response.on('close', () => next.destroy()); request.pipe(next)
  })
  gate.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  await new Promise(resolve => gate.listen(0, '127.0.0.1', resolve))
  const leave = () => { away = true; for (const socket of sockets) socket.destroy() }
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } }), origin = 'http://127.0.0.1:' + gate.address().port
    page.setDefaultTimeout(15_000)
    await page.context().addCookies([{ name: 'kami_session', value: 'fixture', url: origin }])
    await page.addInitScript(() => localStorage.setItem('kami.language', 'en'))
    const shot = name => out && page.screenshot({ path: path.join(out, name + '.png') })
    if (out) fs.mkdirSync(out, { recursive: true })
    await page.goto(origin)
    if (await page.getByLabel('Password').count()) { await page.getByLabel(/account/i).first().fill('marlo'); await page.getByLabel('Password').first().fill('fixture-password'); await page.keyboard.press('Enter') }
    await page.getByText('沿用 Web 的视觉和交互').first().waitFor(); await page.waitForTimeout(800); await shot('connected')

    leave()
    await page.getByText('Project notes').first().click()
    await page.getByText('Reconnecting…').waitFor(); await page.waitForTimeout(3000); await shot('away')
    assert.deepEqual(await page.getByText(complaint).allTextContents(), [], 'an update is no error')
    away = false
    await page.getByText('Reconnecting…').waitFor({ state: 'detached' }); await page.getByText('Loading chat…').waitFor({ state: 'detached' }); await page.waitForTimeout(500); await shot('back')
    assert.deepEqual(await page.getByText(complaint).allTextContents(), [])

    // The server is away already when the window opens. Only the page itself is there, as in the desktop app.
    away = true
    await page.route('**/*', route => route.request().url().includes('/v1/') || !away ? route.continue() : route.fetch({ url: route.request().url().replace(origin, fixture.origin) }).then(response => route.fulfill({ response })))
    await page.reload(); await page.getByText('Reconnecting…').waitFor(); await shot('opened-away')
    assert.deepEqual(await page.getByText(complaint).allTextContents(), [], 'nor while it opens')
    away = false
    await page.getByText('Project notes').first().waitFor({ timeout: 25_000 }); await shot('opened-back')
    console.log('✔ A server that is away for a moment shows no error, and the chat goes on by itself')
  } finally { await browser?.close(); for (const socket of sockets) socket.destroy(); gate.close(); await fixture.close() }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
