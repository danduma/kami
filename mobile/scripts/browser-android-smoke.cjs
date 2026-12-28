// The card of a browser on a real phone: words, live page, opened and closed, in the light and the dark theme.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   BROWSER_ANDROID_SERIAL=<serial> [CHROME_PATH=...] node mobile/scripts/browser-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { createInterface } = require('node:readline')

/** A Host with one chat, in a process of its own, because the phone is inspected synchronously. */
async function serve() {
  const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs'), { pictures, story } = require('../../frontend/tests/browserPages.cjs')
  const { chromium } = require('../../desktop/node_modules/playwright'), host = fakeHost(), token = 'synthetic-phone'
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH }) }), pages = await pictures(browser)
  await browser.close()
  const kami = story(event => host.tell('plugin.event', event), main), site = 'https://www.stay.example/rooms/'
  const asked = []
  const steps = {
    start() { kami.does('navigate', { url: site + 1 }) },
    page() { kami.at(site + 1); kami.frame(pages.first); kami.does('snapshot', {}, { refs: { e1: { name: 'Reserve' } } }); kami.does('click', { selector: '@e1' }) },
    frames() { for (let i = 0; i < 24; i++) setTimeout(() => kami.frame(i % 2 ? pages.first : pages.again), i * 120) },
    next() { kami.at(site + 2); kami.frame(pages.second); kami.does('fill', { selector: 'input', value: 'hunter2' }) },
    wide() { kami.at('https://ledger.example/invoices'); kami.frame(pages.wide); kami.does('scroll') },
  }
  const events = [['user/message', { id: 'ask', blocks: [{ id: 'q', type: 'text', text: 'Check the exact price of the garden room.' }] }], ['turn/start', { turn: 1 }],
    ['assistant/message', { turn: 1, step: 1, message: { id: 'reply', blocks: [{ id: 'b', type: 'text', text: 'I am looking at it now.' }] } }]].map(([type, data], at) => ({ seq: 100 + at, time: Date.now(), type, data }))
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/test/asked') return reply(200, asked.splice(0))
    if (at.startsWith('/test/')) { steps[at.slice(6)](); return reply(200, {}) }
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/plugins/streams/request') {
      const { message } = JSON.parse(text)
      if (message.action === 'show') return reply(200, { browsers: [] })
      asked.push(...message.action === 'input' ? message.events : [message.action]); return reply(200, { accepted: true })
    }
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events, before: null, throughSeq: 102, queue: [], questions: [], drafts: [] })
    const result = host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.BROWSER_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-browser-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/browser-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number)
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
const named = (list, what) => list.filter(node => [node.text, node['content-desc'], node['resource-id']].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
async function find(what, also = () => true) {
  for (const end = Date.now() + 40_000; Date.now() < end; await wait(250)) { const node = named(nodes(), what).find(also); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
const press = node => { const [left, top, right, bottom] = rect(node); input('tap', (left + right) >> 1, (top + bottom) >> 1) }

/** Starts the app again in one theme. */
async function open(theme) {
  adb('shell', 'am', 'force-stop', app); write('theme.txt', theme); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
}

async function run() {
  assert.ok(serial, 'Set BROWSER_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, BROWSER_FIXTURE: '1' } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim()
  const [width] = adb('shell', 'wm', 'size').match(/\d+x\d+/)[0].split('x').map(Number), passed = text => console.log('✓ ' + text)
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    press(await find('Password', node => node.class === 'android.widget.EditText')); input('text', 'synthetic'); input('keyevent', '66')
    const words = /I am looking at it now/, step = name => fetch(origin + '/test/' + name, { method: 'POST' })
    await find(words); await wait(800)
    await step('start'); await find('Opening stay.example'); await find('Open browser'); await wait(500); shot('waiting')
    await step('page'); await find('stay.example'); await find('Pressing “Reserve”'); await wait(700); shot('light')
    passed('the card says what Kami does, over the live page')
    // Single pictures while many come in: each of them must show a page.
    await step('frames'); for (let i = 0; i < 4; i++) { await wait(150); shot('frame-' + i) }
    await wait(1500); await step('next'); await find('Typing on the page'); assert.ok(!named(nodes(), /hunter2/).length, 'what is typed is never shown'); await wait(700); shot('next-page')
    press(await find('Open browser')); await find('Collapse browser'); await wait(900); shot('open'); input('keyevent', 'KEYCODE_BACK'); await find('Open browser')
    passed('it opens on the full screen, and Back closes it')

    const asked = async () => { await wait(900); return (await fetch(origin + '/test/asked')).json() }, typed = events => events.filter(event => event.eventType === 'char').map(event => event.text).join(''), keys = events => events.filter(event => event.eventType === 'keyDown').map(event => event.key)
    press(await find('Open browser')); await asked(); press(await find('Take over')); await find('You are using the browser. Kami waits.'); assert.deepEqual(await asked(), ['hold'])
    const area = await find(/browser-page$/), [left, top, right, bottom] = rect(area), at = [Math.round(left + (right - left) * .5), Math.round(top + (bottom - top) * .25)]
    input('tap', ...at); let got = await asked(); assert.deepEqual(got.map(event => event.eventType), ['mousePressed', 'mouseReleased']); assert.ok(Math.abs(got[0].x - 250) < 6 && Math.abs(got[0].y - 207) < 8, JSON.stringify(got[0]))
    input('swipe', at[0], Math.round(top + (bottom - top) * .7), ...at, 400); got = await asked(); assert.ok(got.length && got.every(event => event.eventType === 'mouseWheel') && got.reduce((all, event) => all + event.deltaY, 0) > 250, JSON.stringify(got))
    press(await find('Keyboard')); await wait(900); input('text', 'horse7'); got = await asked(); assert.equal(typed(got), 'horse7'); shot('taken')
    input('keyevent', '67'); assert.deepEqual(keys(await asked()), ['Backspace']); input('keyevent', '66'); assert.deepEqual(keys(await asked()), ['Enter'])
    press(await find('Tab')); press(await find('Delete the last letter')); assert.deepEqual(keys(await asked()), ['Tab', 'Backspace'])
    assert.ok(!named(nodes(), /horse/).length, 'what is typed is only on the page')
    passed('the owner uses the page: presses, scrolls and types')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await wait(1500); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity'); await find('Give back'); assert.ok(!(await asked()).includes('release'), 'the app behind another one keeps the browser')
    press(await find('Give back')); await find('Take over'); assert.deepEqual(await asked(), ['release'])
    press(await find('Take over')); await find('Give back'); await asked(); press(await find('Collapse browser')); await find('Open browser'); assert.deepEqual(await asked(), ['release'])
    passed('Give back and closing the view return it, another app in front does not')
    await step('wide'); await find('ledger.example'); await find('Scrolling'); await wait(900); shot('wide')
    await open('dark'); await find(words); await wait(1500); await step('page'); await find('Pressing “Reserve”'); await wait(900); shot('dark'); await step('wide'); await find('Scrolling'); await wait(900); shot('wide-dark')
    passed('a desktop page, and the dark theme')
    press(await find('Close browser preview')); await wait(700); assert.ok(!named(nodes(), 'Open browser').length, 'it can be put away')
    passed('the card can be closed')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally { if (moving === 'null') adb('shell', 'settings', 'delete', 'global', motion); else adb('shell', 'settings', 'put', 'global', motion, moving); try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } host.kill() }
}

if (process.env.BROWSER_FIXTURE) void serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
