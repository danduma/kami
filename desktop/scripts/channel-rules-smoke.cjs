// "Bob can fully control accounting" in the real web app of a business, at desktop and phone width: Kami proposes the
// rule, nothing holds before the owner confirms the card, Channels lists it, and removing it there ends it.
// The Host is the real program, built for the simulator. Its model is the script below, and it reaches nothing else.
// Run: npm run build --prefix ../frontend && node scripts/channel-rules-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')
const { gateway, listen, read, startHost } = require('./topics-smoke.cjs')

const root = path.resolve(__dirname, '../..'), ripgrep = path.dirname(execFileSync('/usr/bin/which', ['rg'], { encoding: 'utf8' }).trim())
const sentence = 'Bob can do accounting, but check with me before paying'

function scriptedModel() {
  const script = { failure: undefined, offered: false }
  const server = http.createServer(async (request, response) => {
    try {
      const body = JSON.parse(await read(request)), input = body.input ?? [], id = String(input.length)
      script.offered ||= JSON.stringify(body.tools ?? []).includes('propose_rule')
      const texts = input.filter(item => item.role === 'user').flatMap(item => typeof item.content === 'string' ? [item.content] : (item.content ?? []).map(part => part.text ?? ''))
      const said = texts.filter(text => !text.startsWith('Current runtime context.') && !text.startsWith('Time sampled')).at(-1) ?? ''
      const proposes = said.includes(sentence) && !said.includes('allowed this change') && input.at(-1).type !== 'function_call_output'
      const output = proposes
        ? { type: 'function_call', id: 'fc_' + id, call_id: 'call_' + id, name: 'channels', arguments: JSON.stringify({ action: 'propose_rule', person: 'Bob', sentence, decides: false, until: '2099-01-02' }) }
        : { type: 'message', id: 'msg_' + id, role: 'assistant', content: [{ type: 'output_text', text: said.includes('allowed this change') ? 'It holds now.' : 'Please confirm it.' }] }
      const reply = { id: 'resp', status: 'completed', output: [output] }
      response.setHeader('Content-Type', body.stream ? 'text/event-stream' : 'application/json')
      response.end(body.stream ? 'event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response: reply }) + '\n\n' : JSON.stringify(reply))
    } catch (error) { script.failure = error; response.writeHead(400); response.end() }
  })
  return { script, server }
}

async function journey(browser, program, work, width, shots) {
  const { script, server: model } = scriptedModel()
  const host = await startHost(program, await fs.realpath(await fs.mkdtemp(path.join(work, 'host-'))), await listen(model), ripgrep + ':/usr/bin:/bin')
  const { mainSessionId: main } = await host.api('POST', '/internal/host/sessions/main', { locale: 'en' })
  await host.idle()
  await host.api('PUT', '/v1/settings/account', { kind: 'business' })
  const server = gateway(host, main), origin = 'http://127.0.0.1:' + await listen(server), problems = []
  const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 900 }, hasTouch: width < 760, reducedMotion: 'reduce' })
  await context.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'owner', appAccess: 'x' })))
  await context.route(url => url.origin !== origin, route => { problems.push('outside request ' + route.request().url()); return route.abort() })
  const page = await context.newPage(), rules = async () => (await host.api('GET', '/v1/channels')).rules
  page.setDefaultTimeout(8_000)
  await page.addLocatorHandler(page.locator('.preparation-banner').getByRole('button', { name: 'Dismiss' }), item => item.evaluate(node => node.click()))
  page.on('pageerror', error => problems.push(String(error)))
  const button = name => page.getByRole('button', { name, exact: true })
  const shot = async name => { if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: path.join(shots, 'rules-' + width + '-' + name + '.png') }) } }
  const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, what + ' is wider than the screen')
  try {
    await page.goto(origin); await button('Skip').click()
    await host.api('POST', '/v1/sessions/' + main + '/messages?id=' + crypto.randomUUID(), { content: sentence })
    const card = page.locator('[data-request]')
    await card.getByText('Bob has not written to me yet.').waitFor()
    for (const text of ['Who may do what', sentence, 'Until the end of 2 January 2099.', 'To change it, tell Kami in this chat.']) await card.getByText(text).waitFor()
    assert.equal(script.offered, true); assert.deepEqual(await rules(), [])
    await fits('the card'); await card.scrollIntoViewIfNeeded(); await shot('card')
    await card.getByRole('button', { name: 'Confirm', exact: true }).click()
    await card.waitFor({ state: 'detached' }); await page.getByText('It holds now.').waitFor()
    assert.equal((await rules()).length, 1)

    await page.goto(origin + '/settings/channels')
    const list = page.getByRole('region', { name: 'Who may do what' })
    await list.getByText(sentence, { exact: true }).waitFor(); await list.getByText('Starts when Bob writes to Kami · Until Jan 2, 2099').waitFor()
    await fits('the list'); await shot('list')
    await list.getByRole('button', { name: 'Remove' }).click(); await list.getByText('This ends at once.').waitFor(); await shot('remove')
    await list.getByRole('button', { name: 'Remove' }).click(); await list.getByText(sentence, { exact: true }).waitFor({ state: 'detached' })
    assert.deepEqual(await rules(), [])
    assert.deepEqual(problems, []); assert.equal(script.failure, undefined)
  } catch (error) {
    await shot('failed').catch(() => {})
    console.error(width, page.url(), problems, script.failure, host.log().slice(-2500))
    throw new Error(width + ' px: ' + error.message, { cause: error })
  } finally { await context.close(); server.closeAllConnections(); server.close(); await host.stop(); model.closeAllConnections(); model.close() }
}

(async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-rules-')), shots = process.argv[2]
  let browser
  try {
    const program = process.env.KAMI_SIM_HOST || path.join(await fs.realpath(work), 'host')
    if (!process.env.KAMI_SIM_HOST) execFileSync('go', ['build', '-buildvcs=false', '-tags', 'sim', '-o', program, './cmd/host'], { cwd: root, stdio: 'inherit' })
    if (shots) await fs.mkdir(shots, { recursive: true })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const runs = await Promise.allSettled([1280, 390].map(async width => { await journey(browser, program, work, width, shots); console.log('PASS rules at ' + width) }))
    for (const run of runs) if (run.status === 'rejected') throw run.reason
  } finally { await browser?.close(); await fs.rm(work, { recursive: true, force: true }) }
})().catch(error => { console.error(error); process.exitCode = 1 })
