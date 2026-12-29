// The owner wants Kami to be different, in the real app at two widths: the wish, how far it is in the chat that it came
// from, the two cards, the bar with Keep, the restart, and the page with the changes and versions.
// The server plays the Host. No account, model or outside service is used.
// Run: node frontend/tests/selfJourney.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, main, serve } = require('./agentsJourney.cjs')
const root = path.resolve(__dirname, '..'), work = '22222222-2222-4222-8222-222222222222'

function selfHost() {
  const host = fakeHost(), calls = [], now = new Date().toISOString()
  let self = { available: true, changes: [], recovery: { running: 'factory', kept: 'factory', release: 'one', versions: [{ id: 'factory', title: 'Kami 1.0', release: 'one' }], code: 'K7QM-2XPD-9RTW' } }, away = false
  const set = more => { self = { ...self, ...more }; host.tell('self.changed', {}) }
  const change = more => set({ changes: self.changes.map(one => one.id === 'one' ? { ...one, ...more } : one) })
  host.add(main, 'user/message', { id: 'ask-1', blocks: [{ id: 'a1', type: 'text', text: 'Show me the walk on a map.' }] })
  host.say('Here is the walk.')
  const answer = (method, url, body) => {
    const at = url.pathname
    if (at === '/v1/self') return away ? [502, { error: 'host_away' }] : self
    if (at.startsWith('/v1/self') || at === '/v1/settings/plugins/resume') calls.push([at, body])
    if (at === '/v1/self/ask') {
      const asked = { id: 'one', title: '', request: body.request, asked: body.chat, state: 'looking', created: now, updated: now }
      set({ chat: work, changes: [asked] }); return asked
    }
    const edit = /^\/v1\/self\/changes\/one\/(\w+)$/.exec(at)?.[1]
    if (edit === 'hide') { change({ seen: true }); return self.changes[0] }
    if (edit === 'off') { change({ on: false }); return self.changes[0] }
    if (at === '/v1/self/keep') { set({ recovery: { ...self.recovery, waiting: undefined, kept: body.version } }); return {} }
    if (at === '/v1/self/back') { set({ recovery: { ...self.recovery, running: 'factory', waiting: undefined } }); return {} }
    if (at === '/v1/self/choose') { set({ recovery: { ...self.recovery, running: body.version, waiting: undefined } }); return {} }
    if (at === '/v1/self/look') { set({ recovery: { ...self.recovery, looked: now, newer: { id: 'release-2' } } }); return self }
    if (at === '/v1/self/update') { set({ changes: [{ id: 'two', title: 'Update to Kami 1.1', state: 'checking', sets: { update: true }, created: now, updated: now }, ...self.changes] }); return self.changes[0] }
    if (at === '/v1/settings/plugins/resume') { set({ resting: false }); return {} }
    return host.answer(method, url, body)
  }
  const card = more => host.hold({ chat: work, change: self.changes[0], ...more })
  const shows = [{ app: 'web', where: 'Any chat with a map: the map is as wide as the card.' }, { app: 'phone', where: 'Any chat with a map: a tap opens it over the whole screen.' }]
  /** What happens to the change, one after the other. */
  const steps = {
    found() {
      change({ title: 'A map that fills the card', state: 'waiting', apps: ['web', 'phone'] })
      card({ kind: 'kami.write', title: 'A map that fills the card', detail: 'What is wrong: the map is a fixed 160 pixels high.\n\nWhat I would change: it gets as high as the card allows, and a tap opens it over the whole page.' })
    },
    made() {
      change({ state: 'ready', version: 'v1', said: 'The map now fills the card. A tap opens it over the whole page.', parts: ['approvals'], shared: true, shows, files: ['frontend/src/a.tsx', 'mobile/src/a.tsx'], failures: [{ check: 'go', tests: ['TestMapHeight'] }], findings: 'The map is loaded again each time the card is drawn.' })
      card({ kind: 'kami.install', title: 'Install: A map that fills the card' })
    },
    restarting() { change({ state: 'installing' }); set({ recovery: { ...self.recovery, phase: 'switching' } }) },
    gone() { away = true; host.tell('self.changed', {}) },
    trying() {
      away = false; change({ state: 'installed', on: true })
      set({ resting: true, recovery: { running: 'v1', kept: 'factory', release: 'one', published: true, versions: [{ id: 'factory', title: 'Kami 1.0', release: 'one', made: '2026-11-02T10:00:00Z' }, { id: 'v1', title: 'A map that fills the card' }], code: 'K7QM-2XPD-9RTW', waiting: { before: 'factory', until: new Date(Date.now() + 600_000).toISOString() } } })
    },
    /** It shows only in the other apps, or in none. */
    webOnly() { change({ shows: shows.slice(0, 1) }) }, phoneOnly() { change({ shows: shows.slice(1) }) }, nowhere() { change({ shows: [] }) }, both() { change({ shows }) },
    without() { set({ available: false, recovery: undefined, changes: [] }) },
  }
  return { ...host, answer, calls, steps, running: () => self.recovery?.running }
}

async function run(browser, port, host, width, shots) {
  const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 900 }, colorScheme: 'light' }), page = await context.newPage(), problems = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => problems.push(String(error)))
  page.on('console', message => { if (message.type() === 'error' && !/502/.test(message.text())) problems.push(message.text() + ' ' + message.location().url) })
  await page.addInitScript(() => localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'x' })))
  const button = (name, where = page) => where.getByRole('button', { name, exact: typeof name === 'string' })
  const shot = async name => {
    if (!shots) return
    await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, width + '-' + name + '.png') })
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, width + '-' + name + '-dark.png') }); await page.evaluate(() => { delete document.documentElement.dataset.theme })
  }
  const fits = async what => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, what + ' is wider than the page')
  const line = page.locator('.asked-line'), bar = page.locator('.keep-bar'), url = 'http://127.0.0.1:' + port
  try {
    // The wish. The chat that it comes from gets no message.
    await page.goto(url + '/chat/' + main); await page.getByText('Here is the walk.').waitFor()
    await button(width > 900 ? 'More' : 'Chat options').click(); await shot('menu'); await button('Improve Kami').click()
    const sheet = page.getByRole('dialog', { name: 'Improve Kami' })
    assert.equal(await button('Send', sheet).isDisabled(), true)
    await sheet.getByLabel('What should be different?').fill('The map is too small to read'); await fits('the sheet'); await shot('sheet')
    await button('Send', sheet).click(); await sheet.waitFor({ state: 'detached' })
    await line.getByText('Looking into it').waitFor(); await fits('the line'); await shot('line')
    assert.deepEqual(host.calls.shift(), ['/v1/self/ask', { request: 'The map is too small to read', chat: main }])
    assert.equal(await page.locator('.transcript, main').first().getByText('The map is too small to read').count() - await line.getByText('The map is too small to read').count(), 0)

    // The card about the change waits in the chat Improve Kami, and in the line of any other chat.
    host.steps.found(); await line.getByText('Waiting for you').waitFor()
    await button('Open', line).click(); await page.waitForURL(url + '/chat/' + work)
    await button('Make this change').waitFor(); await page.getByText('Nothing changes in your Kami until you install it.').waitFor(); await page.getByText('Where you see it').waitFor(); assert.equal(await page.getByText('Looks different there.').count(), 2); await fits('the first card'); await shot('make')
    await button('Make this change').click(); await button('Make this change').waitFor({ state: 'detached' })

    // The second card says what the owner should know.
    host.steps.made()
    await button('Install').waitFor(); await page.getByText('This check fails: go · TestMapHeight').waitFor(); await page.getByText('It touches parts that protect you: approvals.').waitFor(); await page.getByText('Any chat with a map: a tap opens it over the whole screen.').waitFor(); await fits('the second card'); await shot('install')
    await button('Install').click()

    // Kami restarts, and then has to be kept. The page is from before, so it loads itself again.
    const loaded = page.waitForEvent('load')
    host.steps.restarting(); await bar.getByText('Kami is restarting…').waitFor(); host.steps.gone(); host.steps.trying()
    await bar.getByText(/goes back in \d+\smin/).waitFor(); await loaded; await bar.getByText('Look here: Any chat with a map: the map is as wide as the card.').waitFor(); await fits('the bar'); await shot('keep')
    // A change that shows in another app says so here, or the owner would look for it in vain.
    host.steps.phoneOnly(); await bar.getByText(/^A map that fills the card Nothing looks different in the app you are using now. You see it in: Phone app – Any chat/).waitFor(); await fits('the bar for the other app'); await shot('keep-elsewhere')
    host.steps.nowhere(); await bar.getByText(/Nothing looks different. It changes how Kami works/).waitFor(); host.steps.both()
    const place = await bar.boundingBox(); assert.ok(place.x >= 0 && place.x + place.width <= width && place.y >= 0 && place.y + place.height <= 900)

    // The page has it all, also while the bar is there.
    await page.goto(url + '/settings/changes'); await page.getByRole('heading', { name: 'Your changes' }).waitFor()
    await bar.waitFor(); await button('Keep', bar).click(); await bar.waitFor({ state: 'detached' })
    assert.deepEqual(host.calls.pop(), ['/v1/self/keep', { version: 'v1' }])
    const section = page.locator('.your-changes')
    await button('Turn on again', section).click(); await section.getByText(/are paused/).waitFor({ state: 'detached' })
    await section.getByText('What was changed').click(); await fits('the page'); await shot('page')
    await button('Show', section).click(); await section.getByText('K7QM-2XPD-9RTW').waitFor()
    await section.getByRole('switch', { name: 'On: A map that fills the card' }).click({ force: true })
    await section.getByRole('switch', { name: 'On: A map that fills the card', checked: false }).waitFor()
    // A newer release is looked for and prepared, and nothing else can begin meanwhile.
    await button('Look for a newer version', section).click(); await section.getByText('There is a newer Kami.').waitFor(); await section.getByText('There is a newer Kami.').scrollIntoViewIfNeeded()
    await section.getByText('Versions you can go to').click(); await fits('the versions'); await shot('versions')
    await button('Update', section).click(); await section.getByText('Update to Kami 1.1').waitFor(); await button('Update', section).waitFor({ state: 'detached' })
    await button('Go back: Kami 1.0', section).click(); await section.getByText(/^Go to this version/).waitFor(); await fits('the question'); await button('Go back', section).click()
    await section.locator('.change-versions').getByText('Kami 1.0').waitFor(); assert.deepEqual(host.calls.at(-1), ['/v1/self/choose', { version: 'factory' }])

    // The chat that asked says how it ended, until the owner has read it.
    await page.goto(url + '/chat/' + main); await line.getByText('Installed').waitFor(); await button('Hide', line).click(); await line.waitFor({ state: 'detached' })

    // Without the service the page says how to get it.
    host.steps.without(); await page.goto(url + '/settings/changes'); await section.getByText(/no recovery service/).waitFor(); await fits('the page without'); await shot('without')
    assert.deepEqual(problems, [])
  } catch (error) {
    if (shots) await page.screenshot({ path: path.join(shots, width + '-failed.png') })
    if (problems.length) console.error(problems)
    throw error
  } finally { await context.close() }
}

async function journey() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-self-journey-')), shots = process.argv[2], servers = []
  let browser
  try {
    const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(root, 'node_modules')), 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root, build: { outDir: path.join(folder, 'dist'), emptyOutDir: true, minify: false } })
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    await Promise.all([1280, 390].map(async width => {
      const host = selfHost(), server = serve(host, path.join(folder, 'dist'))
      servers.push(server)
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
      await run(browser, server.address().port, host, width, shots); console.log('changing Kami passed at ' + width)
    }))
  } finally {
    await browser?.close(); servers.forEach(server => { server.closeAllConnections(); server.close() }); await fs.rm(folder, { recursive: true, force: true })
  }
}
if (require.main === module) journey().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { selfHost }
