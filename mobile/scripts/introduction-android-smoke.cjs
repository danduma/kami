// A newcomer on a real phone: says what Kami is for, signs in to Claude, is closed by the system while the
// browser is open and comes back to the same sign-in, then names Kami and begins with their business.
// It uses the test app of agents-native-qa.gradle only, and clears its data. The app of the owner is never touched.
//   ANDROID_SERIAL=<serial> node mobile/scripts/introduction-android-smoke.cjs
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

if (process.argv[2] === 'serve') {
  // Its own process, since waiting for adb would keep it from answering the phone.
  const { aiFixture } = require('../../desktop/scripts/ai-fixture.cjs'), { startFixture } = require('../../desktop/scripts/controller-fixture.cjs')
  const ai = aiFixture()
  void startFixture({ newcomer: true, ai }).then(fixture => {
    process.on('message', advance => { if (advance) ai.advance(...advance); process.send({ assistant: fixture.assistant, kind: fixture.account.kind, accounts: ai.accounts }) })
    process.send(fixture.origin)
  })
  return
}
const serial = process.env.ANDROID_SERIAL, app = 'com.kami.mobile.qa', out = path.resolve(__dirname, '../../test-results/introduction')
if (!serial) throw Error('Set ANDROID_SERIAL to the phone for tests.')
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000 })
// Shared storage holds the owner's media, so nothing goes there.
const dump = '/data/local/tmp/kami-ui.xml'
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, 'android-' + name + '.png'), execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const decode = text => text.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
function nodes() {
  // An older dump goes first: one can fail without a word, and would leave the screen of before.
  try { adb('shell', `rm -f ${dump}; uiautomator dump ${dump}`) } catch (error) {
    if (String(error.stderr).includes('REFUSED')) throw error
    if (!String(error.stdout).includes('dumped to')) return []
  }
  let xml
  try { xml = adb('shell', 'cat', dump) } catch { return [] }
  return [...xml.matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], decode(m[2])])))
}
let started = false
/** Others may use this phone. Stops rather than touch their app. */
function mine() {
  const top = adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? ''
  if (started && !top.includes(app + '/')) throw Error('Another app is in front, so this run stops: ' + top.trim())
}
const input = (...args) => { mine(); adb('shell', 'input', ...args) }
const says = (node, what) => [node.text, node['content-desc'], node['resource-id']].some(value => typeof what === 'string' ? value === what : what.test(value ?? ''))
async function find(what, match = () => true, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) {
    mine()
    const all = nodes(), allow = all.find(node => node['resource-id']?.includes('permission_allow_button'))
    if (allow) { await press(allow); continue }
    const found = all.find(node => says(node, what) && match(node))
    if (found) return found
  }
  throw Error('Not on screen: ' + what)
}
async function press(node) { const [a, b, c, d] = node.bounds.match(/\d+/g).map(Number); input('tap', String((a + c) >> 1), String((b + d) >> 1)); await wait(350) }
const tap = async what => press(await find(what, node => node.clickable === 'true'))
const [width, height] = /(\d+)x(\d+)/.exec(adb('shell', 'wm', 'size')).slice(1).map(Number)
/** Moves the page up until the control is above the footer. */
async function reach(what) {
  for (let left = 6; left; left--) {
    const node = nodes().find(node => says(node, what) && node.clickable === 'true')
    if (node && Number(node.bounds.match(/\d+/g)[3]) < height * .84) return node
    input('swipe', String(width >> 1), String(Math.round(height * .72)), String(width >> 1), String(Math.round(height * .5)), '400'); await wait(500)
  }
  throw Error('Not on the page: ' + what)
}
const type = async (label, text) => { await press(await find(label, node => node.class === 'android.widget.EditText')); input('text', text); await wait(200) }
async function hideKeyboard() { if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) { input('keyevent', 'KEYCODE_BACK'); await wait(500) } }
const write = (name, text) => execFileSync('adb', ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const open = async () => { adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity'); await wait(2500); started = true }

// The bot never rests, and the screen can only be read at rest. Reduced motion stills it.
const motion = 'transition_animation_scale'
const setMotion = value => value === 'null' ? adb('shell', 'settings', 'delete', 'global', motion) : adb('shell', 'settings', 'put', 'global', motion, value)

async function run() {
  fs.mkdirSync(out, { recursive: true })
  assert.ok(adb('shell', 'pm', 'list', 'packages', app).split(/\s+/).includes('package:' + app), 'Install the test app first, built with agents-native-qa.gradle.')
  const server = fork(__filename, ['serve']), next = () => new Promise(resolve => server.once('message', resolve))
  const host = advance => { const answer = next(); server.send(advance ?? null); return answer }
  const port = new URL(await next()).port, moving = adb('shell', 'settings', 'get', 'global', motion).trim()
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { setMotion(moving); server.kill(); process.exit(1) })
  try {
    adb('shell', 'pm', 'clear', app); adb('logcat', '-c'); adb('reverse', 'tcp:' + port, 'tcp:' + port); setMotion('0')
    write('controller-profile.json', JSON.stringify({ server: 'http://127.0.0.1:' + port, account: 'desktop-fixture', autoConnect: false })); write('ui-language.txt', 'en')
    await open(); await type('Password', 'fixture-password'); input('keyevent', '66')

    await find('introduction', undefined, 45); await find('Hi, I’m Kami!'); shot('kind')
    await tap(/^My business/); await wait(300); shot('kind-chosen'); await tap('Continue')
    await find('Which AI should I use?'); await wait(500); shot('ai'); assert.equal((await host()).kind, 'business')
    await press(await reach('Sign in, Claude')); await find('Installing Claude Code…'); await find('You can go on while it gets ready.'); shot('ai-installing')
    await host(['claude', { state: 'waiting', url: 'http://127.0.0.1:' + port + '/sign-in-elsewhere', needsCode: true }])
    await reach('Open sign-in page'); shot('ai-code')
    // The system closes the app while the browser is open.
    await tap('Open sign-in page'); started = false; await wait(2500); adb('shell', 'am', 'force-stop', app); await open()
    await find('introduction', undefined, 45); await find('Code or address from that page', node => node.class === 'android.widget.EditText' && node.focused === 'true'); shot('ai-returned'); await hideKeyboard()
    await host(['claude', { state: 'done' }, { plan: 'Max', name: 'maya@tintaprint.example' }])
    await find('I can think with Claude!'); await wait(400); shot('ai-claude')
    await press(await reach(/^Something else/)); await press(await reach('API key')); await wait(400); shot('ai-more')

    await tap('Continue'); await find('Now make me yours'); shot('yours')
    await type('Name', 'Luna'); shot('named'); await hideKeyboard(); await press(await reach('Teal')); await press(await reach('Playful')); await wait(600); shot('playful')
    await tap('Continue'); await find('What shall we do first?'); await tap('Set up my business'); await wait(400); shot('start'); await tap('Let’s go')
    await find(/^Set up my business\. Ask me/, node => node.class === 'android.widget.EditText'); await hideKeyboard(); await wait(500); shot('chat')
    const { assistant: { name, look, personality, introduced }, accounts } = await host()
    assert.deepEqual([name, look, introduced, accounts.length], ['Luna', 'bit:square.dot.sort.teal', true, 1]); assert.match(personality, /^Be playful/)

    started = false; adb('shell', 'am', 'force-stop', app); await open(); await find('floating-bit-idle', undefined, 60); await wait(1500)
    assert.ok(!nodes().some(node => node['resource-id'] === 'introduction'), 'it asks once'); await find(/^Message Luna$/)
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError/.test(errors), errors)
    console.log('A newcomer sets Kami up on the phone, also when the system closes the app during the sign-in.')
  } catch (error) { try { mine(); shot('failure') } catch { /* The phone may be gone. */ } throw error }
  finally {
    try { setMotion(moving) } catch { console.error('Set ' + motion + ' back to ' + moving + ' on the phone.') }
    try { adb('shell', 'rm', '-f', dump); adb('reverse', '--remove', 'tcp:' + port); adb('shell', 'am', 'force-stop', app) } catch { /* It ends with the connection. */ } server.kill()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
