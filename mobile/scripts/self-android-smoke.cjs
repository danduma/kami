// The owner wants Kami to be different, on a real phone: the wish, how far it is in the chat that it came from, the two
// cards, the bar with Keep, the restart, and the page with the changes and versions.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
// The phone also gets changed pages, made with `node mobile/scripts/export-pages.cjs FOLDER` from the source of the test app.
//   KAMI_PAGES=FOLDER SELF_ANDROID_SERIAL=<serial> node mobile/scripts/self-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')

const serial = process.env.SELF_ANDROID_SERIAL, app = 'com.kami.mobile.qa'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/self-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const middle = node => { const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number); return [String((left + right) >> 1), String((top + bottom) >> 1)] }
const dump = '/data/local/tmp/kami-self-ui.xml'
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
const screenshot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { timeout: 20000 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })

async function run() {
  assert.ok(serial, 'Set SELF_ANDROID_SERIAL to the phone for tests.')
  assert.ok(adb('shell', 'pm', 'list', 'packages', app).split(/\s+/).includes('package:' + app), 'Install the test app first, built with agents-native-qa.gradle.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(path.join(__dirname, 'agents-fixture.cjs'), ['self'], { silent: true }), lines = createInterface({ input: host.stdout })
  host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { lines.once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port
  const control = (type, more) => new Promise(resolve => { host.once('message', ({ result }) => resolve(result)); host.send({ type, ...more }) })
  const step = name => control('step', { name }), motion = adb('shell', 'settings', 'get', 'global', 'transition_animation_scale').trim()
  const passed = text => console.log('✓ ' + text), back = async () => { adb('shell', 'input', 'keyevent', '4'); await wait(500) }
  const theme = async name => { adb('shell', 'am', 'force-stop', app); write('theme.txt', name); open() }
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app)
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', 'transition_animation_scale', '0')
    try { adb('shell', 'pm', 'grant', app, 'android.permission.POST_NOTIFICATIONS') } catch { /* Older Android needs none. */ }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en'); write('theme.txt', 'light')
    adb('logcat', '-c'); open()
    await tap('Password', node => node.class === 'android.widget.EditText'); adb('shell', 'input', 'text', 'synthetic'); adb('shell', 'input', 'keyevent', '66')

    await find('Here is the walk.'); await tap('Workspace menu'); await tap('Improve Kami'); await find('What should be different?', node => node.class === 'android.widget.EditText')
    await tap('What should be different?', node => node.class === 'android.widget.EditText'); adb('shell', 'input', 'text', 'The%smap%sis%stoo%ssmall'); await wait(600); screenshot('sheet')
    await tap('Send'); await gone('What should be different?'); await find('Looking into it'); await wait(500); screenshot('line')
    assert.deepEqual((await control('calls'))[0], ['/v1/self/ask', { request: 'The map is too small', chat: '11111111-1111-4111-8111-111111111111' }])
    assert.equal(nodes().filter(node => node.text === 'The map is too small').length, 1, 'the wish is only in the line')
    passed('a wish is sent, and the chat shows how far it is')

    await step('found'); await tap(/^A map that fills the card: Waiting for you/); await find('Make this change'); await find('Nothing changes in your Kami until you install it.'); await wait(500); screenshot('make')
    await tap('Make this change'); await gone('Make this change')
    await step('made'); await find('This check fails: go · TestMapHeight'); await find('Any chat with a map: a tap opens it over the whole screen.'); await wait(500); screenshot('install')
    await reach('Install'); await tap('Install'); await gone('Don’t install')
    passed('two cards ask, with what the owner should know')

    // The changed Kami has pages for this app. It asks before it opens them.
    await control('pages', { from: 'Look here:', to: 'Look at these changed pages:' })
    await step('restarting'); await find('Kami is restarting…'); screenshot('restarting'); await step('gone'); await step('trying')
    await find('Show it in this app too?'); screenshot('ask'); await tap(/^show it$/i)
    const asked = Date.now(); await find(/Look at these changed pages: Any chat with a map: a tap opens it/); await find(/goes back in \d+\smin/)
    passed(`the app asks, and opens the changed pages ${((Date.now() - asked) / 1000).toFixed(1)} s later`); await wait(500); screenshot('keep')
    await step('webOnly'); await find(/Nothing looks different in the app you are using now. You see it in: Browser, Mac and Windows app/); await wait(300); screenshot('keep-elsewhere')
    await step('nowhere'); await find(/Nothing looks different. It changes how Kami works, in all apps./); await step('both')
    adb('shell', 'am', 'force-stop', app); open(); await find(/Look at these changed pages/)
    passed('the changed pages are there after a restart, and the bar says when a change shows elsewhere')
    await tap('Chats'); await wait(1000); screenshot('keep-list'); await back()
    await tap('Keep'); await gone(/goes back in/); assert.deepEqual((await control('calls')).at(-1), ['/v1/self/keep', { version: 'v1' }])
    passed('the bar leaves the page usable, and keeps the change')

    await tap('Chats'); await tap('Settings'); await reach('Your changes'); await tap('Your changes'); await find('My changes in this app'); await find('Plugins you added and scheduled tasks are paused.'); await wait(500); screenshot('page')
    await tap('Turn on again'); await gone('Plugins you added and scheduled tasks are paused.')
    await tap('What was changed'); await find('The map now fills the card. A tap opens it over the whole page.'); await wait(500); screenshot('details')
    await reach('Look for a newer version'); await tap('Look for a newer version'); await reach('Update'); await find('There is a newer Kami.'); await wait(500); screenshot('newer')
    await reach('Versions you can go to'); await tap('Versions you can go to'); await reach('Go back: Kami 1.0'); await wait(500); screenshot('versions')
    await reach('Recovery code: Show'); await tap('Recovery code: Show'); await reach('K7QM-2XPD-9RTW'); screenshot('page-end')
    passed('the page has the changes, versions and the recovery code')

    await step('trying'); await theme('dark'); await find(/goes back in \d+\smin/); await wait(1500); screenshot('keep-dark')
    await tap('Go back'); await gone(/goes back in/); await find('Installed'); await wait(4000); await wait(500); screenshot('line-dark')
    await tap('Hide'); await gone('Installed')
    passed('it goes back, and the line of a finished change can be put away')

    // Back at Kami as it was, the app shows its own pages. Pages that do not start give way to them too.
    await step('trying'); await find(/Look at these changed pages/)
    await control('pages', { broken: true }); adb('shell', 'am', 'force-stop', app); open(); await wait(9000)
    // The owner closes the app that shows nothing, and opens it again.
    for (let start = 0; start < 4 && !nodes().some(node => says(node, 'Workspace menu')); start++) { adb('shell', 'am', 'force-stop', app); open(); await wait(6000) }
    await find(/Your changed app did not start, so the app shows its own pages./); await wait(500); screenshot('broken')
    passed('pages that do not start give way to those of the app')
    adb('logcat', '-c')

    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.doesNotMatch(errors, /ReactNativeJS.*(?:TypeError|ReferenceError|Error:)/, errors)
  } catch (error) { try { screenshot('failed') } catch { /* The first error says more. */ } throw error }
  finally {
    for (const undo of [['shell', 'settings', ...(motion === 'null' ? ['delete', 'global', 'transition_animation_scale'] : ['put', 'global', 'transition_animation_scale', motion])], ['shell', 'am', 'force-stop', app], ['shell', 'rm', '-f', dump], ['reverse', '--remove', port]]) try { adb(...undo) } catch { /* The first error says more. */ }
    lines.close(); host.kill('SIGTERM')
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
