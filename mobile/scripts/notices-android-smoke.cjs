// What a notification says, and answering it there, on a real phone in the app of its own that agents-native-qa.gradle builds.
//   NOTICES_ANDROID_SERIAL=<serial> node scripts/notices-android-smoke.cjs [FOLDER]
const assert = require('node:assert/strict')
const { execFile, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { startAccounts } = require('../../desktop/scripts/accounts-smoke.cjs')

const app = 'com.kami.mobile.qa', serial = process.env.NOTICES_ANDROID_SERIAL, port = '18766', dump = '/data/local/tmp/kami-notices.xml'
const out = path.resolve(process.argv[2] ?? path.join(__dirname, '../../work/tmp/notices'))
if (!serial) throw Error('Set NOTICES_ANDROID_SERIAL')
const adbPath = process.env.ADB || path.join(process.env.HOME, 'Library/Android/sdk/platform-tools/adb')
// The Controller answers from this process, so nothing may block it for long.
const adb = (...args) => new Promise((resolve, reject) => execFile(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 1e8 }, (error, stdout) => error ? reject(Object.assign(error, { stdout })) : resolve(stdout)))
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(what, look, limit = 15000) {
  for (const end = Date.now() + limit; Date.now() < end; await wait(200)) { const found = await look(); if (found) return found }
  screenshot('failure'); throw Error('Not seen: ' + what)
}
async function nodes() {
  await adb('shell', 'uiautomator', 'dump', dump).catch(error => { if (!String(error.stdout).includes('dumped to')) throw error })
  return [...(await adb('shell', 'cat', dump)).matchAll(/<node\b[^>]+>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2].replace(/&#10;/g, '\n').replace(/&amp;/g, '&')])))
}
const box = node => node.bounds.match(/\d+/g).map(Number)
const find = (label, limit) => until(label, async () => {
  const found = (await nodes().catch(() => [])).filter(node => [node.text, node['content-desc'], node['resource-id']].some(value => label instanceof RegExp ? label.test(value ?? '') : value === label))
  return found.find(node => node.clickable === 'true') ?? found[0]
}, limit)
async function press(node) { const [x, y, right, bottom] = box(node); await adb('shell', 'input', 'tap', String((x + right) >> 1), String((y + bottom) >> 1)); await wait(500) }
const screenshot = name => { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, name + '.png'), execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 1e8 })) }
/** What this app shows, as Android keeps it. */
async function shown() {
  const list = (await adb('shell', 'dumpsys', 'notification', '--noredact')).split('NotificationRecord(').filter(part => part.includes('pkg=' + app + ' ') && part.includes('tag=chat:'))
  return list.map(part => ({ chat: /tag=chat:(\S+)/.exec(part)[1], text: /android\.text=String \((.*)\)/.exec(part)?.[1], history: /android\.remoteInputHistory.*/.exec(part)?.[0] }))
}
/** Opens the notification that says this, so that its buttons are there. */
async function open(text) {
  await adb('shell', 'cmd', 'statusbar', 'expand-notifications'); await wait(700)
  const said = await find(text), [, top] = box(said), rows = await nodes()
  if (rows.some(node => node.text === 'Reply')) return
  const toggle = rows.filter(node => node['resource-id'] === 'android:id/expand_button').sort((a, b) => Math.abs(box(a)[1] - top) - Math.abs(box(b)[1] - top))[0]
  if (toggle) await press(toggle)
  await find('Reply')
}
const home = async () => { await adb('shell', 'cmd', 'statusbar', 'collapse'); await adb('shell', 'input', 'keyevent', '3'); await wait(600) }
const passed = text => console.log('ok  ' + text)

async function run() {
  const kami = await startAccounts(['daily'], undefined, false), host = kami.hosts.daily, sent = [], notices = [], held = new Set()
  const say = notice => { notices.push({ seq: notices.length + 1, sessionId: host.id, ...notice }); held.forEach(answer => answer()) }
  host.answer = (url, res, body) => {
    const reply = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); return true }
    if (/\/(messages|answer)$/.test(url.pathname)) { sent.push({ path: url.pathname.split('/').slice(4).join('/'), query: Object.fromEntries(url.searchParams), body: JSON.parse(body) }); return reply({ messageId: url.searchParams.get('id') }, 202) }
    if (url.pathname !== '/v1/board/notices') return false
    const after = url.searchParams.has('after') ? Number(url.searchParams.get('after')) : Infinity
    let timer
    const answer = () => { clearTimeout(timer); held.delete(answer); reply({ name: 'Luna', notices: notices.filter(notice => notice.seq > after && (!notice.reply || url.searchParams.get('replies') === '1')), latest: notices.length }) }
    if (url.searchParams.has('wait') && notices.length <= after) { held.add(answer); timer = setTimeout(answer, Number(url.searchParams.get('wait')) * 1000) } else answer()
    return true
  }
  let turn = 100
  /** The owner leaves while Kami works, and it ends. */
  const leave = async () => {
    await adb('shell', 'cmd', 'statusbar', 'collapse'); await adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity'); await find('workspace-menu-button'); await wait(500)
    host.durable('turn/start', { turn: ++turn }); await wait(600); await home()
  }
  const end = () => host.durable('turn/end', { turn, reason: { kind: 'completed' } })
  const motion = (await adb('shell', 'settings', 'get', 'global', 'transition_animation_scale')).trim()
  try {
    await adb('shell', 'settings', 'put', 'global', 'transition_animation_scale', '0')
    await adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'); await adb('shell', 'wm', 'dismiss-keyguard')
    await adb('reverse', 'tcp:' + port, 'tcp:' + new URL(kami.origin).port)
    await adb('shell', 'am', 'force-stop', app)
    await adb('shell', 'pm', 'grant', app, 'android.permission.POST_NOTIFICATIONS').catch(() => {}) // Older phones do not ask.
    // This app only ever signs in to fixtures. An earlier check may have left one.
    await adb('shell', `run-as ${app} sh -c 'mkdir -p files; rm -f shared_prefs/SecureStore.xml shared_prefs/kami-notices.xml'`)
    for (const [name, text] of [['controller-profile.json', JSON.stringify({ server: 'http://127.0.0.1:' + port, account: 'daily', autoConnect: false })], ['ui-language.txt', 'en']]) await adb('shell', `run-as ${app} sh -c 'echo ${Buffer.from(text).toString('base64')} | base64 -d > files/${name}'`)
    await adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
    // The form moves while it opens.
    await until('the password field', async () => { const field = await find('Password'); if (field.focused === 'true') return true; await press(field) })
    await adb('shell', 'input', 'text', 'synthetic-password'); await adb('shell', 'input', 'keyevent', '66')
    await find('workspace-menu-button'); await wait(1000)

    // Another chat ends a turn that has nothing for the owner. This was once announced as "Reply ready".
    await leave(); host.emit('session', { seq: 900, type: 'turn/start', data: { turn: 1 } }, host.ordinaryId); await wait(300)
    host.emit('session', { seq: 901, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }, host.ordinaryId)
    say({ sessionId: host.ordinaryId, text: 'An answer to another device', reply: true }); await wait(1500)
    assert.deepEqual(await shown(), []); passed('a chat where nobody waits here is not announced')

    say({ text: 'The train leaves at 9:40 from platform 4. Shall I book two seats by the window?', reply: true, replies: ['Yes, book them', 'No, thanks'] }); end()
    await until('the answer', async () => (await shown()).some(row => row.text?.startsWith('The train leaves at 9:40')))
    await open(/^The train leaves at 9:40/); await find('Yes, book them'); screenshot('answer'); passed('the notification says the answer and offers the replies')
    await press(await find('Yes, book them'))
    await until('the choice', () => sent.length)
    assert.equal(sent[0].path, 'messages'); assert.equal(sent[0].query.from, 'card'); assert.deepEqual(sent[0].body, { content: 'Yes, book them' }); assert.equal(sent[0].query.replyTo, undefined)
    screenshot('chosen'); passed('a tap sends the reply')
    say({ text: 'Booked: seats 12 and 14.', reply: true })
    await until('the next answer', async () => (await shown()).some(row => row.text === 'Booked: seats 12 and 14.')); passed('what Kami says to it is announced')

    await leave(); say({ text: 'Your passport runs out in May.', messageId: 'assistant-1', messageSeq: 3 }); end()
    await until('the message', async () => (await shown()).some(row => row.text === 'Your passport runs out in May.'))
    await open('Your passport runs out in May.'); await press(await find('Reply')); await wait(700); await adb('shell', 'input', 'text', 'Remind%sme%sin%sMarch'); screenshot('writing')
    await press(await find('Send'))
    await until('the written answer', () => sent.length > 1)
    assert.deepEqual([sent[1].query.replyTo, sent[1].query.from, sent[1].body], ['assistant-1', undefined, { content: 'Remind me in March' }]); passed('a written reply quotes what Kami began')

    await leave(); say({ text: 'Which day suits you?', replies: ['Monday', 'Tuesday'], question: { callId: 'call-1', id: 'day' } }); end()
    await until('the question', async () => (await shown()).some(row => row.text === 'Which day suits you?'))
    await open('Which day suits you?'); await press(await find('Tuesday')); await until('its answer', () => sent.length > 2)
    assert.deepEqual([sent[2].path, sent[2].body], ['questions/call-1/answer', { answers: [{ id: 'day', selected: ['Tuesday'] }] }]); passed('a question takes its answer')
    assert.equal(/AndroidRuntime.*com\.kami\.notify/s.test(await adb('logcat', '-d', '-s', 'AndroidRuntime:E', '-t', '200')), false)
  } finally {
    await adb('shell', 'cmd', 'statusbar', 'collapse').catch(() => {})
    await adb('shell', 'settings', ...(motion === 'null' ? ['delete', 'global', 'transition_animation_scale'] : ['put', 'global', 'transition_animation_scale', motion])).catch(console.error)
    await adb('shell', 'am', 'force-stop', app).catch(() => {})
    await adb('reverse', '--remove', 'tcp:' + port).catch(() => {})
    await kami.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
