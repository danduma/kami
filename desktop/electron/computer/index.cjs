const { EventEmitter } = require('node:events')
const { ask, startDriver } = require('./driver.cjs')

const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000

/**
 * Cua Driver as Kami uses it on this computer: installed, up to date, running,
 * and what it still needs from the owner. Emits `change` with each new state.
 */
function createComputer({ updates, permissions, start = startDriver, now = Date.now }) {
  let on = false, driver, version, waiting, lastUsed = 0, timers = []
  let state = { status: 'off' }
  let queue = Promise.resolve()
  const computer = new EventEmitter()
  const inOrder = work => { const result = queue.then(work); queue = result.catch(() => {}); return result }
  function change(next) { state = next; computer.emit('change', next) }
  const report = error => change({ status: 'error', error: error.message, version })

  /** Starts one version. Without its list of tools it is of no use. */
  async function launch(installed) {
    const started = await start(installed.program)
    try {
      if (!(await ask(started)).tools?.length) throw new Error(`Cua Driver ${installed.version} has no tools.`)
      const given = permissions.read(await ask(started, 'check_permissions'))
      driver = started
      version = installed.version
      started.once('exit', error => {
        if (driver !== started) return
        driver = undefined
        if (on) report(new Error(error || 'Cua Driver ended.'))
      })
      change({ status: given.accessibility && given.screen ? 'ready' : 'permission', permissions: given, version })
    } catch (error) { await started.stop(); throw error }
  }
  async function halt() { const running = driver; driver = undefined; await running?.stop() }

  async function run() {
    if (!on || driver) return
    if (!updates.current()) {
      change({ status: 'downloading' })
      const first = await updates.newest()
      if (!first) throw new Error('Cua Driver could not be installed.')
      updates.use(first)
    }
    for (let installed = updates.current(); ;) {
      try { return await launch(installed) }
      catch (error) {
        installed = updates.failed(installed.version)
        if (!installed) throw error
      }
    }
  }

  /** A newer version waits until nobody has used the computer for 5 minutes: a restart forgets what was read of the windows. */
  const update = () => inOrder(async () => {
    if (!on || !waiting || now() - lastUsed < 5 * MINUTE) return
    const next = waiting
    waiting = undefined
    await halt()
    updates.use(next)
    await run()
  }).catch(report)
  const look = async () => { try { waiting = await updates.newest() ?? waiting; await update() } catch { /* No connection. The next look is in 6 hours. */ } }

  return Object.assign(computer, {
    state: () => state,
    turnOn() {
      if (on) return queue
      on = true
      const started = inOrder(run).catch(report)
      timers = [setInterval(look, 6 * HOUR), setInterval(update, MINUTE)]
      for (const timer of timers) timer.unref()
      void started.then(look)
      return started
    },
    turnOff() {
      on = false
      timers.forEach(clearInterval)
      return inOrder(async () => { await halt(); change({ status: 'off' }) })
    },
    /** One more conversation with the driver, which starts again if it has ended. */
    async connect() {
      await inOrder(run).catch(error => { report(error); throw error })
      if (!driver) throw new Error('Kami may not use this computer.')
      lastUsed = now()
      const conversation = driver.connect()
      const write = conversation.write
      conversation.write = line => { lastUsed = now(); write(line) }
      return conversation
    },
    /** macOS tells a running program only what held when it started, so read the permissions with a new one. */
    refresh: () => inOrder(async () => { await halt(); await run() }).catch(report),
    async allow(kind) { await permissions.ask(kind) },
  })
}

module.exports = { createComputer }
