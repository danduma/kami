// The Map App by itself: its built page over a pretend Host, whose streets are empty unless LIVE=1 asks for the real ones.
//   node --test frontend/tests/mapApp.cjs     (needs the packages of build/apps; SHOTS=folder also takes pictures)
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { after, before, describe, test } = require('node:test')
const { pathToFileURL } = require('node:url')
const { chromium } = require('../../desktop/node_modules/playwright')
const root = path.resolve(__dirname, '../..'), work = root + '/work/tmp/map-app', folder = work + '/map/page'

const light = { canvas: '#ffffff', surface: '#f8f8fa', raised: '#f3f3f6', ink: '#202024', muted: '#74747d', line: '#eaeaf0', accent: '#7863be', accentSoft: '#f0ebfc', button: '#202024', buttonText: '#ffffff', danger: '#b5404d', dangerSoft: '#fff0f1' }
const dark = { canvas: '#141416', surface: '#1b1b1e', raised: '#222226', ink: '#ececf1', muted: '#a0a0aa', line: '#303037', accent: '#baa8f2', accentSoft: '#30293f', button: '#eeedf4', buttonText: '#202024', danger: '#ef929b', dangerSoft: '#382329' }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }

let server, browser, base, sdk, live, bridge, example
before(async () => {
  execFileSync(process.execPath, [root + '/build/apps/ready.mjs', root + '/extensions/apps', work, 'map'], { stdio: ['ignore', 'ignore', 'inherit'] })
  sdk = await import(pathToFileURL(root + '/build/apps/sdk/shell.ts'))
  live = (await import(pathToFileURL(root + '/build/apps/sdk/live.ts'))).liveSDKScript
  bridge = (await fs.readFile(root + '/internal/apps/runtime.go', 'utf8')).split('const bridgeJS = `')[1].split('`')[0]
  example = JSON.parse(await fs.readFile(root + '/extensions/apps/map/kami.json', 'utf8')).widget.example
  server = http.createServer(async (request, response) => {
    const name = path.normalize(new URL(request.url, 'http://localhost').pathname), type = types[path.extname(name)]
    const data = type && await fs.readFile(folder + name).catch(() => undefined)
    // The rules of a published page: nothing comes from another place.
    response.writeHead(data ? 200 : 404, { 'Content-Type': type ?? 'text/plain', 'Content-Security-Policy': "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data: blob:; worker-src 'self' data: blob:" }).end(data)
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  base = `http://127.0.0.1:${server.address().port}`
  browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) })
})
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); await fs.rm(work, { recursive: true, force: true }) })

async function open({ input = example, place = 'chat', width = 360, height = place === 'chat' ? 420 : 800, colors = light, language = 'en', touch = width < 600, offline = false, before: script = '', records = [] } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: process.env.SHOTS ? 2 : 1 }), page = await context.newPage()
  const errors = [], said = [], asked = []
  page.setDefaultTimeout(20000) // The map is drawn without a graphics card, beside whatever else runs.
  if (process.env.LOUD) { page.on('console', message => console.log(message.text())); page.on('requestfailed', request => console.log(request.url(), request.failure().errorText)) }
  page.on('pageerror', error => errors.push(String(error)))
  const reply = async ({ method, args }) => {
    if (method === 'fetch') {
      asked.push(args.url)
      if (offline) throw Error('No network')
      if (process.env.LIVE) { const answer = await fetch(args.url); return { status: answer.status, headers: Object.fromEntries([...answer.headers].map(([name, value]) => [name, [value]])), body: Buffer.from(await answer.arrayBuffer()).toString('base64') } }
      const body = args.url.endsWith('/planet') ? JSON.stringify({ tilejson: '3.0.0', maxzoom: 14, tiles: ['https://tiles.openfreemap.org/planet/1/{z}/{x}/{y}.pbf'] }) : ''
      return { status: body ? 200 : 204, headers: { 'Content-Type': ['application/json'] }, body: Buffer.from(body).toString('base64') }
    }
    if (method === 'records.list') return records.filter(record => record.collection === args.collection && (!args.id || record.id === args.id))
    if (method === 'records.get') { const found = records.find(record => record.collection === args.collection && record.id === args.id); if (!found) throw Error('not_found'); return found }
    if (method === 'records.mutate') { const made = args.changes.map(change => ({ collection: change.collection, id: change.id, value: change.value ?? {} })); records.push(...made); return made }
    said.push([method, args])
    return method === 'chat.send' ? 'sent' : null
  }
  await page.exposeFunction('kamiHost', async text => {
    const message = JSON.parse(text); let value = null, error
    try { value = await reply(message) } catch (failed) { error = failed.message }
    await page.evaluate(answer => window.kamiReceive(answer), { channel: 'kami-app-result', id: message.id, value, ...(error && { error }) }).catch(() => {})
  })
  const environment = { dark: colors === dark, colors, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, textScale: 1, language, reducedMotion: true }
  await page.addInitScript(`${script};window.ReactNativeWebView={postMessage:text=>{window.kamiHost(text)}};${bridge};${live};${sdk.environmentScript(environment, { place, input })}${sdk.shellSDKScript}`)
  await page.goto(base + '/index.html')
  return { page, errors, said, asked, records, close: () => context.close(), shot: async name => { if (process.env.SHOTS) { await page.waitForTimeout(process.env.LIVE ? 5000 : 300); await page.screenshot({ path: `${process.env.SHOTS}/map-${name}.png` }) } } }
}
const pin = (page, name) => page.getByRole('button', { name, exact: true })

describe('the Map App', { concurrency: 3 }, () => {
  test('the same source gives the same files in any folder, so that the phone app can have them inside', async () => {
    const other = work + '-in/another/folder', list = async place => Object.fromEntries(await Promise.all((await fs.readdir(place, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
      .map(async entry => [path.relative(place, path.join(entry.parentPath, entry.name)), (await fs.readFile(path.join(entry.parentPath, entry.name))).toString('base64')])))
    try {
      execFileSync(process.execPath, [root + '/build/apps/ready.mjs', root + '/extensions/apps', other, 'map'], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NODE_ENV: 'development' } })
      const [here, there] = await Promise.all([list(folder), list(other + '/map/page')])
      assert.deepEqual(Object.keys(there).sort(), Object.keys(here).sort())
      assert.deepEqual(Object.keys(here).filter(name => here[name] !== there[name]), [])
    } finally { await fs.rm(work + '-in', { recursive: true, force: true }) }
  })

  test('in a chat: a pin picks its card, a swipe picks its pin, and the choice is said in the chat', async () => {
    const { page, errors, said, asked, records, shot, close } = await open()
    const first = pin(page, '1. Casa Azul, €612'), third = pin(page, '3. River Rooms, €540'), card = name => page.getByRole('article').filter({ hasText: name })
    await first.waitFor()
    assert.equal(await first.getAttribute('aria-pressed'), 'true', 'the first place is picked at once')
    await shot('chat')
    await third.click()
    assert.equal(await card('River Rooms').getAttribute('aria-current'), 'true')
    await page.waitForFunction(() => { const box = [...document.querySelectorAll('.card')].at(-1).getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth })
    await page.waitForTimeout(900)
    await page.locator('.cards').evaluate(row => row.scrollTo({ left: 0 }))
    await page.waitForFunction(() => document.querySelector('.pin[aria-pressed=true]')?.getAttribute('aria-label').startsWith('1.'))
    // The page is as tall as Kami keeps free, and nothing in it is wider than the chat.
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth]), [420, 360])
    assert.equal(await card('Casa Azul').getByRole('link', { name: 'Google Maps' }).getAttribute('href'), 'https://www.google.com/maps/search/?api=1&query=Casa%20Azul%2C%20Lisbon%2C%20Portugal')
    await card('Casa Azul').getByRole('button', { name: 'Choose' }).click()
    await card('Casa Azul').getByRole('button', { name: 'Chosen' }).waitFor()
    assert.deepEqual(said.filter(([method]) => method === 'chat.send').map(([, args]) => args.text ?? args), ['I choose number 1, Casa Azul.'])
    assert.equal(records.length, 0, 'the Host keeps the map, so a phone has nothing to send')
    assert.ok(asked.length && asked.every(url => url.startsWith('https://tiles.openfreemap.org/')), asked.join('\n'))
    assert.deepEqual(errors, [])
    await close()
  })

  test('in a chat one finger leaves the map alone, and two move it', async () => {
    const { page, errors, close } = await open(), touch = await page.context().newCDPSession(page)
    const first = pin(page, '1. Casa Azul, €612'), where = async () => { await page.waitForTimeout(500); const { x, y } = await first.boundingBox(); return [x, y] }
    await first.waitFor()
    const drag = async (...fingers) => {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers.map(([x, y], id) => ({ x, y, id })) })
      for (let step = 1; step <= 8; step++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers.map(([x, y], id) => ({ x: x + step * 6, y: y + step * 6, id })) })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const before = await where(); await drag([120, 160]); const one = await where()
    assert.ok(Math.hypot(one[0] - before[0], one[1] - before[1]) < 2, 'one finger is for the chat')
    await drag([120, 150], [200, 190]); const two = await where()
    assert.ok(two[0] - before[0] > 20 && two[1] - before[1] > 20, `two fingers move it (${before} to ${two})`)
    // Picking what is still in sight moves nothing: the others stay there to compare.
    await page.getByRole('button', { name: 'Show all places' }).click(); const all = await where()
    await pin(page, '3. River Rooms, €540').click(); assert.ok(Math.abs((await where())[1] - all[1]) < 3)
    assert.deepEqual(errors, [])
    await close()
  })

  test('without a network the pins and cards are there, and it says what is missing', async () => {
    const { page, errors, close } = await open({ offline: true })
    await pin(page, '2. Hotel Miradouro, €705').waitFor()
    await page.getByText('The streets could not be loaded.').waitFor()
    assert.deepEqual(errors, [])
    await close()
  })

  test('where nothing can draw a map the places are cards', async () => {
    const { page, shot, close } = await open({ before: 'HTMLCanvasElement.prototype.getContext=()=>null' })
    await page.locator('.no-map .card').first().waitFor()
    await page.getByRole('link', { name: 'Google Maps' }).first().waitFor()
    await shot('no-map')
    await close()
  })

  test('pins that would lie over each other become numbers', async () => {
    const places = Array.from({ length: 12 }, (_, at) => ({ number: at + 1, name: 'Place ' + (at + 1), lat: 38.71 + at % 4 * 0.0006, lng: -9.14 + at * 0.0009, price: '€' + (500 + at) }))
    const { page, errors, shot, close } = await open({ input: { places: [...places, { number: 13, name: 'Far away', lat: 38.9, lng: -9.4 }], landmarks: [] } })
    await page.locator('.pin').nth(12).waitFor(); await page.locator('.pin.small').first().waitFor()
    assert.ok(await page.locator('.pin:not(.small)').count() >= 2)
    await shot('crowd')
    assert.deepEqual(errors, [])
    await close()
  })

  test('a place without a price is a number in an even ring', async () => {
    const { page, shot, close } = await open({ colors: dark, input: { places: [{ name: 'Casa Azul', lat: 38.7139, lng: -9.1334 }, { name: 'River Rooms', lat: 38.7069, lng: -9.1457 }, { name: 'Jardim', lat: 38.712, lng: -9.15, price: '€540' }] } })
    await pin(page, '1. Casa Azul').waitFor()
    for (const name of ['1. Casa Azul', '2. River Rooms']) {
      const [ring, disc] = await pin(page, name).evaluate(node => [node.firstElementChild, node.querySelector('i')].map(part => { const { left, right, top, bottom } = part.getBoundingClientRect(); return [left, right, top, bottom] }))
      const gaps = [disc[0] - ring[0], ring[1] - disc[1], disc[2] - ring[2], ring[3] - disc[3]]
      assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.6, name + ' ' + gaps)
    }
    await shot('no-price')
    await close()
  })

  test('as a page: a list beside the map, and the maps of before', async () => {
    const wide = await open({ place: 'page', width: 1180, height: 760, language: 'de' })
    await pin(wide.page, '1. Casa Azul, €612').waitFor()
    await wide.page.getByRole('article').nth(2).waitFor(); await wide.shot('wide')
    assert.deepEqual(wide.said.find(([method]) => method === 'ui.title' || method === 'ui.setTitle')?.[1], { title: example.title })
    await wide.close()
    const night = await open({ place: 'page', width: 390, height: 800, colors: dark })
    await pin(night.page, '1. Casa Azul, €612').waitFor(); await night.shot('dark'); await night.close()
    const alone = await open({ place: 'page', input: null })
    await alone.page.getByText('Ask Kami for places', { exact: false }).waitFor()
    await alone.close()
    const later = await open({ place: 'page', input: null, records: [{ collection: 'maps', id: 'map-1', value: { at: Date.UTC(2027, 4, 3), input: example } }] })
    await later.page.getByRole('button', { name: example.title }).click()
    await pin(later.page, '1. Casa Azul, €612').waitFor()
    await later.close()
  })
})
