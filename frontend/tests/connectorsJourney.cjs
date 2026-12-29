// The page Connectors with the real account plugins and pretend answers of the Host: search, install, set up, uninstall.
// SHOTS=folder also takes pictures, wide and narrow, light and dark.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), src = root + '/frontend/src'

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-connectors-'))
  let browser, server
  const errors = [], installed = new Set(), connections = [], sent = []
  let account = 'mia'
  const bot = { id: 'b', service: 'telegram', name: 'Kami', persona: '', enabled: true, guests: false, pairCode: '123', status: 'connected', username: 'mia_bot' }
  const folders = (await fs.readdir(root + '/extensions/accounts', { withFileTypes: true })).filter(entry => entry.isDirectory())
  const plugins = await Promise.all(folders.map(async folder => JSON.parse(await fs.readFile(`${root}/extensions/accounts/${folder.name}/connector.json`, 'utf8'))))
  // One that Kami made for its owner: the project that its tool begins with.
  const own = JSON.parse((await fs.readFile(root + '/internal/accountplugins/template/connector.json', 'utf8')).replaceAll('plugin-id', 'ledger').replaceAll('Plugin name', 'Ledger'))
  const services = () => [
    { id: 'google', name: 'Google', category: 'Work', about: 'Gmail, Calendar, Drive, Docs, Sheets and Slides', methods: ['app'] },
    { id: 'dropbox', name: 'Dropbox', category: 'Files', about: 'Files and folders', methods: ['app'], fields: [{ id: 'clientId', label: 'App key' }], steps: ['Create an app with scoped access.', 'Add the redirect address below.'], redirect: 'http://localhost:47215/callback', help: 'https://www.dropbox.com/developers/apps' },
    { id: 'notion', name: 'Notion', category: 'Work', about: 'Pages and databases', methods: ['signin'] },
    ...plugins.map(({ id, name, category, about, fields, steps, help, sources, version, publisher, oauth }) => ({ id, name, category, about, fields, steps, help, sources, methods: [oauth ? 'app' : 'token'], posts: true, plugin: { version, publisher }, installed: installed.has(id) })),
    { ...own, methods: ['token'], installed: true, plugin: { version: '1.0.0', publisher: 'You', own: true, trust: ['Gets your sign-in: the server that you enter', 'Asks you for the secret: API key', 'Can be undone, so it goes ahead without a question: Add a label'] } },
  ]
  // The programs beside Kami, as the list in the Host has them. What is asked of one is done at once.
  const programs = await Promise.all(['listmonk', 'twenty', 'invoice-ninja'].map(async id => ({ ...JSON.parse(await fs.readFile(`${root}/internal/programs/catalog/${id}.json`, 'utf8')), service: id, copies: [] })))
  for (const one of programs) one.memory = one.parts.reduce((sum, part) => sum + part.memory, 0)
  Object.assign(programs[1], { tight: 'memory' }); Object.assign(programs[2], { needsEmail: true })
  const asked = []
  const program = (one, action, body) => {
    asked.push([one.id, action, body])
    if (action === 'install') Object.assign(one, { state: 'running', runs: one.version, address: 'http://localhost:8090', local: true, linked: one.id === 'listmonk', account: one.id === 'listmonk' ? 'kami' : undefined, copies: [{ name: '20261230-030000.tar.gz', at: '2026-12-30T03:00:00Z', size: 6900000 }] })
    if (action === 'address') Object.assign(one, { address: body.address, own: true, local: false })
    if (action === 'stop') one.state = 'stopped'
    if (action === 'remove') { delete one.state; delete one.address; delete one.runs }
  }
  try {
    await fs.writeFile(work + '/index.html', '<html><head><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(work + '/entry.tsx', `import React from 'react'; import {createRoot} from 'react-dom/client'; import {LocaleProvider} from '${src}/locale.tsx'; import {ExtensionDialogs} from '${src}/extensions/Dialogs.tsx';
import {TranscriptCache} from '${src}/chat/transcriptCache.ts'; import {Connections} from '${src}/settings/Connections.tsx'; import {Channels} from '${src}/settings/Channels.tsx'; import '${src}/styles/app.css';
const cache = new TranscriptCache();
createRoot(document.getElementById('root')).render(<LocaleProvider><ExtensionDialogs><main style={{padding: 20, maxWidth: 860, margin: 'auto'}}>{location.search ? <Channels userId="qa"/> : <Connections userId="qa" cache={cache}/>}</main></ExtensionDialogs></LocaleProvider>);`)
    const modules = await fs.realpath(root + '/frontend/node_modules')
    const { build } = await import(pathToFileURL(modules + '/vite/dist/node/index.js'))
    await build({ configFile: false, logLevel: 'error', root: work, resolve: { alias: { 'react-dom': modules + '/react-dom', react: modules + '/react' } }, build: { outDir: work + '/dist', minify: false } })
    server = http.createServer(async (req, res) => {
      try {
        const at = new URL(req.url, 'http://localhost').pathname
        if (!at.startsWith('/v1/')) {
          const file = at === '/' ? '/index.html' : at
          res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'application/octet-stream' }).end(await fs.readFile(work + '/dist' + file)); return
        }
        let raw = ''; for await (const chunk of req) raw += chunk
        const body = raw ? JSON.parse(raw) : undefined, plugin = at.match(/^\/v1\/connectors\/plugins\/(\w+)$/)?.[1]
        let value = {}
        const published = at.match(/^\/v1\/connectors\/plugins\/ledger\/publication(\/file)?$/)
        if (published?.[1]) { res.writeHead(200, { 'Content-Type': 'application/zip' }).end('zip'); return }
        if (published && req.method === 'POST') { sent.push(body); value = { url: 'https://github.com/kamiagent/kami-plugins/pull/3' } }
        else if (published) {
          const publisher = new URL(req.url, 'http://localhost').searchParams.get('publisher')
          value = { id: 'ledger', name: 'Ledger', about: own.about, version: '1.0.0', publisher, digest: 'd1', account, page: 'https://github.com/kamiagent/kami-plugins/issues/new',
            files: [{ name: 'LICENSE', size: 20, text: 'Copyright ' + publisher }, { name: 'connector.json', size: 900, text: JSON.stringify(own, null, 2) }, { name: 'main.mjs', size: 90, text: 'export {}' }],
            findings: [{ file: 'main.mjs', line: 12, kind: 'key', text: 'tk-9…' }, { file: 'examples.json', line: 4, kind: 'email', text: 'mia@garden.net' }] }
        } else if (at.startsWith('/v1/connectors/programs/')) {
          const [id, action] = at.split('/').slice(4), one = programs.find(one => one.id === id)
          if (action === 'account') value = { password: 'pw-of-' + id }; else program(one, action, body)
        } else if (at === '/v1/connectors/programs') value = { programs, room: { free: 48e9, reserve: 5e9, memory: 8.2e9, freeMemory: 3.1e9 } }
        else if (plugin) {
          if (req.method === 'PUT') installed.add(plugin)
          else { assert.equal(req.method, 'DELETE'); installed.delete(plugin); connections.splice(0, connections.length, ...connections.filter(item => item.service !== plugin)) }
        } else if (at === '/v1/connectors' && req.method === 'POST') {
          assert.equal(body.service, 'bluesky'); assert.equal(body.access, 'ask'); assert.equal(body.values.handle, 'mia.example.com')
          value = { id: 'bluesky', service: 'bluesky', method: 'token', name: 'Bluesky', account: '@mia.example.com', access: body.access, index: body.index ?? [], shell: false, status: 'connected' }
          connections.push(value)
        } else if (at === '/v1/connectors') value = { services: services(), redirect: 'http://localhost:47215/callback', connections }
        else if (at === '/v1/channels') value = { services: [{ id: 'telegram', name: 'Telegram', tokens: [{ id: 'token', label: 'Bot token', placeholder: '' }], steps: ['Write /newbot to @BotFather in Telegram and copy the token it gives you.'], help: 'https://t.me/BotFather' }], connections: [bot], channels: [] }
        else if (at === '/v1/settings/plugins') value = { settings: { packages: {} }, status: { packages: [], instances: [] }, catalog: [] }
        else if (at === '/v1/host/extensions/authorization') value = []
        else throw Error('Unexpected endpoint: ' + req.method + ' ' + at)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
      } catch (error) { errors.push(String(error)); res.writeHead(500).end('{}') }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1000, height: 1100 } })
    page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(String(error)))
    const shot = name => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/connectors-${name}.png` })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    const offers = page.getByRole('list', { name: 'Add a connector' }), mine = page.getByRole('list', { name: 'Your connectors' })
    await offers.getByRole('button', { name: 'Install Bluesky' }).waitFor()
    await shot('all')
    const search = page.getByRole('searchbox', { name: 'Search connectors' })
    await search.fill('twitter'); await offers.getByRole('button', { name: 'Install X', exact: true }).waitFor()
    assert.equal(await offers.getByRole('listitem').count(), 1)
    await search.fill('social')
    assert.equal(await offers.getByRole('button', { name: /^Install / }).count(), plugins.filter(plugin => plugin.category === 'Social').length)
    await search.fill('ledger'); await offers.getByText('Your own plugin').waitFor(); await offers.getByRole('button', { name: 'Set up Ledger' }).click()
    await offers.getByText('What this plugin does with your account').click(); await offers.getByText('Can be undone, so it goes ahead without a question').waitFor()
    assert.match(await offers.getByLabel('What Kami may do').innerText(), /ask/i); await shot('own')
    await offers.getByRole('button', { name: 'Set up Ledger' }).click()
    const publish = async () => { await offers.getByRole('button', { name: 'More options: Ledger' }).click(); await page.getByRole('menuitem', { name: 'Publish…' }).click() }
    await publish()
    const panel = page.getByRole('dialog', { name: 'Ledger' }), press = panel.getByRole('button', { name: 'Publish', exact: true })
    await panel.getByLabel('Name to publish under').fill('Mia Berg'); assert(await press.isDisabled())
    await panel.getByText('LICENSE').click(); await panel.getByText('Copyright Mia Berg').waitFor(); await shot('publish')
    await panel.getByLabel('I have looked at them').check()
    await page.setViewportSize({ width: 390, height: 780 }); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await page.waitForTimeout(250); await shot('publish-narrow-dark')
    await page.setViewportSize({ width: 1000, height: 1100 }); await page.evaluate(() => { delete document.documentElement.dataset.theme })
    await press.click(); await page.getByRole('link', { name: 'Open on GitHub' }).waitFor(); await shot('published')
    assert.deepEqual(sent, [{ publisher: 'Mia Berg', digest: 'd1' }])
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    account = undefined; await publish()
    await panel.getByLabel('Name to publish under').fill('Mia Berg'); await panel.getByLabel('I have looked at them').check()
    const saved = page.waitForEvent('download'); await panel.getByRole('button', { name: 'Get the file' }).click(); assert.equal((await saved).suggestedFilename(), 'ledger-1.0.0.zip')
    await panel.getByRole('link', { name: 'Open the request page' }).waitFor(); assert.equal(await press.count(), 0)
    await panel.getByRole('button', { name: 'Close' }).click(); await search.fill('')
    await offers.getByRole('button', { name: 'Install Bluesky' }).click()
    await offers.getByLabel('Handle').fill('mia.example.com'); await offers.getByLabel('App password', { exact: true }).fill('abcd-efgh')
    await shot('setup')
    await offers.getByRole('button', { name: 'Connect', exact: true }).click()
    await mine.getByRole('button', { name: 'Edit Bluesky' }).waitFor()
    await mine.getByText('@mia.example.com', { exact: false }).waitFor()
    await shot('connected')
    await page.setViewportSize({ width: 390, height: 900 }); await shot('narrow')
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await shot('narrow-dark')
    await mine.getByRole('button', { name: 'More options: Bluesky' }).click()
    await page.getByRole('menuitem', { name: 'Uninstall' }).click()
    await shot('uninstall')
    await page.getByRole('dialog').getByRole('button').last().click()
    await offers.getByRole('button', { name: 'Install Bluesky' }).waitFor()
    assert.equal(connections.length, 0)
    // A program beside Kami: installed, opened, given an address of its own, put back, removed.
    const beside = page.getByRole('list', { name: 'Programs beside Kami' })
    await page.evaluate(() => { delete document.documentElement.dataset.theme }); await page.setViewportSize({ width: 1000, height: 1100 })
    await beside.getByRole('button', { name: 'Install: Invoice Ninja' }).click(); assert(await beside.getByLabel('Mail address for its first account').isVisible())
    await beside.getByRole('button', { name: 'Install: Twenty' }).click(); await beside.getByText('Too little memory', { exact: false }).waitFor(); await beside.scrollIntoViewIfNeeded(); await shot('program-offer')
    await beside.getByRole('button', { name: 'Install: listmonk' }).click(); await beside.getByRole('button', { name: 'Install', exact: true }).click()
    await beside.getByRole('link', { name: 'Open' }).waitFor(); await beside.getByRole('button', { name: 'Show the password' }).click(); await beside.getByText('pw-of-listmonk').waitFor()
    await beside.getByLabel('Its own address').fill('https://mail.example.com'); await beside.getByRole('button', { name: 'Save', exact: true }).click(); await beside.locator('a[href="https://mail.example.com"]').waitFor()
    await beside.scrollIntoViewIfNeeded(); await shot('program'); await page.setViewportSize({ width: 390, height: 900 }); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await beside.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await shot('program-narrow-dark')
    await beside.getByRole('button', { name: /^Put back:/ }).click(); await beside.getByRole('button', { name: 'Put back', exact: true }).click()
    await beside.getByRole('button', { name: 'Remove', exact: true }).click(); await shot('program-remove'); await beside.getByRole('button', { name: 'Keep a copy of its data' }).click()
    await beside.getByRole('button', { name: 'Install: listmonk' }).waitFor()
    assert.deepEqual(asked.map(([id, action]) => id + ' ' + action), ['listmonk install', 'listmonk address', 'listmonk restore', 'listmonk remove'])
    // The sign-in with the owner's own app has not worked yet: its steps stay until it has.
    const dropbox = { id: 'dropbox', service: 'dropbox', method: 'app', name: 'Dropbox', access: 'read', index: [], shell: false, status: 'signin', values: { clientId: 'k' } }
    connections.push(dropbox); await page.reload()
    await mine.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
    await mine.getByText('Add the redirect address below.').waitFor(); await mine.getByText('http://localhost:47215/callback').waitFor()
    await page.evaluate(() => { delete document.documentElement.dataset.theme }); await page.setViewportSize({ width: 1000, height: 900 }); await shot('unfinished')
    Object.assign(dropbox, { status: 'connected', account: 'mia@example.com' })
    await mine.getByText('mia@example.com', { exact: false }).waitFor()
    assert.equal(await mine.getByText('Add the redirect address below.').count(), 0)
    await mine.getByRole('button', { name: 'Edit Dropbox' }).click(); await mine.getByText('Connection setup').click()
    await mine.getByText('http://localhost:47215/callback').waitFor()
    // So do those of a bot, first until it knows its owner and then behind a tap.
    await page.goto(page.url() + '?bots')
    const step = page.getByText('Write /newbot to @BotFather', { exact: false })
    await page.getByText('/start 123').waitFor(); await step.waitFor(); await shot('bot-unfinished')
    Object.assign(bot, { ownerId: '7', ownerName: 'Mia', pairCode: undefined }); await page.reload()
    await page.getByRole('button', { name: 'Edit Telegram mia_bot' }).click(); await page.getByText('Connection setup').waitFor(); assert.equal(await step.isVisible(), false)
    await page.getByText('Connection setup').click(); await step.waitFor()
    assert.equal(installed.size, 0); assert.deepEqual(errors, [])
    console.log('Connectors journey passed: search, install, set up, publish, connect, uninstall and a program beside Kami')
  } catch (error) { if (errors.length) console.error(errors); throw error } finally {
    await browser?.close()
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
