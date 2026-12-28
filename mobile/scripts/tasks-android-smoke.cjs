// Scheduled tasks on a real phone: one list for those with set times and those that wait for news, asking first, pausing,
// new times, one that cannot run, and the switch in the header of a topic.
// It uses the test app of agents-native-qa.gradle only, whose data it clears. The app of the owner is never touched.
//   TASKS_ANDROID_SERIAL=<serial> node mobile/scripts/tasks-android-smoke.cjs [folder for screenshots]
const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { createInterface } = require('node:readline')

/** An invented account, in a process of its own, because the phone is inspected synchronously. */
function serve() {
  const { orderHost, main } = require('../../frontend/tests/orderJourney.cjs'), host = orderHost(), token = 'synthetic-phone', travel = '00000101-2222-4222-8222-222222222222'
  const planned = (id, title, prompt, more, record) => ({ note: `topics/travel/scheduled/${id}.md`, topic: 'travel', when: 'schedule', askFirst: false, status: 'active', sessionId: travel, target: { kind: 'session', sessionId: travel }, ...more, record: { id, title, prompt, kind: 'news', scheduledAt: '', ...record } })
  const tasks = [
    planned('mail', 'Late trains', 'When the railway writes, look for another train.', { when: 'news' }),
    planned('report', 'Monthly costs', 'Add up what the trips cost.', { status: 'paused', problem: 'Its note does not say at what times: x-schedule is missing.' }, { kind: 'rrule' }),
    planned('fares', 'Check fares', 'Look at the fares to Lisbon.', { updatedAt: '2026-12-01T00:00:00.000Z', lastResult: { at: '2026-12-21T09:00:00Z', outcome: 'completed', text: 'Fares went down to 89 euros.' } }, { kind: 'weekly', weekdays: [1], time: '09:00:00', timeZone: 'Europe/London', scheduledAt: '2031-01-06T09:00:00Z' }),
  ]
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'), at = url.pathname
    let text = ''; for await (const chunk of request) text += chunk
    const reply = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? undefined : JSON.stringify(value))
    if (at === '/test/tasks') return reply(200, tasks)
    if (at === '/v1/session') return request.method === 'DELETE' ? reply(204) : reply(200, { userId: 'marlo', token, appAccess: '' })
    if (at === '/readyz') return reply(200, {})
    if (request.headers.authorization !== 'Bearer ' + token) return reply(401, { error: 'sign_in_required' })
    if (at === '/v1/host/stream') return host.stream(request, response, url)
    if (at === '/v1/host') return reply(200, { status: 'running' })
    if (at === '/v1/board') return reply(200, { goals: [], ideas: [], feed: [], media: [], feedBrief: '', personality: '', checkIns: 'normal', running: false })
    if (at === '/v1/board/notices') return reply(200, { latest: 0, notices: [] })
    if (/^\/v1\/sessions\/[^/]+\/transcript$/.test(at)) return reply(200, { events: [], before: null, throughSeq: 0, queue: [], questions: [], drafts: [] })
    if (at === '/v1/host/schedules') return reply(200, { tasks })
    const task = tasks.find(task => at === '/v1/host/schedules/' + task.record.id)
    if (task && request.method === 'PATCH') {
      const { action, expectedUpdatedAt, patch } = JSON.parse(text)
      if (expectedUpdatedAt !== (task.updatedAt ?? null)) return reply(409, { error: 'schedule_conflict' })
      if (action === 'delete') { tasks.splice(tasks.indexOf(task), 1); return reply(200, {}) }
      if ('active' in patch) task.status = patch.active ? 'active' : 'paused'
      if ('askFirst' in patch) task.askFirst = patch.askFirst
      if (patch.when === 'news') { task.when = 'news'; Object.assign(task.record, { kind: 'news', scheduledAt: '' }) }
      if (patch.timing) { task.when = 'schedule'; Object.assign(task.record, { kind: patch.timing.kind, everySeconds: patch.timing.every_seconds, scheduledAt: '2031-01-05T09:00:00Z' }) }
      return reply(200, task)
    }
    const result = host.answer(request.method, url, /json/.test(request.headers['content-type']) && text ? JSON.parse(text) : undefined)
    return Array.isArray(result) && typeof result[0] === 'number' ? reply(...result) : reply(200, result)
  })
  server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port))
}

const serial = process.env.TASKS_ANDROID_SERIAL, app = 'com.kami.mobile.qa', dump = '/data/local/tmp/kami-tasks-ui.xml'
const out = path.resolve(process.argv[2] || path.join(__dirname, '../../test-results/tasks-android'))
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
/** What is scrolled away is listed too, with an empty place. */
const inView = node => { const [left, top, right, bottom] = rect(node); return right > left && bottom > top }
const press = node => { assert.ok(inView(node), 'not in view: ' + (node.text || node['content-desc'])); const [left, top, right, bottom] = rect(node); input('tap', (left + right) >> 1, (top + bottom) >> 1) }

/** Starts the app again in one theme. */
async function open(theme) {
  adb('shell', 'am', 'force-stop', app); write('theme.txt', theme); adb('shell', 'am', 'start', '-n', app + '/com.kami.mobile.KamiActivity')
}

async function run() {
  assert.ok(serial, 'Set TASKS_ANDROID_SERIAL to the phone for tests.')
  fs.mkdirSync(out, { recursive: true })
  const host = fork(__filename, [], { silent: true, env: { ...process.env, TASKS_FIXTURE: '1' } }); host.stderr.pipe(process.stderr)
  const origin = await new Promise((resolve, reject) => { createInterface({ input: host.stdout }).once('line', resolve); host.once('exit', () => reject(Error('The test Host did not start.'))) })
  const port = 'tcp:' + new URL(origin).port, motion = 'transition_animation_scale', moving = adb('shell', 'settings', 'get', 'global', motion).trim(), passed = text => console.log('✓ ' + text)
  const saved = async id => (await (await fetch(origin + '/test/tasks', { headers: { connection: 'close' } })).json()).find(task => task.record.id === id)
  const becomes = async (id, right) => { for (const end = Date.now() + 10_000; Date.now() < end; await wait(200)) if (right(await saved(id))) return; assert.fail(JSON.stringify(await saved(id))) }
  const tap = async (name, also) => { press(await find(name, also)); await wait(500) }, back = async () => { input('keyevent', 'KEYCODE_BACK'); await wait(700) }
  const none = what => assert.equal(named(nodes(), what).length, 0, 'should not be there: ' + what)
  /** Scrolls the sheet up until this is on the screen. */
  const reach = async (name, right = () => true) => { const also = node => inView(node) && right(node); for (let left = 5; left && !named(nodes(), name).some(also); left--) { input('swipe', 540, 1700, 540, 900, 300); await wait(500) } return find(name, also) }
  try {
    adb('reverse', port, port); adb('shell', 'pm', 'clear', app); adb('logcat', '-c')
    // Kami's picture moves all the time otherwise, and a screen that moves cannot be read.
    adb('shell', 'settings', 'put', 'global', motion, '0')
    for (const permission of ['POST_NOTIFICATIONS', 'BLUETOOTH_CONNECT']) { try { adb('shell', 'pm', 'grant', app, 'android.permission.' + permission) } catch { /* Older Android needs none. */ } }
    write('controller-profile.json', JSON.stringify({ server: origin, account: 'marlo', autoConnect: false })); write('ui-language.txt', 'en')
    await open('light')
    await tap('Password', node => node.class === 'android.widget.EditText'); input('text', 'synthetic'); input('keyevent', '66')
    await tap('Plans'); await tap('Scheduled tasks'); await find('Check fares'); await wait(500); shot('list')
    const top = name => rect(named(nodes(), name)[0])[1]
    assert.ok(top('Check fares') < top('Late trains') && top('Late trains') < top('Monthly costs'), 'the next one is first, and a paused one last')
    await find(/Travel · When something new comes in/); await find(/Travel · This task cannot run/)
    passed('one list for all tasks')

    await tap('Late trains'); await find('When something new comes in'); await wait(500); shot('news'); none('Run now')
    press(await reach('Ask me first', node => /Switch/.test(node.class))); await becomes('mail', task => task.askFirst)
    press(await reach('Pause task')); await becomes('mail', task => task.status === 'paused'); press(await reach('Resume task')); await becomes('mail', task => task.status === 'active')
    passed('one that waits for news asks first, pauses and goes on')
    press(await reach('Edit task')); await find('Save changes'); await wait(500); shot('edit'); await tap('Fixed interval'); press(await reach('Save changes')); await becomes('mail', task => task.when === 'schedule')
    await find('Run now'); await wait(1000); press(await reach('Edit task')); await find('Save changes'); await wait(500); await tap('When something new comes in', node => node.clickable === 'true'); press(await reach('Save changes')); await becomes('mail', task => task.when === 'news'); await back()
    passed('it gets set times, and waits for news again')
    await tap('Monthly costs'); await find(/This task cannot run\. Its note does not say/); await wait(400); shot('problem'); none('Run now'); none('Resume task'); await back()
    passed('one that cannot run says why')

    await tap('Chats'); await tap('workspace-menu-button'); await tap('Travel'); await tap('Topic: Travel'); await find('Scheduled tasks (3)'); await wait(500); shot('topic')
    await find(/Fares went down to 89 euros/); press(await find('Run this task: Check fares')); await becomes('fares', task => task.status === 'paused'); await wait(800)
    press(await find('Run this task: Check fares')); await becomes('fares', task => task.status === 'active')
    assert.equal((await find('Run this task: Monthly costs')).enabled, 'false')
    passed('the header of the topic shows its tasks, with a switch for each')
    adb('shell', 'am', 'force-stop', app); await open('dark'); await tap('Plans'); await tap('Scheduled tasks'); await tap('Late trains'); await wait(800); shot('dark')
    const errors = adb('logcat', '-d', '-s', 'ReactNativeJS:E', 'AndroidRuntime:E')
    assert.ok(!/FATAL EXCEPTION|TypeError|ReferenceError|Error:/.test(errors), errors)
  } catch (error) { try { shot('failure') } catch { /* The first error says more. */ } throw error }
  finally {
    host.kill(); try { adb('shell', 'am', 'force-stop', app); adb('reverse', '--remove', port) } catch { /* The phone is gone. */ }
    adb('shell', ...moving === 'null' ? ['settings', 'delete', 'global', motion] : ['settings', 'put', 'global', motion, moving])
  }
}
if (process.env.TASKS_FIXTURE) serve()
else run().catch(error => { console.error(error); process.exitCode = 1 })
