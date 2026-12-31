// Topics and chats are arranged with a finger on a real phone, a slanted swipe opens their list, which comes back as it was
// left, and the dots stand beside the emoji while Kami writes.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   ORDER_ANDROID_SERIAL=<serial> node mobile/scripts/order-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { createInterface } = require('node:readline')

/** The Host of the web's journey, in a process of its own, because the phone is inspected synchronously. */
function serve() {
  const { orderHost, main } = require('../../frontend/tests/orderJourney.cjs'), host = orderHost(), token = 'synthetic-phone'
  // Enough to scroll, since a list that scrolls also wants the finger.
  const long = Array.from({ length: 60 }, (_, at) => 'Stop ' + (at + 1) + ' of the journey').join('\n')
  const events = [['turn/start', { turn: 1 }], ['user/message', { id: 'stops', blocks: [{ id: 's', type: 'text', text: long }] }], ['user/message', { id: 'ask', blocks: [{ id: 'q', type: 'text', text: 'When does the train leave?' }] }]].map(([type, data], at) => ({ seq: 100 + at, time: Date.now(), type, data }))
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/test/saved') return reply(200, { saved: host.saved, topics: Object.fromEntries(host.rows.map(row => [row.title, row.topic ?? ''])) })
    if (at === '/test/sign') { host.tell('chat.sign', { messageId: 'ask', emoji: '🚆' }, main); return reply(200, {}) }
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events, before: null, throughSeq: 99 + events.length, queue: [], questions: [], drafts: [] })
    const result = host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.ORDER_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-order-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/order-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number)
/** What is on the screen. A row also says when its last message came, or how many chats are in it, which is left out here. */
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value.replace(/(, Chats: \d+)?(, Dec 20)?$/, '')])))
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
  assert.ok(serial, 'Set ORDER_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, ORDER_FIXTURE: '1' } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim(), passed = text => console.log('✓ ' + text)
  const test = async name => (await fetch(origin + '/test/' + name)).json()
  const titles = /^(Garden|Travel|Work|Garden chat|Travel chat|Night trains|Packing list|Hotels by the sea|Old roses|A cake for Robin|Bicycle repair|Chess openings)$/
  /** The rows as they stand on the screen. */
  const seen = () => nodes().filter(node => titles.test(node['content-desc'] ?? '')).sort((a, b) => rect(a)[1] - rect(b)[1]).map(node => node['content-desc'])
  const listed = async wanted => { let now; for (const end = Date.now() + 12_000; Date.now() < end; await wait(300)) { now = seen(); if (now.join() === wanted.join()) return; } assert.deepEqual(now, wanted) }
  const middle = node => { const [left, top, right, bottom] = rect(node); return [left + 150, (top + bottom) >> 1, bottom - top, right] }
  /** Holds a row, moves it to a part of another one, and lets go. `during` looks at it before that. */
  async function drag(name, onto, part, during) {
    const [x, y] = middle(await find(name)), [, goal, height] = middle(await find(onto)), end = Math.round(goal + height * part)
    const steps = Array.from({ length: 6 }, (_, at) => `input motionevent MOVE ${x} ${Math.round(y + (end - y) * (at + 1) / 6)}`)
    input('motionevent', 'DOWN', x, y); await wait(500); adb('shell', steps.join('; ')); await wait(400); await during?.(); adb('shell', 'input', 'motionevent', 'UP', String(x), String(end)); await wait(500)
  }
  /** Goes to the end of the list. Near its lower edge a held row would scroll it on, and land further down. */
  const toEnd = async () => { input('swipe', 400, 1500, 400, 900, 250); await wait(900) }
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    press(await find('Password', node => node.class === 'android.widget.EditText')); input('text', 'synthetic'); input('keyevent', '66')
    await find(/When does the train leave/); await find(/is writing$/); await wait(600); shot('dots')
    const width = () => { const [left, , right] = rect(named(nodes(), /is writing$/)[0]); return right - left }, before = width()
    await test('sign'); await wait(900); shot('emoji'); assert.ok(width() > before * 1.3, 'the bubble has room for the emoji and the dots')
    passed('the dots stand beside the emoji')

    // A thumb moves in an arc. `across` and `down` are what a quick swipe covers, in pixels.
    const swipe = async (across, down) => { input('swipe', 380, 1100, 380 + across, 1100 + down, 130); await wait(900); return !!named(nodes(), 'Travel').length }
    for (const [across, down] of [[500, 0], [480, 200], [480, -200], [420, 380], [420, -380]]) {
      assert.ok(await swipe(across, down), `a swipe of ${across} across and ${down} down opens the list`)
      input('keyevent', 'KEYCODE_BACK'); await wait(700); assert.ok(!named(nodes(), 'Travel').length, 'the list is closed again')
    }
    for (const [across, down] of [[200, 500], [200, -500], [0, 500]]) assert.ok(!await swipe(across, down), `a scroll of ${across} across and ${down} down leaves it closed`)
    passed('slanted swipes open the list, and scrolling does not')

    press(await find('workspace-menu-button')); await find('Travel'); await wait(500); shot('list')
    const side = ['Old roses', 'A cake for Robin', 'Bicycle repair', 'Chess openings']
    await listed(['Garden', 'Travel', 'Work', ...side])
    await drag('Work', 'Garden', -.3, () => shot('topic')); await listed(['Work', 'Garden', 'Travel', ...side]); assert.deepEqual((await test('saved')).saved.at(-1), { topics: ['work', 'garden', 'travel'] })
    passed('a topic is held and dragged to another place')
    press(await find('Travel')); const trips = ['Travel chat', 'Night trains', 'Packing list', 'Hotels by the sea']; await listed(['Work', 'Garden', 'Travel', ...trips, ...side])
    await drag('Travel', 'Work', -.3, () => shot('topic-with-chats')); await listed(['Travel', ...trips, 'Work', 'Garden', ...side])
    passed('its chats come along')
    await drag('Hotels by the sea', 'Night trains', -.3); await listed(['Travel', 'Travel chat', 'Hotels by the sea', 'Night trains', 'Packing list', 'Work', 'Garden', ...side])
    await toEnd()
    await drag('Old roses', 'Bicycle repair', .3, () => shot('chat')); await listed(['Travel', 'Travel chat', 'Hotels by the sea', 'Night trains', 'Packing list', 'Work', 'Garden', 'A cake for Robin', 'Bicycle repair', 'Old roses', 'Chess openings'])
    passed('chats are dragged within a topic and among the side chats')
    await drag('Chess openings', 'Garden', .3, () => shot('into')); await listed(['Travel', 'Travel chat', 'Hotels by the sea', 'Night trains', 'Packing list', 'Work', 'Garden', 'Garden chat', 'Chess openings', 'A cake for Robin', 'Bicycle repair', 'Old roses'])
    await toEnd()
    await drag('Night trains', 'A cake for Robin', .3); await listed(['Travel', 'Travel chat', 'Hotels by the sea', 'Packing list', 'Work', 'Garden', 'Garden chat', 'Chess openings', 'A cake for Robin', 'Night trains', 'Bicycle repair', 'Old roses'])
    const { topics, saved } = await test('saved'); assert.equal(topics['Chess openings'], 'garden'); assert.equal(topics['Night trains'], ''); shot('arranged')
    passed('a chat is dragged into a topic, and another one out of it')

    const left = ['Travel', 'Travel chat', 'Hotels by the sea', 'Packing list', 'Work', 'Garden', 'Garden chat', 'Chess openings', 'A cake for Robin', 'Night trains', 'Bicycle repair', 'Old roses']
    const again = async () => { press(await find('workspace-menu-button')); await find('Travel') }
    input('keyevent', 'KEYCODE_BACK'); await wait(700); await again(); await listed(left)
    press(await find('Garden')); const folded = left.filter(name => name !== 'Chess openings' && name !== 'Garden chat'); await listed(folded)
    await open('light'); const start = await find(/^(Password|workspace-menu-button)$/)
    if (named([start], 'Password').length) { press(await find('Password', node => node.class === 'android.widget.EditText')); input('text', 'synthetic'); input('keyevent', '66') }
    await again(); await listed(folded)
    passed('the list comes back as it was left, also after a new start')

    const [x, y] = middle(await find('Bicycle repair')); input('swipe', x, y, x, y, 700); await find('Rename chat'); shot('menu'); input('keyevent', 'KEYCODE_BACK'); await wait(500)
    input('swipe', x, y, x, y - 500, 250); await wait(700); assert.equal((await test('saved')).saved.length, saved.length, 'a scroll moves nothing')
    passed('held without moving it opens its menu, and a scroll moves nothing')
    press(await find('Bicycle repair')); await wait(900); assert.ok(!named(nodes(), 'Packing list').length, 'a tap still opens the chat')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally {
    host.kill(); try { adb('shell', 'am', 'force-stop', app); adb('reverse', '--remove', port) } catch { /* The phone is gone. */ }
    adb('shell', ...moving === 'null' ? ['settings', 'delete', 'global', motion] : ['settings', 'put', 'global', motion, moving])
  }
}
if (process.env.ORDER_FIXTURE) serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
