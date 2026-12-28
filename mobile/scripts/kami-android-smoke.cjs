// What Kami did and may do, on a real phone: the sheet from Kami's picture in every chat, each kind of entry, its
// detail and its place in the chat, the whole list, permissions, and the tasks at work under the bell.
// It uses the test app of agents-native-qa.gradle only. The app of the owner is never opened, stopped or changed.
//   KAMI_ANDROID_SERIAL=<serial> node mobile/scripts/kami-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')

const serial = process.env.KAMI_ANDROID_SERIAL, app = 'com.kami.mobile.qa'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/kami-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const middle = node => { const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number); return [String((left + right) >> 1), String((top + bottom) >> 1)] }
const dump = '/data/local/tmp/kami-sheet-ui.xml'
const unescape = text => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function nodes() {
  // The dump fails while something on the screen moves. The next look tries again.
  // An older one goes first: a dump can fail without a word, and would leave the screen of before.
  try { adb('shell', `rm -f ${dump}; uiautomator dump ${dump}`) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  let xml
  try { xml = adb('shell', 'cat', dump) } catch { return [] }
  return [...xml.matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, unescape(value)])))
    .filter(node => node.bounds !== '[0,0][0,0]') // A row that is not on the screen.
}
const says = (node, what) => [node.text, node['content-desc'], node['resource-id']].some(text => typeof what === 'string' ? text === what : what.test(text ?? ''))
async function find(what, also = () => true, limit = 30_000) {
  for (const end = Date.now() + limit; Date.now() < end; await wait(250)) {
    const all = nodes(), allow = all.find(node => node['resource-id']?.includes('permission_allow_button'))
    if (allow) { adb('shell', 'input', 'tap', ...middle(allow)); continue }
    const matches = all.filter(node => says(node, what) && also(node)), node = matches.find(node => node.clickable === 'true') ?? matches[0]
    if (node) return node
  }
  throw Error('Not on the screen: ' + what)
}
const gone = async what => { for (const end = Date.now() + 15_000; nodes().some(node => says(node, what)); await wait(250)) assert.ok(Date.now() < end, 'still on the screen: ' + what) }
const tap = async (what, also) => { adb('shell', 'input', 'tap', ...middle(await find(what, also))); await wait(400) }
/** Moves the page up until the control is on it. */
async function reach(what, left = 8) {
  const [, width, height] = /(\d+)x(\d+)/.exec(adb('shell', 'wm', 'size')).map(Number)
  for (; left; left--) {
    if (nodes().some(node => says(node, what))) { await wait(800); return } // A press while the page still moves only stops it.
    adb('shell', 'input', 'swipe', String(width >> 1), String(Math.round(height * .7)), String(width >> 1), String(Math.round(height * .4)), '350'); await wait(400)
  }
  throw Error('Not on the page: ' + what)
}
const open = () => adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
const screenshot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { timeout: 20000, maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })

async function run() {
  assert.ok(serial, 'Set KAMI_ANDROID_SERIAL to the phone for tests.')
  assert.ok(adb('shell', 'pm', 'list', 'packages', app).split(/\s+/).includes('package:' + app), 'Install the test app first, built with agents-native-qa.gradle.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(path.join(__dirname, 'agents-fixture.cjs'), ['kami'], { silent: true }), lines = createInterface({ input: host.stdout })
  host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { lines.once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port
  const control = (type, more) => new Promise(resolve => { host.once('message', ({ result }) => resolve(result)); host.send({ type, ...more }) })
  const kept = [['global', 'transition_animation_scale'], ['system', 'font_scale']].map(([where, name]) => [where, name, adb('shell', 'settings', 'get', where, name).trim()])
  const checks = [], passed = text => { checks.push(text); console.log('✓ ' + text) }
  const back = async () => { adb('shell', 'input', 'keyevent', '4'); await wait(500) }
  const start = async () => { open(); await find(/^Kami: what it did and may do/) }
  try {
    adb('reverse', port, port)
    adb('shell', 'pm', 'clear', app)
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', 'transition_animation_scale', '0')
    try { adb('shell', 'pm', 'grant', app, 'android.permission.POST_NOTIFICATIONS') } catch { /* Older Android needs none. */ }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    adb('logcat', '-c'); open()
    await tap('Password', node => node.class === 'android.widget.EditText'); adb('shell', 'input', 'text', 'synthetic'); adb('shell', 'input', 'keyevent', '66')

    await tap(/^Kami: what it did and may do/); await find(/^Next check at/); await find('6 changes in Garden mail'); await find('You refused this'); screenshot('sheet')
    await tap(/^Send “Seed order” to Robin/); await find(/please send twelve packets of beans/); screenshot('detail')
    await tap('Open chat'); await gone('Done'); await find('The seeds are in the shed.')
    passed('the picture opens the sheet, and a request leads to its chat')

    await tap(/^Kami: what it did and may do/); await reach('Coming up'); await reach('What Kami may do'); await reach('Memory'); screenshot('sheet-end')
    await tap(/^What Kami may do/); await find('Without asking'); screenshot('permissions')
    await tap(/^Access to Garden mail/, node => node.clickable === 'true'); await tap('Ask before what can\'t be undone', node => node.clickable === 'true'); await wait(600); assert.deepEqual(await control('saved'), [{ access: 'ask' }])
    await reach('May send messages to robin@garden.example')
    await tap('End: Robin'); await find(/^This ends at once/); await tap('End'); await gone('Robin can fully control the seed orders')
    await tap('End: Morning round'); await gone('May send messages to robin@garden.example')
    await reach('Typing yes is enough'); await tap('Typing yes is enough'); await wait(600); assert.equal(await control('typed'), true); screenshot('permissions-end')
    await back(); await find(/^Asks before what can’t be undone/)
    passed('permissions change where they are listed, and the way back leads to the sheet')
    await back(); await gone('What Kami may do')

    await tap(/^Kami: what it did and may do/); await reach('Show everything'); await tap('Show everything'); await reach(/^Older task 1/); screenshot('done')
    await reach(/^Older task 59/, 40)
    passed('the whole list loads while it is read')
    await back(); await back(); await gone('What Kami did')

    await control('work', { job: 'Researcher', chat: '22222222-2222-4222-8222-222222222222' })
    await tap('Working now: 1'); await find('Working on one thing'); await find('Find a rain barrel'); await wait(500); screenshot('now'); await back()
    await control('hold'); await tap('Waiting for you: 1, Working now: 1'); await find('Run a command'); screenshot('bell'); await tap('Working now: 1'); await wait(1500); screenshot('bell-now')
    await control('finish'); await find('Done') // The running clock of a task keeps the screen from being read.
    passed('a task elsewhere shows in the header, and under the bell while something waits')
    await back()

    // Chats brings its list where it is open already, also as the second of two quick presses from another page.
    await tap('Chats'); await find('Settings'); await wait(500); screenshot('chat-list'); await back(); await gone('Settings')
    await tap('Today'); await gone('The seeds are in the shed.'); const [x, y] = middle(await find('Chats'))
    adb('shell', `input tap ${x} ${y}; input tap ${x} ${y}`); await find('Settings')
    passed('Chats opens the list when it is pressed again')
    await tap('Settings'); await reach('Appearance'); await tap('Appearance'); await tap('Mint'); await find('Your messages look like this.'); await wait(500); screenshot('accent'); await tap('Close')
    await start(); await find('The seeds are in the shed.'); await wait(800); screenshot('accent-chat')
    assert.equal(JSON.parse(adb('shell', 'run-as', app, 'cat', 'files/chief.txt')).accent, 'mint')
    passed('an accent colour is chosen, and the app starts again with it')

    const entry = () => adb('shell', `cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${app}`).match(/\/(\S+)/g)
    await tap(/^Kami: what it did and may do/); await tap('Name and look'); await tap('Teal'); await reach('Star'); await tap('Star'); await wait(500); screenshot('look')
    assert.deepEqual(entry(), ['/com.kami.mobile.MainActivity'], 'the icon waits until the app is left')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await wait(3000); screenshot('look-icon')
    assert.deepEqual(entry(), ['/com.kami.look.star_teal_dot'])
    adb('shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1'); await find('Teal')
    passed('another look gives the app another icon, and the app goes on where it was')
    for (let i = 0; i < 3; i++) adb('shell', 'input', 'swipe', '540', '1300', '540', '1900', '200') // Back to the top of the choices.
    await tap('Reset to default'); adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await wait(3000)
    assert.deepEqual(entry(), ['/com.kami.mobile.MainActivity']); open(); await tap('Close'); await gone('Name and look')

    adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3'); await wait(1500); await start(); await tap(/^Kami: what it did and may do/); await find('You refused this'); await wait(500); screenshot('large-text')
    passed('large text')
    adb('reverse', '--remove', port); await find('Not connected', undefined, 45_000); await find('You refused this'); screenshot('offline')
    passed('without a connection the last list stays')

    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.doesNotMatch(errors, /ReactNativeJS.*(?:TypeError|ReferenceError|Error:)/, errors)
    fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify({ checks, model: adb('shell', 'getprop', 'ro.product.model').trim() }, null, 2))
  } catch (error) { try { screenshot('failed') } catch { /* The first error says more. */ } throw error }
  finally {
    for (const undo of [...kept.map(([where, name, value]) => ['shell', 'settings', ...(value === 'null' ? ['delete', where, name] : ['put', where, name, value])]), ['shell', 'am', 'force-stop', app], ['shell', 'rm', '-f', dump]]) try { adb(...undo) } catch { /* The phone may be gone. */ }
    try { adb('reverse', '--remove', port) } catch { /* It was taken away before. */ }
    lines.close(); host.kill('SIGTERM')
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
