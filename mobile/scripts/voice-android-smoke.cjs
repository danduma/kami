// A voice message on a real phone while the server is away: recording begins at once, the recording waits, is still there after
// the app was closed, and goes out once when the server is back. The Host is simulated, and the words are not what the phone hears.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   VOICE_ANDROID_SERIAL=<serial> node mobile/scripts/voice-android-smoke.cjs [folder for the pictures]
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { fakeHost } = require('../../frontend/tests/agentsJourney.cjs')

const serial = process.env.VOICE_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-voice-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/voice-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const picture = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
const named = (what, also = () => true) => nodes().find(node => (node.text === what || node['content-desc'] === what) && also(node))
async function find(what, also) {
  for (const end = Date.now() + 40_000; Date.now() < end; await wait(250)) { const node = named(what, also); if (node) return node }
  picture('missing'); throw Error('Not on the screen: ' + what)
}
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
const press = node => { const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number); input('tap', (left + right) >> 1, (top + bottom) >> 1) }
const until = async (what, ready) => { for (const end = Date.now() + 40_000; !ready(); await wait(100)) if (Date.now() > end) { picture('missing'); throw Error('It did not happen: ' + what) } }

async function run() {
  assert.ok(serial, 'Set VOICE_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fakeHost(), token = 'synthetic-phone', heard = [], sent = []
  let opened
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname, body = []
    for await (const chunk of request) body.push(chunk)
    const data = Buffer.concat(body), reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (at === '/v1/speech/settings') return reply(200, { source: 'chatgpt', localUrl: '', hasApiKey: false, chatgpt: true, models: [] })
    if (at === '/v1/speech/prepare') return reply(202, {})
    if (at === '/v1/speech/transcribe') { heard.push(data.length); return response.end(JSON.stringify({ text: 'Water the plants tomorrow.', final: true }) + '\n') }
    if (at.endsWith('/transcript')) opened ??= Date.now()
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    const json = /json/.test(request.headers['content-type']) && data.length ? JSON.parse(data) : undefined
    if (at.endsWith('/messages') && request.method === 'POST') { sent.push(json.content); return reply(202, { messageId: url.searchParams.get('messageId') ?? 'sent-' + sent.length }) }
    const result = host.answer(request.method, url, json)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = 'tcp:' + server.address().port, start = () => adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
  const away = is => { if (is) { adb('reverse', '--remove', port); server.closeAllConnections() } else adb('reverse', port, port) }
  // With less motion the screen can be read. A recording moves all the same: there the buttons are pressed where they are, and the pictures are for a person.
  const scale = 'transition_animation_scale', wasScale = adb('shell', 'settings', 'get', 'global', scale).trim()
  try {
    adb('shell', 'settings', 'put', 'global', scale, '0')
    away(false); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT', 'RECORD_AUDIO']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: 'http://127.0.0.1:' + server.address().port, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en'); write('theme.txt', 'light')
    start(); const password = node => node.class === 'android.widget.EditText'; await find('Password', password); await wait(1500); press(await find('Password', password)); await wait(800); input('text', 'synthetic'); input('keyevent', '66')
    await until('the chat opens', () => opened); await find('Dictate')

    const microphone = await find('Dictate'), [left, top, right, bottom] = microphone.bounds.match(/\d+/g).map(Number), send = microphone
    const stop = { bounds: `[${left - (right - left) - 8},${top}][${left - 8},${bottom}]` }

    away(true); await wait(3500); picture('away')
    press(microphone); await wait(2500); picture('recording')
    press(send); await wait(2500); picture('waiting')
    assert.deepEqual([heard.length, sent.length], [0, 0])

    adb('shell', 'am', 'force-stop', app); start(); await wait(7000); picture('opened-again')
    assert.deepEqual([heard.length, sent.length], [0, 0])
    away(false); await until('the message goes out', () => sent.length); await wait(3000); picture('sent')
    assert.deepEqual(sent, ['Water the plants tomorrow.']); assert.equal(heard.length, 1); assert.ok(heard[0] > 32000, 'the recording is whole: ' + heard[0])
    // It is gone from the phone, and does not go out again.
    adb('shell', 'am', 'force-stop', app); start(); await wait(7000); assert.deepEqual([heard.length, sent.length], [1, 1])

    // With the server there, and corrected before it goes out.
    press(microphone); await wait(2000); press(stop)
    await find('Water the plants tomorrow.', node => node.class === 'android.widget.EditText'); picture('text'); assert.equal(sent.length, 1)
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError/.test(errors), errors)
    console.log('✓ a voice message waits for the server; pictures in ' + out)
  } finally {
    try { if (wasScale === 'null') adb('shell', 'settings', 'delete', 'global', scale); else adb('shell', 'settings', 'put', 'global', scale, wasScale) } catch (error) { console.error('The animation scale was ' + wasScale, error) }
    try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } server.closeAllConnections(); server.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
