// A document that Kami made, on a real phone: its card in the chat, read as a formatted page, written in and saved,
// changed by Kami meanwhile, and opened from Documents.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
// The page comes from a web build: (cd frontend && npx vite build --outDir <folder>)
//   DOCUMENTS_ANDROID_SERIAL=<serial> WEB_BUILD=<folder> node mobile/scripts/documents-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')

const serial = process.env.DOCUMENTS_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-documents-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/documents-android'))
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
const write = (name, text) => execFileSync(adbPath, ['-s', serial, 'shell', 'run-as', app, 'sh', '-c', `'mkdir -p files && cat > files/${name}'`], { input: text, timeout: 20000 })
const rect = node => node.bounds.match(/-?\d+/g).map(Number)
const plain = text => text.replace(/&#10;/g, '\n').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to:')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, plain(value)])))
}
const seen = node => { const [left, top, right, bottom] = rect(node); return right > left && bottom > top }
const named = what => nodes().filter(node => seen(node) && [node.text, node['content-desc'], node.hint].some(text => typeof what === 'string' ? text === what : what.test(text ?? '')))
async function find(what, also = () => true) { for (const end = Date.now() + 40_000; Date.now() < end; await wait(250)) { const node = named(what).find(also); if (node) return node } throw Error('Not on the screen: ' + what) }
async function gone(what) { for (const end = Date.now() + 15_000; Date.now() < end; await wait(250)) if (!named(what).length) return; throw Error('Still on the screen: ' + what) }
/** Another person or agent may have taken the phone. This stops rather than touch their app. */
const input = (...args) => { assert.match(adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? '', /com\.kami\.mobile\.qa\//, 'another app is in front'); adb('shell', 'input', ...args.map(String)) }
const press = node => { const [left, top, right, bottom] = rect(node); input('tap', (left + right) >> 1, (top + bottom) >> 1) }
const tap = async (what, also) => press(await find(what, also))
const keyboard = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))
const open = async (theme, stop = true) => { if (stop) adb('shell', 'am', 'force-stop', app); if (theme) write('theme.txt', theme); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.MainActivity') }

async function run() {
  assert.ok(serial && process.env.WEB_BUILD, 'Set DOCUMENTS_ANDROID_SERIAL to the phone for tests and WEB_BUILD to a web build.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(path.join(__dirname, 'widgets-fixture.cjs'), [], { silent: true }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const control = async (name, body = {}) => (await fetch(origin + '/test/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
  const saved = async what => { let text; for (const end = Date.now() + 15_000; Date.now() < end; await wait(250)) if (what.test(text = (await control('document')).text)) return text; throw Error('Not saved: ' + what + '\n' + text) }
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim(), passed = text => console.log('✓ ' + text)
  try {
    await control('chat', { which: 'document' })
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c'); adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    await tap('Password', node => node.class === 'android.widget.EditText'); input('text', 'synthetic'); input('keyevent', '66')

    await find('Open Startup credits'); await wait(1200); shot('card'); assert.equal(named(/download/i).length, 0)
    passed('the chat shows the document with Open, and no download')

    const before = (await control('document')).text
    await tap('Open Startup credits'); await find('Startup credits'); await find('Northwind'); await wait(900); shot('document')
    assert.equal(named(/\*\*|^#|\| ---/).length, 0, 'no Markdown signs'); assert.equal((await control('document')).text, before, 'opening it changes nothing')
    passed('it opens as a formatted page')

    await tap('Last line.'); await wait(1800); assert.ok(keyboard(), 'the keyboard opens'); input('keyevent', 'KEYCODE_MOVE_END'); input('text', '%sMine.'); shot('writing')
    const line = await find(/Last line\. ?Mine\./), top = Number(/type=ITYPE_IME frame=\[0,(\d+)\]/.exec(adb('shell', 'dumpsys', 'window', 'displays'))[1])
    assert.ok(rect(line)[3] <= top, 'the line is above the keyboard')
    const text = await saved(/Last line\. Mine\./); // The keyboard may add a space after a full stop.
    assert.equal(text.replace(/ +\n$/, '\n'), before.replace('Last line.', 'Last line. Mine.'), 'only what was written is different'); await find('Saved')
    passed('what is written is above the keyboard, and saved in the same file')

    await control('document', { text: text.replace('Contoso', 'Fabrikam') }); await find('Fabrikam'); passed('a change by Kami appears in the open document')

    input('text', 'Last.'); if (keyboard()) input('keyevent', 'KEYCODE_BACK'); await wait(400); input('keyevent', 'KEYCODE_BACK')
    await gone('Fabrikam'); await saved(/Mine\. ?Last\./); await find('Open Startup credits'); passed('Back leads to the chat, with the last words saved')

    await open('dark'); await tap('Documents'); await tap('Startup credits'); await find('Fabrikam'); await wait(900); shot('dark')
    await tap('Discuss'); await find(/startup-credits/, node => node.class === 'android.widget.EditText'); shot('discuss'); passed('Documents opens it too, and Discuss begins a message about it')

    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally { if (moving === 'null') adb('shell', 'settings', 'delete', 'global', motion); else adb('shell', 'settings', 'put', 'global', motion, moving); try { adb('reverse', '--remove', port) } catch { /* It is gone. */ } host.kill() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
