// The four tabs, the list of chats and the settings groups on a phone. Runs on the device in
// ANDROID_SERIAL with the test app of agents-native-qa.gradle, whose data it clears. The app of the owner is never touched.
const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')
const root = path.resolve(__dirname, '../..'), out = process.env.NAVIGATION_OUTPUT || path.join(root, 'test-results/navigation-android')
const serial = process.env.ANDROID_SERIAL
if (!serial) throw Error('Set ANDROID_SERIAL to the phone to use.')
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] })
// Shared storage holds the owner's media, so nothing goes there.
const dump = '/data/local/tmp/kami-ui.xml'
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const shot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }))
let started = false
/** Others may use this phone. Stops rather than touch their app. */
function mine() {
  const top = adb('shell', 'dumpsys', 'activity', 'activities').match(/topResumedActivity=.*/)?.[0] ?? ''
  if (started && !top.includes(app + '/')) throw Error('Another app is in front, so this run stops: ' + top.trim())
}
const input = (...args) => { mine(); adb('shell', 'input', ...args) }
const decode = text => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
function nodes() {
  try { adb('shell', 'uiautomator', 'dump', dump) } catch (error) { if (!String(error.stdout).includes('dumped to')) return [] }
  return [...adb('shell', 'cat', dump).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], decode(m[2])])))
}
const named = (list, label) => list.filter(n => [n.text, n['content-desc'], n['resource-id']].some(value => typeof label === 'string' ? value === label : label.test(value ?? '')))
const rect = n => n.bounds.match(/\d+/g).map(Number)
async function find(label, match = () => true, seconds = 30) {
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) { mine(); const found = named(nodes(), label).find(match); if (found) return found; await wait(50) }
  throw Error('Not on screen: ' + label)
}
async function press(node) { const [a, b, c, d] = rect(node); input('tap', String((a + c) >> 1), String((b + d) >> 1)); await wait(400) }
const tap = async label => press(await find(label, n => n.clickable === 'true'))
const back = async () => { input('keyevent', 'KEYCODE_BACK'); await wait(400) }
/** Above the tab bar, which covers the end of a page. What is off the screen has no height. */
async function scrollTo(label) {
  for (let left = 6; left; left--) { const found = named(nodes(), label).find(n => rect(n)[3] < 1850 && rect(n)[3] > rect(n)[1]); if (found) return found; input('swipe', '500', '1500', '500', '700', '400'); await wait(400) }
  throw Error('Not found by scrolling: ' + label)
}
// The test app stands beside an installed Kami.
const app = 'com.kami.mobile.qa'
const motion = 'transition_animation_scale'
const setMotion = value => value === 'null' ? adb('shell', 'settings', 'delete', 'global', motion) : adb('shell', 'settings', 'put', 'global', motion, value)
// The phone is held sideways for the run, where Kami stays upright.
const rotation = ['accelerometer_rotation', 'user_rotation']
const turn = values => rotation.forEach((name, i) => values[i] === 'null' ? adb('shell', 'settings', 'delete', 'system', name) : adb('shell', 'settings', 'put', 'system', name, values[i]))

async function run() {
  fs.mkdirSync(out, { recursive: true })
  // Its own process, since waiting for adb would keep it from answering the phone.
  const server = spawn(process.execPath, [path.join(root, 'desktop/scripts/navigation-fixture.cjs')], { stdio: ['ignore', 'pipe', 'inherit'] })
  const origin = await new Promise(resolve => createInterface({ input: server.stdout }).once('line', line => resolve(line.trim())))
  const port = new URL(origin).port, moving = adb('shell', 'settings', 'get', 'global', motion).trim(), turned = rotation.map(name => adb('shell', 'settings', 'get', 'system', name).trim()), checks = []
  const post = (at, body) => fetch(origin + at, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'kami_session=fixture' }, body: JSON.stringify(body) }).then(async reply => assert.ok(reply.ok, at + ': ' + reply.status + ' ' + await reply.text()))
  try {
    await post('/v1/topics', { title: 'Travel' })
    // With the one already pinned, more than fit across a phone.
    for (const n of [2, 3, 4]) assert.ok((await fetch(origin + '/v1/apps/40000000-0000-4000-8000-' + String(n).padStart(12, '0'), { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: 'kami_session=fixture' }, body: '{"pinned":true}' })).ok)
    adb('shell', 'pm', 'clear', app); adb('logcat', '-c'); setMotion('0'); turn(['0', '1'])
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch {} }
    adb('reverse', 'tcp:' + port, 'tcp:' + port)
    adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity'); await wait(2500); started = true
    await find('Manual', undefined, 90); await tap('Manual')
    for (const [label, text] of [['Server address', 'http://127.0.0.1:' + port], ['Account', 'marlo'], ['Password', 'fixture-password']]) {
      await press(await find(label, n => n.class === 'android.widget.EditText')); input('text', text); await wait(200)
      if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) await back()
    }
    await tap('Sign in')

    await find('Plans', undefined, 45); shot('chat')
    const [, , right, end] = rect(nodes()[0]); assert.ok(end > right, 'Kami stays upright on a phone held sideways'); checks.push('Portrait only')
    const bar = nodes().filter(n => ['Chats', 'Today', 'Plans', 'Apps', 'Feed', 'Ideas', 'Goals'].includes(n['content-desc']) && n.clickable === 'true')
    assert.deepEqual(bar.sort((a, b) => rect(a)[0] - rect(b)[0]).map(n => n['content-desc']), ['Chats', 'Today', 'Plans', 'Apps'])
    checks.push('Four tabs: Chats, Today, Plans, Apps')

    await tap('workspace-menu-button'); await find(/^side chats$/i); await wait(400); shot('list')
    const list = nodes()
    for (const gone of ['App market', 'Library', 'Chess Training', 'workspace-apps-toggle']) assert.equal(named(list, gone).length, 0, gone + ' is not in the list of chats')
    assert.equal(named(list, 'New chat in Travel').length, 0, 'only a topic that is open has a button for a new chat')
    assert.ok(named(list, 'Family Dashboard').length, 'the chat of an app stands with the side chats while the app has no topic')
    await back(); checks.push('The list has chats, those of apps too, and topics only, and Back closes it')

    // The list lies off the screen while it is closed, so its heading is not found then.
    const listShown = async () => { await wait(500); return named(nodes(), /^side chats$/i).length > 0 }
    const { 0: across, 1: down } = adb('shell', 'wm', 'size').match(/\d+x\d+/)[0].split('x').map(Number)
    const swipe = (from, to, y, toY = y) => input('swipe', ...[from * across, y * down, to * across, toY * down].map(n => String(Math.round(n))), '250')
    swipe(.4, .95, .5); assert.ok(await listShown(), 'a swipe to the right in the middle of the chat opens the list'); shot('swiped')
    swipe(.95, .3, .5); assert.ok(!await listShown(), 'a swipe back closes it')
    swipe(.8, .2, .5); assert.ok(!await listShown(), 'a swipe to the left opens nothing')
    swipe(.4, .55, .4, .7); assert.ok(!await listShown(), 'scrolling the chat opens nothing')
    checks.push('A swipe to the right anywhere on the chat opens the list')

    // Back to the end, since the pinned apps fold away further up. The swipe begins above the reply that one before has started.
    for (let left = 6; left && !named(nodes(), /^Family Dashboard/).length; left--) { swipe(.4, .4, .6, .25); await wait(600) }
    // The pinned apps are wider than the phone, so the row keeps its swipes.
    const pinned = async () => (named(nodes(), /^(Family Dashboard|Chess Training|Jolly Mall|Scotland Trip Planner)/).map(n => n['content-desc'] + rect(n)[0])).join()
    const [, top, , bottom] = rect(await find(/^Family Dashboard/)), row = (top + bottom) / 2 / down, before = await pinned()
    swipe(.9, .3, row); await wait(500); assert.notEqual(await pinned(), before, 'the pinned apps scroll')
    swipe(.3, .9, row); assert.ok(!await listShown(), 'scrolling the pinned apps back opens nothing')
    await tap('Workspace menu'); await find('Close menu'); swipe(.2, .8, .6); await wait(500)
    if (named(nodes(), 'Close menu').length) await back()
    assert.ok(!await listShown(), 'a swipe over an open menu opens nothing')
    const field = await find('Message', n => n.class === 'android.widget.EditText'); await press(field); input('text', 'hello'); await wait(500)
    const [, high, , low] = rect(await find(/^hello$/i)); swipe(.3, .8, (high + low) / 2 / down); assert.ok(!await listShown(), 'a drag in the message field opens nothing')
    for (let left = 5; left; left--) input('keyevent', 'KEYCODE_DEL')
    if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) await back()
    checks.push('Rows that scroll sideways, menus and the message field keep their swipes')

    await tap('Today'); await find('Ideas'); await find('Feed'); shot('today'); checks.push('Today holds ideas and the feed')
    await tap('Plans'); await find('Create a goal'); shot('goals')
    await tap('Create a goal'); await find('What do you want to achieve?'); await wait(400)
    assert.equal(named(nodes(), 'Relationships').length, 0, 'a goal has no category'); shot('new-goal')
    if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) await back()
    await back(); await tap('Scheduled tasks'); await find('Upcoming'); shot('tasks')
    await tap('Goals'); await find('Create a goal'); await back(); checks.push('Plans switches between goals and scheduled tasks')

    await tap('Apps'); await find('Family Dashboard'); shot('apps'); await tap(/^Family Dashboard/); await find('Change this app')
    await back(); await find('Search apps'); await back(); checks.push('An app opens from Apps, and Back returns to the grid')

    await tap('Apps'); await tap(/^Ask .* for an app$/); await find(/^Make me an app that/i, n => n.class === 'android.widget.EditText'); await find(/^#? ?Development$/); shot('ask-for-app')
    if (/mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'))) await back()
    checks.push('A request for an app begins in the Development topic')

    await tap('workspace-menu-button'); await tap('Settings'); await find('Assistant'); await wait(400); shot('settings')
    for (const group of ['General', 'AI', 'Accounts']) await scrollTo(group)
    shot('settings-end'); for (let left = 4; left; left--) { input('swipe', '500', '800', '500', '1500', '300'); await wait(200) } await press(await scrollTo('Devices')); await find('Back'); await find('This device').catch(() => {}); shot('devices')
    await back(); await find(/^(Assistant|General)$/); checks.push('Settings has five groups, and Back returns from a page inside it')
    for (let left = 4; left; left--) { input('swipe', '500', '800', '500', '1500', '300'); await wait(200) }
    await press(await scrollTo('Connectors')); await find('Search connectors'); shot('connectors')
    await press(await scrollTo('More options: Ledger')); await tap('Publish…'); await find('Copyright Mia Berg', () => true, 2).then(() => { throw Error('A file is open at first') }, () => {})
    await press(await scrollTo('I have looked at them and they may be public')); shot('publish')
    await press(await scrollTo('LICENSE')); await find('Copyright Mia Berg'); await press(await scrollTo('Publish')); await find('Open on GitHub'); shot('published')
    await tap('Close'); checks.push('A plugin of the owner is published after they looked at it')
    await tap('Close'); await find(/^(Assistant|Accounts)$/)
    await back(); await find('Plans')

    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert(!/FATAL EXCEPTION|ReactNativeJS.*(?:TypeError|ReferenceError|Error:)/.test(errors), errors)
    console.log(checks)
  } catch (error) { try { shot('failure') } catch {} throw error }
  finally { setMotion(moving); turn(turned); server.kill('SIGTERM') }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
