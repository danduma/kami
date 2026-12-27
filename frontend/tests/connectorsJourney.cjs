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
  const errors = [], installed = new Set(), connections = []
  const folders = (await fs.readdir(root + '/extensions/accounts', { withFileTypes: true })).filter(entry => entry.isDirectory())
  const plugins = await Promise.all(folders.map(async folder => JSON.parse(await fs.readFile(`${root}/extensions/accounts/${folder.name}/connector.json`, 'utf8'))))
  // One that Kami made for its owner: the project that its tool begins with.
  const own = JSON.parse((await fs.readFile(root + '/internal/accountplugins/template/connector.json', 'utf8')).replaceAll('plugin-id', 'ledger').replaceAll('Plugin name', 'Ledger'))
  const services = () => [
    { id: 'google', name: 'Google', category: 'Work', about: 'Gmail, Calendar, Drive, Docs, Sheets and Slides', methods: ['app'] },
    { id: 'notion', name: 'Notion', category: 'Work', about: 'Pages and databases', methods: ['signin'] },
    ...plugins.map(({ id, name, category, about, fields, steps, help, sources, version, publisher, oauth }) => ({ id, name, category, about, fields, steps, help, sources, methods: [oauth ? 'app' : 'token'], posts: true, plugin: { version, publisher }, installed: installed.has(id) })),
    { ...own, methods: ['token'], installed: true, plugin: { version: '1.0.0', publisher: 'You', own: true, trust: ['Gets your sign-in: the server that you enter', 'Asks you for the secret: API key', 'Can be undone, so it goes ahead without a question: Add a label'] } },
  ]
  try {
    await fs.writeFile(work + '/index.html', '<html><head><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(work + '/entry.tsx', `import React from 'react'; import {createRoot} from 'react-dom/client'; import {LocaleProvider} from '${src}/locale.tsx'; import {ExtensionDialogs} from '${src}/extensions/Dialogs.tsx';
import {TranscriptCache} from '${src}/chat/transcriptCache.ts'; import {Connections} from '${src}/settings/Connections.tsx'; import '${src}/styles/app.css';
const cache = new TranscriptCache();
createRoot(document.getElementById('root')).render(<LocaleProvider><ExtensionDialogs><main style={{padding: 20, maxWidth: 860, margin: 'auto'}}><Connections userId="qa" cache={cache}/></main></ExtensionDialogs></LocaleProvider>);`)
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
        if (plugin) {
          if (req.method === 'PUT') installed.add(plugin)
          else { assert.equal(req.method, 'DELETE'); installed.delete(plugin); connections.splice(0, connections.length, ...connections.filter(item => item.service !== plugin)) }
        } else if (at === '/v1/connectors' && req.method === 'POST') {
          assert.equal(body.service, 'bluesky'); assert.equal(body.access, 'ask'); assert.equal(body.values.handle, 'mia.example.com')
          value = { id: 'bluesky', service: 'bluesky', method: 'token', name: 'Bluesky', account: '@mia.example.com', access: body.access, index: body.index ?? [], shell: false, status: 'connected' }
          connections.push(value)
        } else if (at === '/v1/connectors') value = { services: services(), redirect: 'http://localhost:47215/callback', connections }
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
    assert.equal(await offers.getByRole('button', { name: /^Install / }).count(), plugins.length)
    await search.fill('ledger'); await offers.getByText('Your own plugin').waitFor(); await offers.getByRole('button', { name: 'Set up Ledger' }).click()
    await offers.getByText('What this plugin does with your account').click(); await offers.getByText('Can be undone, so it goes ahead without a question').waitFor()
    assert.equal(await offers.getByLabel('What Kami may do').inputValue(), 'ask'); await shot('own')
    await offers.getByRole('button', { name: 'Set up Ledger' }).click(); await search.fill('')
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
    assert.equal(connections.length, 0); assert.equal(installed.size, 0); assert.deepEqual(errors, [])
    console.log('Connectors journey passed: search, install, set up, connect and uninstall')
  } catch (error) { if (errors.length) console.error(errors); throw error } finally {
    await browser?.close()
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
