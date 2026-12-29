// The chat themes on a real phone: the menu, the row of looks with the chat behind it, a pattern, a scene and the standard look.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   THEMES_ANDROID_SERIAL=<serial> [THEMES_MODE=dark] node mobile/scripts/themes-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs')
const { themesHost } = require('../../frontend/tests/fixtures/themesHost.cjs')

const serial = process.env.THEMES_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-themes-ui.xml', mode = process.env.THEMES_MODE || 'light'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../work/tmp/themes-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
async function find(what, also = () => true) {
  for (const end = Date.now() + 30_000; Date.now() < end; await wait(200)) { const node = nodes().find(node => [node.text, node['content-desc']].includes(what) && also(node)); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
const middle = node => { const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number); return [(left + right) >> 1, (top + bottom) >> 1] }
const tap = async (what, also) => { const node = await find(what, also); input('tap', ...middle(node)); return node }
const shoot = async name => { await wait(900); fs.writeFileSync(path.join(out, name + '-' + mode + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 })) }
const until = async (check, what) => { for (const end = Date.now() + 8000; Date.now() < end; await wait(100)) if (check()) return; throw Error('Did not happen: ' + what) }

async function run() {
  assert.ok(serial, 'Set THEMES_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fakeHost(), looks = themesHost(), text = (id, value) => ({ id, type: 'text', text: value })
  host.add(main, 'user/message', { id: 'ask', blocks: [text('ask/0', 'Plan a weekend in Lisbon for two, please.')] })
  host.add(main, 'turn/start', { turn: 1 })
  host.add(main, 'assistant/message', { turn: 1, step: 1, message: { id: 'plan', blocks: [text('plan/0', 'Here is the plan for **Lisbon**, three days with little walking.\n\n- **Friday**: arrive at 14:20, dinner by the river\n- **Saturday**: tram 28, the castle, [a boat trip](https://example.com)\n- **Sunday**: market, then the train at 17:05')] } })
  host.add(main, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  host.add(main, 'user/message', { id: 'thanks', blocks: [text('thanks/0', 'Great, book it!')] })
  host.add(main, 'turn/start', { turn: 2 })
  host.add(main, 'assistant/message', { turn: 2, step: 1, message: { id: 'done', blocks: [text('done/0', 'Done. The tickets are in your mail.')] } })
  host.add(main, 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname, chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks), reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token: 'synthetic-phone', appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (looks.files.has(at)) {
      if (request.headers.authorization !== 'Bearer synthetic-phone') return reply(401, { error: 'sign_in_required' })
      return response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' }).end(looks.files.get(at))
    }
    const result = at.startsWith('/v1/themes') ? looks.answer(request.method, url, body) : host.answer(request.method, url, /json/.test(request.headers['content-type']) && body.length ? JSON.parse(body) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = 'tcp:' + server.address().port
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: 'http://127.0.0.1:' + server.address().port, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en'); write('theme.txt', mode)
    adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
    await tap('Password', node => node.class === 'android.widget.EditText'); input('text', 'synthetic'); input('keyevent', '66')
    const pick = async () => { await tap('Workspace menu'); await tap('Chat theme'); await find('Create with Kami') }
    await pick(); await shoot('sheet')
    // The chat behind the sheet shows each look at once, and nothing is saved before Apply.
    await tap('Travel'); await shoot('travel-tried'); assert.deepEqual(looks.chats, {})
    await tap('Coral'); await tap('Apply'); await until(() => looks.chats[main]?.theme === 'travel' && looks.chats[main].color === '#ff8a75', 'the choice'); await shoot('travel-coral')
    // What Kami sets shows without a restart.
    for (const slug of ['work', 'mountains', 'hills']) { looks.chats[main] = { theme: slug }; host.tell('themes.changed', {}); await wait(700); await shoot(slug) }
    // Back leaves it as it was.
    await pick(); await tap('Apply', node => node.enabled === 'false').catch(() => {}); input('keyevent', '4'); await wait(500); assert.deepEqual(looks.chats[main], { theme: 'hills' })
    await tap('Workspace menu'); await tap('Chat theme'); await tap('Create with Kami'); await find('Make a theme for this chat: '); await shoot('make')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
    console.log('✓ chat themes on the phone, ' + mode + ', pictures in ' + out)
  } finally { try { adb('reverse', '--remove', port); adb('shell', 'am', 'force-stop', app) } catch { /* The phone went away. */ } server.closeAllConnections(); server.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
