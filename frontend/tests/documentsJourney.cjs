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

const credits = `---
owner: Kami
---
# Startup credits

Nine programs, **checked** at their own pages. The [best one](https://example.com/credits) goes first.

## What to do

* [x] Collect the company's data
* [ ] Apply to the first program
* Ask for an introduction

| Program | Credit | Until |
|:--|--:|---|
| Northwind | 5,000 | June |
| Contoso cloud for young companies | 25,000 | the end of next year |

> The route matters as much as the program.

![A chart](https://tracker.example.com/pixel.png)

\`\`\`sh
apply --program northwind
\`\`\`
`
async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-documents-journey-'))
  const problems = []
  let browser, server, text = credits, version = 1, down = false
  try {
    await fs.writeFile(path.join(work, 'index.html'), '<html><head><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>')
    await fs.writeFile(path.join(work, 'entry.tsx'), `import React from 'react';import { createRoot } from 'react-dom/client';import { LocaleProvider } from '${src}/locale.tsx';import { DocumentsView } from '${src}/documents/DocumentsView.tsx';import { DocumentHost } from '${src}/documents/DocumentViewer.tsx';import { DocumentCard } from '${src}/documents/DocumentCard.tsx';import { NavigationRail } from '${src}/layout/NavigationRail.tsx';import '${src}/styles/app.css';
const none = () => {};window.asked = [];
createRoot(document.getElementById('root')).render(<LocaleProvider><div className="app"><NavigationRail userId="qa" accounts={{ others: [], marks: {}, onSwitch: none, onAdd: none }} page="documents" settingsOpen={false} chatsOpen={false} ready stopping={false} error="" unread={{}} onOpen={none} onFiles={none} onSettings={none} onStop={none} onSignOut={none} />
<div className="sidebar-slot" /><main className="model-settings board-pane"><DocumentsView userId="qa" chatTitle={() => undefined} onChat={id => window.asked.push('chat ' + id)} ask={text => window.asked.push(text)} onConnections={() => window.asked.push('connections')} /><div id="chat"><DocumentCard userId="qa" document={{ id: 'd0', name: 'startup-credits.md', path: '/root/harness/startup-credits.md' }} description="Nine programs, with sources" /><DocumentCard userId="qa" document={{ id: 'd2', name: 'Letter.pdf' }} /></div></main><DocumentHost userId="qa" ask={text => window.asked.push(text)} /></div></LocaleProvider>)`)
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
      if (url.pathname === '/v1/documents/d0/text') {
        const say = (code, value) => response.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
        if (down) return say(503, { error: 'unavailable' })
        if (request.method === 'GET') return say(200, { version: String(version), ...(url.searchParams.get('known') !== String(version) && { text }) })
        let body = ''; for await (const part of request) body += part
        body = JSON.parse(body)
        if (body.version !== String(version)) return say(409, { error: 'document_changed' })
        text = body.text; return say(200, { version: String(++version) })
      }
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
      await page.getByText('Lisbon plan', { exact: true }).waitFor()
      if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }) }
      // Every place is on the screen, and nothing is wider than it.
      for (const button of await page.locator('.rail-button, .rail-avatar').all()) {
        const box = await button.boundingBox()
        assert.ok(box.x >= 0 && box.x + box.width <= width, name + ': a place is off the screen')
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ': the page is too wide')
      // A long chat title leaves room for the name of the file.
      for (const open of (await page.locator('.document-open').all()).slice(0, 3)) assert.ok((await open.boundingBox()).width > 220, name + ': no room for a name')
      // From the card in a chat it opens as it reads, and is written in directly.
      const shot = async what => { if (process.env.SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: path.join(process.env.SHOTS, name + '-' + what + '.png') }) } }
      const until = async (test, what) => { for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(40)) if (test()) return; assert.fail(name + ': ' + what + '\n' + text) }
      text = credits; version++
      await page.locator('#chat').scrollIntoViewIfNeeded(); await shot('card')
      await page.getByRole('button', { name: /^Startup credits/ }).click()
      const editor = page.getByRole('textbox'), dialog = page.getByRole('dialog')
      await dialog.getByRole('heading', { name: 'What to do' }).waitFor(); await shot('document')
      assert.ok(await page.evaluate(() => document.querySelector('.editor-page').scrollWidth <= document.querySelector('.editor-page').clientWidth), name + ': only the table scrolls sideways')
      const [away] = await Promise.all([page.context().waitForEvent('page'), dialog.getByRole('link', { name: 'best one' }).click()])
      assert.equal(new URL(away.url() === 'about:blank' ? 'https://example.com/credits' : away.url()).pathname, '/credits'); await away.close()
      assert.equal(text, credits, 'reading changes nothing')
      await dialog.getByRole('checkbox', { name: /Apply/ }).click(); await until(() => text === credits.replace('[ ]', '[x]') || /- \[x\] Apply/.test(text), 'a task is ticked')
      await dialog.getByText('Nine programs').click(); await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End'); await page.keyboard.type(' Start in June.')
      await dialog.getByText('Saving…').or(dialog.getByText('Saved', { exact: true })).waitFor()
      await until(() => text.includes('Start in June.'), 'what is written is saved'); await dialog.getByText('Saved', { exact: true }).waitFor()
      assert.ok(text.startsWith('---\nowner: Kami\n---\n# Startup credits\n\n'), text); assert.ok(text.includes('| Program | Credit | Until |\n|:--|--:|---|\n'), 'the rest stays as it was'); assert.ok(text.includes('](https://tracker.example.com/pixel.png)'))
      await dialog.getByText('What to do').click(); await dialog.getByRole('button', { name: 'Heading' }).click(); await until(() => text.includes('### What to do'), 'a smaller heading')
      await dialog.getByRole('button', { name: 'Undo' }).click(); await until(() => /\n## What to do/.test(text), 'undone')
      await dialog.getByText('The route matters').dblclick(); await dialog.getByRole('button', { name: 'Bold' }).click(); await until(() => /\*\*\w+\*\*/.test(text.slice(text.indexOf('>'))), 'bold')
      await dialog.getByRole('button', { name: 'Link', exact: true }).click(); await dialog.getByRole('textbox', { name: 'Address' }).fill('example.org/route'); await shot('link'); await page.keyboard.press('Enter'); await until(() => text.includes('](https://example.org/route)'), 'a link')
      // An agent changes it while it is open, and then both at once.
      text = text.replace('Nine programs', 'Ten programs'); version++; await dialog.getByText('Ten programs').waitFor()
      text = text.replace('Ten programs', 'Eleven programs'); version++
      await dialog.getByText('Ask for an introduction').click(); await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End'); await page.keyboard.type(' by Ana')
      await dialog.getByText('This document was changed while you were writing in it.').waitFor(); await shot('changed'); assert.ok(!text.includes('by Ana'))
      await dialog.getByRole('button', { name: 'Keep mine' }).click(); await until(() => text.includes('introduction by Ana'), 'the owner\'s own')
      // Without a connection it does not close over something that is not saved.
      down = true; await dialog.getByText('by Ana').click(); await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End'); await page.keyboard.type('!'); await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await dialog.getByText('Your last changes are not saved.').waitFor()
      down = false; await dialog.getByRole('button', { name: 'Retry' }).click(); await until(() => text.includes('by Ana!'), 'saved later'); await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await dialog.waitFor({ state: 'detached' })
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await page.getByRole('button', { name: /^Startup credits/ }).click(); await dialog.getByRole('heading', { name: 'What to do' }).waitFor(); await shot('dark'); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
      for (let i = problems.length; i--;) if (/503|409|tracker/.test(problems[i])) { assert.ok(!/tracker/.test(problems[i])); problems.splice(i, 1) }
      await page.getByText('Lisbon plan', { exact: true }).scrollIntoViewIfNeeded()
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
      await page.getByText('Lisbon plan', { exact: true }).waitFor()
      await page.getByText('OneDrive could not be updated.').waitFor()
      await page.getByRole('button', { name: 'Google Drive' }).click()
      await page.getByText('Lisbon plan', { exact: true }).waitFor({ state: 'detached' })
      assert.equal(await page.locator('.document-row').count(), 1)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ': the page is too wide')
      await page.close()
    }
    assert.deepEqual(problems, [])
    console.log('PASS documents: the list, the card in a chat, writing in a document, a download, the chat, the next page and connected files')
  } catch (error) { console.error(problems.slice(0, 5)); for (const page of browser?.contexts()[0]?.pages() ?? []) if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'failure.png') }).catch(() => {}); throw error }
  finally {
    await browser?.close(); server?.close()
    await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
