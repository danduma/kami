// A mini app on a slow line in the real desktop app: it shows how much has arrived, waits while the server is away, and
// opens from this computer after the next start. Needs `npm run build`: node scripts/app-files-smoke.cjs
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { launch } = require('./electron.cjs')
const { startFixture } = require('./controller-fixture.cjs')
const { signIn } = require('./sign-in.cjs')

const sha = value => crypto.createHash('sha256').update(value).digest('hex')
const garden = '11111111-2222-4333-8444-555555555555', shop = '21111111-2222-4333-8444-555555555555'
const files = {
  'assets/app.js': "import { name } from './name.js'\ndocument.querySelector('h1').textContent = name\nnew Worker(URL.createObjectURL(new Blob(['postMessage(1)']))).onmessage = () => document.body.dataset.worker = 'yes'\n//" + 'x'.repeat(300_000),
  'assets/name.js': "export const name = 'Garden is ready'", 'assets/app.css': 'h1 { color: rgb(1, 2, 3) }',
}
const build = sha(JSON.stringify(files)), list = { id: build, files: Object.entries(files).map(([path, data]) => ({ path, size: data.length, sha256: sha(data) })) }
const html = '<!doctype html><html><head><link rel="stylesheet" href="./assets/app.css"><script type="module" src="./assets/app.js"></script></head><body><h1>Empty</h1></body></html>'
const row = (id, title) => ({ id, title, type: 'other', projectPath: '', published: true, pinned: false, updatedAt: '2026-12-01T10:00:00Z', build })

async function run() {
  let away = true, gone = false
  const asked = []
  const backend = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost').pathname, json = value => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)) }
    if (url === '/v1/apps') return json([row(garden, 'Garden'), row(shop, 'Shop')])
    if (url.endsWith('/view')) return json({ app: row(url.includes(garden) ? garden : shop, url.includes(garden) ? 'Garden' : 'Shop'), html })
    if (url.endsWith('/builds/' + build)) return json(list)
    const name = url.split('/files/')[1]
    if (!name) return json({ records: [] })
    asked.push(url)
    if (gone || away && name === 'assets/app.js') { res.writeHead(503); return res.end() }
    res.writeHead(200, { 'Content-Type': name.endsWith('css') ? 'text/css' : 'text/javascript', 'Access-Control-Allow-Origin': '*' })
    for (let i = 0; i < files[name].length; i += 15_000) { res.write(files[name].slice(i, i + 15_000)); await new Promise(resolve => setTimeout(resolve, 150)) }
    res.end()
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => backend.once('listening', resolve))
  const fixture = await startFixture({ appBackend: 'http://127.0.0.1:' + backend.address().port })
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-app-files-')), output = path.resolve('test-results/app-files')
  await fs.mkdir(output, { recursive: true })
  const start = async () => {
    const app = await launch({ args: [path.resolve(__dirname, '..')], env: { ...process.env, KAMI_DESKTOP_USER_DATA: profile, KAMI_DESKTOP_CONTROLLER: fixture.origin } })
    const page = await app.firstWindow(); page.setDefaultTimeout(15_000)
    return { app, page }
  }
  const open = async (page, title) => { await page.getByRole('button', { name: 'Apps', exact: true }).click(); await page.locator('.app-entry').filter({ hasText: title }).click() }
  const ready = async page => {
    const frame = page.frameLocator('iframe.app-frame')
    await frame.getByRole('heading', { name: 'Garden is ready' }).waitFor()
    await frame.locator('body[data-worker=yes]').waitFor()
    assert.equal(await frame.locator('h1').evaluate(item => getComputedStyle(item).color), 'rgb(1, 2, 3)')
    await page.locator('.app-launch').waitFor({ state: 'detached' })
  }
  let app, page
  try {
    ({ app, page } = await start())
    await page.evaluate(() => localStorage.setItem('kami.desktop-language', 'en')); await page.reload()
    await signIn(page); await open(page, 'Garden')
    await page.locator('.app-launch').getByText('No connection. It goes on by itself.').waitFor()
    await page.screenshot({ path: path.join(output, 'away.png') })
    away = false
    await page.locator('.app-launch').getByText('Downloading…').waitFor()
    await page.waitForFunction(() => { const part = Number(document.querySelector('.app-launch-bar')?.ariaValueNow); return part > 30 && part < 90 })
    await page.screenshot({ path: path.join(output, 'arriving.png') })
    await ready(page)
    await app.close()
    gone = true; const before = asked.length
    ;({ app, page } = await start())
    await open(page, 'Garden'); await ready(page)
    await open(page, 'Shop'); await ready(page) // It has the same files, and was never opened.
    assert.deepEqual(asked.slice(before), [])
    console.log('Passed: waits while the server is away, shows what has arrived, and opens from this computer after the next start')
  } catch (error) { await page?.screenshot({ path: path.join(output, 'error.png') }).catch(() => {}); throw error } finally {
    await app?.close().catch(() => {}); await fixture.close(); backend.close(); backend.closeAllConnections(); await fs.rm(profile, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
