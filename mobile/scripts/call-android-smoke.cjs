// A spoken conversation on a real phone: it lies in the message box, what was asked goes into the chat, the answer is read aloud
// while it is written, it goes on while another page is open, and it hangs up. The Host is simulated. The other end of the call is
// a browser on this computer that sends silence and keeps nothing of what the phone hears.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   CALL_ANDROID_SERIAL=<serial> node mobile/scripts/call-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFile, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { promisify } = require('node:util')
const { chromium } = require('../../desktop/node_modules/playwright')
const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs')

const serial = process.env.CALL_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-call-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/call-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb'), run = promisify(execFile)
// Not synchronous: the Host in this process has to answer the phone meanwhile.
const adb = async (...args) => (await run(adbPath, ['-s', serial, ...args], { timeout: 30000, maxBuffer: 1 << 26 })).stdout
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = async name => fs.writeFileSync(path.join(out, name + '.png'), (await run(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26, encoding: 'buffer' })).stdout)
const write = (name, data) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: data, timeout: 20000 })
async function nodes() {
  try { await adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...(await adb('shell', 'cat', dump)).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
const named = (list, what) => list.filter(node => [node.text, node['content-desc'], node['resource-id']].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
async function find(what, also = () => true) {
  for (const end = Date.now() + 30_000; Date.now() < end; await wait(200)) { const node = named(await nodes(), what).find(also); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
async function input(...args) { assert.match((await adb('shell', 'dumpsys', 'activity', 'activities')).match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); await adb('shell', 'input', ...args.map(String)) }
const press = node => { const [left, top, right, bottom] = node.bounds.match(/-?\d+/g).map(Number); return input('tap', (left + right) >> 1, (top + bottom) >> 1) }
const until = async (what, ready) => { for (const end = Date.now() + 30_000; !ready(); await wait(100)) if (Date.now() > end) throw Error('It did not happen: ' + what) }

async function test() {
  assert.ok(serial, 'Set CALL_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fakeHost(), token = 'synthetic-phone', streams = new Set(), chat = [], said = [], read = [], waiting = new Set()
  let seq = 100, ended = 0
  const tell = (type, data) => streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId: main, type, data }) + '\n\n'))
  const add = (type, data) => { const event = { seq: ++seq, time: Date.now(), type, data }; chat.push(event); tell('session', event) }
  const step = (turn, id, text) => add('assistant/message', { turn, step: 1, message: { id, blocks: [{ id: 'b-' + id, type: 'text', text }] } })
  const call = event => { said.push({ seq: said.length + 1, ...event }); waiting.forEach(answer => answer()); waiting.clear() }
  add('user/message', { id: 'ask', blocks: [{ id: 'b-ask', type: 'text', text: 'Good morning' }] }); step(1, 'old', 'Good morning, Marlo.')

  const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'] })
  const partner = await browser.newPage(); await partner.goto('about:blank')
  const answerCall = offer => partner.evaluate(async offer => {
    const peer = window.peer = new RTCPeerConnection(), silence = new AudioContext().createMediaStreamDestination()
    await peer.setRemoteDescription({ type: 'offer', sdp: offer }); peer.addTrack(silence.stream.getAudioTracks()[0], silence.stream)
    await peer.setLocalDescription(await peer.createAnswer())
    if (peer.iceGatheringState !== 'complete') await new Promise(resolve => { setTimeout(resolve, 2000); peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve() } })
    return peer.localDescription.sdp
  }, offer)
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname, parts = []
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    for await (const chunk of request) parts.push(chunk)
    const body = /json/.test(request.headers['content-type']) && parts.length ? JSON.parse(Buffer.concat(parts)) : undefined
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (at === '/v1/speech/settings') return reply(200, { source: 'chatgpt', localUrl: '', hasApiKey: false, chatgpt: true, models: [] })
    if (at === '/v1/speech/prepare') return reply(202, {})
    if (at === '/v1/speech/calls') return answerCall(body.sdp).then(sdp => reply(200, { id: 'call', sdp }), error => reply(502, { error: String(error) }))
    if (at === '/v1/speech/calls/call/speech') { read.push(body.text); return reply(204) }
    if (at === '/v1/speech/calls/call' && request.method === 'DELETE') { ended++; return reply(204) }
    if (at === '/v1/speech/calls/call') {
      const after = Number(url.searchParams.get('after')), news = () => said.filter(event => event.seq > after)
      if (!news().length) await new Promise(resolve => { waiting.add(resolve); setTimeout(resolve, 15000) })
      return reply(200, { events: news() })
    }
    if (at === '/v1/host/stream') { streams.add(response); request.on('close', () => streams.delete(response)); return host.stream(request, response, url) }
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events: chat, before: null, throughSeq: seq, queue: [], questions: [], drafts: [], marks: {} })
    if (at.endsWith('/messages') && request.method === 'POST') {
      const id = url.searchParams.get('id') ?? 'sent-' + seq
      add('user/message', { id, blocks: [{ id: 't-' + id, type: 'text', text: body.content }] }); add('turn/start', { turn: 2 }); return reply(200, { messageId: id })
    }
    const result = host.answer(request.method, url, body)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = 'tcp:' + server.address().port, motion = 'transition_animation_scale', moving = (await adb('shell', 'settings', 'get', 'global', motion)).trim()
  const passed = text => console.log('✓ ' + text), edit = node => node.class === 'android.widget.EditText'
  try {
    await adb('reverse', port, port); await adb('shell', 'pm', 'clear', app); await adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    await adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT', 'RECORD_AUDIO']) await adb('shell', 'pm', 'grant', app, 'android.permission.' + permission).catch(() => { /* Older Android needs none. */ })
    write('controller-profile.json', JSON.stringify({ server: 'http://127.0.0.1:' + server.address().port, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
    await press(await find('Password', edit)); await input('text', 'synthetic'); await input('keyevent', '66')
    await find(/Good morning, Marlo/); await wait(500); await shot('before')

    await press(await find(/^Talk to /)); await find('Listening…'); await find('Mute microphone')
    await partner.waitForFunction(() => window.peer?.connectionState === 'connected', undefined, { timeout: 20000 })
    assert.match(await adb('shell', 'dumpsys', 'window'), /\bKEEP_SCREEN_ON/, 'the screen stays on'); assert.equal(named(await nodes(), 'Dictate').length, 0)
    await shot('listening'); passed('the call is up, inside the message box')

    call({ type: 'caption', role: 'user', text: 'What is on my list', final: false }); await find('What is on my list'); await shot('caption')
    call({ type: 'caption', role: 'user', text: 'What is on my list today?', final: true }); call({ type: 'request', text: 'What is on my list today?' })
    await until('the request is in the chat', () => chat.some(event => event.type === 'turn/start')); await find('Thinking…'); await shot('thinking')
    step(2, 'new', 'Three things today. The dentist is at ten.'); add('turn/end', { turn: 2, reason: { kind: 'completed' } })
    await until('the answer is read', () => read.length); assert.deepEqual(read, ['Three things today. The dentist is at ten.'])
    call({ type: 'caption', role: 'assistant', text: 'Three things today. The dentist is at ten.', final: false }); await find('Speaking…'); await shot('speaking')
    const screen = await nodes(), top = node => Number(node.bounds.match(/-?\d+/g)[1]), box = top(named(screen, 'Speaking…')[0]), words = named(screen, /Three things today/)
    assert.ok(words.length && words.every(node => top(node) < box - 100), "Kami's words are in the chat, and not in the message box")
    call({ type: 'caption', role: 'assistant', text: 'Three things today. The dentist is at ten.', final: true }); await find('Listening…')
    passed('the request goes into the chat, and only the new answer is read aloud')

    await press(await find('Apps')); await find('voice-back'); await wait(400); await shot('another-page'); assert.equal(ended, 0)
    await press(await find('Mute microphone')); await find('Microphone off'); await press(await find('Mute microphone')); await find('Listening…')
    await press(await find('voice-back')); await find(/Message/, edit); await find('Listening…'); passed('it goes on while another page is open')

    await press(await find('End call')); await until('it hangs up', () => ended); await find('Dictate'); await find(/^Talk to /); await shot('after')
    assert.doesNotMatch(await adb('shell', 'dumpsys', 'window'), /\bKEEP_SCREEN_ON/); passed('it hangs up, and the message box closes')
    const errors = await adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError/.test(errors), errors)
  } catch (error) { await shot('failure').catch(() => { /* The first error says more. */ }); throw error }
  finally {
    await adb('shell', 'settings', ...moving === 'null' ? ['delete', 'global', motion] : ['put', 'global', motion, moving]).catch(error => console.error('The animation scale was ' + moving, error))
    await adb('reverse', '--remove', port).catch(() => { /* It is gone. */ }); await adb('shell', 'am', 'force-stop', app).catch(() => {})
    server.closeAllConnections(); server.close(); await browser.close()
  }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
