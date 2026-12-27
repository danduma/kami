// The Posts App by itself: its real page and Kami's real page script, with a pretend Host behind its tools.
// SHOTS=folder also takes pictures.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), folder = root + '/extensions/apps/posts/page'

const light = { canvas: '#ffffff', surface: '#f7f7f8', raised: '#ffffff', ink: '#1f1f23', muted: '#71717a', line: '#e4e4e7', accent: '#7547d1', accentSoft: '#f0eafb', button: '#1f1f23', buttonText: '#ffffff', danger: '#c02b3c', dangerSoft: '#fdecee' }
const dark = { ...light, canvas: '#18181b', surface: '#222226', raised: '#27272a', ink: '#f4f4f5', muted: '#a1a1aa', line: '#3a3a40', button: '#f4f4f5', buttonText: '#18181b', danger: '#ff8b98', dangerSoft: '#43222a' }

/** A Host with one post. Its answers have the form of `cards.Post`. */
function pretendHost(limits) {
  const state = { version: 1, text: 'The workshop is full. Thank you all!', alt: 'A table with cups', pictures: true, targets: Object.keys(limits).map(connection => ({ connection, on: true, text: null })) }
  const view = () => ({
    id: 'post-1', hash: 'v' + state.version, state: 'waiting', text: state.text, pictures: state.pictures ? [{ hash: 'cup', name: 'cups.jpg', alt: state.alt, width: 900, height: 600 }] : [],
    targets: state.targets.map(({ connection, on, text }) => {
      const shown = text ?? state.text, length = [...shown].length, limit = limits[connection]
      return { connection, service: connection, network: connection[0].toUpperCase() + connection.slice(1), name: 'Mia Example', handle: '@mia.example', avatar: false, on, own: text !== null, text: shown, parts: [{ text: shown }], length, limit, state: 'waiting',
        pictures: state.pictures ? [{ id: 'cup-' + connection, alt: state.alt, width: 900, height: 600 }] : [], ...(length > limit && { problem: { text: '{count} characters too many', values: { count: length - limit } } }) }
    }),
  })
  const calls = []
  return { state, view, calls, call(name, args) {
    calls.push({ name, args })
    if (name === 'post_picture') return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#cdb8a3"/><circle cx="450" cy="300" r="150" fill="#fff"/></svg>')
    if (name === 'post_edit') {
      if (args.version !== 'v' + state.version) return JSON.stringify({ changed: true, post: view() })
      state.version++; state.text = args.text; state.targets = args.targets; state.pictures = args.pictures.length > 0; state.alt = args.pictures[0]?.alt ?? state.alt
      return JSON.stringify({ post: view() })
    }
    assert.equal(name, 'post_read')
    return JSON.stringify(args.id ? view() : { posts: [view()] })
  } }
}

async function main() {
  const { environmentScript, shellSDKScript } = await import(pathToFileURL(root + '/build/apps/sdk/shell.ts'))
  const server = http.createServer(async (request, response) => {
    const name = new URL(request.url, 'http://localhost').pathname
    if (name === '/frame') { response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><style>body{margin:0}iframe{display:block;width:100%;border:0}</style>'); return }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(name)]
    if (!type) { response.writeHead(404).end(); return }
    response.writeHead(200, { 'Content-Type': type }).end(await fs.readFile(folder + name))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
  const errors = []
  async function open({ host, input, place = 'chat', width = 460, height = 640, colors = light, language = 'en', touch = false }) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch }), page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => errors.push(String(error)))
    const said = []
    await page.exposeFunction('hostCall', (method, args) => {
      if (method === 'error') errors.push(args.message)
      if (method === 'tools.call') return host.call(args.name, args.args)
      said.push([method, args]); return null
    })
    const environment = { dark: colors === dark, colors, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, textScale: 1, language, reducedMotion: true }
    await page.addInitScript(`window.kami={tools:{call:(name,args)=>hostCall('tools.call',{name,args})},__call:(method,args)=>hostCall(method,args)};window.kamiReceive=()=>{};` + environmentScript(environment, { place, input }) + shellSDKScript)
    await page.goto(base + '/index.html')
    return { page, said, saving: () => said.filter(([method]) => method === 'ui.saving').at(-1)?.[1].on, input: value => page.evaluate(value => window.kamiReceive({ channel: 'kami-app-input', value }), value), shot: name => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/posts-app-${name}.png` }) }
  }
  const until = async (what, test) => { const end = Date.now() + 5000; while (!await test()) { if (Date.now() > end) throw Error('Not in time: ' + what); await new Promise(resolve => setTimeout(resolve, 30)) } }
  try {
    const host = pretendHost({ bluesky: 60, x: 280, instagram: 2200 })
    const chat = await open({ host, input: { post: 'post-1', version: 'v1' } }), { page } = chat
    const card = name => page.getByRole('article', { name })
    await card('Bluesky').getByText('Thank you all!', { exact: false }).waitFor()
    await until('the first drawing', () => chat.saving() === false)
    await chat.shot('waiting')

    // What is typed shows in the other previews at once, and is saved by itself, once.
    await card('Bluesky').getByRole('button', { name: 'Edit' }).click()
    const field = page.getByRole('textbox', { name: 'Text for Bluesky' })
    assert.equal(await field.evaluate(node => node === document.activeElement), true)
    await field.evaluate(node => { window.field = node })
    await field.pressSequentially(' More dates soon.')
    assert.equal(chat.saving(), true)
    await card('X').getByText('More dates soon.', { exact: false }).waitFor()
    await until('saving', () => chat.saving() === false)
    assert.equal(host.state.text, 'The workshop is full. Thank you all! More dates soon.')
    assert.equal(await field.evaluate(node => node === window.field && node === document.activeElement), true, 'the field stays the same one')
    // Too long for one network: it is said there, and only there.
    await field.pressSequentially(' And more.')
    await card('Bluesky').getByText('characters too many', { exact: false }).waitFor()
    assert.equal(await card('X').getByText('characters too many', { exact: false }).count(), 0)
    await chat.shot('editing')
    // One network gets a text of its own.
    await card('Bluesky').getByRole('button', { name: 'Write another text for Bluesky' }).click()
    await page.getByRole('textbox', { name: 'Text for Bluesky' }).fill('Full. Thank you!')
    await page.getByRole('textbox', { name: 'What the picture shows' }).fill('Six cups on a table')
    await card('Bluesky').getByRole('button', { name: 'Save' }).click()
    await until('saving', () => chat.saving() === false)
    assert.equal(host.state.targets[0].text, 'Full. Thank you!'); assert.equal(host.state.alt, 'Six cups on a table')
    assert.match(host.state.text, /And more\.$/)
    // Cancel brings back what was there before Edit, also when it was saved in between.
    const kept = host.state.text
    await card('X').getByRole('button', { name: 'Edit' }).click()
    await page.getByRole('textbox', { name: 'Text for X' }).fill('Something else')
    await until('saving', () => host.state.text === 'Something else')
    await card('X').getByRole('button', { name: 'Cancel' }).click()
    await until('going back', () => host.state.text === kept && chat.saving() === false)
    // A network that is unticked stays out.
    await card('Instagram').getByRole('checkbox').uncheck()
    await until('unticking', () => host.state.targets[2].on === false)
    await card('Instagram').getByRole('button', { name: 'Edit' }).waitFor({ state: 'detached' })

    // Kami changes the post: without edits it is simply shown.
    host.state.text = 'Kami wrote this.'; host.state.version++
    await chat.input({ post: 'post-1', version: 'v' + host.state.version })
    await card('X').getByText('Kami wrote this.').waitFor()
    // With edits the owner decides, and Kami's button waits until then.
    await card('X').getByRole('button', { name: 'Edit' }).click()
    host.state.text = 'Kami wrote again.'; host.state.version++
    await page.getByRole('textbox', { name: 'Text for X' }).fill('I wrote this.')
    await page.getByText('Kami changed this post in the meantime.').waitFor()
    assert.equal(chat.saving(), true)
    await page.getByRole('button', { name: 'Use mine' }).click()
    await until('my text', () => host.state.text === 'I wrote this.' && chat.saving() === false)

    // An invented post for a look at it, alone on the full screen, in the dark and in another language.
    const all = await open({ host, input: { example: true }, place: 'page', width: 1300, height: 1500 })
    await all.page.getByRole('article', { name: 'Facebook Page' }).waitFor(); await all.shot('all')
    const night = await open({ host, input: { example: true }, place: 'page', width: 390, height: 1500, colors: dark, language: 'de', touch: true })
    await night.page.getByRole('article', { name: 'Bluesky' }).getByRole('button', { name: 'Bearbeiten' }).waitFor(); await night.shot('phone-dark')
    const phone = await open({ host, input: { example: true }, width: 360, height: 520, touch: true })
    await phone.page.getByRole('article', { name: 'Bluesky' }).waitFor(); await phone.shot('phone-chat')
    // Opened by itself it lists the posts, and goes into one.
    const list = await open({ host, place: 'page', width: 700, height: 600 })
    await list.page.getByRole('button', { name: /I wrote this/ }).click()
    await list.page.getByRole('article', { name: 'X' }).waitFor()
    assert.deepEqual(errors, [])
    console.log('Posts App journey passed: typing, own text, alt text, cancel, ticks, changes by Kami, list and example')
  } catch (error) { if (errors.length) console.error(errors); throw error } finally { await browser.close(); server.closeAllConnections(); server.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
