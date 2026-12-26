// The Documents page and the bar of places, in a browser at the width of a desktop and of a phone.
// The server below keeps the files; no account, model or outside service is used.
// Run: node frontend/tests/documentsJourney.cjs   (SHOTS=folder keeps pictures)
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), src = root + '/frontend/src'
const row = (id, name, more) => ({ id, name, path: '/root/harness/' + name, size: 2400, updatedAt: Date.UTC(2026, 11, 26, 9) - Number(id.slice(1)) * 60_000, ...more })
const files = [
  row('d0', 'Lisbon plan.md', { description: 'Three days, with trams and restaurants', chat: 'c1', chatTitle: 'Travel' }),
  row('d1', 'Quarterly comparison of every supplier we looked at.xlsx', { chat: 'c2', chatTitle: 'A chat with quite a long title' }),
  row('d2', 'Letter to the landlord.pdf'),
  ...Array.from({ length: 98 }, (_, i) => row('d' + (i + 3), 'note-' + (i + 3) + '.txt')),
]

const locations = [{ id: 'drive', name: 'Google Drive', account: 'me@example.com' }, { id: 'one', name: 'OneDrive', account: 'me@example.com', problem: true }]
const cloud = [
  { id: 'connected-1', name: 'Family budget', location: 'drive', url: 'https://docs.example.com/budget', author: 'Ana', updatedAt: Date.UTC(2026, 11, 26, 10) },
  { id: 'connected-2', name: 'Contract.docx', location: 'one', url: 'javascript:alert(1)', updatedAt: Date.UTC(2026, 11, 20, 10) },
]

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-documents-journey-'))
  const problems = []
  let browser, server
  try {
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), `import React from 'react';import { createRoot } from 'react-dom/client';import { LocaleProvider } from '${src}/locale.tsx';import { DocumentsView } from '${src}/documents/DocumentsView.tsx';import { NavigationRail } from '${src}/layout/NavigationRail.tsx';import '${src}/styles/app.css';
const none = () => {};window.asked = [];
createRoot(document.getElementById('root')).render(<LocaleProvider><div className="app"><NavigationRail userId="qa" accounts={{ others: [], marks: {}, onSwitch: none, onAdd: none }} page="documents" settingsOpen={false} chatsOpen={false} ready stopping={false} error="" unread={{}} onOpen={none} onFiles={none} onSettings={none} onStop={none} onSignOut={none} />
<div className="sidebar-slot" /><main className="model-settings board-pane"><DocumentsView userId="qa" chatTitle={() => undefined} onChat={id => window.asked.push('chat ' + id)} ask={text => window.asked.push(text)} onConnections={() => window.asked.push('connections')} /></main></div></LocaleProvider>)`)
    const modules = await fs.realpath(path.join(root, 'frontend/node_modules'))
    const { build } = await import(pathToFileURL(path.join(modules, 'vite/dist/node/index.js')))
    await build({ configFile: false, logLevel: 'error', root: work, resolve: { alias: { 'react-dom': path.join(modules, 'react-dom'), react: path.join(modules, 'react') } }, build: { outDir: path.join(work, 'dist'), minify: false } })
    server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (url.pathname === '/v1/documents') {
        const place = url.searchParams.get('in')
        if (place) { response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ documents: place === 'all' ? [cloud[0], files[0], cloud[1]] : cloud.filter(item => item.location === place), locations })); return }
        const from = Number(url.searchParams.get('offset') ?? 0), end = Math.min(from + 100, files.length)
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ documents: files.slice(from, end), locations, ...(end < files.length && { nextOffset: end }) })); return
      }
      if (url.pathname === '/v1/documents/d0/content') { response.writeHead(200, { 'Content-Type': 'text/markdown' }).end('# Day one\n\nTake tram **28**.'); return }
      if (url.pathname === '/v1/documents/d2/content') { response.writeHead(200, { 'Content-Type': 'application/pdf' }).end('%PDF'); return }
      const data = await fs.readFile(path.join(work, 'dist', url.pathname === '/' ? '/index.html' : url.pathname)).catch(() => undefined)
      response.writeHead(data ? 200 : 404, { 'Content-Type': { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(url.pathname)] ?? 'text/html' }).end(data)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    for (const [name, width, height] of [['desktop', 1280, 800], ['phone', 360, 740]]) {
      const page = await browser.newPage({ locale: 'en-US', viewport: { width, height } })
      page.setDefaultTimeout(8000)
      page.on('pageerror', error => problems.push(String(error)))
      page.on('console', message => { if (message.type() === 'error') problems.push(message.text()) })
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      await page.getByText('Lisbon plan.md').waitFor()
      if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }) }
      // Every place is on the screen, and nothing is wider than it.
      for (const button of await page.locator('.rail-button, .rail-avatar').all()) {
        const box = await button.boundingBox()
        assert.ok(box.x >= 0 && box.x + box.width <= width, name + ': a place is off the screen')
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ': the page is too wide')
      // A long chat title leaves room for the name of the file.
      for (const open of (await page.locator('.document-open').all()).slice(0, 3)) assert.ok((await open.boundingBox()).width > 220, name + ': no room for a name')
      await page.getByRole('button', { name: /^Lisbon plan.md/ }).click()
      await page.getByRole('heading', { name: 'Day one' }).waitFor()
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '-preview.png') })
      await page.getByRole('button', { name: 'Close' }).click()
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Letter to the landlord.pdf/ }).click()])
      assert.equal(download.suggestedFilename(), 'Letter to the landlord.pdf')
      await page.getByRole('button', { name: 'Open chat: Travel' }).click()
      await page.getByRole('button', { name: 'Discuss: Lisbon plan.md' }).click()
      assert.deepEqual(await page.evaluate(() => window.asked), ['chat c1', 'About “Lisbon plan.md” (/root/harness/Lisbon plan.md):\n\n'])
      await page.getByRole('button', { name: 'Load more' }).click()
      await page.getByText('note-100.txt').waitFor()
      assert.equal(await page.getByRole('button', { name: 'Load more' }).count(), 0)
      await page.getByRole('button', { name: 'All', exact: true }).click()
      const budget = page.getByRole('link', { name: /Family budget/ })
      await budget.waitFor()
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '-all.png') })
      assert.equal(await budget.getAttribute('href'), 'https://docs.example.com/budget')
      assert.equal(await page.getByRole('link', { name: /Contract/ }).count(), 0, 'an address that is not https is no link')
      await page.getByText('Lisbon plan.md').waitFor()
      await page.getByText('OneDrive could not be updated.').waitFor()
      await page.getByRole('button', { name: 'Google Drive' }).click()
      await page.getByText('Lisbon plan.md').waitFor({ state: 'detached' })
      assert.equal(await page.locator('.document-row').count(), 1)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ': the page is too wide')
      await page.close()
    }
    assert.deepEqual(problems, [])
    console.log('PASS documents: the list, a preview, a download, the chat, the next page and connected files')
  } finally {
    await browser?.close(); server?.close()
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
