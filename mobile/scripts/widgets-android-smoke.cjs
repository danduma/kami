// Apps as widgets in a chat, on a real phone: used, scrolled past, written in, expanded and back, a message sent,
// a question of the app, a new build, a deleted app, put away and taken out, and after Kami was ended.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   WIDGETS_ANDROID_SERIAL=<serial> node mobile/scripts/widgets-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')

const serial = process.env.WIDGETS_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-widgets-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/widgets-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number), middle = node => { const [left, top, right, bottom] = rect(node); return [(left + right) >> 1, (top + bottom) >> 1] }
const plain = text => text.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, plain(value)])))
}
const named = (list, what) => list.filter(node => [node.text, node['content-desc'], node['resource-id'], node.hint].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
const seen = node => { const [left, top, right, bottom] = rect(node); return right > left && bottom > top }
async function find(what, also = () => true, patience = 40_000) {
  for (const end = Date.now() + patience; Date.now() < end; await wait(250)) { const node = named(nodes(), what).filter(seen).find(also); if (node) return node }
  throw Error('Not on the screen: ' + what)
}
async function gone(what) { for (const end = Date.now() + 15_000; Date.now() < end; await wait(250)) if (!named(nodes(), what).some(seen)) return; throw Error('Still on the screen: ' + what) }
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
/** A finger is never quite still. A page that loses its touch as soon as that moves would pass with an exact tap. */
const press = node => { const [x, y] = middle(node); input('swipe', x, y, x + 10, y + 5, 100) }
const tap = async (what, also) => press(await find(what, also))
const keyboard = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))
const open = async (theme, stop = true) => { if (stop) adb('shell', 'am', 'force-stop', app); if (theme) write('theme.txt', theme); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity') }
const composer = /^Message /

async function run() {
  assert.ok(serial, 'Set WIDGETS_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(path.join(__dirname, 'widgets-fixture.cjs'), [], { silent: true }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const control = async (name, body = {}) => (await fetch(origin + '/test/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim()
  const [width, height] = adb('shell', 'wm', 'size').match(/\d+x\d+/)[0].split('x').map(Number), passed = text => console.log('✓ ' + text)
  const swipe = (from, y, to, ms = 300) => input('swipe', Math.round(width * from), y, Math.round(width * to), y, ms)
  const messages = async () => (await control('calls')).filter(call => call.path.endsWith('/messages')).map(call => [call.body.content, call.from])
  const steady = async (what, also) => { let at = -1; for (;;) { const now = rect(await find(what, also))[1]; if (now === at) return now; at = now; await wait(250) } }
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    await tap('Password', node => node.class === 'android.widget.EditText'); input('text', 'synthetic'); input('keyevent', '66')

    await find('What shall we cook on Saturday?'); await wait(1500); shot('chat')
    assert.deepEqual(await messages(), [], 'a page that sends when it starts says nothing')
    assert.ok(named(nodes(), 'Tell me what you like.').some(seen), 'the chat stays at its end as widgets grow')
    passed('two widgets of one app in the chat, each with its own input')

    // A finger that starts on a widget scrolls the chat.
    // The chat goes on under the buttons at the top, where a finger opens the notifications of the phone.
    const title = 'What shall we cook on Saturday?', free = node => rect(node)[1] > 300, before = await steady(title, free), on = before + 60
    input('swipe', width >> 1, on, width >> 1, on + 350, 500); await wait(900)
    const after = await steady(title, node => rect(node)[1] > before); assert.ok(after - before > 200, `the chat scrolls under a finger on a widget (${before} to ${after})`)
    input('swipe', width >> 1, on + 350, width >> 1, on - 600, 400); await wait(900)
    passed('a finger on a widget scrolls the chat')

    // The row of the page keeps its sideways swipes; the header beside it does not.
    const last = list => list.at(-1), curry = last(named(nodes(), 'Curry').filter(seen)), [, y] = middle(curry), left = rect(curry)[0]
    swipe(.8, y, .3); await wait(900)
    const moved = last(named(nodes(), 'Curry').filter(node => Math.abs(middle(node)[1] - y) < 5))
    assert.ok(moved && rect(moved)[0] < left - 60, 'a row in the page scrolls sideways'); assert.equal(named(nodes(), 'Remove quote').length, 0, 'and answers nothing')
    swipe(.3, y, .9); await wait(900); assert.equal(named(nodes(), /^side chats$/i).length, 0, 'and back does not open the list of chats')
    swipe(.3, y, .9); await wait(900); assert.equal(named(nodes(), /^side chats$/i).length, 0, 'nor does it at the end of the row'); shot('sideways')
    const header = last(named(nodes(), 'Open on the full screen').filter(seen)), [, beside] = middle(header)
    swipe(.7, beside, .3); await find('Remove quote'); await tap('Remove quote'); await wait(400); if (keyboard()) { input('keyevent', 'KEYCODE_BACK'); await wait(600) }
    swipe(.2, beside, .85); await find(/^side chats$/i); swipe(.95, beside, .2); await gone(/^side chats$/i)
    passed('sideways swipes stay in the page, and on its header they answer and open the list of chats')

    const lastOf = async what => { await find(what); return last(named(nodes(), what).filter(seen)) }
    press(await lastOf('Curry')); press(await lastOf('Add an idea')); await find('Another idea'); await wait(700); shot('grown')
    press(await lastOf('My week')); await find('Dentist on Monday')
    const call = (await control('calls')).find(call => call.path.endsWith('/tools/call')); assert.deepEqual(call.body, { name: 'calendar_events', arguments: { days: 7 }, chat: '11111111-1111-4111-8111-111111111111' })
    passed('it grows, and calls a tool of Kami in this chat')

    press(await lastOf('Start over')); await find('Start over?'); await wait(500); shot('question'); input('keyevent', 'KEYCODE_BACK'); await gone('Start over?'); await find('Start over: false')
    press(await lastOf('Start over')); await tap('Yes'); await find('Start over: true')
    passed('a question of the app lies over the chat, and Back closes it')

    // An empty field of a page has no name here.
    const fieldIn = () => last(nodes().filter(node => node.class === 'android.widget.EditText' && !node['content-desc'] && seen(node)))
    press(fieldIn()); await wait(1800); assert.ok(keyboard(), 'the keyboard opens'); shot('typing')
    const field = fieldIn(); assert.equal(named(nodes(), composer).filter(seen).length, 0, 'the message box gives way')
    const top = Number(/type=ITYPE_IME frame=\[0,(\d+)\]/.exec(adb('shell', 'dumpsys', 'window', 'displays'))[1]); assert.ok(rect(field)[3] <= top, `the field ${field.bounds} is above the keyboard at ${top}`)
    input('text', 'no%snuts'); await wait(500); await control('build'); await wait(2500)
    assert.ok(named(nodes(), /^no nuts$/i).some(seen), 'what was typed stays when a new build comes'); shot('typed')
    input('keyevent', 'KEYCODE_BACK'); await wait(900); await find(composer); assert.ok(!keyboard())
    passed('a field is above the keyboard, and the message box is back afterwards')

    await tap(composer, node => node.class === 'android.widget.EditText'); await wait(1500); assert.ok(named(nodes(), composer).some(seen), 'the message box stays when it is used'); shot('message-box')
    input('keyevent', 'KEYCODE_BACK'); await wait(900); await find('Choose this')
    passed('the new build follows when the field is left')

    press(await lastOf('Curry')); await wait(300); press(await lastOf('Choose this')); await find('Curry, for 4'); await wait(900); shot('sent')
    assert.deepEqual(await messages(), [['Curry, for 4', 'card']], 'sent once, as the owner\'s tap')
    passed('a choice is said in the chat')

    const place = await steady('Curry, for 4'); press(await lastOf('Open on the full screen')); await find('Back'); await find('What shall we cook on Saturday?'); await wait(900); shot('full-screen')
    assert.equal(named(nodes(), composer).filter(seen).length, 0); input('keyevent', 'KEYCODE_BACK'); await find(composer); await wait(600)
    assert.ok(Math.abs(await steady('Curry, for 4') - place) < 12, 'back at the same place of the chat')
    press(await lastOf('Open on the full screen')); await find('Back'); await wait(1200); press(await lastOf('Choose this')); await find(composer); await wait(900)
    assert.equal((await messages()).length, 2); shot('sent-from-full-screen')
    passed('it opens on the full screen with the same input, and leads back')

    // Put away and taken out again: the page is still as it was.
    press(await lastOf('Add an idea')); await find('Another idea'); input('keyevent', 'KEYCODE_HOME'); await wait(2500); await open('', false); await find('Another idea')
    passed('the page is as it was after Kami was put away')

    await control('remove'); await find('This app was deleted.'); shot('deleted')
    passed('a deleted app leaves its name')

    await control('chat', { which: 'others' }); await open('dark'); await find('That is all.'); await wait(2500); shot('others-end')
    for (let left = 9; left && !named(nodes(), 'From the market').some(node => seen(node) && node.text && middle(node)[1] > 300 && middle(node)[1] < 1450); left--) { input('swipe', width >> 1, 500, width >> 1, 1000, 600); await wait(900) }
    shot('others-middle'); assert.equal(named(nodes(), 'That is all.').filter(seen).length, 0, 'the chat stays where it was scrolled to')
    await tap('Buy milk'); await find('filled'); await find('Buy milk', node => node.class === 'android.widget.EditText'); assert.deepEqual(await messages(), [], 'an app from the market sends nothing')
    if (keyboard()) { input('keyevent', 'KEYCODE_BACK'); await wait(600) }
    passed('an app from the market only fills the message box')
    for (let left = 6; left && !named(nodes(), 'Show all').some(seen); left--) { input('swipe', width >> 1, 500, width >> 1, 1500, 300); await wait(1000) }
    shot('cut'); await tap('Show all'); await find('Back'); await wait(700); shot('all'); input('keyevent', 'KEYCODE_BACK'); await find('Show all')
    passed('a long app is cut, and opens on the full screen')

    // A new app is in the chat from its creation on, and turns into its widget when it is published.
    await control('chat', { which: 'plain' }); await open('light'); await find('What shall I make?'); await wait(1500)
    adb('shell', 'settings', 'put', 'global', motion, '1'); await control('make'); await find('Being made'); await wait(900); shot('being-made')
    await control('publish'); await find('€420'); await gone('Being made'); await wait(1200); shot('made')
    assert.ok(named(nodes(), 'It is on its way.').some(seen), 'the chat stays at its end')
    press(await lastOf('Bread')); await wait(600); shot('ticked'); assert.ok(named(nodes(), 'Bread').some(node => node.checked === 'true'), 'a tick is set')
    press(await lastOf('Three')); await wait(600); assert.ok(named(nodes(), 'Three').some(node => node.selected === 'true'), 'a tab is chosen'); shot('tab')
    adb('shell', 'settings', 'put', 'global', motion, '0')
    passed('a new app shows at once, and its card turns into the app')
    await control('chat', { which: 'others' })

    // Kami is ended with the last widget in front, so that one waits for a tap.
    await open(); await find('That is all.'); await wait(2500); if (!named(nodes(), /^Open$/).some(seen)) await open(); await find(/^Open$/); await wait(1500); shot('ended')
    const memory = /TOTAL PSS:\s+(\d+)/.exec(adb('shell', 'dumpsys', 'meminfo', app))?.[1]; console.log('  memory', memory, 'KB')
    passed('after Kami was ended with widgets on the screen they offer Open')

    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally { if (moving === 'null') adb('shell', 'settings', 'delete', 'global', motion); else adb('shell', 'settings', 'put', 'global', motion, moving); try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } host.kill() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
