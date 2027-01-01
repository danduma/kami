// Android ends an app that is out of sight. This opens Kami again after that, over a slow line, and looks at each picture of a
// film of it: at no moment may the screen be empty once the app draws, and it opens where it was left.
// It uses the test app only (com.kami.mobile.qa), whose data it clears. The app of the owner is never touched.
//   ANDROID_SERIAL=<serial> node mobile/scripts/cold-android-smoke.cjs [folder for films]       needs ffmpeg
const assert = require('node:assert/strict')
const { execFile, execFileSync } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { startFixture } = require('../../desktop/scripts/controller-fixture.cjs')

const app = 'com.kami.mobile.qa', serial = process.env.ANDROID_SERIAL, out = path.resolve(process.argv[2] ?? path.join(__dirname, '../../work/tmp/cold-start'))
if (!serial) throw Error('Set ANDROID_SERIAL to the phone to use.')
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb'), run = promisify(execFile)
const adb = async (...args) => (await run(adbPath, ['-s', serial, ...args], { timeout: 40000, maxBuffer: 1 << 26 })).stdout
const wait = ms => new Promise(resolve => setTimeout(resolve, ms)), dump = '/data/local/tmp/kami-ui.xml', film = '/data/local/tmp/kami-cold.mp4'
async function nodes() {
  await adb('shell', 'uiautomator', 'dump', dump).catch(() => {})
  return [...(await adb('shell', 'cat', dump)).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]])))
}
async function find(label, seconds = 12, match = () => true) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) {
    const found = (await nodes()).filter(n => [n.text, n['content-desc']].some(value => typeof label === 'string' ? value === label : label.test(value ?? ''))).find(match)
    if (found) return found
  }
  throw Error('Not on screen: ' + label)
}
async function tap(label, match = n => n.clickable === 'true') {
  const [a, b, c, d] = (await find(label, 12, match)).bounds.match(/\d+/g).map(Number)
  await adb('shell', 'input', 'tap', String((a + c) >> 1), String((b + d) >> 1)); await wait(400)
}

/** The server, as far away as the test wants. */
async function gateway(target) {
  const line = { delay: 0 }, documents = [1, 2, 3].map(n => ({ id: 'doc' + n, name: `Report ${n}.md`, size: 1200, createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-30T10:00:00Z' }))
  const server = http.createServer(async (request, response) => {
    await wait(line.delay)
    if (request.url.startsWith('/v1/documents')) return response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ documents, locations: [] }))
    const next = http.request(target + request.url, { method: request.method, headers: request.headers }, reply => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response) })
    next.on('error', () => response.destroy()); response.on('close', () => next.destroy()); request.pipe(next)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { port: server.address().port, line, close: () => { server.closeAllConnections(); server.close() } }
}

/** Ten pictures a second of a film, small and grey, without the bars of the system. `detail` is how much is on one. */
function pictures(file) {
  const [w, h] = [54, 96], raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `fps=10,crop=iw:ih*0.86:0:ih*0.06,scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 })
  return Array.from({ length: raw.length / (w * h) }, (_, n) => {
    const at = raw.subarray(n * w * h, (n + 1) * w * h), mean = at.reduce((sum, value) => sum + value, 0) / at.length
    return { at, detail: Math.sqrt(at.reduce((sum, value) => sum + (value - mean) ** 2, 0) / at.length) }
  })
}
const apart = (a, b) => a.at.reduce((sum, value, i) => sum + Math.abs(value - b.at[i]), 0) / a.at.length

async function main() {
  fs.mkdirSync(out, { recursive: true })
  const fixture = await startFixture(), gate = await gateway(fixture.origin), checks = [], open = () => adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-n', app + '/com.kami.mobile.KamiActivity')
  /** Leaves the app, lets the system end it, and films how it opens again. */
  async function again(name, seconds = 6) {
    await adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await wait(2000); await adb('shell', 'am', 'kill', app); await wait(500)
    assert.equal((await adb('shell', 'pidof', app).catch(() => '')).trim(), '', 'the app has ended')
    const recording = run(adbPath, ['-s', serial, 'shell', 'screenrecord', '--size', '540x1110', '--time-limit', String(seconds), film])
    await wait(1000); const started = await open(); await recording
    const file = path.join(out, name + '.mp4'); await adb('pull', film, file); await adb('shell', 'rm', film)
    assert.match(started, /LaunchState: COLD/)
    const all = pictures(file), left = all.findIndex(picture => picture.detail < 4 || apart(picture, all[0]) > 12), last = all.at(-1)
    // Until the process is there, the system shows a plain ground. What the app draws first is the page.
    const first = all.findIndex((picture, n) => n >= left && apart(picture, last) < 6 && picture.detail >= last.detail / 2), empty = all.slice(first).filter(picture => picture.detail < last.detail / 2).length
    assert.ok(left >= 0 && first >= 0, name + ': the page came'); assert.equal(empty, 0, name + ': the page does not go away again')
    return { plain: (first - left) / 10, drawn: Number(/TotalTime: (\d+)/.exec(started)[1]) / 1000 }
  }
  try {
    await adb('shell', 'pm', 'clear', app)
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) await adb('shell', 'pm', 'grant', app, 'android.permission.' + permission).catch(() => {})
    await adb('reverse', 'tcp:' + gate.port, 'tcp:' + gate.port)
    await open(); await tap('Manual')
    for (const [label, text] of [['Server address', 'http://127.0.0.1:' + gate.port], ['Account', 'desktop-fixture'], ['Password', 'fixture-password']]) {
      await tap(label, n => n.class === 'android.widget.EditText'); await adb('shell', 'input', 'text', text)
      if (/mInputShown=true/.test(await adb('shell', 'dumpsys', 'input_method'))) { await adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await wait(300) }
    }
    await tap('Sign in'); await find(/沿用 Web/, 30); await wait(1500)
    gate.line.delay = 3000
    for (const [name, leave, sign] of [['chat', undefined, /沿用 Web/], ['documents', 'Documents', 'Report 2.md']]) {
      if (leave) { gate.line.delay = 0; await tap(leave); await find(sign); gate.line.delay = 3000 }
      const { plain, drawn } = await again(name)
      assert.ok(plain <= drawn + .5, `${name}: the page stood ${plain} s after the tap, and the app could draw after ${drawn} s`)
      await find(sign, 5); checks.push(`${name}: as it was ${plain.toFixed(1)} s after the tap, over a line with 3 s delay`)
    }
    console.log(checks.map(check => '✔ ' + check).join('\n'))
  } catch (error) { console.log(checks.join('\n')); throw error }
  finally { await adb('reverse', '--remove', 'tcp:' + gate.port).catch(() => {}); await adb('shell', 'am', 'force-stop', app).catch(() => {}); gate.close(); await fixture.close() }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
