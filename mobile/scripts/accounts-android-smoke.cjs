// Two accounts on a real phone, in the app of its own that agents-native-qa.gradle builds.
//   COMPANION_ANDROID_SERIAL=<serial> node scripts/accounts-android-smoke.cjs
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { startAccounts } = require('../../desktop/scripts/accounts-smoke.cjs')

const root = path.resolve(__dirname, '../..'), out = path.join(root, 'test-results/accounts'), app = 'com.kami.mobile.qa'
const serial = process.env.COMPANION_ANDROID_SERIAL, port = '18765', server = 'http://127.0.0.1:' + port
if (!serial) throw Error('Set COMPANION_ANDROID_SERIAL')
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
// The Controller answers from this process, so nothing may block it for long.
const adb = (...args) => new Promise((resolve, reject) => require('node:child_process').execFile(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 }, (error, stdout) => error ? reject(Object.assign(error, { stdout })) : resolve(stdout)))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function nodes() {
  await adb('shell', 'uiautomator', 'dump', '/data/local/tmp/kami-accounts.xml').catch(error => { if (!String(error.stdout).includes('dumped to')) throw error })
  const xml = await adb('shell', 'cat', '/data/local/tmp/kami-accounts.xml')
  return [...xml.matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2].replace(/&#10;/g, '\n').replace(/&amp;/g, '&')])))
}
const names = node => [node.text, node['content-desc'], node['resource-id']]
async function find(label, limit = 12000) {
  const wanted = label instanceof RegExp ? value => label.test(value ?? '') : value => value === label
  for (const end = Date.now() + limit; Date.now() < end;) {
    const all = await nodes().catch(() => []), found = all.filter(node => names(node).some(wanted))
    const allow = all.find(node => node['resource-id']?.includes('permission_allow_button'))
    if (allow) await press(allow)
    else if (found.length) return found.find(node => node.clickable === 'true') ?? found[0]
    await wait(150)
  }
  await screenshot('phone-failure')
  throw Error('Not on the screen: ' + label)
}
async function press(node) { const [x, y, right, bottom] = node.bounds.match(/\d+/g).map(Number); await adb('shell', 'input', 'tap', String((x + right) >> 1), String((y + bottom) >> 1)); await wait(400) }
const tap = async label => press(await find(label))
/** The keyboard covers part of the form, so it goes first. */
async function type(label, text) {
  if (/mInputShown=true/.test(await adb('shell', 'dumpsys', 'input_method'))) { await adb('shell', 'input', 'keyevent', '4'); await wait(600) }
  for (let tries = 0; tries < 3; tries++) {
    await tap(label)
    if ((await nodes()).some(node => node.focused === 'true' && names(node).includes(label))) return adb('shell', 'input', 'text', text)
  }
  await screenshot('phone-failure')
  throw Error('Cannot type into ' + label)
}
const screenshot = name => fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1e8 }))
const start = () => adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.MainActivity')
const drawer = async () => { await tap('workspace-menu-button'); return find('account-button') }

async function run() {
  fs.mkdirSync(out, { recursive: true })
  const kami = await startAccounts(['daily', 'work'], undefined, false), notices = { daily: [], work: [] }
  for (const [name, host] of Object.entries(kami.hosts)) {
    host.sessions[1].title = name === 'daily' ? 'Garden notes' : 'Invoice notes'
    host.answer = (url, res) => {
      if (url.pathname !== '/v1/board/notices') return false
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ name: 'Kami', notices: url.searchParams.has('after') ? notices[name] : [], latest: notices[name].length })); return true
    }
  }
  // The screen can only be read while nothing on it moves, and the app follows this setting.
  const motion = (await adb('shell', 'settings', 'get', 'global', 'transition_animation_scale')).trim()
  try {
    await adb('shell', 'settings', 'put', 'global', 'transition_animation_scale', '0')
    await adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'); await adb('shell', 'wm', 'dismiss-keyguard')
    await adb('reverse', 'tcp:' + port, 'tcp:' + new URL(kami.origin).port)
    await adb('shell', 'am', 'force-stop', app)
    await adb('shell', 'pm', 'grant', app, 'android.permission.POST_NOTIFICATIONS').catch(() => {}) // Older phones do not ask.
    await adb('shell', `run-as ${app} mkdir -p files`)
    // This app only ever signs in to fixtures. An earlier check may have left one.
    await adb('shell', `run-as ${app} rm -f shared_prefs/SecureStore.xml shared_prefs/kami-notices.xml`)
    const file = (name, text) => adb('shell', `run-as ${app} sh -c 'echo ${Buffer.from(text).toString('base64')} | base64 -d > files/${name}'`)
    await file('controller-profile.json', JSON.stringify({ server, account: 'daily', autoConnect: false }))
    await file('ui-language.txt', 'en')
    await start()
    await type('Password', 'synthetic-password'); await adb('shell', 'input', 'keyevent', '66')
    await drawer(); await find('Garden notes')

    await screenshot('phone-one'); await tap('account-button'); await tap('Add account')
    await find('Back'); await screenshot('phone-add')
    await tap('Create an account')
    await type('Account', 'work'); await type('Password', 'synthetic-password'); await adb('shell', 'input', 'keyevent', '4'); await wait(600)
    await tap('Business'); await find(/^In a business account/); await screenshot('phone-kind'); await tap('Create account')
    await find('workspace-menu-button'); await screenshot('phone-chat')
    for (let tries = 0; kami.hosts.work.kind !== 'business'; tries++) { assert.ok(tries < 20, 'the kind was not saved'); await wait(250) }
    assert.equal(kami.hosts.daily.kind, undefined)
    assert.match((await drawer())['content-desc'], /^work/); await find('Invoice notes')
    await tap('account-button'); await find('daily'); await screenshot('phone-accounts')
    console.log('two accounts are signed in')

    // The background check runs at once when it is new. It announces the account that is not on the screen.
    await adb('shell', 'am', 'force-stop', app)
    notices.daily.push({ sessionId: kami.hosts.daily.id, text: 'Water the plants', messageId: 'assistant-1', messageSeq: 3 })
    await adb('shell', `run-as ${app} sh -c 'rm -f no_backup/androidx.work.workdb*'`)
    await start()
    await find('workspace-menu-button')
    for (let tries = 0; !/Kami · daily/.test(await adb('shell', 'dumpsys', 'notification', '--noredact')); tries++) { assert.ok(tries < 16, 'the other account was not announced'); await wait(500) }
    // What a tap on the notification sends. The list itself belongs to the phone's other apps too.
    await adb('shell', `am start -n ${app}/com.kami.mobile.MainActivity -f 0x30000000 --es com.kami.notify.key 'chat:${kami.hosts.daily.id}#assistant-1#3' --es com.kami.notify.account ${server}/daily`)
    await wait(1500)
    assert.match((await drawer())['content-desc'], /^daily/); await find('Garden notes')
    console.log('a notification opens its own account')

    for (const name of ['daily', 'work']) {
      if (name === 'work') assert.match((await drawer())['content-desc'], /^work/, 'the other account stays signed in')
      await tap('Settings')
      if (name === 'work') {
        for (let tries = 0; !(await nodes()).some(node => names(node).includes('Personal or business') && Number(node.bounds.match(/\d+/g)[3]) < 1850); tries++) { assert.ok(tries < 12); await adb('shell', 'input', 'swipe', '500', '1500', '500', '700', '300'); await wait(500) }
        await tap('Personal or business'); await tap('Personal')
        for (let tries = 0; kami.hosts.work.kind !== 'personal'; tries++) { assert.ok(tries < 20, 'the kind was not changed'); await wait(250) }
        await screenshot('phone-kind-settings'); await adb('shell', 'input', 'keyevent', '4'); await wait(800)
      }
      for (let tries = 0; !(await nodes()).some(node => names(node).includes('Sign out')); tries++) { assert.ok(tries < 12); await adb('shell', 'input', 'swipe', '500', '1500', '500', '500', '200'); await wait(500) }
      await tap('Sign out')
    }
    await find('Sign in to Kami')
    assert.deepEqual(kami.refused, [])
    console.log('signing out of one leaves the other')
  } finally {
    await adb('shell', 'settings', ...(motion === 'null' ? ['delete', 'global', 'transition_animation_scale'] : ['put', 'global', 'transition_animation_scale', motion])).catch(console.error)
    await adb('shell', 'am', 'force-stop', app).catch(() => {})
    await adb('reverse', '--remove', 'tcp:' + port).catch(() => {})
    await kami.close()
  }
}
run().then(() => process.exit(), error => { console.error(error); process.exit(1) })
