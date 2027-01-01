// The server goes away and comes back, as it does for an update, while Kami is opened on a real phone.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   ANDROID_SERIAL=<serial> node mobile/scripts/away-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFile, execFileSync } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { startFixture } = require('../../desktop/scripts/controller-fixture.cjs')

const app = 'com.kami.mobile.qa', serial = process.env.ANDROID_SERIAL, out = path.resolve(process.argv[2] ?? path.join(__dirname, '../../work/tmp/away'))
if (!serial) throw Error('Set ANDROID_SERIAL to the phone to use.')
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb'), run = promisify(execFile)
// The server runs in this process, so nothing may block it.
const adb = async (...args) => (await run(adbPath, ['-s', serial, ...args], { timeout: 30000, maxBuffer: 1 << 26 })).stdout
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const dump = '/data/local/tmp/kami-ui.xml', decode = text => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
let started = false
async function mine() {
  const top = (await adb('shell', 'dumpsys', 'activity', 'activities')).match(/topResumedActivity=.*/)?.[0] ?? ''
  if (started && !top.includes(app + '/')) throw Error('Another app is in front, so this run stops: ' + top.trim())
}
async function nodes() {
  await adb('shell', 'uiautomator', 'dump', dump).catch(() => {})
  return [...(await adb('shell', 'cat', dump)).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], decode(m[2])])))
}
const named = (list, label) => list.filter(n => [n.text, n['content-desc']].some(value => typeof label === 'string' ? value === label : label.test(value ?? '')))
async function find(label, seconds = 20, match = () => true) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) { const found = named(await nodes(), label).find(match); if (found) return found }
  throw Error('Not on screen: ' + label)
}
async function tap(label, match = n => n.clickable === 'true') {
  const [a, b, c, d] = (await find(label, 30, match)).bounds.match(/\d+/g).map(Number)
  await mine(); await adb('shell', 'input', 'tap', String((a + c) >> 1), String((b + d) >> 1)); await wait(300)
}
const shot = async name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const complaint = /could not|reload|retry|try again/i
async function calm(where) { const found = named(await nodes(), complaint); assert.deepEqual(found.map(n => n.text || n['content-desc']), [], where) }

/** What the phone talks to. It can be away, and refuse to show a chat. */
async function gateway(target) {
  const sockets = new Set(), state = { refuse: false }
  const server = http.createServer((request, response) => {
    if (state.refuse && request.url.includes('/transcript')) return response.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"broken"}')
    const next = http.request(target + request.url, { method: request.method, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response) })
    next.on('error', () => response.destroy()); response.on('close', () => next.destroy()); request.pipe(next)
  })
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  const listen = port => new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  await listen(0)
  const { port } = server.address()
  return { port, state, back: () => listen(port), away: () => new Promise(resolve => { server.close(resolve); for (const socket of sockets) socket.destroy() }) }
}

async function main() {
  fs.mkdirSync(out, { recursive: true })
  const fixture = await startFixture(), gate = await gateway(fixture.origin), checks = []
  const said = /沿用 Web 的视觉和交互/
  const open = async () => { await adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity'); await wait(1500); started = true }
  const close = async () => { started = false; await adb('shell', 'am', 'force-stop', app) }
  let up = true
  try {
    await adb('shell', 'pm', 'clear', app)
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) await adb('shell', 'pm', 'grant', app, 'android.permission.' + permission).catch(() => {})
    await adb('reverse', 'tcp:' + gate.port, 'tcp:' + gate.port)
    await open(); await tap('Manual')
    for (const [label, text] of [['Server address', 'http://127.0.0.1:' + gate.port], ['Account', 'desktop-fixture'], ['Password', 'fixture-password']]) {
      await tap(label, n => n.class === 'android.widget.EditText'); await adb('shell', 'input', 'text', text)
      if (/mInputShown=true/.test(await adb('shell', 'dumpsys', 'input_method'))) { await adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await wait(300) }
    }
    await tap('Sign in'); await find(said, 45); await wait(2500); await shot('connected')

    await close(); await gate.away(); up = false; await open()
    await find(said, 10); await find('Reconnecting…', 10); await calm('the chat while the server is away'); await shot('away')
    checks.push('Opened without its server, Kami shows the chat as it was, and no error')
    await tap('Documents'); await wait(1500); await calm('Documents while the server is away'); await shot('away-documents')
    await tap('Chats'); checks.push('Another page waits as well')
    fixture.durable('assistant/message', { turn: 2, step: 1, message: { id: 'news', blocks: [{ id: 'n', type: 'text', text: 'Written while you were away' }] } })
    await gate.back(); up = true
    await find('Written while you were away', 20); await wait(1500); await calm('the chat after the server came back')
    assert.equal(named(await nodes(), 'Reconnecting…').length, 0); await shot('back'); checks.push('It goes on by itself when the server is back')

    await close(); await adb('shell', 'run-as', app, 'rm', '-r', 'files/kept/chats'); await gate.away(); up = false; await open()
    await find('Reconnecting…', 15); await calm('a chat that was never opened'); await shot('nothing-yet')
    await gate.back(); up = true; await find(said, 20); checks.push('With nothing to show yet, it says that it connects, and then shows the chat')

    await close(); await adb('shell', 'run-as', app, 'rm', '-r', 'files/kept/chats').catch(() => {}); gate.state.refuse = true; await open()
    await find('Chat history could not be loaded.', 20); await shot('refused'); gate.state.refuse = false
    await tap('Reload'); await find(said, 20); checks.push('Only what the server itself refuses is said, with a way to try again')
    console.log(checks.map(check => '✔ ' + check).join('\n'))
  } catch (error) { await shot('failed').catch(() => {}); console.log(checks.join('\n')); throw error }
  finally { if (up) await gate.away(); started = false; await adb('reverse', '--remove', 'tcp:' + gate.port).catch(() => {}); await adb('shell', 'am', 'force-stop', app).catch(() => {}); await fixture.close() }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
