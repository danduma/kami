// Messages on a real phone: Kami's words and answers in bubbles, a swipe to the left that replies, and one to
// the right that still opens the list of chats, in the light and the dark theme.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   MESSAGES_ANDROID_SERIAL=<serial> node mobile/scripts/messages-android-smoke.cjs [folder for screenshots]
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
  user('ask', 'What is on the list?')
  kami('list', 1, 'Three things:\n\n- **Seeds** for the garden\n- A new `drill`\n- Paint\n\n| Item | Shop | Price | When | Note |\n| --- | --- | --- | --- | --- |\n| Seeds | Green corner | 4 euros | Monday | Only the round ones |')
  user('thanks', 'Thanks')
  kami('short', 2, 'All right.')
  kami('notice', 3, 'The shop could not charge the card for the **20 euro** order.\n\nIt cancels the order on Friday if it stays unpaid.')
  const marks = { notice: { offer: ['I will pay it myself', 'Let it lapse', 'Never tell me about this shop again'] } }
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (at === '/v1/sessions/' + main + '/transcript') return reply(200, { events, before: null, throughSeq: seq, queue: [], questions: [], drafts: [], marks })
    const result = at.startsWith('/v1/themes') ? looks.answer(request.method, url, text) : host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.MESSAGES_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-messages-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/messages-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number)
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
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
  assert.ok(serial, 'Set MESSAGES_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, MESSAGES_FIXTURE: '1' } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim()
  const [width] = adb('shell', 'wm', 'size').match(/\d+x\d+/)[0].split('x').map(Number), passed = text => console.log('✓ ' + text)
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    press(await find('Password', node => node.class === 'android.widget.EditText')); input('text', 'synthetic'); input('keyevent', '66')
    const words = /could not charge the card/
    await find(words); await wait(800); shot('light')

    // The answers stand in the bubble: as far from its edge as the words above them.
    const text = rect(await find(words)), answers = await Promise.all(['I will pay it myself', 'Let it lapse', 'Never tell me about this shop again'].map(label => find(label, node => node.class !== 'android.widget.EditText')))
    assert.ok(answers.every(node => rect(node)[1] > text[1] && rect(node)[2] < width * .95), 'three answers below the words')
    passed('the words and the three answers of a message that Kami started')

    const swipe = (from, to, y, ms = 300) => input('swipe', Math.round(width * from), y, Math.round(width * to), y, ms)
    const quoted = async () => { await wait(500); return named(nodes(), 'Remove quote').length > 0 }, middle = (text[1] + text[3]) >> 1
    const listShown = async () => { await wait(500); return named(nodes(), /^side chats$/i).length > 0 }
    swipe(.6, .54, middle); assert.ok(!await quoted(), 'a short pull answers nothing')
    swipe(.2, .8, middle); assert.ok(await listShown(), 'a swipe to the right over a message opens the list')
    swipe(.95, .2, middle); assert.ok(!await listShown(), 'a swipe back closes it'); assert.ok(!await quoted(), 'closing the list answers nothing')
    passed('a swipe to the right still opens the list of chats, and one back closes it')

    // The screenshot is taken while the finger is still down.
    const pull = require('node:child_process').spawn(adbPath, ['-s', serial, 'shell', 'input', 'swipe', String(Math.round(width * .7)), String(middle), String(Math.round(width * .4)), String(middle), '2500'])
    await wait(1700); shot('pulled'); await new Promise(resolve => pull.exitCode === null ? pull.once('exit', resolve) : resolve())
    assert.ok(await quoted(), 'a swipe to the left replies'); assert.ok(named(nodes(), /^The shop could not charge/).length > 1, 'with that message as the quote'); await wait(500); shot('replying')
    press(await find('Remove quote')); await wait(400)
    if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) { input('keyevent', 'KEYCODE_BACK'); await wait(600) }
    passed('a swipe to the left quotes the message')

    const button = rect(await find('Let it lapse')); swipe(.7, .3, (button[1] + button[3]) >> 1); assert.ok(await quoted(), 'a swipe that starts on an answer replies, and does not tap it')
    press(await find('Remove quote')); await wait(400)
    if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) { input('keyevent', 'KEYCODE_BACK'); await wait(600) }

    input('swipe', width >> 1, 700, width >> 1, 1500, 400); await wait(700)
    const cell = await find(/Green corner/), y = (rect(cell)[1] + rect(cell)[3]) >> 1
    // The phone compares the row itself, which takes a moment and not the seconds of a look at the whole screen.
    const row = () => adb('shell', `screencap | tail -c +${17 + (y - 20) * width * 4} | head -c ${40 * width * 4} | md5sum`)
    for (const [from, to, slant] of [[.75, .3, 0], [.3, .75, 0], [.75, .3, 60], [.3, .75, 60], [.75, .3, 150], [.3, .75, 150]]) {
      const before = row(); input('swipe', Math.round(width * from), y, Math.round(width * to), y + slant, 300); await wait(500)
      assert.notEqual(row(), before, `every swipe on a table scrolls it: ${from} to ${to}, ${slant} down`)
    }
    assert.ok(!await quoted(), 'and answers nothing'); shot('table')
    passed('a wide table in a bubble scrolls sideways')
    input('swipe', width >> 1, y, width >> 1, y, 900); await find('Copy'); shot('table-pressed'); input('keyevent', 'KEYCODE_BACK'); await wait(500)
    passed('a long press on it opens the menu of the message')

    await open('dark'); await find(words); await wait(800); shot('dark'); input('swipe', width >> 1, 700, width >> 1, 1500, 400); await wait(700); shot('table-dark')
    passed('the same in the dark theme')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally { if (moving === 'null') adb('shell', 'settings', 'delete', 'global', motion); else adb('shell', 'settings', 'put', 'global', motion, moving); try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } host.kill() }
}

if (process.env.MESSAGES_FIXTURE) serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
