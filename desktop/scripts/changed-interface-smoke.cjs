// The interface that the owner changed, in the real desktop app: offered in the menu, used after a click and
// after a restart, and replaced by the app's own copy when it does not load.
// Run after a build of the renderer: node desktop/scripts/changed-interface-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { launch } = require('./electron.cjs')
const { startFixture } = require('./controller-fixture.cjs')

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }

async function run() {
  const root = path.resolve(__dirname, '..'), web = path.resolve(root, '../frontend'), shots = process.argv[2]
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'kami-changed-')), dist = path.join(folder, 'dist')
  const { build } = await import(pathToFileURL(path.join(await fs.realpath(path.join(web, 'node_modules')), 'vite/dist/node/index.js')))
  await build({ configFile: false, logLevel: 'error', root: web, build: { outDir: dist, emptyOutDir: true, minify: false } })
  // The Controller of a Kami whose owner changed the pages.
  const fixture = await startFixture()
  let version = 'mine', broken = false
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://controller')
    if (pathname === '/v1/interface') return response.setHeader('Content-Type', 'application/json').end(JSON.stringify({ changed: version }))
    if (/^\/(v1|readyz|livez)(\/|$)/.test(pathname)) {
      const to = http.request(fixture.origin + request.url, { method: request.method, headers: { ...request.headers, host: new URL(fixture.origin).host } }, answer => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response) })
      to.on('error', () => response.destroy()); return request.pipe(to)
    }
    if (broken) return response.writeHead(500).end()
    let file = path.join(dist, path.normalize(pathname))
    if (!path.extname(file)) file = path.join(dist, 'index.html')
    const body = await fs.readFile(file).catch(() => undefined)
    if (!body) return response.writeHead(404).end()
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream')
    response.end(file.endsWith('index.html') ? String(body).replace('<head>', '<head><meta name="changed" content="by the owner">') : body)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port, saved = async () => JSON.parse(await fs.readFile(path.join(folder, 'desktop.json'), 'utf8'))
  await fs.writeFile(path.join(folder, 'desktop.json'), JSON.stringify({ server: origin, language: 'en', changedAsked: origin }))
  const { KAMI_DESKTOP_CONTROLLER: _, ...env } = process.env
  let app, problems
  const open = async () => {
    problems = []; app = await launch({ args: [root], env: { ...env, KAMI_DESKTOP_USER_DATA: folder } })
    const page = await app.firstWindow(); page.setDefaultTimeout(15000)
    page.on('pageerror', error => problems.push(String(error)))
    page.on('console', message => { if (/Content Security Policy/i.test(message.text())) problems.push(message.text()) })
    await ready(page); return page
  }
  const ready = page => page.locator('.account-server strong', { hasText: new URL(origin).host }).waitFor()
  const own = async page => assert.equal(await page.locator('meta[name=changed]').count(), 0, 'the app shows the pages of the server')
  const changed = page => page.locator('meta[name=changed]').waitFor({ state: 'attached' })
  /** The entry of the menu, or nothing while it is not offered. */
  const entry = click => app.evaluate(({ Menu }, click) => {
    const item = Menu.getApplicationMenu().items.flatMap(one => one.submenu?.items || []).find(one => one.label === 'Use my changed interface')
    if (item && click) item.click()
    return item && { on: item.checked }
  }, click)
  const until = async (what, done) => { for (const end = Date.now() + 15000; !await done(); await new Promise(resolve => setTimeout(resolve, 200))) assert.ok(Date.now() < end, what) }
  try {
    let page = await open()
    await until('the menu offers it', async () => (await entry())?.on === false)
    await own(page)
    await entry(true); await changed(page); await ready(page)
    assert.equal((await entry()).on, true); assert.equal((await saved()).changedInterface, origin)
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, 'changed-interface.png') }) }
    // Its native functions and its way to the server are those of the app's own pages.
    assert.equal(await page.evaluate(() => location.origin), 'kami://desktop')
    assert.equal(await page.evaluate(async () => (await fetch('/readyz')).status), 200)
    assert.deepEqual(problems, [])
    await app.close()

    page = await open(); await changed(page)
    broken = true
    await page.reload(); await ready(page); await own(page)
    broken = false
    await page.reload(); await changed(page); await ready(page)
    await entry(true); await until('the app shows its own pages again', async () => await page.locator('meta[name=changed]').count() === 0); await ready(page)
    assert.equal((await saved()).changedInterface, undefined)
    await app.close()

    // Kami went back to its release, and so there is nothing to offer.
    version = ''
    page = await open(); await page.waitForTimeout(1000); await own(page)
    assert.equal(await entry(), undefined)

    // The owner installs a change while the app is open. It asks once, and shows the pages at once.
    await app.close()
    await fs.writeFile(path.join(folder, 'desktop.json'), JSON.stringify({ ...await saved(), changedAsked: undefined }))
    page = await open(); await page.waitForTimeout(1000)
    await app.evaluate(({ dialog }) => { globalThis.asked = []; dialog.showMessageBox = async (_window, options) => { globalThis.asked.push(options.message); return { response: 0 } } })
    version = 'mine'
    await page.evaluate(() => window.desktop.pages.look()); await changed(page); await ready(page)
    assert.deepEqual(await app.evaluate(() => globalThis.asked), ['Show your changes in this app too?'])
    assert.equal(await page.evaluate(() => window.desktop.pages.look()), 'on')
    await page.evaluate(() => { void window.desktop.pages.show(false) })
    await until('the bar can turn them off', async () => await page.locator('meta[name=changed]').count() === 0); await ready(page)
    assert.equal(await page.evaluate(() => window.desktop.pages.look()), 'off')
    assert.equal((await app.evaluate(() => globalThis.asked)).length, 1)
    console.log('changed interface smoke passed')
  } finally {
    await app?.close().catch(() => {})
    server.closeAllConnections(); server.close(); await fixture.close(); await fs.rm(folder, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exit(1) })
