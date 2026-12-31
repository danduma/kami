// A streamed answer on a real phone: the bubble grows smoothly while its words roll in, and Kami's emoji lands on the
// message. Then what else comes into a chat: a message, agents that start and end, an approval that comes and goes, and dots.
// It films both, for a person to look at, and measures in the second film that the chat only moves in glides.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   ROLLING_ANDROID_SERIAL=<serial> node mobile/scripts/rolling-android-smoke.cjs [folder for the film]
const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs')

const serial = process.env.ROLLING_ANDROID_SERIAL, app = 'com.kami.mobile.qa', film = '/data/local/tmp/kami-rolling.mp4', dump = '/data/local/tmp/kami-rolling-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/rolling-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
async function find(what, also = () => true) {
  for (const end = Date.now() + 40_000; Date.now() < end; await wait(250)) { const node = nodes().find(node => [node.text, node['content-desc']].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')) && also(node)); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }

const answer = `Congratulations, that is **wonderful news**! Here is what I would do first, in the order in which it saves you the most time and money.

- **Electricity**: register the meter on the day of the keys, and take a photo of it.
- **Internet**: order it now, because a visit takes about three weeks.
- **Post**: have it sent on from the first of the month.

Shall I write the letter to your old landlord? You need to give notice before Friday, and I have the address from the last contract.`
// The live answer begins with a remark that the saved one does not have, as when an agent says two things at once. The end of the bubble must stay where it is.
const remark = 'I will look at the old contract first, because the notice period is in it, and at the date of the keys.\n\n', replies = '\n\n```replies\nWrite the letter\nNot yet\n```'

async function run() {
  assert.ok(serial, 'Set ROLLING_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fakeHost(), token = 'synthetic-phone'
  let opened
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (at.endsWith('/transcript')) opened ??= Date.now()
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    const result = host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = 'tcp:' + server.address().port
  // Without it the phone asks for less motion, and nothing would move.
  const scale = 'transition_animation_scale', wasScale = adb('shell', 'settings', 'get', 'global', scale).trim()
  try {
    adb('shell', 'settings', 'put', 'global', scale, '1')
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: 'http://127.0.0.1:' + server.address().port, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en'); write('theme.txt', process.env.ROLLING_THEME || 'light')
    adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
    const [left, top, right, bottom] = (await find('Password', node => node.class === 'android.widget.EditText')).bounds.match(/\d+/g).map(Number)
    input('tap', (left + right) >> 1, (top + bottom) >> 1); input('text', 'synthetic'); input('keyevent', '66')
    // Kami's picture moves all the time, so the screen can never be read for sure. The app asks for the chat, and then needs a moment to draw it.
    for (const end = Date.now() + 40_000; !opened; await wait(100)) assert.ok(Date.now() < end, 'the chat did not open')
    await wait(2500)
    const record = (name, seconds) => { const camera = spawn(adbPath, ['-s', serial, 'shell', 'screenrecord', '--time-limit', String(seconds), film], { stdio: 'ignore' }); return new Promise(resolve => camera.once('exit', resolve)).then(() => { adb('pull', film, path.join(out, name)); adb('shell', 'rm', '-f', film) }) }
    const taps = () => adb('shell', 'dumpsys', 'vibrator_manager').split('\n').filter(line => line.includes(app)).at(-1), before = taps()
    const filmed = record('rolling.mp4', 16)
    await wait(1200)
    host.add(main, 'user/message', { id: 'news', blocks: [{ id: 'news-text', type: 'text', text: 'We got the flat! We move on the first.' }] })
    host.add(main, 'turn/start', { turn: 11 })
    await wait(900); host.tell('chat.marks', { marks: { news: { kami: '🥳' } } }, main); await wait(300)
    let revision = 0, index = 0, attempt = 'a', turnNow = 11
    const frame = data => host.tell('assistant-stream', { frame: { attemptId: attempt, revision: ++revision, turn: turnNow, step: 1, ...data } }, main)
    frame({ type: 'start', startedAfterSeq: 0 })
    const stream = async text => { for (const piece of text.match(/[\s\S]{1,5}/g)) { frame({ type: 'chunk', index: index++, chunk: { type: 'text-delta', index: 0, text: piece } }); await wait(index % 25 ? 18 : 160) } }
    await stream(remark + answer + replies); await wait(1200)
    host.add(main, 'assistant/message', { turn: 11, step: 1, message: { id: 'rolled', blocks: [{ id: 'rolled-text', type: 'text', text: answer + replies }] } })
    host.add(main, 'turn/end', { turn: 11, reason: { kind: 'completed' } }); await wait(1500)
    // An agent that says what it does first begins its text again with the answer, in the same bubble.
    host.add(main, 'user/message', { id: 'letter', blocks: [{ id: 'letter-text', type: 'text', text: 'Write the letter' }] })
    host.add(main, 'turn/start', { turn: 12 }); await wait(500); index = 0; attempt = 'b'; turnNow = 12
    frame({ type: 'start', startedAfterSeq: 0 }); await stream('I will look up the address and the notice period in the contract.'); await wait(1500)
    frame({ type: 'chunk', index: index++, chunk: { type: 'block-end', index: 0, block: { type: 'text', text: 'It is ' } } })
    const letter = 'It is written, and you find it in your documents. Please check the date before you send it.'; await stream(letter.slice(6))
    host.add(main, 'assistant/message', { turn: 12, step: 1, message: { id: 'written', blocks: [{ id: 'written-text', type: 'text', text: letter }] } })
    host.add(main, 'turn/end', { turn: 12, reason: { kind: 'completed' } })
    await filmed
    fs.writeFileSync(path.join(out, 'end.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
    const tap = taps()
    host.accounts.push({ account: { id: 'account-1', cli: 'codex', name: 'Codex', enabled: true, source: 'signed-in', createdAt: '2026-12-26T10:00:00Z' }, signedIn: true, quota: { known: false, blocked: false }, models: [] })
    const arrivals = record('arrivals.mp4', 17), turn = 13
    let ids = 0
    const say = text => host.add(main, 'assistant/message', { turn, step: ++ids, message: { id: 'said-' + ids, blocks: [{ id: 'said-text-' + ids, type: 'text', text }] } })
    const call = async (id, ...task) => {
      host.add(main, 'assistant/message', { turn, step: ++ids, message: { id: 'calls-' + id, blocks: [{ id, type: 'tool', name: 'subagent', callId: id }] } })
      host.add(main, 'tool/call', { turn, step: ids, call: { id, name: 'subagent' }, callId: id })
      host.start(...task); await wait(40); host.add(main, 'tool/result', { callId: id, status: 'succeeded' })
    }
    await wait(1500)
    host.add(main, 'user/message', { id: 'ask', blocks: [{ id: 'ask-text', type: 'text', text: 'Please look into the trains to Lyon.' }] }); await wait(900)
    host.add(main, 'turn/start', { turn }); await wait(900)
    say('I’ll look into that.'); await call('call-1', 'Researcher', 'Compare train fares to Lyon', 'webSearch: train fares Lyon'); await wait(1900)
    await call('call-2', 'Writer', 'Write a plan for the weekend', 'Write: plan.md'); await wait(1300)
    say('They are both at work, and I will tell you what they find.'); host.add(main, 'turn/end', { turn, reason: { kind: 'completed' } }); await wait(2200)
    host.update('Writer', { state: 'waiting', questions: [{ id: 'q', kind: 'question', title: 'Which day do you leave for the weekend?' }] }, 'waiting'); await wait(1200)
    host.update('Writer', { state: 'completed', step: undefined, questions: undefined }, 'completed'); host.update('Researcher', { state: 'completed', step: undefined }, 'completed'); await wait(1300)
    host.hold(); await wait(1500)
    fs.writeFileSync(path.join(out, 'approval.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
    host.permitAll(); await arrivals
    fs.writeFileSync(path.join(out, 'arrivals-end.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
    assert.ok(tap && tap !== before, 'a light tap when the emoji lands')
    if (!process.env.ROLLING_ONLY_FILM) execFileSync('python3', [path.join(__dirname, 'film-moves.py'), path.join(out, 'arrivals.mp4')], { stdio: 'inherit' })
    console.log('✓ filmed to ' + out)
  } finally { try { if (wasScale === 'null') adb('shell', 'settings', 'delete', 'global', scale); else adb('shell', 'settings', 'put', 'global', scale, wasScale) } catch (error) { console.error('The animation scale was ' + wasScale, error) } try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } server.closeAllConnections(); server.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
