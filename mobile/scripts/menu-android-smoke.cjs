// The menu of a message on a real phone: a held message has the reactions over it and the actions under it, and Select begins
// Android's own selection at the word that was held, which a tap ends.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   MENU_ANDROID_SERIAL=<serial> node mobile/scripts/menu-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { createInterface } = require('node:readline')

/** A Host with one chat, in a process of its own, because the phone is inspected synchronously. */
function serve() {
  const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs'), looks = require('../../frontend/tests/fixtures/themesHost.cjs').themesHost(), host = fakeHost(), token = 'synthetic-phone'
  let seq = 100
  const events = [], add = (type, data) => events.push({ seq: ++seq, time: Date.now(), type, data })
  const user = (id, text) => add('user/message', { id, blocks: [{ id: 'b-' + id, type: 'text', text }] })
  const kami = (id, turn, ...texts) => {
    add('turn/start', { turn })
    add('assistant/message', { turn, step: 1, message: { id, blocks: texts.map((text, at) => ({ id: 'b-' + id + at, type: 'text', text })) } })
    add('turn/end', { turn, reason: { kind: 'completed' } })
  }
  const reactions = []
  user('ask', 'How does the garden look?')
  kami('long', 1, 'Here is the whole round, bed by bed:\n\n' + ['The **beans** by the fence have climbed to the top wire and carry the first pods.', 'The lettuce in the shade is ready, and the outer leaves can be picked tomorrow.', 'The [tomatoes](https://example.com) want more water, because the barrel ran empty twice.', 'The strawberries are done for this year; their runners could root in pots.', 'The pumpkin has reached the path and should be led back to the compost.'].map(line => '- ' + line + ' It is worth a look in the evening, when the sun is off that corner and the ground still holds some warmth.').join('\n') + '\n\nThe harvest calendar says **Saturday** for the plums.')
  user('thanks', 'Thanks, pick the lettuce')
  kami('short', 2, 'Lettuce goes on the list.')
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (at === '/qa/reactions') return reply(200, reactions)
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events, before: null, throughSeq: seq, queue: [], questions: [], drafts: [], marks: {} })
    if (at.endsWith('/reaction')) { reactions.push(JSON.parse(text).emoji); return reply(200, {}) }
    const result = at.startsWith('/v1/themes') ? looks.answer(request.method, url, text) : host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.MENU_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-menu-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/menu-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number)
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))])))
}
const named = (list, what) => list.filter(node => [node.text, node['content-desc'], node['resource-id']].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
async function find(what, also = () => true) {
  for (const end = Date.now() + 40_000; Date.now() < end; await wait(250)) { const node = named(nodes(), what).find(also); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
/** Only the text in which something is selected has the focus. Android's own bar over it cannot be read here. */
const selected = (what, on = true) => find(what, node => node.class === 'android.widget.TextView' && node.focused === String(on)).then(() => wait(500))
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
/** Where something is once the screen has come to rest. */
async function still(what) {
  for (let last = '', tries = 0; tries < 12; tries++) { const node = await find(what); if (node.bounds === last) return rect(node); last = node.bounds; await wait(200) }
  throw Error('It does not come to rest: ' + what)
}
const press = node => { const [left, top, right, bottom] = rect(node); input('tap', (left + right) >> 1, (top + bottom) >> 1) }

/** Starts the app again in one theme. */
async function open(theme) {
  adb('shell', 'am', 'force-stop', app); write('theme.txt', theme); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
}

async function run() {
  assert.ok(serial, 'Set MENU_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, MENU_FIXTURE: '1' } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim()
  const [width] = adb('shell', 'wm', 'size').match(/\d+x\d+/)[0].split('x').map(Number), passed = text => console.log('✓ ' + text)
  try {
    adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'); adb('shell', 'wm', 'dismiss-keyguard'); adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    const edit = node => node.class === 'android.widget.EditText'
    press(await find('Password', edit)); input('text', 'synthetic'); input('keyevent', '66')
    await find('Lettuce goes on the list.'); await wait(900)
    const hold = (x, y) => input('swipe', Math.round(x), Math.round(y), Math.round(x), Math.round(y), 700)
    const parts = async () => { const menu = await find('Reply'); return { menu, list: nodes() } }
    const reactions = async () => (await fetch(origin + '/qa/reactions', { headers: { connection: 'close' } })).json()
    const box = async () => (await find(/./, edit)).text

    const short = rect(await find('Lettuce goes on the list.')); hold(short[0] + 60, (short[1] + short[3]) / 2)
    let { list } = await parts(); await wait(500); shot('short')
    assert.ok(['Reply', 'Copy', 'Select', 'Why this?', 'Give feedback', 'More reactions'].every(label => named(list, label).length), 'all of the menu')
    assert.ok(rect(named(list, 'React 👍')[0])[3] <= short[1] && (rect(named(list, 'Reply')[0])[1] >= short[3] || rect(named(list, 'Give feedback')[0])[3] <= short[1]), 'the message is not covered')
    passed('a short message has the menu beside it')
    press(await find('More reactions')); await wait(700); shot('more'); press(await find('React 🍀')); await wait(500)
    assert.deepEqual(await reactions(), ['🍀']); assert.ok(named(nodes(), /^🍀/).length); passed('any emoji can be put on it')

    input('swipe', width >> 1, 900, width >> 1, 1500, 500); await wait(900)
    const line = await still(/^The strawberries are done/), at = { x: line[0] + (line[2] - line[0]) * .45, y: line[1] + (line[3] - line[1]) * .4 }
    hold(at.x, at.y); await find('Select'); await wait(500); shot('long')
    press(await find('Select')); await selected(/^The strawberries/); shot('selected')
    assert.equal(named(nodes(), 'Give feedback').length, 0); assert.deepEqual(rect(await find(/^The strawberries/)), line, 'the chat did not move')
    adb('shell', 'input', 'keyevent', 'KEYCODE_COPY'); await selected(/^The strawberries/, false); shot('copied')
    const field = await find(/Message/, edit); press(field); await wait(900); input('keyevent', 'KEYCODE_PASTE'); await wait(500)
    const word = await box(); assert.match(word, /^[\w;.,]+$/, 'one word: ' + word); assert.ok('The strawberries are done for this year; their runners could root in pots. It is worth a look in the evening, when the sun is off that corner and the ground still holds some warmth.'.includes(word), word)
    passed('Select begins at the held place, and copied “' + word + '”')

    for (let step = 0; step < 14; step++) input('keyevent', '67')
    input('keyevent', '4'); await wait(900)
    await open('dark'); await find('Lettuce goes on the list.'); await wait(900)
    const own = rect(await find('Thanks, pick the lettuce')); hold((own[0] + own[2]) / 2, (own[1] + own[3]) / 2)
    await find('Select'); await wait(500); shot('own'); assert.equal(named(nodes(), 'More reactions').length, 0)
    input('keyevent', '4'); await wait(600); assert.equal(named(nodes(), 'Reply').length, 0); passed('Back closes the menu of an own message')
    const again = rect(await find('Lettuce goes on the list.')), middle = (again[1] + again[3]) / 2
    for (const end of ['tap', 'back']) {
      hold(again[0] + 60, middle); await find('Select'); await wait(400); if (end === 'tap') shot('dark')
      press(await find('Select')); await selected('Lettuce goes on the list.'); shot('dark-' + end)
      if (end === 'tap') adb('shell', 'input', 'tap', String(width >> 1), String(own[1] - 40)); else adb('shell', 'input', 'keyevent', '4')
      await selected('Lettuce goes on the list.', false)
    }
    shot('ended'); passed('a tap and Back end the selection')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally { if (moving === 'null') adb('shell', 'settings', 'delete', 'global', motion); else adb('shell', 'settings', 'put', 'global', motion, moving); try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } host.kill() }
}

if (process.env.MENU_FIXTURE) serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
