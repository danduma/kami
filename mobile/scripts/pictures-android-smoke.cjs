// Pictures on a real phone: the camera and the kept files behind the plus, the pictures inside the message box, and a
// picture that stands in the chat while it is still on its way to the server, and is never fetched back. First a picture that
// Kami made, over a slow line: a small copy in the chat, and on the whole screen a sign that the sharper one is on its way.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   PICTURES_ANDROID_SERIAL=<serial> node mobile/scripts/pictures-android-smoke.cjs PHOTO.jpg [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { createInterface } = require('node:readline')

/** A Host with one chat that takes a picture only when it is told to: /qa/take. */
function serve() {
  const { fakeHost, main } = require('../../frontend/tests/agentsJourney.cjs'), host = fakeHost(), token = 'synthetic-phone'
  let seq = 100, take, sharp
  const events = [], fetched = [], made = [], streams = new Set()
  const add = (type, data) => {
    const event = { seq: ++seq, time: Date.now(), type, data }; events.push(event)
    streams.forEach(stream => stream.write('event: host\ndata: ' + JSON.stringify({ sessionId: main, type: 'session', data: event }) + '\n\n'))
  }
  add('user/message', { id: 'ask', blocks: [{ id: 'b-ask', type: 'text', text: 'What should I take along?' }] })
  add('assistant/message', { turn: 1, step: 1, message: { id: 'list', blocks: [{ id: 'b-list', type: 'text', text: 'Show me the tent first.' }, { id: 'b-made', type: 'file', name: 'camp.jpg', file: { source: 'presented', path: '/work/camp.jpg', document: 'camp' } }] } })
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname, parts = []
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/qa/take') { const waited = !!take; take?.(); take = undefined; return reply(200, { waited }) }
    if (at === '/qa/fetched') return reply(200, fetched)
    if (at === '/qa/made') return reply(200, made)
    if (at === '/qa/sharp' || at === '/qa/broken') { const waited = !!sharp; sharp?.(at === '/qa/sharp'); sharp = undefined; return reply(200, { waited }) }
    for await (const chunk of request) parts.push(chunk)
    const text = Buffer.concat(parts).toString('latin1')
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/stream') { streams.add(response); request.on('close', () => streams.delete(response)); return host.stream(request, response, url) }
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events, before: null, throughSeq: seq, queue: [], questions: [], drafts: [], marks: {} })
    if (at.endsWith('/files/content')) {
      const side = url.searchParams.get('preview') ?? ''; made.push(side)
      if (side === '1600' && !await new Promise(resolve => { sharp = resolve })) return reply(503, {})
      return response.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(fs.readFileSync(process.env.PICTURES_PHOTO))
    }
    if (at.includes('/attachments/')) { fetched.push(at); return reply(404, {}) }
    if (at.endsWith('/messages') && /^multipart/.test(request.headers['content-type'])) {
      const id = url.searchParams.get('id'), count = text.split('name="images"').length - 1, words = text.match(/name="content"[^]*?\r\n\r\n([^\r]*)/)?.[1]
      await new Promise(resolve => { take = resolve })
      add('user/message', { id, blocks: [...words ? [{ id: 't-' + id, type: 'text', text: words }] : [], ...Array.from({ length: count }, (_, index) => ({ id: id + index, type: 'image', attachment: { attachmentId: 'sha256:' + index, name: 'photo.jpg', mediaType: 'image/jpeg' } }))] })
      return reply(200, { messageId: id })
    }
    const result = host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.PICTURES_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-pictures-ui.xml', photo = process.argv[2]
const out = path.resolve(process.argv[3] || path.join(__dirname, '../../test-results/pictures-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, data) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files/$(dirname ${name}) && cat > files/${name}'`], { input: data, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number)
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
}
const named = (list, what) => list.filter(node => [node.text, node['content-desc'], node['resource-id']].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
async function find(what, also = () => true, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(200)) { const node = named(nodes(), what).find(also); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
const front = () => adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? ''
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
const input = (...args) => { assert.match(front(), /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
const middle = node => { const [left, top, right, bottom] = rect(node); return [(left + right) >> 1, (top + bottom) >> 1] }
const press = node => input('tap', ...middle(node))
const start = () => { adb('shell', 'am', 'force-stop', app); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity') }

async function run() {
  assert.ok(serial && photo, 'Set PICTURES_ANDROID_SERIAL to the phone for tests, and name a photo.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, PICTURES_FIXTURE: '1', PICTURES_PHOTO: path.resolve(photo) } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const qa = async what => (await fetch(origin + '/qa/' + what, { headers: { connection: 'close' } })).json(), port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim()
  const passed = text => console.log('✓ ' + text)
  const edit = node => node.class === 'android.widget.EditText'
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT', 'CAMERA']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    write('library/image/kept/tent.jpg', fs.readFileSync(photo)); write('library/file/list/packing-list.pdf', '%PDF-1.4')
    start()
    press(await find('Password', edit)); input('text', 'synthetic'); input('keyevent', '66')
    await find(/Show me the tent/); await wait(500)

    press(await find('camp.jpg')); await find('Loading image'); await wait(500); shot('made-loading'); assert.equal((await qa('broken')).waited, true)
    press(await find('Retry')); await find('Loading image'); assert.equal((await qa('sharp')).waited, true); await wait(800); shot('made-shown')
    assert.equal(named(nodes(), 'Loading image').length, 0); assert.deepEqual(await qa('made').then(sides => [...new Set(sides)].sort()), ['1600', '640'])
    input('keyevent', '4'); await wait(600)
    passed("Kami's picture comes small, shows that it loads, can be asked for again, and never comes whole")

    press(await find('Toolbar')); await find('Take a photo')
    const choices = nodes(); shot('choices')
    assert.ok(['Take a photo', 'Photo gallery', 'Files'].every(label => named(choices, label).length)); assert.equal(named(choices, 'Images').length, 0)
    passed('the plus offers the camera, the gallery and files, each once')

    press(named(choices, 'Files')[0]); await wait(600); press(await find('tent.jpg')); press(await find('packing-list.pdf')); shot('files')
    press(await find(/^Add to/)); await find('Remove tent.jpg'); await wait(500); shot('in-box')
    const box = named(nodes(), /Message/).find(edit), pictures = named(nodes(), /^Remove /)
    assert.equal(pictures.length, 2); assert.ok(pictures.every(node => rect(node)[3] <= rect(box)[1]), 'over the words')
    passed('a picture and a file lie in the message box')
    press(named(pictures, 'Remove packing-list.pdf')[0]); await wait(300)
    press(box); input('text', 'Our%stent'); press(await find('Send message')); await wait(900); shot('on-its-way')
    const sent = nodes(); assert.ok(named(sent, 'tent.jpg').length, 'the picture is in the chat'); assert.ok(named(sent, 'Our tent').some(node => !edit(node))); assert.equal(named(sent, /^Remove /).length, 0)
    assert.equal((await qa('take')).waited, true, 'the server did not have it yet'); await wait(900); shot('sent')
    assert.equal(nodes().filter(node => node.text === 'Our tent').length, 1); assert.deepEqual(await qa('fetched'), [])
    passed('the picture is in the chat before the server has it, and is not fetched back')
    start(); await find(/Our tent/); await wait(900); shot('opened-again'); assert.deepEqual(await qa('fetched'), [])
    passed('also after the app was closed')

    press(await find('Toolbar')); press(await find('Take a photo')); await wait(1500)
    // Android asks once, unless it was allowed beforehand.
    const allow = named(nodes(), /permission_allow_one_time_button/)[0]; if (allow) adb('shell', 'input', 'tap', ...middle(allow).map(String))
    await wait(3000)
    assert.match(front(), /camera/i, 'the camera opens'); adb('shell', 'input', 'keyevent', '27')
    const done = await find(/^(Done|OK)$|done_button|shutter_button.*done/i, node => node.enabled !== 'false'); assert.match(front(), /camera/i); adb('shell', 'input', 'tap', ...middle(done).map(String))
    await find(/^Remove /); await wait(500); shot('from-camera'); press(await find('Send message')); await wait(900); shot('camera-on-its-way')
    assert.equal((await qa('take')).waited, true); await wait(600); assert.deepEqual(await qa('fetched'), [])
    passed('a photo from the camera')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally { if (moving === 'null') adb('shell', 'settings', 'delete', 'global', motion); else adb('shell', 'settings', 'put', 'global', motion, moving); try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } host.kill() }
}

if (process.env.PICTURES_FIXTURE) serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
