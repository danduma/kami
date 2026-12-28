// What Kami did and may do, in the real app at three widths: the sheet from Kami's picture, its name and the
// tasks at work; each kind of entry, its detail and its place in the chat; older entries; and a change of what is allowed.
// The server plays the Host. No account, model or outside service is used.
// Run: node frontend/tests/kamiSheetJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, main, serve } = require('./agentsJourney.cjs')
const root = path.resolve(__dirname, '..'), other = '22222222-2222-4222-8222-222222222222'

/** The Host of the agents' journey, with things that Kami did. */
function kamiHost() {
  const host = fakeHost(), minute = 60_000, now = Date.now(), noon = new Date(); noon.setHours(0, 0, 0, 0)
  const at = back => Math.max(noon.getTime() + 1000 - back / 1000, now - back * minute), old = days => noon.getTime() - days * 86_400_000 + 36_000_000
  const saved = [], grants = { allowAsk: true, allowJobs: true, networkOrigins: ['https://weather.example'], connections: ['mail'], allowConnectionWrites: false }
  let permissions = [
    { kind: 'account', id: 'mail', title: 'Garden mail', reach: 'free', service: 'google', account: 'lin@garden.example', access: 'write', shell: true },
    { kind: 'person', id: 'rule-1', title: 'Robin', reach: 'free', sentence: 'Robin can fully control the seed orders' },
    { kind: 'task', id: 'standing-1', title: 'Morning round', reach: 'free', always: 'robin@garden.example', message: true },
    { kind: 'server', id: 'notes', title: 'notes', reach: 'asks' },
    { kind: 'app', id: 'watering', title: 'Watering', reach: 'reads', grants },
  ], typedYes = false
  const mail = { connection: 'mail', service: 'google', name: 'Garden mail', chat: main, chatTitle: 'Kami' }
  host.add(main, 'user/message', { id: 'ask-1', blocks: [{ id: 'a1', type: 'text', text: 'Remind me of the seeds every morning.' }] })
  host.say('The seeds are in the shed.')
  const answers = host.answer('GET', new URL('http://x/v1/sessions/' + main + '/transcript')).events.filter(event => event.type === 'assistant/message'), said = answers.at(-1)
  const entries = [
    { id: 'approval:mail-1', kind: 'approval', at: at(3), title: 'Send “Seed order” to Robin', text: 'You asked me to order the seeds.', state: 'done', ...mail, detail: 'To: robin@garden.example\nSubject: Seed order\n\nHello Robin,\n\nplease send twelve packets of beans.' },
    { id: 'approval:mail-2', kind: 'approval', at: at(5), title: 'Delete 40 old newsletters', state: 'refused', ...mail, detail: 'Forty messages from news@seeds.example' },
    ...[6, 7, 8, 9, 10, 11].map(back => ({ id: 'change:' + back, kind: 'change', at: at(back), title: back % 2 ? 'Label as “Seeds”' : 'Archive a message', state: 'done', ...mail, detail: 'Message ' + back })),
    { id: 'task:broken', kind: 'task', at: at(20), title: 'Compare prices of garden hoses', text: 'The shop did not answer.', state: 'failed', task: 'broken', job: 'Researcher', chat: other, chatTitle: 'Garden' },
    { id: 'task:app', kind: 'task', at: at(30), title: 'Add a rain sensor to the Watering app', text: 'The app now skips watering when it rained.', state: 'done', task: 'app', job: 'App builder', app: 'watering', chat: main, chatTitle: 'Kami' },
    { id: 'scheduled:1', kind: 'scheduled', at: old(1), title: 'Morning round', text: 'The beans need water today.', state: 'done', chat: main, chatTitle: 'Kami', message: said.data.message.id, seq: said.seq },
    { id: 'site:1', kind: 'site', at: old(1) - 1000, title: 'garden-club.example', state: 'done', chatTitle: 'Old chat' },
    ...Array.from({ length: 60 }, (_, index) => ({ id: 'task:old-' + index, kind: 'task', at: old(2 + index / 10), title: 'Older task ' + index, text: 'Done.', state: 'done', task: 'old-' + index, job: 'Researcher', chat: other, chatTitle: 'Garden' })),
  ].sort((a, b) => b.at - a.at)
  const answer = (method, url, body) => {
    const at = url.pathname
    if (at === '/v1/activity') {
      const before = url.searchParams.get('before'), from = before ? entries.findIndex(entry => entry.at + '~' + entry.id === before) + 1 : 0
      const page = entries.slice(from, from + 30), last = page.at(-1)
      return { entries: page.map(({ detail, ...entry }) => entry), ...(from + 30 < entries.length && { next: last.at + '~' + last.id }) }
    }
    if (at.startsWith('/v1/activity/')) return entries.find(entry => entry.id === decodeURIComponent(at.slice(13))) ?? [404, { error: 'not_found' }]
    if (at === '/v1/permissions') return { permissions, typedYes }
    if (at === '/v1/approvals/settings') { typedYes = body.typedYes; return { typedYes } }
    if (at === '/v1/connectors/mail') { saved.push(body); permissions = permissions.map(row => row.id === 'mail' ? { ...row, access: body.access, reach: body.access === 'write' ? 'free' : 'asks' } : row); return {} }
    if (at === '/v1/approvals/standing/standing-1') { permissions = permissions.filter(row => row.id !== 'standing-1'); return [204] }
    if (at === '/v1/channels/rules/rule-1') { permissions = permissions.filter(row => row.id !== 'rule-1'); return [204] }
    if (at === '/v1/apps/watering/grants') { permissions = permissions.map(row => row.id === 'watering' ? { ...row, grants: body } : row); return body }
    if (at === '/v1/settings/proactive') return { enabled: true, phase: 'waiting', nextRunAt: Date.now() + 90 * 60_000 }
    if (at === '/v1/board') return { goals: [], ideas: [], feed: [], media: [], feedBrief: '', personality: '', checkIns: 'normal', running: false }
    if (at === '/v1/memory') return { notes: [{ path: 'garden.md', title: 'Garden', description: '', revision: '1', changedAt: old(1) }] }
    if (at === '/v1/host/schedules') return { tasks: [{ status: 'active', sessionId: main, record: { id: 's1', title: 'Morning round', prompt: '', kind: 'daily', scheduledAt: new Date(old(-1)).toISOString() } }] }
    return host.answer(method, url, body)
  }
  return { ...host, answer, saved, entries, typed: () => typedYes }
}

async function run(browser, port, host, width, shots) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 900 }, colorScheme: 'light' }), page = await context.newPage(), problems = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => problems.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text() + ' ' + message.location().url) })
  await page.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'x' })))
  const button = (name, where = page) => where.getByRole('button', { name, exact: typeof name === 'string' })
  const shot = async name => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, width + '-' + name + '.png') }) } }
  const sheet = page.locator('dialog.kami-sheet'), gone = () => sheet.waitFor({ state: 'detached' })
  const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('.kami-body, .kami-body *')].some(item => getComputedStyle(item).overflowX !== 'visible' && !item.matches('pre, .kami-words *') && item.scrollWidth > item.clientWidth + 1)), false, what + ' is wider than the screen')
  const open = async () => {
    if (width > 760) await page.locator('.rail-brand').click()
    else { await button('Account actions').click(); await button('Kami: what it did and may do').last().click() }
    await sheet.getByRole('heading', { name: 'Done' }).waitFor()
  }
  try {
    await page.goto(`http://127.0.0.1:${port}/`)
    await page.getByText('The seeds are in the shed.').waitFor()
    await open()
    await sheet.getByText('Send “Seed order” to Robin').waitFor()
    await sheet.getByText(/^Next check at/).waitFor()
    await sheet.getByText('6 changes in Garden mail').waitFor(); await sheet.getByText('You refused this').waitFor()
    await sheet.getByText('Never asks in one account').waitFor()
    await fits('the sheet'); await shot('sheet')
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await shot('sheet-dark'); await page.evaluate(() => { delete document.documentElement.dataset.theme })

    // A request shows what it was, and leads to its chat.
    await button(/Seed order/, sheet).click(); await sheet.getByText('please send twelve packets of beans.').waitFor()
    await button(/6 changes/, sheet).click(); await button(/Archive a message/, sheet.locator('.kami-inner')).first().click(); await sheet.getByText('Message 6', { exact: true }).waitFor()
    await fits('an open row'); await shot('detail')
    await button('Open chat', sheet).first().click(); await gone()

    // The whole list: other days, older pages, and an entry that comes meanwhile does not move what is read.
    await open(); await button('Show everything', sheet).click()
    await sheet.getByRole('heading', { name: 'Yesterday' }).waitFor(); await sheet.getByText('Filled something in on this site').waitFor()
    await shot('done')
    for (let left = 60; !await sheet.getByText('Older task 59').count(); left--) { assert.ok(left, 'the last page'); await sheet.locator('.kami-body').evaluate(body => body.scrollTo(0, body.scrollHeight)); await page.waitForTimeout(50) }
    const reading = sheet.getByText('Older task 40', { exact: true }); await reading.scrollIntoViewIfNeeded()
    const before = (await reading.boundingBox()).y
    host.entries.unshift({ id: 'task:new', kind: 'task', at: Date.now(), title: 'Water the beans', text: 'Done.', state: 'done', task: 'new', job: 'Researcher', chat: main, chatTitle: 'Kami' })
    host.tell('activity.changed', {})
    await sheet.getByText('Water the beans').waitFor({ state: 'attached' })
    assert.ok(Math.abs((await reading.boundingBox()).y - before) < 2, 'the list moved')
    // Escape goes back a page, and then closes.
    await page.keyboard.press('Escape'); await sheet.getByRole('heading', { name: 'Coming up' }).waitFor()
    await page.keyboard.press('Escape'); await gone()
    if (width > 760) assert.equal(await page.evaluate(() => document.activeElement.className), 'rail-brand')

    // A scheduled answer leads to its message.
    await open(); await button('Show everything', sheet).click(); await sheet.getByRole('button', { name: /The beans need water today/ }).click(); await gone()
    await page.waitForFunction(() => document.activeElement?.textContent.includes('The seeds are in the shed.'))

    // What Kami may do.
    await open(); await button(/What Kami may do/, sheet).click()
    const access = sheet.getByRole('radiogroup', { name: 'Access to Garden mail' })
    await access.waitFor(); await fits('the permissions'); await shot('permissions')
    await access.getByRole('radio', { name: 'Ask before' }).click()
    await access.getByRole('radio', { name: 'Ask before', checked: true }).waitFor(); assert.deepEqual(host.saved, [{ access: 'ask' }])
    await sheet.getByText('May send messages to robin@garden.example').waitFor(); await button('End: Morning round', sheet).click(); await sheet.getByText('May send messages to').waitFor({ state: 'detached' })
    await button('End: Robin', sheet).click(); await button('End', sheet).click(); await sheet.getByText('Robin can fully control').waitFor({ state: 'detached' })
    await sheet.getByRole('switch', { name: 'Watering: May run by itself' }).click({ force: true })
    await sheet.getByRole('switch', { name: 'Typing yes is enough' }).click({ force: true })
    for (let left = 60; !host.typed(); left--) { assert.ok(left); await page.waitForTimeout(50) }
    await button('Back', sheet).click(); await sheet.getByText('Asks before what can’t be undone').waitFor()
    await button(/^Personality/, sheet).click(); await gone(); await page.waitForURL(/settings\/personality/)

    // The tasks at work are in the same sheet.
    host.accounts.push({ account: { id: 'codex-1', cli: 'codex', name: 'Codex', enabled: true, source: 'signed-in', createdAt: new Date().toISOString() }, signedIn: true, quota: { known: false, blocked: false }, models: [] })
    host.start('Researcher', 'Find a rain barrel', 'webSearch: rain barrel')
    await button('Working now: 1').click(); await sheet.getByText('Working on one thing').waitFor(); await sheet.getByText('Find a rain barrel').waitFor()
    await shot('now')
    await button('Close', sheet).click(); await gone()
    if (width > 1000) { await page.goto(`http://127.0.0.1:${port}/`); await page.locator('.workspace-title').click(); await sheet.waitFor() }
    assert.deepEqual(problems, [])
  } catch (error) {
    if (shots) await page.screenshot({ path: path.join(shots, width + '-failed.png') })
    if (problems.length) console.error(problems)
    throw error
  } finally { await context.close() }
}

async function journey() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-sheet-journey-')), shots = process.argv[2], servers = []
  let browser
  try {
    const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(root, 'node_modules')), 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root, build: { outDir: path.join(work, 'dist'), emptyOutDir: true, minify: false } })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    await Promise.all([1440, 768, 390].map(async width => {
      const host = kamiHost(), server = serve(host, path.join(work, 'dist'))
      servers.push(server)
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      await run(browser, server.address().port, host, width, shots); console.log('the sheet passed at ' + width)
    }))
  } finally {
    await browser?.close(); servers.forEach(server => { server.closeAllConnections(); server.close() }); await fs.rm(work, { recursive: true, force: true })
  }
}
// The phone's test plays with the same Host.
if (require.main === module) journey().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { kamiHost }
