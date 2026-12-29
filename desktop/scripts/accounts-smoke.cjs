// Two accounts signed in at once. Runs in Chrome, or in the desktop app with ACCOUNTS_DESKTOP=1.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')
const { launch } = require('./electron.cjs')
const { startFixture } = require('./controller-fixture.cjs')
const { signIn } = require('./sign-in.cjs')

/** A Controller with a Host for each account, and a cookie or token for each session. */
async function startAccounts(names, webRoot, videos = true) {
  const hosts = Object.fromEntries(await Promise.all(names.map(async name => [name, await startFixture({ webRoot, videos })])))
  const refused = []
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'), chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks), deny = () => { refused.push(req.method + ' ' + req.url); res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"sign_in_required"}') }
    const signedIn = account => req.headers.cookie?.split('; ').includes(`kami_session_${account}=fixture`) || req.headers.authorization === 'Bearer fixture-' + account
    const opening = req.method === 'POST' && ['/v1/session', '/v1/accounts'].includes(url.pathname)
    if (opening) {
      const { userId } = JSON.parse(body)
      if (!hosts[userId]) return deny()
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `kami_session_${userId}=fixture; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict` })
      return res.end(JSON.stringify({ userId, appAccess: 'access-' + userId, ...(req.headers['x-kami-session'] === 'token' && { token: 'fixture-' + userId }) }))
    }
    const page = !url.pathname.startsWith('/v1/'), account = page ? names[0] : req.headers['x-user-id'] ?? url.searchParams.get('account') ?? /^Bearer fixture-(.+)$/.exec(req.headers.authorization)?.[1]
    if (!page && (!hosts[account] || !signedIn(account))) return deny()
    if (url.pathname === '/v1/session' && req.method === 'DELETE') { res.writeHead(204, { 'Set-Cookie': `kami_session_${account}=; Max-Age=0; Path=/; HttpOnly` }); return res.end() }
    if (hosts[account].answer?.(url, res)) return
    if (url.pathname === '/v1/settings/account') {
      if (req.method === 'PUT') hosts[account].kind = JSON.parse(body).kind
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ kind: hosts[account].kind ?? 'personal' }))
    }
    const upstream = http.request(hosts[account].origin + req.url, { method: req.method, headers: { ...req.headers, cookie: 'kami_session=fixture' } }, reply => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res) })
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); upstream.end(body)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { origin: 'http://127.0.0.1:' + server.address().port, hosts, refused, async close() { server.closeAllConnections(); server.close(); await Promise.all(Object.values(hosts).map(host => host.close())) } }
}

async function run() {
  const root = path.resolve(__dirname, '../..'), out = path.join(root, 'test-results/accounts'), desktop = process.env.ACCOUNTS_DESKTOP === '1', mode = desktop ? 'desktop' : 'web'
  await fs.mkdir(out, { recursive: true })
  const kami = await startAccounts(['daily', 'work'], path.join(root, 'frontend/dist')), profile = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-accounts-'))
  const errors = []
  let app, browser, page
  const menu = async page => { await page.locator('#account-menu-toggle').click(); return page.locator('.account-popover') }
  const heading = async (page, name) => { const popover = await menu(page); assert.equal(await popover.locator('strong').innerText(), name); await page.keyboard.press('Escape') }
  const title = (host, text) => { kami.hosts[host].sessions[1].title = text }
  title('daily', 'Garden notes'); title('work', 'Invoice notes')
  try {
    if (desktop) {
      app = await launch({ args: [path.join(root, 'desktop')], env: { ...process.env, KAMI_DESKTOP_USER_DATA: profile, KAMI_DESKTOP_CONTROLLER: kami.origin } })
      page = await app.firstWindow()
      await page.evaluate(() => localStorage.setItem('kami.desktop-language', 'en')); await page.reload()
    } else {
      browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
      page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' })).newPage()
      await page.goto(kami.origin)
    }
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => errors.push(error.message))
    await signIn(page, 'daily')
    await page.getByText('Garden notes').first().waitFor({ state: 'attached' })
    assert.equal(await page.locator('.header-account').count(), 0, 'one account needs no name in the header')

    // A second account, with a way back from the form.
    await (await menu(page)).getByRole('button', { name: 'Add account' }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByText('Garden notes').first().waitFor({ state: 'attached' })
    await (await menu(page)).getByRole('button', { name: 'Add account' }).click()
    await page.getByRole('button', { name: 'Create an account' }).click()
    await page.getByLabel('Business').check()
    await page.getByText('Kami uses what it knows in new group chats').waitFor()
    await page.screenshot({ path: path.join(out, mode + '-add.png') })
    await page.locator('input[name=username]').fill('work'); await page.locator('input[name=password]').fill('fixture-password')
    await page.getByRole('button', { name: 'Create account', exact: true }).click()
    await page.getByText('Invoice notes').first().waitFor({ state: 'attached' })
    assert.equal(await page.getByText('Garden notes').count(), 0)
    assert.equal(kami.hosts.work.kind, 'business'); assert.equal(kami.hosts.daily.kind, undefined)
    assert.equal(await page.locator('.header-account').first().innerText(), 'work')
    await heading(page, 'work')

    // Videos send no header, so the address names the account.
    await page.locator('.video-delivery').first().scrollIntoViewIfNeeded()
    await page.waitForFunction(() => { const video = document.querySelector('video'); return video?.readyState >= 1 && video.currentSrc.includes('account=work') })

    // Something waits in the other account.
    kami.hosts.daily.answer = (url, res) => {
      if (url.pathname !== '/v1/waiting') return false
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ approvals: [{ id: 'a1', chat: kami.hosts.daily.id, state: 'waiting', title: 'Send an email' }], questions: [], signIns: [] })); return true
    }
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.locator('#rail-account-mark.waiting').waitFor()
    await menu(page); await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(out, mode + '-menu.png') })
    await page.locator('.account-other').click()
    await page.getByText('Garden notes').first().waitFor({ state: 'attached' })
    await heading(page, 'daily')

    if (desktop) {
      // A notification opens the chat in the account that it came from.
      const chat = kami.hosts.work.ordinaryId
      await app.evaluate(({ BrowserWindow }, command) => BrowserWindow.getAllWindows()[0].webContents.send('desktop:command', command), { type: 'navigate', path: '/chat/' + chat, account: 'work' })
      await page.waitForURL('**/chat/' + chat)
      await heading(page, 'work')
      await page.locator('#account-menu-toggle').click(); await page.locator('.account-other').click()
      await page.getByText('Garden notes').first().waitFor({ state: 'attached' })
    } else {
      // Two tabs show two accounts, also after a reload.
      const second = await page.context().newPage()
      await second.goto(kami.origin); second.setDefaultTimeout(6000)
      await menu(second); await second.locator('.account-other').click()
      await second.getByText('Invoice notes').first().waitFor({ state: 'attached' })
      await Promise.all([page.reload(), second.reload()])
      await heading(page, 'daily'); await heading(second, 'work')
      assert.equal(await second.title(), 'work · Kami')
      await second.setViewportSize({ width: 390, height: 780 })
      await second.waitForTimeout(400)
      await second.screenshot({ path: path.join(out, 'web-phone.png') })
      assert.ok(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the header fits a phone')
      await second.close()
    }

    // Signing out of one leaves the other.
    assert.deepEqual(kami.refused, [])
    await (await menu(page)).getByRole('button', { name: 'Sign out' }).click()
    await page.getByText('Invoice notes').first().waitFor({ state: 'attached' })
    await heading(page, 'work')
    assert.equal(await page.locator('.header-account').count(), 0)
    await (await menu(page)).getByRole('button', { name: 'Sign out' }).click()
    await page.locator('input[autocomplete=username]').waitFor()
    assert.deepEqual(errors, [])
    console.log(mode + ': two accounts work side by side')
  } catch (error) {
    await page?.screenshot({ path: path.join(out, mode + '-failure.png') }).catch(() => {})
    throw error
  } finally { await app?.close(); await browser?.close(); await kami.close(); await fs.rm(profile, { recursive: true, force: true }) }
}
module.exports = { startAccounts }
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1 })
