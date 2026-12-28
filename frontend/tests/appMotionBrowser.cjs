// The motion of the shared controls in a real browser: what glides, that it ends where it belongs, that the page never
// changes its height on the way, and that nothing moves for an owner who wants none or in an old widget.
// Run: node --experimental-strip-types frontend/tests/appMotionBrowser.cjs [folder for pictures]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')

async function main() {
  const root = path.resolve(__dirname, '../..'), pictures = process.argv[2]
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-motion-'))
  let browser, server
  try {
    if (pictures) await fs.mkdir(pictures, { recursive: true })
    const modules = await fs.realpath(root + '/build/apps/node_modules')
    const { build } = await import(pathToFileURL(modules + '/vite/dist/node/index.js'))
    const { liveDocument } = await import(pathToFileURL(root + '/build/apps/sdk/live.ts'))
    await fs.writeFile(work + '/index.html', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>')
    await fs.writeFile(work + '/main.tsx', `import ${JSON.stringify(root + '/frontend/tests/fixtures/appMotion.tsx')}`)
    // Not for production, or StrictMode would do nothing.
    await build({ configFile: false, logLevel: 'error', root: work, base: './', mode: 'development', define: { 'process.env.NODE_ENV': '"development"' }, oxc: { jsx: { runtime: 'classic' } }, resolve: { alias: [
      { find: '@kami/apps/ui', replacement: root + '/build/apps/sdk/ui/index.jsx' }, { find: '@kami/apps', replacement: root + '/build/apps/sdk/index.jsx' },
      { find: 'react-dom', replacement: modules + '/react-dom' }, { find: 'react', replacement: modules + '/react' }] }, build: { outDir: work + '/files', minify: false } })
    const runtime = (await fs.readFile(root + '/internal/apps/runtime.go', 'utf8')).split('const bridgeJS = `')[1].split('`')[0]
    const built = (await fs.readFile(work + '/files/index.html', 'utf8')).replace('<head>', () => '<head><script>' + runtime.replace(/<\//g, '<\\/') + '</script>')
    const colors = dark => dark ? { canvas: '#141416', surface: '#1b1b1e', raised: '#222226', ink: '#ececf1', muted: '#a0a0aa', line: '#303037', accent: '#baa8f2', accentSoft: '#30293f', button: '#eeedf4', buttonText: '#202024', danger: '#ef929b', dangerSoft: '#382329' }
      : { canvas: '#ffffff', surface: '#f8f8fa', raised: '#f3f3f6', ink: '#202024', muted: '#74747d', line: '#eaeaf0', accent: '#7863be', accentSoft: '#f0ebfc', button: '#202024', buttonText: '#ffffff', danger: '#b5404d', dangerSoft: '#fff0f1' }
    server = http.createServer(async (req, res) => {
      const at = new URL(req.url, 'http://localhost'), has = name => at.searchParams.has(name)
      if (at.pathname === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(liveDocument(built, { dark: has('dark'), colors: colors(has('dark')), safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, textScale: 1, language: 'en', reducedMotion: has('calm') }, { place: has('chat') ? 'chat' : 'page', fresh: has('fresh') }))
      const file = await fs.readFile(work + '/files' + at.pathname).catch(() => undefined)
      res.writeHead(file ? 200 : 404, { 'Content-Type': 'text/javascript' }).end(file)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const errors = []
    const open = async (query, options = {}) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 1000 }, ...options }), page = await context.newPage()
      page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message))
      // A third of the speed, so that a busy computer draws enough frames to see the way.
      const tools = await context.newCDPSession(page); await tools.send('Animation.enable'); await tools.send('Animation.setPlaybackRate', { playbackRate: .33 })
      // From the first frame on, whether something in the page moves.
      await page.addInitScript(() => { window.moved = new Set(); const look = () => { for (const a of document.getAnimations()) if (a.playState === 'running') moved.add(a.animationName ?? 'glide'); requestAnimationFrame(look) }; look() })
      await page.goto(`http://127.0.0.1:${server.address().port}/?${query}`)
      await page.getByText('Rice').waitFor()
      return page
    }
    // Also past the first moments, in which an old widget does not move.
    const rest = async page => { await page.waitForTimeout(900); await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running')) }
    // Changes something and notes, for each frame, what `see` reads.
    const film = (page, next, see) => page.evaluate(async ([next, see]) => {
      const read = eval(see), notes = [read()], end = performance.now() + 1300
      window.change(next)
      while (performance.now() < end) { await new Promise(requestAnimationFrame); notes.push(read()) }
      return notes
    }, [next, '(' + see + ')'])
    const row = name => `[...document.querySelectorAll('.k-list>li:not([data-k-gone])')].find(li=>li.textContent==='${name}')?.getBoundingClientRect().top`
    // How often it was seen on its way. A busy computer draws few frames, so once is enough.
    const between = (notes, from, to) => notes.filter(value => value > Math.min(from, to) + 1 && value < Math.max(from, to) - 1).length

    for (const query of ['', 'strict']) {
      const page = await open(query)
      await page.waitForFunction(() => moved.has('k-rise'))
      await rest(page)

      const added = await film(page, { rows: ['Eggs', 'Milk', 'Bread', 'Apples', 'Rice'] }, `() => ({ rice: ${row('Rice')}, height: document.querySelector('.k-list').offsetHeight })`)
      assert.ok(between(added.map(note => note.rice), added[0].rice, added.at(-1).rice) > 0, 'the rows below glide')
      assert.ok(added.at(-1).rice > added[0].rice + 40)
      assert.equal(new Set(added.map(note => note.height)).size, 2, 'the list has its new height at once')

      const gone = await film(page, { rows: ['Eggs', 'Bread', 'Apples', 'Rice'] }, `() => ({ rice: ${row('Rice')}, ghosts: document.querySelectorAll('[data-k-gone]').length, read: document.querySelectorAll('.k-list>li:not([aria-hidden])').length })`)
      assert.ok(gone.some(note => note.ghosts === 1), 'what is gone fades out')
      assert.equal(gone.at(-1).ghosts, 0); assert.equal(gone.at(-1).read, 4)
      assert.ok(between(gone.map(note => note.rice), gone[0].rice, gone.at(-1).rice) > 0)

      const sorted = await film(page, { rows: ['Rice', 'Apples', 'Bread', 'Eggs'] }, `() => ${row('Rice')}`)
      assert.ok(between(sorted, sorted[0], sorted.at(-1)) > 0, 'a new order glides')

      const money = await film(page, { left: 380 }, `() => document.querySelector('.k-stat strong').textContent`)
      assert.equal(money.at(-1), '€380', money.length + ' frames: ' + [...new Set(money)]); assert.ok(new Set(money).size > 2 && money.every(text => /^€\d+$/.test(text)), 'a number counts: ' + [...new Set(money)])

      const bars = await film(page, { bars: [6, 1, 4] }, `() => document.querySelector('.k-bar').getBBox().height`)
      assert.ok(between(bars, bars[0], bars.at(-1)) > 0, 'bars grow to new numbers')
      const count = await film(page, { bars: [6, 1, 4, 9] }, `() => document.querySelectorAll('.k-bar').length`)
      assert.equal(count.at(-1), 4)

      const tab = await film(page, { tab: 'three' }, `() => document.querySelector('.k-tab-mark').getBoundingClientRect().left`)
      assert.ok(between(tab, tab[0], tab.at(-1)) > 0, 'the mark slides over')
      assert.equal(await page.evaluate(() => { const [mark, button] = ['.k-tab-mark', '[aria-selected=true]'].map(name => document.querySelector(name).getBoundingClientRect()); return Math.round(mark.left - button.left) }), 0)

      await page.getByRole('checkbox', { name: 'Bread' }).click(); assert.equal(await page.getByRole('checkbox', { name: 'Bread' }).isChecked(), true); await rest(page)
      if (pictures && !query) await page.screenshot({ path: pictures + '/motion-light.png' })

      await page.getByRole('button', { name: 'Add' }).click(); await page.getByRole('dialog').getByText('Words').waitFor(); await rest(page)
      if (pictures && !query) await page.screenshot({ path: pictures + '/motion-sheet.png' })
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
      assert.equal(await page.evaluate(() => document.querySelector('dialog').open), true, 'the sheet leaves the way it came')
      await page.waitForFunction(() => !document.querySelector('dialog').open)
      // Opened again while it leaves, it stays.
      await page.evaluate(() => change({ open: true })); await rest(page)
      await page.evaluate(() => change({ open: false })); await page.waitForTimeout(60)
      await page.evaluate(() => change({ open: true })); await rest(page)
      assert.equal(await page.evaluate(() => { const box = document.querySelector('dialog'); return box.open && !('closing' in box.dataset) && Math.round(innerHeight - box.getBoundingClientRect().bottom) }), 0)
      await page.context().close()
    }

    // An old widget that starts again is simply there, with all its numbers. What happens in it later moves.
    const old = await open('chat')
    await old.waitForTimeout(400)
    assert.deepEqual(await old.evaluate(() => [...moved]), [], 'an old widget does not come in again')
    assert.equal(await old.evaluate(() => document.querySelector('.k-stat strong').textContent), '€420')
    await rest(old)
    const later = await film(old, { rows: ['Eggs', 'Milk', 'Bread', 'Apples', 'Rice'] }, `() => ${row('Rice')}`)
    assert.ok(between(later, later[0], later.at(-1)) > 0)
    const fresh = await open('chat&fresh&dark')
    await fresh.waitForFunction(() => moved.has('k-rise'))
    await rest(fresh)
    if (pictures) await fresh.screenshot({ path: pictures + '/motion-widget-dark.png' })

    // Without motion, whether the client or the system says so, all is there at once.
    for (const [query, options] of [['calm', {}], ['', { reducedMotion: 'reduce' }]]) {
      const page = await open(query, options)
      await rest(page)
      const notes = await film(page, { rows: ['Rice', 'Milk'], left: 100, bars: [1, 1, 1], tab: 'two' }, `() => [${row('Rice')}, document.querySelector('.k-stat strong').textContent, document.querySelector('.k-bar').getBBox().height, document.querySelector('.k-tab-mark').getBoundingClientRect().left].join()`)
      assert.ok(new Set(notes).size <= 2, 'one step: ' + [...new Set(notes)])
      assert.deepEqual(await page.evaluate(() => [...moved]), [])
      await page.evaluate(() => change({ open: true })); await page.evaluate(() => change({ open: false })); await page.waitForTimeout(50)
      assert.equal(await page.evaluate(() => document.querySelector('dialog').open), false)
    }
    assert.deepEqual(errors, [])
    console.log('PASS: rows, numbers, charts, tabs, ticks and sheets move and come to rest; old widgets and calm owners see no motion')
  } finally {
    await browser?.close()
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
