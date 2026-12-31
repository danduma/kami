// The chat says on a real phone who writes the next answer, and keeps a changed choice however the list is closed.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   MODEL_ANDROID_SERIAL=<serial> node mobile/scripts/model-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { createInterface } = require('node:readline')

/** The Host of the web's journey, with models of its own and two coding agents. */
function serve() {
  const { orderHost, main } = require('../../frontend/tests/orderJourney.cjs'), host = orderHost(), token = 'synthetic-phone'
  const models = { defaultEndpointId: 'one', defaultReasoningEffort: 'medium', endpoints: { one: { name: 'ChatGPT', protocol: 'responses', baseUrl: 'https://example.test', models: ['gpt-6.3-astra', 'gpt-6.1-sol'] } } }
  const option = (cli, label, list) => ({ id: 'cli:' + cli, route: { engine: 'cli', cli, account: cli }, engine: 'cli', label, vendor: 'openai', allowed: true, billing: 'subscription', charges: false, health: 'ready', quotaKnown: false, capabilities: { transport: {}, model: {} }, rank: 1, models: list })
  const options = [option('codex', 'Codex', [{ id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', default: true, efforts: ['low', 'medium', 'high'] }, { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high'] }]),
    option('claude', 'Claude Code', [{ id: 'default', name: 'Default (recommended)', default: true }, { id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }])]
  const state = { route: { engine: 'native' }, model: { endpointId: 'one', modelId: 'gpt-6.1-sol' }, fail: false }
  const view = () => ({ default: { engine: 'native' }, automatic: false, fixed: false, alternatives: [], preferences: {}, options, chat: { id: main, preferred: state.route, active: 'native:' } })
  const events = [['turn/start', { turn: 1 }], ['user/message', { id: 'ask', blocks: [{ id: 'q', type: 'text', text: 'When does the train leave?' }] }]].map(([type, data], at) => ({ seq: 100 + at, time: Date.now(), type, data }))
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    const body = /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined
    if (at === '/test/state') return reply(200, state)
    if (at === '/test/fail') { state.fail = !state.fail; return reply(200, {}) }
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/settings/models') return reply(200, models)
    if (at.startsWith('/v1/agents/routes')) {
      if (request.method === 'PUT') { if (state.fail) return reply(503, { error: 'agents_unavailable' }); state.route = body }
      return reply(200, view())
    }
    if (at === '/v1/sessions/' + main + '/model') { if (request.method !== 'GET') state.model = body; return reply(200, { selection: state.model, status: 'ready' }) }
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events, before: null, throughSeq: 99 + events.length, queue: [], questions: [], drafts: [] })
    const result = host.answer(request.method, url, body)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.MODEL_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-model-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/model-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
const named = (list, what) => list.filter(node => [node.text, node['content-desc']].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
async function find(what, also = () => true) {
  for (const end = Date.now() + 25_000; Date.now() < end; await wait(250)) { const node = named(nodes(), what).find(also); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
const press = node => { const [left, top, right, bottom] = node.bounds.match(/-?\d+/g).map(Number); input('tap', (left + right) >> 1, (top + bottom) >> 1) }

async function run() {
  assert.ok(serial, 'Set MODEL_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, MODEL_FIXTURE: '1' } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim(), passed = text => console.log('✓ ' + text)
  const test = async name => (await fetch(origin + '/test/' + name)).json()
  const line = name => find(RegExp('^Choose model: ' + name + '$'))
  const choose = async (field, value) => { press(await find(RegExp('^' + field + ', '))); await wait(500); press(await find(value, node => node.class !== 'android.widget.EditText')); await wait(500) }
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    adb('shell', 'am', 'force-stop', app); write('theme.txt', process.env.MODEL_THEME || 'dark'); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
    press(await find('Password', node => node.class === 'android.widget.EditText')); input('text', 'synthetic'); input('keyevent', '66')
    press(await line('Kami · Sol 6\\.1 · Medium')); shot('line'); await find('Harness'); await wait(500)
    passed('the line above the message box says who answers next')

    await choose('Harness', 'Codex'); shot('codex'); await choose('Model', 'Astra 6.3'); input('keyevent', 'KEYCODE_BACK')
    await line('Codex · Astra 6\\.3'); await wait(500); shot('chosen'); assert.deepEqual((await test('state')).route, { engine: 'cli', cli: 'codex', account: 'codex', model: 'gpt-6.3-astra' })
    passed('a choice is kept when the list is closed without Apply')

    press(await line('Codex · Astra 6\\.3')); await find('Harness'); await wait(500); await choose('Harness', 'Claude Code')
    press(await find(/^Model, /)); await find('Sonnet'); await wait(300); shot('claude')
    assert.equal(named(nodes(), /Default \(/).length, 0, 'the usual model is there only once'); input('keyevent', 'KEYCODE_BACK'); await wait(400)
    press(await find('Cancel')); await line('Codex · Astra 6\\.3'); assert.equal((await test('state')).route.cli, 'codex')
    passed('Cancel drops it')

    press(await line('Codex · Astra 6\\.3')); await find('Harness'); await wait(500); await test('fail'); await choose('Harness', 'Kami, with the chat’s model'); input('keyevent', 'KEYCODE_BACK')
    await find(/Could not switch the harness/); shot('failed'); await test('fail'); press(await find('Apply')); await line('Kami · Sol 6\\.1 · Medium'); assert.equal((await test('state')).route.engine, 'native')
    passed('a choice that cannot be saved stays open and says so')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally {
    host.kill(); try { adb('shell', 'am', 'force-stop', app); adb('reverse', '--remove', port) } catch { /* The phone is gone. */ }
    adb('shell', ...moving === 'null' ? ['settings', 'delete', 'global', motion] : ['settings', 'put', 'global', motion, moving])
  }
}

if (process.env.MODEL_FIXTURE) serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
