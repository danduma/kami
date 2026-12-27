// The Posts App inside the card of a waiting post, in the real client: previews in the chat, writing in them, and Kami's own Post.
// Synthetic Host, no accounts. Run: node --experimental-strip-types frontend/tests/postsWidgetJourney.cjs [folder for pictures]
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), chat = '11111111-1111-4111-8111-111111111111', id = 'post-1', app = '22222222-2222-4222-8222-222222222222'
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#d99a4e"/><circle cx="450" cy="300" r="140" fill="#7a3b1d"/></svg>'

async function main() {
  const work = await fs.mkdtemp(path.join(os.homedir(), '.kami-posts-widget-')), pictures = process.argv[2]
  let browser, server
  try {
    const { build } = await import(pathToFileURL(await fs.realpath(root + '/frontend/node_modules/vite/dist/node/index.js')))
    await build({ root: root + '/frontend', logLevel: 'error', build: { outDir: work, emptyOutDir: true, minify: false } })
    const part = name => fs.readFile(root + '/extensions/apps/posts/page/' + name, 'utf8')
    const runtime = (await fs.readFile(root + '/internal/apps/runtime.go', 'utf8')).split('const bridgeJS = `')[1].split('`')[0] + await fs.readFile(root + '/internal/apps/media_runtime.js', 'utf8')
    // One file, as the Host makes it.
    const page = (await part('index.html')).replace('<head>', () => '<head><script>' + runtime.replace(/<\//g, '<\\/') + '</script>')
      .replace(/<link rel="stylesheet"[^>]*>/, '<style>' + await part('posts.css') + '</style>')
      .replace(/<script type="module"[^>]*><\/script>/, '')
    const code = (await part('texts.js')).replace('export const', 'const') + (await part('posts.js')).replace(/^import .*$/m, '')
    const html = broken => page.replace('</body>', () => '<script type="module">' + (broken ? 'throw Error("Broken by a change")' : code).replace(/<\//g, '<\\/') + '</script></body>')

    let post, version, calls, broken, late
    const streams = new Set(), tell = (type, data) => streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId: chat, type, data }) + '\n\n'))
    const events = [{ seq: 1, time: 1, type: 'user/message', data: { id: 'u1', blocks: [{ id: 'u1/t', type: 'text', text: 'Post that the workshop is full, with the photo.' }] } }, { seq: 2, time: 1, type: 'turn/start', data: { turn: 1 } }, { seq: 3, time: 1, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }]
    const look = () => { for (const target of post.targets) {
      if (!target.own) target.text = post.text
      target.length = target.text.length; target.parts = [{ text: target.text }]
      target.problem = target.length > target.limit ? { text: '{count} characters too many', values: { count: target.length - target.limit } } : undefined
    } }
    const start = () => {
      calls = []; broken = false; late = 0; version = 1
      post = { id, hash: 'h1', state: 'waiting', text: 'The workshop is full. Thank you all!', pictures: [{ hash: 'a1', name: 'room.jpg', alt: 'A full room', width: 900, height: 600 }],
        targets: [['bluesky', 'Bluesky', 60], ['x', 'X', 280], ['instagram', 'Instagram', 2200]].map(([service, network, limit]) => ({ connection: service, service, network, name: 'Ana Ruiz', handle: '@ana.example', avatar: false, on: true, own: false, limit, pictures: [{ id: 'p1', alt: 'A full room', width: 900, height: 600 }], state: 'waiting' })) }
      look()
    }
    const changed = () => { look(); post.hash = 'h' + ++version; const now = structuredClone(post); setTimeout(() => tell('drafts.state', { drafts: [], posts: [now] }), late) }
    const edit = body => {
      if (body.version !== post.hash) return { changed: true, post }
      post.text = body.text; post.pictures = body.pictures.map(want => ({ ...post.pictures.find(item => item.hash === want.hash), alt: want.alt }))
      for (const want of body.targets) Object.assign(post.targets.find(target => target.connection === want.connection), { on: want.on, own: want.text !== null, ...(want.text !== null && { text: want.text }) })
      changed(); return { changed: false, post }
    }
    const row = { id: app, title: 'Posts', type: 'other', published: true, pinned: false, position: 0, build: 'b1', updatedAt: 'now', projectPath: '', presentation: { name: 'Posts', shows: ['post'], widget: { height: 380 } } }
    server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
      if (!at.startsWith('/v1/')) {
        const file = path.extname(at) ? at : '/index.html', data = await fs.readFile(work + file).catch(() => undefined)
        return response.writeHead(data ? 200 : 404, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] ?? 'application/octet-stream' }).end(data)
      }
      if (at === '/v1/host/stream') {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.flushHeaders()
        streams.add(response); request.on('close', () => streams.delete(response)); tell('session.cursor', { cursor: 3 }); return
      }
      let raw = ''; for await (const chunk of request) raw += chunk
      const json = (value, status = 200) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
      const body = raw && request.headers['content-type']?.includes('json') ? JSON.parse(raw) : undefined
      if (request.method !== 'GET') calls.push({ path: at, body })
      if (at === '/v1/host/start') return json({ mainSessionId: chat })
      if (at === '/v1/apps') return json([row])
      if (at === `/v1/apps/${app}/view`) return json({ app: row, html: html(broken), presentation: row.presentation })
      if (at === `/v1/apps/${app}/tools/call`) {
        if (body.name === 'post_picture') return json({ text: 'data:image/svg+xml,' + encodeURIComponent(picture) })
        if (body.name === 'post_read') return json({ text: JSON.stringify(post) })
        await new Promise(resolve => setTimeout(resolve, 150))
        return json({ text: JSON.stringify(edit(body.arguments)) })
      }
      if (at.endsWith('/records/changes')) return json({ changes: [], position: 0, more: false })
      if (at === `/v1/connectors/posts/${id}`) return json(post)
      if (at.startsWith('/v1/connectors/pictures/')) return response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(picture)
      if (at === `/v1/approvals/${id}`) {
        if (body.hash !== post.hash) return json({ error: 'request_changed' }, 409)
        post.state = 'posting'; delete post.hash; post.targets.forEach(target => { target.state = 'posting' }); tell('drafts.state', { drafts: [], posts: [post] })
        return json({ state: 'allowed' })
      }
      if (at === `/v1/sessions/${chat}/transcript`) return json({ events, before: null, throughSeq: 3, queue: [], questions: [], drafts: [], posts: [post] })
      if (at === '/v1/sessions') return json({ sessions: [] })
      if (at === '/v1/topics') return json({ topics: [] })
      if (at === '/v1/waiting') return json({ approvals: [], questions: [], signIns: [] })
      if (at === '/v1/settings/models') return json({ endpoints: {}, defaultEndpointId: '' })
      if (at.endsWith('/permissions')) return json({ mode: 'read-only', approval: 'ask' })
      if (at === '/v1/board/settings') return json({ name: 'Bit', introduced: true })
      json({}, at.endsWith('/plugins/prepare') ? 200 : 404)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
    const open = async (width, theme) => {
      const context = await browser.newContext({ locale: 'en-US', viewport: { width, height: 844 }, colorScheme: theme }), page = await context.newPage()
      page.setDefaultTimeout(9000)
      await page.addInitScript(theme => { if (window === top) { localStorage.setItem('kami.web-theme', theme); localStorage.setItem('kami.web-account', JSON.stringify({ userId: 'qa', appAccess: 'key' })); localStorage.setItem('kami.web-accounts', JSON.stringify([{ userId: 'qa', appAccess: 'key' }])) } }, theme)
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      const card = page.getByRole('region', { name: 'Ready to post', exact: true })
      return { context, page, card, inside: card.frameLocator('.app-frame'), shot: async name => { if (pictures) { await page.waitForTimeout(400); await page.screenshot({ path: `${pictures}/posts-widget-${name}-${theme}-${width}.png` }) } } }
    }
    const answers = () => calls.filter(call => call.path.startsWith('/v1/approvals')).map(call => call.body.hash)

    for (const [width, theme] of [[1280, 'light'], [390, 'dark']]) {
      start()
      const { context, page, card, inside, shot } = await open(width, theme)
      await card.locator('.post-previews:not(.post-previews-waiting)').waitFor()
      await inside.getByRole('article', { name: 'Bluesky' }).getByText('Thank you all!', { exact: false }).waitFor()
      assert.equal(await card.getByRole('button', { name: 'Edit', exact: true }).count(), 0, 'the App has its own')
      await shot('waiting')
      // As text it is Kami's plain list, and back.
      await card.getByRole('button', { name: 'Show as text' }).click()
      await card.getByRole('group', { name: 'Bluesky' }).waitFor()
      await card.getByRole('button', { name: 'Show previews' }).click()
      // What is too much is also said under the previews, and Post waits.
      await inside.getByRole('article', { name: 'X' }).getByRole('button', { name: 'Edit' }).click()
      const field = inside.getByRole('textbox', { name: 'Text for X' })
      await field.fill('The workshop is full. Thank you all! There will be more of them soon.')
      await card.getByText('Bluesky: 9 characters too many').waitFor()
      assert.ok(await card.getByRole('button', { name: /^Post to/ }).isDisabled())
      await shot('writing')
      await field.fill('Full! Thank you')
      await card.getByText('characters too many', { exact: false }).waitFor({ state: 'detached' })
      // Post right after the last letter, with the Host's news of it much later: that letter goes out.
      late = 900
      await field.press('End'); await field.pressSequentially('.')
      await card.getByRole('button', { name: /^Post to/ }).click()
      await page.getByRole('region', { name: 'Posting…', exact: true }).waitFor()
      assert.equal(post.text, 'Full! Thank you.'); assert.deepEqual(answers(), ['h' + version])
      await context.close()
    }
    // Kami's own change that the owner has not seen yet does not go out.
    start(); late = 1500
    {
      const { context, card, inside } = await open(1280, 'light')
      await inside.getByRole('article', { name: 'X' }).waitFor(); await card.locator('.post-previews:not(.post-previews-waiting)').waitFor()
      post.text = 'Written by Kami'; changed()
      await card.getByRole('button', { name: /^Post to/ }).click()
      await card.getByText('The post changed. Look at it again before you post it.').waitFor()
      assert.deepEqual(answers(), [])
      await inside.getByRole('article', { name: 'X' }).getByText('Written by Kami').waitFor()
      await context.close()
    }
    // An App that breaks leaves the plain list, with everything on it.
    start(); broken = true
    {
      const { context, card } = await open(1280, 'light')
      await card.getByRole('group', { name: 'Bluesky' }).waitFor(); await new Promise(resolve => setTimeout(resolve, 1200))
      assert.equal(await card.locator('.post-previews:not(.post-previews-waiting)').count(), 0)
      await card.getByRole('button', { name: 'Edit', exact: true }).waitFor()
      await context.close()
    }
    console.log('Posts widget journey passed: previews, text, problems, last letter, unseen change and a broken App')
  } finally {
    await browser?.close(); server?.closeAllConnections(); server?.close(); await fs.rm(work, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exit(1) })
