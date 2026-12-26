const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createComputer } = require('../electron/computer/index.cjs')
const { permissions } = require('../electron/computer/permissions.cjs')

/** Versions and drivers in memory. `broken` versions do not start. */
function setup({ newest = '1.0.0', broken = [], granted = { accessibility: true, screen_recording: true } } = {}) {
  const world = { newest, broken, granted, installed: [], failed: [], running: [], time: 10 ** 9, reads: 0 }
  const updates = {
    current: () => world.installed[0] && { version: world.installed[0], program: world.installed[0] },
    newest: async () => {
      if (world.offline) throw new Error('No connection.')
      return [...world.installed, ...world.failed].includes(world.newest) ? undefined : world.newest
    },
    use(version) { world.installed = [version, ...world.installed].slice(0, 2) },
    failed(version) { if (world.installed.length < 2) return undefined; world.failed.push(world.installed.shift()); return updates.current() },
  }
  async function start(version) {
    if (world.broken.includes(version)) throw new Error(version + ' is broken.')
    const driver = new EventEmitter()
    world.running.push(version)
    driver.stop = async () => { const at = world.running.indexOf(version); if (at >= 0) world.running.splice(at, 1); driver.emit('exit', '') }
    driver.crash = () => { world.running = []; driver.emit('exit', 'It crashed.') }
    driver.connect = () => {
      const conversation = new EventEmitter()
      conversation.stop = async () => {}
      conversation.write = line => {
        const { id, method, params } = JSON.parse(line)
        if (params?.name === 'check_permissions') world.reads++
        const result = method === 'tools/list' ? { tools: [{ name: 'click' }] } : { structuredContent: { ...world.granted } }
        if (id) queueMicrotask(() => conversation.emit('line', JSON.stringify({ id, result })))
      }
      return conversation
    }
    world.driver = driver
    return driver
  }
  const computer = createComputer({ updates, start, permissions: permissions({ platform: 'darwin' }), now: () => world.time })
  const states = []
  computer.on('change', state => states.push(state.status))
  return { world, computer, states }
}
const settled = () => new Promise(resolve => setTimeout(resolve, 20))

test('downloads the driver at the first start and stops it when turned off', async t => {
  const { world, computer, states } = setup()
  t.after(() => computer.turnOff())
  await computer.turnOn()
  assert.deepEqual(states, ['downloading', 'ready'])
  assert.equal(computer.state().version, '1.0.0')
  await computer.turnOff()
  assert.deepEqual(world.running, []); assert.equal(computer.state().status, 'off')
  await assert.rejects(computer.connect(), /may not use/)
})

test('without a connection it says so, and tries again when it is turned on again', async t => {
  const { world, computer } = setup()
  t.after(() => computer.turnOff())
  world.offline = true
  await computer.turnOn()
  assert.deepEqual([computer.state().status, computer.state().error], ['error', 'No connection.'])
  world.offline = false
  await computer.turnOff(); await computer.turnOn()
  assert.equal(computer.state().status, 'ready')
})

test('a new version waits for a pause, and one that does not start goes back', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { world, computer } = setup()
  t.after(() => computer.turnOff())
  await computer.turnOn(); await settled()
  const conversation = await computer.connect()
  world.newest = '1.1.0'
  t.mock.timers.tick(6 * 60 * 60 * 1000); await settled()
  assert.equal(computer.state().version, '1.0.0', 'in use a moment ago')
  world.time += 4 * 60 * 1000; conversation.write('{"method":"x"}')
  world.time += 4 * 60 * 1000; t.mock.timers.tick(60 * 1000); await settled()
  assert.equal(computer.state().version, '1.0.0', 'used 4 minutes ago')
  world.time += 60 * 1000; t.mock.timers.tick(60 * 1000); await settled()
  assert.equal(computer.state().version, '1.1.0'); assert.deepEqual(world.running, ['1.1.0'])
  world.newest = '1.2.0'; world.broken = ['1.2.0']; world.time += 6 * 60 * 60 * 1000
  t.mock.timers.tick(6 * 60 * 60 * 1000); await settled()
  assert.equal(computer.state().version, '1.1.0'); assert.deepEqual(world.running, ['1.1.0'])
})

test('a crash is shown, and the next use starts the driver again', async t => {
  const { world, computer } = setup()
  t.after(() => computer.turnOff())
  await computer.turnOn()
  world.driver.crash()
  assert.deepEqual([computer.state().status, computer.state().error], ['error', 'It crashed.'])
  await computer.connect()
  assert.equal(computer.state().status, 'ready'); assert.deepEqual(world.running, ['1.0.0'])
})

test('a missing Mac permission is shown until a new driver reads that it is there', async t => {
  const { world, computer } = setup({ granted: { accessibility: true, screen_recording: false } })
  t.after(() => computer.turnOff())
  await computer.turnOn()
  assert.deepEqual(computer.state(), { status: 'permission', permissions: { accessibility: true, screen: false }, version: '1.0.0' })
  world.granted.screen_recording = true
  await computer.refresh()
  assert.equal(computer.state().status, 'ready'); assert.equal(world.reads, 2); assert.deepEqual(world.running, ['1.0.0'])
})

test('each permission is asked for by Kami and leads to its page', async () => {
  const calls = []
  const mac = permissions({
    platform: 'darwin', openExternal: async url => { calls.push(url.split('?')[1]) },
    systemPreferences: { isTrustedAccessibilityClient: prompt => { calls.push(prompt); return false } },
    desktopCapturer: { getSources: async ({ types }) => { calls.push(types[0]); throw new Error('not allowed') } },
  })
  await mac.ask('accessibility'); await mac.ask('screen'); await mac.ask('other')
  assert.deepEqual(calls, [true, 'Privacy_Accessibility', 'screen', 'Privacy_ScreenCapture'])
  assert.deepEqual(permissions({ platform: 'win32' }).read({}), { accessibility: true, screen: true })
})
